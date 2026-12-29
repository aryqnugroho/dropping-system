"""Bridge MAVLink -> WebSocket untuk viewer 3D (mode LIVE SITL + sync misi FC + input target, & REPLAY .tlog)."""

from __future__ import annotations

import argparse
import asyncio
from bisect import bisect_right
from datetime import datetime
import json
import math
from pathlib import Path
import sys
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional, Set, Tuple

from aiohttp import WSMsgType, web
from pymavlink import mavutil

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "sitl"))

from bridge.bin_io import load_log_timeline  # noqa: E402
from bridge.tile_proxy import TILE_CACHE_DIR, TILE_URLS, setup_tile_proxy  # noqa: E402
from bridge.tlog_io import (  # noqa: E402
    StatusTextAssembler,
    TlogTimeline,
    TlogWriter,
    apply_mavlink_message,
    load_tlog_timeline,
    make_empty_state,
)
import upload_mission  # noqa: E402


ASSETS_DIR = REPO_ROOT / "assets"
TLOG_DIR = REPO_ROOT / "logs" / "tlogs"
DEFAULT_MISSION = REPO_ROOT / "sitl" / "mission_drop.waypoints"
VIEWER_DIST = REPO_ROOT / "viewer" / "dist"

DEFAULT_HOME: Dict[str, Any] = {
    "seq": 0,
    "frame": 0,
    "command": 16,
    "lat_e7": -76181431,
    "lon_e7": 1128460063,
    "alt_m": 15.0,
}

DEFAULT_TARGET: Dict[str, Any] = {
    "lat_e7": -76185007,
    "lon_e7": 1128459299,
    "alt_rel_home_m": 0.0,
    "active": True,
}


def split_e7(val_e7: int) -> Tuple[int, int]:
    """Pecah int32 degE7 menjadi dua bilangan integer tepat di float32: hi*10000 + lo == val_e7."""
    sign = -1 if val_e7 < 0 else 1
    mag = abs(val_e7)
    return sign * (mag // 10000), sign * (mag % 10000)


def format_e7(val_e7: int) -> str:
    """Format int32 degE7 ke string derajat 7 desimal tanpa konversi float."""
    sign = "-" if val_e7 < 0 else ""
    mag = abs(val_e7)
    return f"{sign}{mag // 10000000}.{mag % 10000000:07d}"


def load_mission_json(mission_path: Path) -> Dict[str, Any]:
    """Muat file .waypoints menjadi daftar waypoint JSON untuk mode REPLAY."""
    if not mission_path.exists():
        return {"home": dict(DEFAULT_HOME), "waypoints": []}
    items = upload_mission.parse_qgc_waypoints(mission_path)
    wps = [
        {
            "seq": wp.seq,
            "frame": wp.frame,
            "command": wp.command,
            "lat_e7": wp.x_e7,
            "lon_e7": wp.y_e7,
            "alt_m": wp.z_m,
        }
        for wp in items
    ]
    return {"home": wps[0] if wps else dict(DEFAULT_HOME), "waypoints": wps}


def list_tlogs() -> List[Dict[str, Any]]:
    """Daftar file .tlog yang tersedia di logs/tlogs/ (terbaru di atas)."""
    TLOG_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(
        TLOG_DIR.glob("*.tlog"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    return [
        {"name": p.name, "size_bytes": p.stat().st_size}
        for p in files
        if p.stat().st_size > 0
    ]


class BridgeRuntime:
    """Mengelola state bersama untuk mode LIVE (UDP MAVLink) dan REPLAY (.tlog)."""

    def __init__(
        self,
        mode: str,
        mavlink_addr: str,
        tlog_path: Optional[Path],
        mission_path: Path,
        record_live: bool = True,
    ) -> None:
        self.mode = mode
        self.mavlink_addr = mavlink_addr
        self.mission_path = mission_path
        self.record_live = record_live

        if mode == "live":
            self.mission_data: Dict[str, Any] = {"home": dict(DEFAULT_HOME), "waypoints": []}
        else:
            self.mission_data = load_mission_json(mission_path)

        self.target_data: Dict[str, Any] = dict(DEFAULT_TARGET)

        self.clients: Set[web.WebSocketResponse] = set()
        self.lock = threading.Lock()
        self.live_state = make_empty_state()
        self.live_texts: List[str] = []
        self.live_t0: Optional[float] = None
        self.live_packets = 0
        self.live_seq = 0
        self._last_sent_live_seq = -1
        self.recording_file: Optional[str] = None

        self._metadata_dirty = False
        self._sync_mission_requested = False
        self._pending_params: Dict[str, Dict[str, Any]] = {}

        self.timeline: Optional[TlogTimeline] = None
        self.timeline_times: List[float] = []
        self.replay_playing = True
        self.replay_time_s = 0.0
        self.replay_speed = 1.0
        self.last_replay_sent_idx = -1
        self._last_sent_replay_t = -1.0

        self._stop_event = threading.Event()
        self._mav_thread: Optional[threading.Thread] = None

        if self.mode == "replay":
            self._load_replay(tlog_path)
        else:
            self._start_live_reader()

    def _resolve_tlog_path(self, tlog_path: Optional[Path]) -> Optional[Path]:
        if tlog_path is not None and tlog_path.exists():
            return tlog_path
        candidates = list_tlogs()
        if candidates:
            return TLOG_DIR / candidates[0]["name"]
        return None

    def _load_replay(self, tlog_path: Optional[Path]) -> None:
        resolved = self._resolve_tlog_path(tlog_path)
        if resolved is None:
            self.timeline = TlogTimeline(path=TLOG_DIR / "none.tlog", duration_s=0.0, frames=[])
            self.timeline_times = []
        else:
            self.timeline = load_tlog_timeline(resolved)
            self.timeline_times = [f["t_rel_s"] for f in self.timeline.frames]
        self.replay_time_s = 0.0
        self.replay_playing = True
        self.last_replay_sent_idx = -1
        self._last_sent_replay_t = -1.0

    def _start_live_reader(self) -> None:
        if self._mav_thread is not None and self._mav_thread.is_alive():
            return
        self._stop_event.clear()
        self._mav_thread = threading.Thread(target=self._mavlink_loop, daemon=True)
        self._mav_thread.start()

    def _stop_live_reader(self) -> None:
        self._stop_event.set()
        if self._mav_thread is not None and self._mav_thread.is_alive():
            self._mav_thread.join(timeout=1.5)
        self._mav_thread = None

    def set_target(
        self, lat: Any, lon: Any, alt_rel_home_m: float = 0.0, active: bool = True
    ) -> Dict[str, Any]:
        """Simpan target drop baru (presisi degE7 via Decimal) & kirim parameter DRP_* ke FC."""
        lat_e7 = upload_mission.deg_str_to_e7(str(lat))
        lon_e7 = upload_mission.deg_str_to_e7(str(lon))
        if not (-900_000_000 <= lat_e7 <= 900_000_000):
            raise ValueError(f"Latitude di luar rentang valid: {lat}")
        if not (-1_800_000_000 <= lon_e7 <= 1_800_000_000):
            raise ValueError(f"Longitude di luar rentang valid: {lon}")

        lat_hi, lat_lo = split_e7(lat_e7)
        lon_hi, lon_lo = split_e7(lon_e7)

        with self.lock:
            self.target_data = {
                "lat_e7": lat_e7,
                "lon_e7": lon_e7,
                "lat_str": format_e7(lat_e7),
                "lon_str": format_e7(lon_e7),
                "alt_rel_home_m": float(alt_rel_home_m),
                "active": bool(active),
            }
            for pname, pval in (
                ("DRP_TGT_WP", 0.0),
                ("DRP_LAT_HI", float(lat_hi)),
                ("DRP_LAT_LO", float(lat_lo)),
                ("DRP_LON_HI", float(lon_hi)),
                ("DRP_LON_LO", float(lon_lo)),
                ("DRP_TGT_ALT", float(alt_rel_home_m)),
                ("DRP_TGT_ACT", 1.0 if active else 0.0),
            ):
                self._pending_params[pname] = {
                    "value": pval,
                    "attempts": 0,
                    "last_sent": 0.0,
                    "fire_once": False,
                }
            self._metadata_dirty = True
            return dict(self.target_data)

    def request_reset_drop(self) -> None:
        """Kirim perintah reset servo drop (DRP_RESET=1) ke skrip Lua."""
        with self.lock:
            self._pending_params["DRP_RESET"] = {
                "value": 1.0,
                "attempts": 0,
                "last_sent": 0.0,
                "fire_once": True,
            }

    def request_mission_sync(self) -> None:
        """Memicu sinkronisasi ulang daftar waypoint langsung dari FC."""
        with self.lock:
            self._sync_mission_requested = True

    def consume_metadata_dirty(self) -> bool:
        with self.lock:
            dirty = self._metadata_dirty
            self._metadata_dirty = False
            return dirty

    def _mavlink_loop(self) -> None:
        conn = mavutil.mavlink_connection(self.mavlink_addr, source_system=253)
        text_asm = StatusTextAssembler()
        writer: Optional[TlogWriter] = None
        if self.record_live:
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            tlog_out = TLOG_DIR / f"live_{stamp}.tlog"
            writer = TlogWriter(tlog_out)
            self.recording_file = tlog_out.name

        veh_sysid = 0
        veh_compid = 0
        last_gcs_hb = 0.0
        # Rate ladder aman terhadap limit ArduPlane 0.8 * SCHED_LOOP_RATE (50 Hz -> max 40 Hz)
        stream_ladder: Dict[int, List[int]] = {
            33: [33333, 50000, 100000],   # GLOBAL_POSITION_INT: 30 -> 20 -> 10 Hz
            30: [33333, 50000, 100000],   # ATTITUDE: 30 -> 20 -> 10 Hz
            74: [50000, 100000],          # VFR_HUD: 20 -> 10 Hz
            36: [50000, 100000],          # SERVO_OUTPUT_RAW: 20 -> 10 Hz
            168: [200000, 500000],        # WIND: 5 -> 2 Hz
            1: [500000, 1000000],         # SYS_STATUS: 2 -> 1 Hz
            147: [1000000],               # BATTERY_STATUS: 1 Hz
            24: [500000, 1000000],        # GPS_RAW_INT: 2 -> 1 Hz
            62: [500000, 1000000],        # NAV_CONTROLLER_OUTPUT: 2 -> 1 Hz
            65: [1000000],                # RC_CHANNELS: 1 Hz
        }
        stream_queue: List[int] = list(stream_ladder.keys())
        stream_idx: Dict[int, int] = {mid: 0 for mid in stream_ladder}
        stream_accepted: Set[int] = set()
        inflight_msg_id: Optional[int] = None
        inflight_sent_t = 0.0
        reconfirm_sent = False
        first_hb_t = 0.0

        # State machine sinkronisasi misi FC (non-blocking)
        sync_state = "idle"
        sync_last_action = 0.0
        last_mission_poll = 0.0
        sync_expected_count = 0
        sync_items: List[Dict[str, Any]] = []
        mission_type = mavutil.mavlink.MAV_MISSION_TYPE_MISSION

        try:
            while not self._stop_event.is_set():
                msg = conn.recv_match(blocking=True, timeout=0.05)
                now = time.time()

                # Kirim heartbeat GCS 1 Hz agar FC menganggap channel 14551 aktif (untuk NAMED_VALUE_FLOAT)
                if veh_sysid and (now - last_gcs_hb) >= 1.0:
                    conn.mav.heartbeat_send(
                        mavutil.mavlink.MAV_TYPE_GCS,
                        mavutil.mavlink.MAV_AUTOPILOT_INVALID,
                        0,
                        0,
                        0,
                    )
                    last_gcs_hb = now

                # Kirim permintaan interval pesan satu per satu dan tanggapi COMMAND_ACK (511)
                if veh_sysid:
                    if inflight_msg_id is not None and (now - inflight_sent_t) >= 0.4:
                        inflight_msg_id = None
                    if not reconfirm_sent and first_hb_t > 0.0 and (now - first_hb_t) >= 3.0 and inflight_msg_id is None and not stream_queue:
                        reconfirm_sent = True
                        for mid in stream_ladder:
                            if mid not in stream_accepted:
                                stream_queue.append(mid)
                    if inflight_msg_id is None and stream_queue:
                        mid = stream_queue.pop(0)
                        idx = stream_idx.get(mid, 0)
                        ladder = stream_ladder[mid]
                        if idx < len(ladder):
                            conn.mav.command_long_send(
                                veh_sysid,
                                veh_compid,
                                mavutil.mavlink.MAV_CMD_SET_MESSAGE_INTERVAL,
                                0,
                                float(mid),
                                float(ladder[idx]),
                                0.0,
                                0.0,
                                0.0,
                                0.0,
                                0.0,
                            )
                            inflight_msg_id = mid
                            inflight_sent_t = now

                # Proses antrean PARAM_SET (DRP_LAT_HI/LO, DRP_LON_HI/LO, DRP_RESET, dll.)
                if veh_sysid:
                    with self.lock:
                        to_delete = []
                        for pname, info in self._pending_params.items():
                            if (now - info["last_sent"]) >= 0.35:
                                if info["attempts"] >= 20:
                                    to_delete.append(pname)
                                    continue
                                conn.mav.param_set_send(
                                    veh_sysid,
                                    veh_compid,
                                    pname.encode("ascii"),
                                    float(info["value"]),
                                    mavutil.mavlink.MAV_PARAM_TYPE_REAL32,
                                )
                                info["attempts"] += 1
                                info["last_sent"] = now
                                if info["fire_once"] and info["attempts"] >= 2:
                                    to_delete.append(pname)
                        for pname in to_delete:
                            del self._pending_params[pname]

                # Timeout proteksi sync misi
                if sync_state != "idle" and (now - sync_last_action) > 2.5:
                    sync_state = "idle"

                # Polling berkala atau permintaan sinkronisasi misi langsung
                if veh_sysid and sync_state == "idle":
                    with self.lock:
                        forced = self._sync_mission_requested
                        self._sync_mission_requested = False
                    if forced or (now - last_mission_poll) >= 3.0:
                        conn.mav.mission_request_list_send(veh_sysid, veh_compid, mission_type)
                        sync_state = "wait_count"
                        sync_last_action = now
                        last_mission_poll = now

                if msg is None:
                    continue
                mtype = msg.get_type()
                if mtype == "BAD_DATA":
                    continue

                if writer is not None:
                    raw = msg.get_msgbuf()
                    if raw:
                        writer.write(raw, now)

                if mtype == "HEARTBEAT" and int(msg.type) != mavutil.mavlink.MAV_TYPE_GCS:
                    new_sys = int(msg.get_srcSystem())
                    new_comp = int(msg.get_srcComponent())
                    if new_sys != veh_sysid:
                        veh_sysid = new_sys
                        veh_compid = new_comp
                        first_hb_t = now
                        stream_queue = list(stream_ladder.keys())
                        stream_idx = {mid: 0 for mid in stream_ladder}
                        stream_accepted.clear()
                        inflight_msg_id = None
                        reconfirm_sent = False
                elif mtype == "COMMAND_ACK" and int(msg.command) == int(mavutil.mavlink.MAV_CMD_SET_MESSAGE_INTERVAL):
                    if inflight_msg_id is not None:
                        if int(msg.result) == int(mavutil.mavlink.MAV_RESULT_ACCEPTED):
                            stream_accepted.add(inflight_msg_id)
                        else:
                            next_i = stream_idx.get(inflight_msg_id, 0) + 1
                            if next_i < len(stream_ladder[inflight_msg_id]):
                                stream_idx[inflight_msg_id] = next_i
                                stream_queue.append(inflight_msg_id)
                        inflight_msg_id = None
                elif mtype == "HOME_POSITION":
                    lat_i = int(msg.latitude)
                    lon_i = int(msg.longitude)
                    alt_m = float(msg.altitude) / 1000.0
                    home_obj = {
                        "seq": 0,
                        "frame": 0,
                        "command": 16,
                        "lat_e7": lat_i,
                        "lon_e7": lon_i,
                        "alt_m": alt_m,
                    }
                    with self.lock:
                        cur_h = self.mission_data.get("home") or {}
                        cur_wps = self.mission_data.get("waypoints") or []
                        moved = (
                            abs(int(cur_h.get("lat_e7", 0)) - lat_i) > 50
                            or abs(int(cur_h.get("lon_e7", 0)) - lon_i) > 50
                            or abs(float(cur_h.get("alt_m", 0.0)) - alt_m) > 0.5
                        )
                        if not cur_wps and (not cur_h or moved):
                            self.mission_data["home"] = home_obj
                            self._metadata_dirty = True
                elif mtype == "PARAM_VALUE":
                    pid = msg.param_id.rstrip("\x00")
                    with self.lock:
                        info = self._pending_params.get(pid)
                        if info is not None:
                            if info["fire_once"] or abs(float(msg.param_value) - info["value"]) < 0.01:
                                del self._pending_params[pid]
                elif mtype == "MISSION_COUNT" and sync_state == "wait_count":
                    if int(getattr(msg, "mission_type", 0)) == mission_type:
                        sync_expected_count = int(msg.count)
                        sync_items = []
                        if sync_expected_count == 0:
                            with self.lock:
                                if self.mission_data.get("waypoints"):
                                    self.mission_data["waypoints"] = []
                                    self._metadata_dirty = True
                            sync_state = "idle"
                        else:
                            conn.mav.mission_request_int_send(
                                veh_sysid, veh_compid, 0, mission_type
                            )
                            sync_state = "wait_item"
                            sync_last_action = now
                elif mtype == "MISSION_ITEM_INT" and sync_state == "wait_item":
                    seq = int(msg.seq)
                    if seq == len(sync_items):
                        sync_items.append(
                            {
                                "seq": seq,
                                "frame": int(msg.frame),
                                "command": int(msg.command),
                                "lat_e7": int(msg.x),
                                "lon_e7": int(msg.y),
                                "alt_m": float(msg.z),
                            }
                        )
                        if len(sync_items) >= sync_expected_count:
                            with self.lock:
                                changed = self.mission_data.get("waypoints") != sync_items
                                if changed:
                                    self.mission_data["waypoints"] = list(sync_items)
                                    if sync_items[0]["lat_e7"] != 0 or sync_items[0]["lon_e7"] != 0:
                                        self.mission_data["home"] = dict(sync_items[0])
                                    self._metadata_dirty = True
                            sync_state = "idle"
                        else:
                            conn.mav.mission_request_int_send(
                                veh_sysid, veh_compid, len(sync_items), mission_type
                            )
                            sync_last_action = now

                with self.lock:
                    if self.live_t0 is None:
                        self.live_t0 = now
                    self.live_state["t_rel_s"] = round(now - self.live_t0, 3)
                    self.live_packets += 1
                    self.live_seq += 1
                    txt = apply_mavlink_message(self.live_state, msg, text_asm)
                    if txt is not None:
                        self.live_texts.append(txt)
                        if "Mission" in txt or "WP" in txt:
                            self._sync_mission_requested = True
        finally:
            if writer is not None:
                writer.close()
            conn.close()

    def metadata_payload(self) -> Dict[str, Any]:
        with self.lock:
            mission_copy = {
                "home": dict(self.mission_data["home"]) if self.mission_data.get("home") else None,
                "waypoints": list(self.mission_data.get("waypoints", [])),
            }
            target_copy = dict(self.target_data)
        return {
            "type": "metadata",
            "mode": self.mode,
            "mission": mission_copy,
            "target": target_copy,
            "tlogs": list_tlogs(),
            "current_tlog": self.timeline.path.name if self.timeline else None,
            "tlog_home": self.timeline.home if self.timeline else None,
            "duration_s": self.timeline.duration_s if self.timeline else 0.0,
            "release_times_s": self.timeline.release_times_s if self.timeline else [],
            "release_events": self.timeline.release_events if self.timeline else [],
            "playing": self.replay_playing,
            "speed": self.replay_speed,
            "recording_file": self.recording_file,
        }

    def next_broadcast_payload(self, dt_wall_s: float) -> Optional[Dict[str, Any]]:
        if self.mode == "live":
            with self.lock:
                if self.live_state["lat_e7"] == 0 and not self.live_texts:
                    return None
                if self.live_seq == self._last_sent_live_seq and not self.live_texts:
                    return None
                self._last_sent_live_seq = self.live_seq
                frame = dict(self.live_state)
                frame["drop"] = dict(self.live_state["drop"])
                frame["status_texts"] = list(self.live_texts)
                self.live_texts.clear()
            return {"type": "telemetry", "mode": "live", "frame": frame}

        if self.timeline is None or not self.timeline.frames:
            return None

        if self.replay_playing:
            self.replay_time_s = min(
                self.timeline.duration_s,
                self.replay_time_s + dt_wall_s * self.replay_speed,
            )
            if self.replay_time_s >= self.timeline.duration_s:
                self.replay_playing = False
        elif dt_wall_s > 0.0 and abs(self.replay_time_s - self._last_sent_replay_t) < 1e-6:
            return None

        self._last_sent_replay_t = self.replay_time_s

        idx = bisect_right(self.timeline_times, self.replay_time_s) - 1
        idx = max(0, min(idx, len(self.timeline.frames) - 1))
        f0 = self.timeline.frames[idx]
        frame = dict(f0)
        frame["drop"] = dict(f0.get("drop", {}))

        if idx < len(self.timeline.frames) - 1:
            f1 = self.timeline.frames[idx + 1]
            dt_span = f1["t_rel_s"] - f0["t_rel_s"]
            if dt_span > 1e-6:
                alpha = max(0.0, min(1.0, (self.replay_time_s - f0["t_rel_s"]) / dt_span))
                if f0["lat_e7"] != 0 and f1["lat_e7"] != 0:
                    frame["lat_e7"] = int(round(f0["lat_e7"] + alpha * (f1["lat_e7"] - f0["lat_e7"])))
                    frame["lon_e7"] = int(round(f0["lon_e7"] + alpha * (f1["lon_e7"] - f0["lon_e7"])))
                for key in (
                    "alt_msl_m",
                    "alt_agl_m",
                    "vn",
                    "ve",
                    "vd",
                    "airspeed",
                    "groundspeed",
                    "roll",
                    "pitch",
                ):
                    v0 = float(f0.get(key, 0.0))
                    v1 = float(f1.get(key, 0.0))
                    frame[key] = v0 + alpha * (v1 - v0)

                # Shortest-arc angular interpolation for yaw (rad) and heading (deg)
                dyaw = math.atan2(
                    math.sin(float(f1.get("yaw", 0.0)) - float(f0.get("yaw", 0.0))),
                    math.cos(float(f1.get("yaw", 0.0)) - float(f0.get("yaw", 0.0))),
                )
                frame["yaw"] = float(f0.get("yaw", 0.0)) + alpha * dyaw

                hdg0 = float(f0.get("heading_deg", 0.0))
                hdg1 = float(f1.get("heading_deg", 0.0))
                dhdg = ((hdg1 - hdg0 + 540.0) % 360.0) - 180.0
                frame["heading_deg"] = (hdg0 + alpha * dhdg) % 360.0

        frame["t_rel_s"] = round(self.replay_time_s, 3)

        texts: List[str] = []
        if idx > self.last_replay_sent_idx and self.last_replay_sent_idx >= 0:
            for j in range(self.last_replay_sent_idx + 1, idx + 1):
                texts.extend(self.timeline.frames[j].get("status_texts", []))
        elif self.last_replay_sent_idx < 0:
            texts.extend(f0.get("status_texts", []))
        self.last_replay_sent_idx = idx
        frame["status_texts"] = texts

        return {
            "type": "telemetry",
            "mode": "replay",
            "playing": self.replay_playing,
            "speed": self.replay_speed,
            "replay_time_s": round(self.replay_time_s, 3),
            "duration_s": self.timeline.duration_s,
            "frame": frame,
        }

    async def handle_command(self, cmd: Dict[str, Any]) -> None:
        action = cmd.get("action")
        if action == "set_mode":
            target_mode = cmd.get("mode", "replay")
            if target_mode == "live":
                self.mode = "live"
                self._last_sent_live_seq = -1
                with self.lock:
                    self.mission_data = {"home": dict(DEFAULT_HOME), "waypoints": []}
                self._start_live_reader()
            else:
                self._stop_live_reader()
                self.mode = "replay"
                self.mission_data = load_mission_json(self.mission_path)
                tlog_name = cmd.get("tlog")
                tlog_path = (TLOG_DIR / tlog_name) if tlog_name else None
                self._load_replay(tlog_path)
            await self.broadcast(self.metadata_payload())
        elif action == "select_tlog" and cmd.get("tlog"):
            self._stop_live_reader()
            self.mode = "replay"
            self.mission_data = load_mission_json(self.mission_path)
            self._load_replay(TLOG_DIR / str(cmd["tlog"]))
            await self.broadcast(self.metadata_payload())
        elif action == "set_target":
            self.set_target(
                lat=cmd["lat"],
                lon=cmd["lon"],
                alt_rel_home_m=float(cmd.get("alt_rel_home_m", 0.0)),
                active=bool(cmd.get("active", True)),
            )
            self.consume_metadata_dirty()
            await self.broadcast(self.metadata_payload())
        elif action == "reset_drop":
            self.request_reset_drop()
        elif action == "sync_mission":
            self.request_mission_sync()
        elif action == "play":
            if self.timeline and self.replay_time_s >= self.timeline.duration_s:
                self.replay_time_s = 0.0
                self.last_replay_sent_idx = -1
            self.replay_playing = True
            await self.broadcast(self.metadata_payload())
        elif action == "pause":
            self.replay_playing = False
            await self.broadcast(self.metadata_payload())
        elif action == "seek":
            if self.timeline:
                t = float(cmd.get("time_s", 0.0))
                self.replay_time_s = max(0.0, min(self.timeline.duration_s, t))
                self.last_replay_sent_idx = -1
                payload = self.next_broadcast_payload(0.0)
                if payload:
                    await self.broadcast(payload)
        elif action == "set_speed":
            spd = float(cmd.get("speed", 1.0))
            self.replay_speed = max(0.1, min(16.0, spd))
            await self.broadcast(self.metadata_payload())

    async def broadcast(self, payload: Dict[str, Any]) -> None:
        if not self.clients:
            return
        msg_str = json.dumps(payload)
        dead: List[web.WebSocketResponse] = []
        for ws in list(self.clients):
            try:
                await ws.send_str(msg_str)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    def shutdown(self) -> None:
        self._stop_live_reader()


@web.middleware
async def cors_middleware(request: web.Request, handler: Any) -> web.StreamResponse:
    if request.method == "OPTIONS":
        resp: web.StreamResponse = web.Response(status=204)
    else:
        resp = await handler(request)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Filename"
    return resp


RUNTIME_KEY = web.AppKey("runtime", BridgeRuntime)
BROADCASTER_KEY = web.AppKey("broadcaster", asyncio.Task)
TLOG_CACHE_KEY = web.AppKey("tlog_cache", dict)


def _timeline_sample_hz(size_bytes: int) -> float:
    if size_bytes > 25 * 1024 * 1024:
        return 8.0
    if size_bytes > 10 * 1024 * 1024:
        return 10.0
    if size_bytes > 2 * 1024 * 1024:
        return 15.0
    return 20.0


def _timeline_json(tl: TlogTimeline, display_name: Optional[str] = None) -> Dict[str, Any]:
    return {
        "ok": True,
        "log_format": tl.log_format,
        "current_tlog": display_name or tl.path.name,
        "duration_s": tl.duration_s,
        "home": tl.home,
        "waypoints": tl.waypoints,
        "release_times_s": tl.release_times_s,
        "release_events": tl.release_events,
        "frames": tl.frames,
    }


def build_app(runtime: BridgeRuntime) -> web.Application:
    app = web.Application(
        middlewares=[cors_middleware],
        client_max_size=128 * 1024 * 1024,
    )
    app[RUNTIME_KEY] = runtime
    app[TLOG_CACHE_KEY] = {}

    async def handle_ws(request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        runtime.clients.add(ws)
        await ws.send_str(json.dumps(runtime.metadata_payload()))
        if runtime.mode == "replay":
            snap = runtime.next_broadcast_payload(0.0)
            if snap:
                await ws.send_str(json.dumps(snap))

        try:
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    try:
                        data = json.loads(msg.data)
                        await runtime.handle_command(data)
                    except Exception as exc:
                        await ws.send_str(json.dumps({"type": "error", "message": str(exc)}))
        finally:
            runtime.clients.discard(ws)
        return ws

    async def handle_status(request: web.Request) -> web.Response:
        with runtime.lock:
            wp_count = len(runtime.mission_data.get("waypoints", []))
            tgt = dict(runtime.target_data)
        return web.json_response(
            {
                "ok": True,
                "mode": runtime.mode,
                "clients": len(runtime.clients),
                "live_packets": runtime.live_packets,
                "waypoints_count": wp_count,
                "target": tgt,
                "current_tlog": runtime.timeline.path.name if runtime.timeline else None,
                "duration_s": runtime.timeline.duration_s if runtime.timeline else 0.0,
            }
        )

    async def handle_tlogs(request: web.Request) -> web.Response:
        return web.json_response({"tlogs": list_tlogs()})

    async def handle_mission(request: web.Request) -> web.Response:
        with runtime.lock:
            return web.json_response(dict(runtime.mission_data))

    async def handle_set_target(request: web.Request) -> web.Response:
        try:
            body = await request.json()
            tgt = runtime.set_target(
                lat=body["lat"],
                lon=body["lon"],
                alt_rel_home_m=float(body.get("alt_rel_home_m", 0.0)),
                active=bool(body.get("active", True)),
            )
            runtime.consume_metadata_dirty()
            await runtime.broadcast(runtime.metadata_payload())
            return web.json_response({"ok": True, "target": tgt})
        except Exception as exc:
            return web.json_response({"ok": False, "error": str(exc)}, status=400)

    async def handle_reset_drop(request: web.Request) -> web.Response:
        runtime.request_reset_drop()
        return web.json_response({"ok": True})

    async def handle_sync_mission(request: web.Request) -> web.Response:
        runtime.request_mission_sync()
        return web.json_response({"ok": True})

    async def handle_replay_timeline(request: web.Request) -> web.Response:
        file_name = request.query.get("file", "").strip()
        if not file_name:
            tl = runtime.timeline
            if tl is None:
                return web.json_response(
                    {
                        "ok": True,
                        "current_tlog": None,
                        "duration_s": 0.0,
                        "home": None,
                        "release_times_s": [],
                        "release_events": [],
                        "frames": [],
                    }
                )
            return web.json_response(_timeline_json(tl))

        if (
            Path(file_name).name != file_name
            or ".." in file_name
            or "/" in file_name
            or "\\" in file_name
            or not file_name.lower().endswith(".tlog")
        ):
            return web.json_response({"ok": False, "error": "Nama file .tlog tidak valid."}, status=400)

        target_path = (TLOG_DIR / file_name).resolve()
        try:
            target_path.relative_to(TLOG_DIR.resolve())
        except ValueError:
            return web.json_response({"ok": False, "error": "Akses file ditolak."}, status=400)

        if not target_path.exists() or not target_path.is_file():
            return web.json_response({"ok": False, "error": f"File tidak ditemukan: {file_name}"}, status=404)

        stat = target_path.stat()
        if stat.st_size == 0:
            return web.json_response({"ok": False, "error": "File .tlog kosong."}, status=400)

        cache: Dict[Tuple[str, int, int], TlogTimeline] = app[TLOG_CACHE_KEY]
        cache_key = (file_name, stat.st_mtime_ns, stat.st_size)
        tl = cache.get(cache_key)
        if tl is None:
            sample_hz = _timeline_sample_hz(stat.st_size)
            try:
                tl = await asyncio.to_thread(load_tlog_timeline, target_path, sample_hz)
            except Exception as exc:
                return web.json_response({"ok": False, "error": f"Gagal memparsing .tlog: {exc}"}, status=400)
            cache[cache_key] = tl
            while len(cache) > 3:
                oldest = next(iter(cache))
                del cache[oldest]

        return web.json_response(_timeline_json(tl, display_name=file_name))

    async def handle_upload_tlog(request: web.Request) -> web.Response:
        filename = "upload.tlog"
        data = b""
        content_type = request.content_type or ""
        if content_type.startswith("multipart/"):
            reader = await request.multipart()
            found = False
            while True:
                part = await reader.next()
                if part is None:
                    break
                if part.name == "file":
                    filename = Path(part.filename or "upload.tlog").name
                    data = await part.read(decode=False)
                    found = True
                    break
            if not found:
                return web.json_response({"ok": False, "error": "Field 'file' tidak ditemukan."}, status=400)
        else:
            raw_name = request.headers.get("X-Filename", "upload.tlog")
            filename = Path(raw_name).name or "upload.tlog"
            data = await request.read()

        lower_name = filename.lower()
        if not (lower_name.endswith(".tlog") or lower_name.endswith(".bin")):
            return web.json_response(
                {"ok": False, "error": "Hanya file berekstensi .tlog atau .bin yang didukung."},
                status=400,
            )
        if not data:
            return web.json_response({"ok": False, "error": "File log kosong."}, status=400)

        suffix = ".bin" if lower_name.endswith(".bin") else ".tlog"
        tmp_path: Optional[Path] = None
        try:
            with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tf:
                tf.write(data)
                tmp_path = Path(tf.name)
            sample_hz = _timeline_sample_hz(len(data))
            tl = await asyncio.to_thread(load_log_timeline, tmp_path, sample_hz)
            return web.json_response(_timeline_json(tl, display_name=filename))
        except Exception as exc:
            return web.json_response(
                {"ok": False, "error": f"Gagal memparsing upload {suffix}: {exc}"},
                status=400,
            )
        finally:
            if tmp_path is not None:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass

    async def broadcaster_task(app_ref: web.Application) -> None:
        last_t = time.monotonic()
        try:
            while True:
                await asyncio.sleep(0.02)  # 50 Hz
                now = time.monotonic()
                dt = now - last_t
                last_t = now
                if runtime.consume_metadata_dirty():
                    await runtime.broadcast(runtime.metadata_payload())
                payload = runtime.next_broadcast_payload(dt)
                if payload is not None:
                    await runtime.broadcast(payload)
        except asyncio.CancelledError:
            pass

    async def on_startup(app_ref: web.Application) -> None:
        app_ref[BROADCASTER_KEY] = asyncio.create_task(broadcaster_task(app_ref))

    async def on_cleanup(app_ref: web.Application) -> None:
        task = app_ref.get(BROADCASTER_KEY)
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        runtime.shutdown()

    app.router.add_get("/ws", handle_ws)
    app.router.add_get("/api/status", handle_status)
    app.router.add_get("/api/tlogs", handle_tlogs)
    app.router.add_get("/api/mission", handle_mission)
    app.router.add_get("/api/replay_timeline", handle_replay_timeline)
    app.router.add_post("/api/upload_tlog", handle_upload_tlog)
    app.router.add_post("/api/upload_log", handle_upload_tlog)
    setup_tile_proxy(app)
    app.router.add_post("/api/target", handle_set_target)
    app.router.add_post("/api/reset_drop", handle_reset_drop)
    app.router.add_post("/api/sync_mission", handle_sync_mission)
    if ASSETS_DIR.exists():
        app.router.add_static("/assets", ASSETS_DIR)
    if VIEWER_DIST.exists():
        async def handle_index(_req: web.Request) -> web.FileResponse:
            return web.FileResponse(VIEWER_DIST / "index.html")
        app.router.add_get("/", handle_index)
        app.router.add_static("/", VIEWER_DIST)

    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app


def main() -> int:
    parser = argparse.ArgumentParser(description="Bridge MAVLink -> WebSocket KRTI LELA")
    parser.add_argument("--mode", choices=["live", "replay"], default="live")
    parser.add_argument("--mavlink", default="udpin:127.0.0.1:14551")
    parser.add_argument("--tlog", type=Path, default=None)
    parser.add_argument("--mission", type=Path, default=DEFAULT_MISSION)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-record", action="store_true")
    args = parser.parse_args()

    runtime = BridgeRuntime(
        mode=args.mode,
        mavlink_addr=args.mavlink,
        tlog_path=args.tlog,
        mission_path=args.mission,
        record_live=not args.no_record,
    )
    app = build_app(runtime)
    print(
        f"[BRIDGE] Mode={args.mode} | WS=ws://{args.host}:{args.port}/ws | "
        f"Assets=/assets -> {ASSETS_DIR}",
        flush=True,
    )
    web.run_app(app, host=args.host, port=args.port, print=None)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
