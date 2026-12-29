"""Pembaca file log DataFlash ArduPilot (.bin) menjadi TlogTimeline terpadu."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any, Dict, List, Optional

from pymavlink import DFReader

from bridge.tlog_io import (
    PLANE_MODE_NAMES,
    TlogTimeline,
    _snapshot,
    load_tlog_timeline,
    make_empty_state,
)

BIN_MSG_TYPES = [
    "MODE",
    "POS",
    "GPS",
    "ATT",
    "ARSP",
    "CTUN",
    "NTUN",
    "TECS",
    "RCOU",
    "RSSI",
    "BAT",
    "VIBE",
    "MSG",
    "EV",
    "STAT",
    "ORGN",
    "CMD",
    "XKF1",
    "XKF2",
    "NKF1",
    "NKF2",
    "WIND",
]


def _to_e7(val: float) -> int:
    """Konversi koordinat derajat atau degE7 ke integer degE7."""
    if abs(val) > 180.0:
        return int(round(val))
    return int(round(val * 1e7))


def _is_primary(msg: Any, field_names: tuple[str, ...]) -> bool:
    """Cek apakah instance sensor adalah unit primer (0) jika field instance tersedia."""
    for name in field_names:
        val = getattr(msg, name, None)
        if val is not None:
            return int(val) == 0
    return True


def _finite_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    f = float(val)
    return f if math.isfinite(f) else None


def load_bin_timeline(path: Path, sample_hz: float = 20.0) -> TlogTimeline:
    """Parse file ArduPlane DataFlash (.bin) menjadi TlogTimeline seragam dengan .tlog."""
    if not path.exists():
        raise FileNotFoundError(f"File .bin tidak ditemukan: {path}")
    if path.stat().st_size == 0:
        raise ValueError("File .bin kosong.")

    df = DFReader.DFReader_binary(str(path))
    state = make_empty_state()
    frames: List[Dict[str, Any]] = []
    release_times_s: List[float] = []
    release_events: List[Dict[str, Any]] = []
    pending_texts: List[str] = []
    waypoints_by_seq: Dict[int, Dict[str, Any]] = {}

    t0_us: Optional[int] = None
    last_emit_t = -1.0
    sample_dt = 1.0 / max(1.0, float(sample_hz))

    bin_home: Optional[Dict[str, Any]] = None
    first_pos_home: Optional[Dict[str, Any]] = None
    seen_pos = False
    seen_arsp = False
    seen_xkf2 = False
    seen_att_des = False
    prev_servo8: Optional[int] = None
    last_release_t = -999.0

    try:
        while True:
            msg = df.recv_match(type=BIN_MSG_TYPES)
            if msg is None:
                break
            mtype = msg.get_type()

            time_us_raw = getattr(msg, "TimeUS", None)
            if time_us_raw is not None:
                time_us = int(time_us_raw)
                if time_us > 0 and t0_us is None:
                    t0_us = time_us
                t_rel = max(0.0, (time_us - t0_us) * 1e-6) if t0_us is not None else max(0.0, last_emit_t)
            else:
                t_rel = max(0.0, last_emit_t)

            crossed_release = False
            msg_text: Optional[str] = None

            if mtype == "MODE":
                raw_mode = getattr(msg, "ModeNum", getattr(msg, "Mode", -1))
                try:
                    mode_id = int(raw_mode)
                    state["mode_id"] = mode_id
                    state["mode"] = PLANE_MODE_NAMES.get(mode_id, f"MODE_{mode_id}")
                except (TypeError, ValueError):
                    state["mode"] = str(raw_mode)
            elif mtype == "EV":
                ev_id = getattr(msg, "Id", None)
                if ev_id is not None:
                    ival = int(ev_id)
                    if ival == 10:
                        state["armed"] = True
                    elif ival == 11:
                        state["armed"] = False
            elif mtype == "STAT":
                armed_val = getattr(msg, "Armed", None)
                if armed_val is not None:
                    state["armed"] = bool(int(armed_val))
            elif mtype == "ORGN":
                lat = _finite_float(getattr(msg, "Lat", None))
                lon = _finite_float(getattr(msg, "Lng", None))
                alt = _finite_float(getattr(msg, "Alt", 0.0)) or 0.0
                if lat is not None and lon is not None and (lat != 0.0 or lon != 0.0):
                    bin_home = {
                        "seq": 0,
                        "frame": 0,
                        "command": 16,
                        "lat_e7": _to_e7(lat),
                        "lon_e7": _to_e7(lon),
                        "alt_m": round(alt, 2),
                    }
            elif mtype == "CMD":
                cnum = getattr(msg, "CNum", None)
                cid = getattr(msg, "CId", None)
                lat = _finite_float(getattr(msg, "Lat", None))
                lon = _finite_float(getattr(msg, "Lng", None))
                alt = _finite_float(getattr(msg, "Alt", 0.0)) or 0.0
                if cnum is not None and cid is not None and lat is not None and lon is not None:
                    lat_e7 = _to_e7(lat)
                    lon_e7 = _to_e7(lon)
                    if lat_e7 != 0 or lon_e7 != 0:
                        seq = int(cnum)
                        waypoints_by_seq[seq] = {
                            "seq": seq,
                            "frame": int(getattr(msg, "Frame", 3) or 3),
                            "command": int(cid),
                            "lat_e7": lat_e7,
                            "lon_e7": lon_e7,
                            "alt_m": round(alt, 2),
                        }
            elif mtype == "POS":
                lat = _finite_float(getattr(msg, "Lat", None))
                lon = _finite_float(getattr(msg, "Lng", None))
                if lat is not None and lon is not None and (lat != 0.0 or lon != 0.0):
                    seen_pos = True
                    state["lat_e7"] = _to_e7(lat)
                    state["lon_e7"] = _to_e7(lon)
                    alt_msl = _finite_float(getattr(msg, "Alt", None))
                    if alt_msl is not None:
                        state["alt_msl_m"] = alt_msl
                    rel_home = _finite_float(getattr(msg, "RelHomeAlt", None))
                    rel_orgn = _finite_float(getattr(msg, "RelOriginAlt", None))
                    if rel_home is not None:
                        state["alt_agl_m"] = rel_home
                    elif rel_orgn is not None:
                        state["alt_agl_m"] = rel_orgn
                    elif alt_msl is not None and bin_home is not None:
                        state["alt_agl_m"] = alt_msl - float(bin_home["alt_m"])
            elif mtype == "GPS":
                if _is_primary(msg, ("I", "Instance")):
                    status = getattr(msg, "Status", None)
                    if status is not None:
                        state["gps_fix"] = int(status)
                    nsats = getattr(msg, "NSats", None)
                    if nsats is not None:
                        state["gps_sats"] = int(nsats)
                    hdop = _finite_float(getattr(msg, "HDop", None))
                    if hdop is not None:
                        state["gps_hdop"] = round(hdop, 2)
                    spd = _finite_float(getattr(msg, "Spd", None))
                    if spd is not None:
                        state["groundspeed"] = spd
                    gcrs = _finite_float(getattr(msg, "GCrs", None))
                    if gcrs is not None:
                        state["heading_deg"] = gcrs % 360.0
                    if not seen_pos:
                        lat = _finite_float(getattr(msg, "Lat", None))
                        lon = _finite_float(getattr(msg, "Lng", None))
                        alt = _finite_float(getattr(msg, "Alt", None))
                        if lat is not None and lon is not None and (lat != 0.0 or lon != 0.0):
                            state["lat_e7"] = _to_e7(lat)
                            state["lon_e7"] = _to_e7(lon)
                            if alt is not None:
                                state["alt_msl_m"] = alt
                                if bin_home is not None:
                                    state["alt_agl_m"] = alt - float(bin_home["alt_m"])
            elif mtype == "ATT":
                roll_deg = _finite_float(getattr(msg, "Roll", None))
                pitch_deg = _finite_float(getattr(msg, "Pitch", None))
                yaw_deg = _finite_float(getattr(msg, "Yaw", None))
                if roll_deg is not None:
                    state["roll"] = math.radians(roll_deg)
                if pitch_deg is not None:
                    state["pitch"] = math.radians(pitch_deg)
                if yaw_deg is not None:
                    state["yaw"] = math.radians(yaw_deg)
                    state["heading_deg"] = yaw_deg % 360.0
                des_roll = _finite_float(getattr(msg, "DesRoll", None))
                des_pitch = _finite_float(getattr(msg, "DesPitch", None))
                if des_roll is not None:
                    seen_att_des = True
                    state["nav_roll_deg"] = round(des_roll, 2)
                if des_pitch is not None:
                    seen_att_des = True
                    state["nav_pitch_deg"] = round(des_pitch, 2)
            elif mtype == "ARSP":
                if _is_primary(msg, ("I", "Instance")):
                    arsp = _finite_float(getattr(msg, "Airspeed", None))
                    if arsp is not None:
                        seen_arsp = True
                        state["airspeed"] = arsp
            elif mtype == "CTUN":
                tho = _finite_float(getattr(msg, "ThO", None))
                if tho is not None:
                    if 0.0 <= tho <= 1.05:
                        state["throttle"] = int(round(tho * 100.0))
                    else:
                        state["throttle"] = int(round(max(0.0, min(100.0, tho))))
                if not seen_att_des:
                    nav_roll = _finite_float(getattr(msg, "NavRoll", None))
                    nav_pitch = _finite_float(getattr(msg, "NavPitch", None))
                    if nav_roll is not None:
                        state["nav_roll_deg"] = round(nav_roll, 2)
                    if nav_pitch is not None:
                        state["nav_pitch_deg"] = round(nav_pitch, 2)
                if not seen_arsp:
                    as_val = _finite_float(getattr(msg, "As", None))
                    if as_val is not None:
                        state["airspeed"] = as_val
            elif mtype == "NTUN":
                wp_dist = _finite_float(getattr(msg, "WpDist", None))
                if wp_dist is not None:
                    state["wp_dist_m"] = round(wp_dist, 2)
                xt = _finite_float(getattr(msg, "XT", None))
                if xt is not None:
                    state["xtrack_error_m"] = round(xt, 2)
            elif mtype == "TECS":
                hdem = _finite_float(getattr(msg, "hdem", None))
                spdem = _finite_float(getattr(msg, "spdem", None))
                if hdem is not None:
                    state["tecs_h_dem"] = round(hdem, 2)
                if spdem is not None:
                    state["tecs_sp_dem"] = round(spdem, 2)
            elif mtype in ("XKF1", "NKF1"):
                if _is_primary(msg, ("C", "Core")):
                    vn = _finite_float(getattr(msg, "VN", None))
                    ve = _finite_float(getattr(msg, "VE", None))
                    vd = _finite_float(getattr(msg, "VD", None))
                    if vn is not None:
                        state["vn"] = vn
                    if ve is not None:
                        state["ve"] = ve
                    if vd is not None:
                        state["vd"] = vd
                    if vn is not None and ve is not None:
                        state["groundspeed"] = math.hypot(vn, ve)
            elif mtype in ("XKF2", "NKF2"):
                if _is_primary(msg, ("C", "Core")):
                    vwn = _finite_float(getattr(msg, "VWN", None))
                    vwe = _finite_float(getattr(msg, "VWE", None))
                    if vwn is not None and vwe is not None:
                        seen_xkf2 = True
                        state["wind_n"] = vwn
                        state["wind_e"] = vwe
                        state["wind_speed"] = round(math.hypot(vwn, vwe), 2)
                        state["wind_from_deg"] = (math.degrees(math.atan2(-vwe, -vwn)) + 360.0) % 360.0
            elif mtype == "WIND" and not seen_xkf2:
                vwn = _finite_float(getattr(msg, "VWN", None))
                vwe = _finite_float(getattr(msg, "VWE", None))
                spd = _finite_float(getattr(msg, "Spd", None))
                wdir = _finite_float(getattr(msg, "Dir", None))
                if vwn is not None and vwe is not None:
                    state["wind_n"] = vwn
                    state["wind_e"] = vwe
                    state["wind_speed"] = round(math.hypot(vwn, vwe), 2)
                    state["wind_from_deg"] = (math.degrees(math.atan2(-vwe, -vwn)) + 360.0) % 360.0
                elif spd is not None and wdir is not None:
                    rad = math.radians(wdir)
                    state["wind_from_deg"] = wdir % 360.0
                    state["wind_speed"] = round(spd, 2)
                    state["wind_n"] = -spd * math.cos(rad)
                    state["wind_e"] = -spd * math.sin(rad)
            elif mtype == "RCOU":
                for ch in (1, 2, 3, 4):
                    cval = getattr(msg, f"C{ch}", None)
                    if cval is not None:
                        ival = int(cval)
                        if 0 < ival < 65535:
                            state[f"servo{ch}_pwm"] = ival
                c8 = getattr(msg, "C8", None)
                if c8 is not None:
                    cur_s8 = int(c8)
                    state["servo8_pwm"] = cur_s8
                    if (
                        prev_servo8 is not None
                        and abs(cur_s8 - prev_servo8) >= 300
                        and float(state["alt_agl_m"]) > 20.0
                        and (t_rel - last_release_t) > 2.0
                    ):
                        crossed_release = True
                        last_release_t = t_rel
                    prev_servo8 = cur_s8
            elif mtype == "RSSI":
                rxrssi = _finite_float(getattr(msg, "RXRSSI", None))
                if rxrssi is not None:
                    if 0.0 <= rxrssi <= 1.0:
                        state["rc_rssi"] = int(round(rxrssi * 254.0))
                    else:
                        state["rc_rssi"] = int(round(max(0.0, min(254.0, rxrssi))))
            elif mtype == "BAT":
                if _is_primary(msg, ("Inst", "Instance")):
                    volt = _finite_float(getattr(msg, "Volt", None))
                    curr = _finite_float(getattr(msg, "Curr", None))
                    curr_tot = _finite_float(getattr(msg, "CurrTot", None))
                    rem_pct = _finite_float(getattr(msg, "RemPct", None))
                    if volt is not None and volt > 0.0:
                        state["battery_v"] = round(volt, 2)
                    if curr is not None:
                        state["battery_a"] = round(curr, 2)
                    if curr_tot is not None and curr_tot >= 0.0:
                        state["battery_mah"] = int(round(curr_tot))
                    if rem_pct is not None and 0.0 <= rem_pct <= 100.0:
                        state["battery_pct"] = int(round(rem_pct))
            elif mtype == "VIBE":
                if _is_primary(msg, ("IMU", "I", "Instance")):
                    vx = _finite_float(getattr(msg, "VibeX", None))
                    vy = _finite_float(getattr(msg, "VibeY", None))
                    vz = _finite_float(getattr(msg, "VibeZ", None))
                    clip = getattr(msg, "Clip", None)
                    if vx is not None:
                        state["vibe_x"] = round(vx, 2)
                    if vy is not None:
                        state["vibe_y"] = round(vy, 2)
                    if vz is not None:
                        state["vibe_z"] = round(vz, 2)
                    if clip is not None:
                        state["vibe_clip"] = int(clip)
            elif mtype == "MSG":
                raw_msg = getattr(msg, "Message", "")
                msg_text = str(raw_msg).rstrip("\x00")
                if msg_text:
                    pending_texts.append(msg_text)
                    if "RELEASE!" in msg_text and (t_rel - last_release_t) > 2.0:
                        crossed_release = True
                        last_release_t = t_rel

            if first_pos_home is None and state["lat_e7"] != 0:
                first_pos_home = {
                    "seq": 0,
                    "frame": 0,
                    "command": 16,
                    "lat_e7": int(state["lat_e7"]),
                    "lon_e7": int(state["lon_e7"]),
                    "alt_m": round(float(state["alt_msl_m"]), 2),
                }

            if crossed_release:
                release_times_s.append(round(t_rel, 3))

            if state["lat_e7"] != 0 and (
                crossed_release
                or msg_text is not None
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
        df.close()

    if not frames and state["lat_e7"] != 0:
        frames.append(_snapshot(state, 0.0, pending_texts))

    duration = frames[-1]["t_rel_s"] if frames else 0.0
    sorted_wps = [waypoints_by_seq[k] for k in sorted(waypoints_by_seq)]
    home = bin_home or (sorted_wps[0] if sorted_wps else first_pos_home)
    return TlogTimeline(
        path=path,
        duration_s=duration,
        frames=frames,
        release_times_s=release_times_s,
        release_events=release_events,
        home=home,
        log_format="bin",
        waypoints=sorted_wps,
    )


def load_log_timeline(path: Path, sample_hz: float = 20.0) -> TlogTimeline:
    """Dispatcher terpadu pembaca file log .tlog dan .bin."""
    suffix = path.suffix.lower()
    if suffix == ".bin":
        return load_bin_timeline(path, sample_hz=sample_hz)
    if suffix == ".tlog":
        return load_tlog_timeline(path, sample_hz=sample_hz)
    raise ValueError(f"Format log tidak didukung: {path.suffix} (gunakan .tlog atau .bin)")
