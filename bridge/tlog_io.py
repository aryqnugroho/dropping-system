"""Pembaca dan penulis file MAVLink telemetry log (.tlog) kompatibel Mission Planner."""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from pathlib import Path
import struct
from typing import Any, Dict, List, Optional

from pymavlink import mavutil


PLANE_MODE_NAMES = {
    0: "MANUAL",
    1: "CIRCLE",
    2: "STABILIZE",
    3: "TRAINING",
    4: "ACRO",
    5: "FBWA",
    6: "FBWB",
    7: "CRUISE",
    8: "AUTOTUNE",
    10: "AUTO",
    11: "RTL",
    12: "LOITER",
    15: "GUIDED",
    17: "QSTABILIZE",
    18: "QHOVER",
    19: "QLOITER",
    20: "QLAND",
    21: "QRTL",
}


def make_empty_state() -> Dict[str, Any]:
    """Membuat dictionary state telemetri terpadu untuk WebSocket viewer."""
    return {
        "t_rel_s": 0.0,
        "pos_boot_ms": 0,
        "att_boot_ms": 0,
        "lat_e7": 0,
        "lon_e7": 0,
        "alt_msl_m": 0.0,
        "alt_agl_m": 0.0,
        "vn": 0.0,
        "ve": 0.0,
        "vd": 0.0,
        "roll": 0.0,
        "pitch": 0.0,
        "yaw": 0.0,
        "airspeed": 0.0,
        "groundspeed": 0.0,
        "heading_deg": 0.0,
        "throttle": 0,
        "wind_n": 0.0,
        "wind_e": 0.0,
        "wind_from_deg": 0.0,
        "wind_speed": 0.0,
        "servo8_pwm": 1100,
        "servo1_pwm": None,
        "servo2_pwm": None,
        "servo3_pwm": None,
        "servo4_pwm": None,
        "battery_v": None,
        "battery_a": None,
        "battery_pct": -1,
        "battery_mah": None,
        "gps_fix": 0,
        "gps_sats": 0,
        "gps_hdop": None,
        "wp_dist_m": None,
        "nav_roll_deg": None,
        "nav_pitch_deg": None,
        "xtrack_error_m": None,
        "vibe_x": None,
        "vibe_y": None,
        "vibe_z": None,
        "vibe_clip": None,
        "tecs_sp_dem": None,
        "tecs_h_dem": None,
        "radio_rssi": None,
        "rc_rssi": None,
        "link_drop_pct": None,
        "mode_id": -1,
        "mode": "UNKNOWN",
        "armed": False,
        "wp_seq": 0,
        "drop": {},
        "status_texts": [],
    }


class StatusTextAssembler:
    """Menggabungkan potongan MAVLink2 STATUSTEXT (id > 0) menjadi satu baris utuh."""

    def __init__(self) -> None:
        self._buf: Dict[int, List[str]] = {}

    def feed(self, msg: Any) -> Optional[str]:
        raw_txt = msg.text.rstrip("\x00")
        msg_id = int(getattr(msg, "id", 0) or 0)
        if msg_id == 0:
            return raw_txt
        chunks = self._buf.setdefault(msg_id, [])
        chunks.append(raw_txt)
        # Chunk < 50 byte (atau mengandung \x00 di text asli) menandakan chunk terakhir
        if len(msg.text.encode("utf-8", errors="ignore")) < 50 or "\x00" in msg.text:
            full = "".join(chunks)
            del self._buf[msg_id]
            return full
        return None


def apply_mavlink_message(
    state: Dict[str, Any],
    msg: Any,
    text_assembler: Optional[StatusTextAssembler] = None,
) -> Optional[str]:
    """Terapkan satu pesan pymavlink ke state; kembalikan teks STATUSTEXT jika ada."""
    mtype = msg.get_type()
    if mtype == "HEARTBEAT":
        # Abaikan heartbeat dari GCS lain
        if int(msg.type) == mavutil.mavlink.MAV_TYPE_GCS:
            return None
        mode_id = int(msg.custom_mode)
        state["mode_id"] = mode_id
        state["mode"] = PLANE_MODE_NAMES.get(mode_id, f"MODE_{mode_id}")
        state["armed"] = bool(
            int(msg.base_mode) & mavutil.mavlink.MAV_MODE_FLAG_SAFETY_ARMED
        )
    elif mtype == "GLOBAL_POSITION_INT":
        state["pos_boot_ms"] = int(getattr(msg, "time_boot_ms", 0) or 0)
        state["lat_e7"] = int(msg.lat)
        state["lon_e7"] = int(msg.lon)
        state["alt_msl_m"] = float(msg.alt) / 1000.0
        state["alt_agl_m"] = float(msg.relative_alt) / 1000.0
        state["vn"] = float(msg.vx) / 100.0
        state["ve"] = float(msg.vy) / 100.0
        state["vd"] = float(msg.vz) / 100.0
        state["groundspeed"] = math.hypot(state["vn"], state["ve"])
    elif mtype == "ATTITUDE":
        state["att_boot_ms"] = int(getattr(msg, "time_boot_ms", 0) or 0)
        state["roll"] = float(msg.roll)
        state["pitch"] = float(msg.pitch)
        state["yaw"] = float(msg.yaw)
    elif mtype == "VFR_HUD":
        state["airspeed"] = float(msg.airspeed)
        state["groundspeed"] = float(msg.groundspeed)
        state["heading_deg"] = float(msg.heading)
        state["throttle"] = int(getattr(msg, "throttle", 0) or 0)
    elif mtype == "WIND":
        # WIND.direction adalah arah ASAL angin (true deg, bisa bernilai [-180..180])
        wdir = float(msg.direction)
        wspd = float(msg.speed)
        rad = math.radians(wdir)
        state["wind_from_deg"] = wdir % 360.0
        state["wind_speed"] = wspd
        state["wind_n"] = -wspd * math.cos(rad)
        state["wind_e"] = -wspd * math.sin(rad)
    elif mtype == "SERVO_OUTPUT_RAW":
        state["servo8_pwm"] = int(msg.servo8_raw)
        for ch in (1, 2, 3, 4):
            val = getattr(msg, f"servo{ch}_raw", None)
            if val is not None:
                ival = int(val)
                if 0 < ival < 65535:
                    state[f"servo{ch}_pwm"] = ival
    elif mtype == "SYS_STATUS":
        vb = int(getattr(msg, "voltage_battery", 65535))
        if 0 < vb < 65535:
            state["battery_v"] = round(vb / 1000.0, 2)
        cb = int(getattr(msg, "current_battery", -1))
        if cb >= 0:
            state["battery_a"] = round(cb / 100.0, 2)
        rem = int(getattr(msg, "battery_remaining", -1))
        if 0 <= rem <= 100:
            state["battery_pct"] = rem
        dr = int(getattr(msg, "drop_rate_comm", 0) or 0)
        state["link_drop_pct"] = round(max(0.0, min(100.0, dr / 100.0)), 1)
    elif mtype == "BATTERY_STATUS":
        consumed = int(getattr(msg, "current_consumed", -1))
        if consumed >= 0:
            state["battery_mah"] = consumed
        if state["battery_a"] is None:
            cb = int(getattr(msg, "current_battery", -1))
            if cb >= 0:
                state["battery_a"] = round(cb / 100.0, 2)
        if state["battery_pct"] < 0:
            rem = int(getattr(msg, "battery_remaining", -1))
            if 0 <= rem <= 100:
                state["battery_pct"] = rem
        if state["battery_v"] is None:
            volts = getattr(msg, "voltages", None) or []
            valid_cells = [int(v) for v in volts if 0 < int(v) < 65535]
            if valid_cells:
                state["battery_v"] = round(sum(valid_cells) / 1000.0, 2)
    elif mtype == "GPS_RAW_INT":
        state["gps_fix"] = int(getattr(msg, "fix_type", 0) or 0)
        sats = int(getattr(msg, "satellites_visible", 255))
        state["gps_sats"] = sats if 0 <= sats < 255 else 0
        eph = int(getattr(msg, "eph", 65535))
        if 0 < eph < 65535:
            state["gps_hdop"] = round(eph / 100.0, 2)
    elif mtype == "NAV_CONTROLLER_OUTPUT":
        state["wp_dist_m"] = float(getattr(msg, "wp_dist", 0.0) or 0.0)
        nav_roll = getattr(msg, "nav_roll", None)
        if nav_roll is not None:
            state["nav_roll_deg"] = round(float(nav_roll), 2)
        nav_pitch = getattr(msg, "nav_pitch", None)
        if nav_pitch is not None:
            state["nav_pitch_deg"] = round(float(nav_pitch), 2)
        xt = getattr(msg, "xtrack_error", None)
        if xt is not None:
            state["xtrack_error_m"] = round(float(xt), 2)
    elif mtype == "VIBRATION":
        vx = getattr(msg, "vibration_x", None)
        vy = getattr(msg, "vibration_y", None)
        vz = getattr(msg, "vibration_z", None)
        if vx is not None:
            state["vibe_x"] = round(float(vx), 2)
        if vy is not None:
            state["vibe_y"] = round(float(vy), 2)
        if vz is not None:
            state["vibe_z"] = round(float(vz), 2)
        c0 = int(getattr(msg, "clipping_0", 0) or 0)
        c1 = int(getattr(msg, "clipping_1", 0) or 0)
        c2 = int(getattr(msg, "clipping_2", 0) or 0)
        state["vibe_clip"] = c0 + c1 + c2
    elif mtype == "RADIO_STATUS":
        rssi = int(getattr(msg, "rssi", 255))
        if 0 <= rssi < 255:
            state["radio_rssi"] = rssi
    elif mtype == "RC_CHANNELS":
        rssi = int(getattr(msg, "rssi", 255))
        if 0 <= rssi < 255:
            state["rc_rssi"] = rssi
    elif mtype == "MISSION_CURRENT":
        state["wp_seq"] = int(msg.seq)
    elif mtype == "NAMED_VALUE_FLOAT":
        name = msg.name.rstrip("\x00")
        state["drop"][name] = float(msg.value)
    elif mtype == "STATUSTEXT":
        if text_assembler is not None:
            return text_assembler.feed(msg)
        return msg.text.rstrip("\x00")
    return None


class TlogWriter:
    """Penulis streaming paket MAVLink mentah ke format .tlog (8-byte big-endian usec + frame)."""

    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._fp = open(path, "wb")

    def write(self, raw_bytes: bytes, timestamp_s: float) -> None:
        if raw_bytes and not self._fp.closed:
            usec = int(timestamp_s * 1_000_000)
            self._fp.write(struct.pack(">Q", usec) + raw_bytes)

    def flush(self) -> None:
        if not self._fp.closed:
            self._fp.flush()

    def close(self) -> None:
        if not self._fp.closed:
            self._fp.close()


@dataclass
class TlogTimeline:
    path: Path
    duration_s: float
    frames: List[Dict[str, Any]]
    release_times_s: List[float] = field(default_factory=list)
    release_events: List[Dict[str, Any]] = field(default_factory=list)
    home: Optional[Dict[str, Any]] = None
    log_format: str = "tlog"
    waypoints: List[Dict[str, Any]] = field(default_factory=list)


def _snapshot(state: Dict[str, Any], t_rel_s: float, texts: List[str]) -> Dict[str, Any]:
    snap = dict(state)
    snap["t_rel_s"] = round(t_rel_s, 3)
    snap["drop"] = dict(state["drop"])
    snap["status_texts"] = list(texts)
    return snap


def load_tlog_timeline(path: Path, sample_hz: float = 30.0) -> TlogTimeline:
    """Parse file .tlog menjadi deretan frame state tersortir untuk REPLAY timeline."""
    if not path.exists():
        raise FileNotFoundError(f"File .tlog tidak ditemukan: {path}")

    conn = mavutil.mavlink_connection(str(path))
    state = make_empty_state()
    text_asm = StatusTextAssembler()
    frames: List[Dict[str, Any]] = []
    release_times_s: List[float] = []
    release_events: List[Dict[str, Any]] = []
    pending_texts: List[str] = []

    t0: Optional[float] = None
    last_emit_t: float = -1.0
    sample_dt = 1.0 / sample_hz
    prev_servo8: Optional[int] = None
    prev_drp_stat = 0.0
    seen_drp_stat = False
    tlog_home: Optional[Dict[str, Any]] = None
    first_pos_home: Optional[Dict[str, Any]] = None

    try:
        while True:
            msg = conn.recv_match(blocking=False)
            if msg is None:
                break
            mtype = msg.get_type()
            if mtype == "BAD_DATA":
                continue

            if mtype == "HOME_POSITION" and int(getattr(msg, "latitude", 0)) != 0:
                tlog_home = {
                    "seq": 0,
                    "frame": 0,
                    "command": 16,
                    "lat_e7": int(msg.latitude),
                    "lon_e7": int(msg.longitude),
                    "alt_m": float(msg.altitude) / 1000.0,
                }

            ts = float(getattr(msg, "_timestamp", 0.0) or 0.0)
            if t0 is None:
                t0 = ts
            t_rel = max(0.0, ts - t0)

            txt = apply_mavlink_message(state, msg, text_asm)
            if txt is not None:
                pending_texts.append(txt)

            if first_pos_home is None and state["lat_e7"] != 0:
                first_pos_home = {
                    "seq": 0,
                    "frame": 0,
                    "command": 16,
                    "lat_e7": int(state["lat_e7"]),
                    "lon_e7": int(state["lon_e7"]),
                    "alt_m": float(state["alt_msl_m"]),
                }

            crossed_release = False
            if "DRP_STAT" in state["drop"]:
                seen_drp_stat = True
                cur_stat = float(state["drop"]["DRP_STAT"])
                crossed_release = prev_drp_stat < 3.0 <= cur_stat
                prev_drp_stat = cur_stat
            elif not seen_drp_stat and mtype == "SERVO_OUTPUT_RAW":
                cur_s8 = int(state["servo8_pwm"])
                crossed_release = (
                    prev_servo8 is not None
                    and abs(cur_s8 - prev_servo8) >= 300
                    and bool(state["armed"])
                    and float(state["alt_agl_m"]) > 30.0
                )

            if mtype == "SERVO_OUTPUT_RAW":
                prev_servo8 = int(state["servo8_pwm"])

            if crossed_release:
                release_times_s.append(round(t_rel, 3))

            if state["lat_e7"] != 0 and (
                crossed_release
                or txt is not None
                or last_emit_t < 0.0
                or (t_rel - last_emit_t) >= sample_dt
            ):
                snap = _snapshot(state, t_rel, pending_texts)
                frames.append(snap)
                if crossed_release:
                    release_events.append(snap)
                pending_texts.clear()
                last_emit_t = t_rel
    finally:
        conn.close()

    if not frames and state["lat_e7"] != 0:
        frames.append(_snapshot(state, 0.0, pending_texts))

    duration = frames[-1]["t_rel_s"] if frames else 0.0
    return TlogTimeline(
        path=path,
        duration_s=duration,
        frames=frames,
        release_times_s=release_times_s,
        release_events=release_events,
        home=tlog_home or first_pos_home,
    )
