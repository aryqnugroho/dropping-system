"""Verifikasi otomatis Tahap 1: ArduPlane 4.7.x SITL + dual UDP + parameter + misi + AUTO takeoff."""

from __future__ import annotations

from pathlib import Path
import socket
import subprocess
import sys
import time
from typing import Dict, List, Set

from pymavlink import mavutil

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "sitl"))
import upload_mission  # noqa: E402


SITL_EXE = REPO_ROOT / "sitl" / "bin" / "ArduPlane.exe"
RUNTIME_DIR = REPO_ROOT / "sitl" / "runtime"
MISSION_PATH = REPO_ROOT / "sitl" / "mission_drop.waypoints"
LOG_PATH = REPO_ROOT / "logs" / "stage1_verification.log"


def check_ports_free() -> None:
    """Pastikan port UDP 14550/14551 dan TCP 5762 tidak sedang dipakai."""
    for port in (14550, 14551):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.bind(("127.0.0.1", port))
        except OSError as exc:
            raise RuntimeError(
                f"Port UDP {port} sedang dipakai (tutup Mission Planner/bridge sebelum tes): {exc}"
            ) from exc
        finally:
            sock.close()

    sock_tcp = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if sock_tcp.connect_ex(("127.0.0.1", 5762)) == 0:
            raise RuntimeError("Port TCP 5762 sudah aktif oleh proses SITL lain.")
    finally:
        sock_tcp.close()


def drain_channel_telemetry(
    conn: mavutil.mavfile, label: str, duration_s: float
) -> Dict[str, int]:
    """Kumpulkan tipe pesan yang diterima pada kanal MAVLink dan tangkap STATUSTEXT/AUTOPILOT_VERSION."""
    counts: Dict[str, int] = {}
    status_texts: List[str] = []
    fw_version: str | None = None

    deadline = time.monotonic() + duration_s
    while time.monotonic() < deadline:
        msg = conn.recv_match(blocking=True, timeout=0.25)
        if msg is None:
            continue
        mtype = msg.get_type()
        if mtype == "BAD_DATA":
            continue
        counts[mtype] = counts.get(mtype, 0) + 1
        if mtype == "STATUSTEXT":
            text = msg.text.rstrip("\x00")
            status_texts.append(text)
        elif mtype == "AUTOPILOT_VERSION":
            sw = int(msg.flight_sw_version)
            major = (sw >> 24) & 0xFF
            minor = (sw >> 16) & 0xFF
            patch = (sw >> 8) & 0xFF
            fw_version = f"{major}.{minor}.{patch}"

    print(f"[{label}] Firmware AUTOPILOT_VERSION: {fw_version}")
    for line in status_texts[:10]:
        print(f"[{label}] STATUSTEXT: {line}")
    print(f"[{label}] Ringkasan pesan diterima: {counts}")
    return counts


def request_param(conn: mavutil.mavfile, name: str, timeout_s: float = 5.0) -> float:
    """Membaca satu parameter dari SITL via PARAM_REQUEST_READ."""
    conn.mav.param_request_read_send(
        conn.target_system,
        conn.target_component,
        name.encode("ascii"),
        -1,
    )
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        msg = conn.recv_match(type="PARAM_VALUE", blocking=True, timeout=0.5)
        if msg is None:
            continue
        pid = msg.param_id.rstrip("\x00")
        if pid == name:
            return float(msg.param_value)
    raise TimeoutError(f"Timeout membaca parameter {name}")


def main() -> int:
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)

    if not SITL_EXE.exists():
        raise FileNotFoundError(f"ArduPlane.exe belum terpasang di {SITL_EXE}")

    check_ports_free()

    # Jalankan semua output ke stdout dan logs/stage1_verification.log
    log_lines: List[str] = []

    def log(msg: str) -> None:
        print(msg, flush=True)
        log_lines.append(msg)

    cmd = [
        str(SITL_EXE),
        "--wipe",
        "--model",
        "plane",
        "--speedup",
        "5",
        "--home",
        "-7.9770000,110.5640000,185.0,90.0",
        "--defaults",
        "../plane_base.parm,../lela_drop.parm",
        "--serial0",
        "udpclient:127.0.0.1:14550",
        "--serial1",
        "udpclient:127.0.0.1:14551",
        "--serial2",
        "tcp:5762",
    ]

    log("=== Verifikasi Tahap 1: ArduPlane 4.7.x SITL ===")
    log("Command: " + " ".join(cmd))

    sitl_stdout = open(REPO_ROOT / "logs" / "sitl_stage1_stdout.log", "w", encoding="utf-8")
    proc = subprocess.Popen(
        cmd,
        cwd=str(RUNTIME_DIR),
        stdout=sitl_stdout,
        stderr=subprocess.STDOUT,
    )

    conn_mp = None
    conn_br = None
    conn_ctrl = None
    try:
        # Buka listener UDP 14550 (simulasi Mission Planner) dan 14551 (simulasi Bridge)
        conn_mp = mavutil.mavlink_connection("udpin:127.0.0.1:14550", source_system=255)
        conn_br = mavutil.mavlink_connection("udpin:127.0.0.1:14551", source_system=254)

        # Koneksi kontrol TCP 5762
        for _ in range(20):
            try:
                conn_ctrl = mavutil.mavlink_connection("tcp:127.0.0.1:5762", source_system=250)
                hb_ctrl = conn_ctrl.wait_heartbeat(timeout=3.0)
                if hb_ctrl is not None:
                    break
            except Exception:
                if conn_ctrl is not None:
                    conn_ctrl.close()
                    conn_ctrl = None
                time.sleep(0.5)
        if conn_ctrl is None:
            raise TimeoutError("Gagal terhubung ke TCP 127.0.0.1:5762")

        hb_mp = conn_mp.wait_heartbeat(timeout=15.0)
        hb_br = conn_br.wait_heartbeat(timeout=15.0)
        assert hb_mp is not None, "Heartbeat UDP 14550 tidak diterima"
        assert hb_br is not None, "Heartbeat UDP 14551 tidak diterima"
        log("[OK] Heartbeat diterima pada UDP 14550, UDP 14551, dan TCP 5762.")

        # Minta AUTOPILOT_VERSION pada kedua kanal UDP agar versi firmware tercatat jelas
        for c in (conn_mp, conn_br):
            c.mav.command_long_send(
                c.target_system,
                c.target_component,
                mavutil.mavlink.MAV_CMD_REQUEST_MESSAGE,
                0,
                mavutil.mavlink.MAVLINK_MSG_ID_AUTOPILOT_VERSION,
                0, 0, 0, 0, 0, 0,
            )

        required_msgs: Set[str] = {
            "HEARTBEAT",
            "ATTITUDE",
            "GLOBAL_POSITION_INT",
            "VFR_HUD",
            "SERVO_OUTPUT_RAW",
            "WIND",
        }
        # Kumpulkan telemetri paralel (bergantian cepat di kedua socket UDP)
        mp_counts: Dict[str, int] = {}
        br_counts: Dict[str, int] = {}
        mp_ver = None
        br_ver = None
        banners: List[str] = []

        t_end = time.monotonic() + 5.0
        while time.monotonic() < t_end:
            for c, counts, tag in (
                (conn_mp, mp_counts, "UDP14550"),
                (conn_br, br_counts, "UDP14551"),
            ):
                m = c.recv_match(blocking=False)
                if m is None:
                    continue
                mt = m.get_type()
                if mt == "BAD_DATA":
                    continue
                counts[mt] = counts.get(mt, 0) + 1
                if mt == "STATUSTEXT":
                    txt = m.text.rstrip("\x00")
                    if txt not in banners:
                        banners.append(txt)
                        log(f"[{tag}] STATUSTEXT: {txt}")
                elif mt == "AUTOPILOT_VERSION":
                    sw = int(m.flight_sw_version)
                    vstr = f"{(sw >> 24) & 0xFF}.{(sw >> 16) & 0xFF}.{(sw >> 8) & 0xFF}"
                    if tag == "UDP14550":
                        mp_ver = vstr
                    else:
                        br_ver = vstr
            time.sleep(0.01)

        log(f"[OK] AUTOPILOT_VERSION: UDP14550={mp_ver}, UDP14551={br_ver}")
        assert mp_ver and mp_ver.startswith("4.7."), f"Versi SITL bukan 4.7.x: {mp_ver}"
        assert br_ver and br_ver.startswith("4.7."), f"Versi SITL UDP14551 bukan 4.7.x: {br_ver}"

        for tag, counts in (("UDP14550 (Mission Planner)", mp_counts), ("UDP14551 (Bridge)", br_counts)):
            missing = required_msgs - set(counts.keys())
            assert not missing, f"{tag} kehilangan pesan telemetri: {missing}"
            log(f"[OK] {tag} menerima seluruh pesan wajib: {sorted(required_msgs)}")

        # Verifikasi parameter kunci
        expected_params = {
            "SCR_ENABLE": 1.0,
            "SERVO8_FUNCTION": 94.0,
            "SIM_WIND_SPD": 4.0,
            "SIM_WIND_DIR": 270.0,
            "EK3_ENABLE": 1.0,
        }
        for pname, pval in expected_params.items():
            got = request_param(conn_ctrl, pname)
            assert abs(got - pval) < 1e-4, f"Param {pname} = {got}, expected {pval}"
            log(f"[OK] Parameter {pname} = {got}")

        # Upload misi & verifikasi readback MISSION_ITEM_INT (termasuk presisi Seq 5)
        items = upload_mission.parse_qgc_waypoints(MISSION_PATH)
        upload_mission.upload_mission(conn_ctrl, items)
        upload_mission.verify_mission_readback(conn_ctrl, items)

        conn_ctrl.mav.mission_request_int_send(
            conn_ctrl.target_system,
            conn_ctrl.target_component,
            5,
            mavutil.mavlink.MAV_MISSION_TYPE_MISSION,
        )
        wp5 = conn_ctrl.recv_match(type="MISSION_ITEM_INT", blocking=True, timeout=5.0)
        assert wp5 is not None, "Gagal readback WP5"
        assert int(wp5.x) == -79770000 and int(wp5.y) == 1105685000, (
            f"Koordinat WP5 tidak cocok: ({wp5.x}, {wp5.y})"
        )
        log(
            f"[OK] Misi diunggah ({len(items)} item) & WP5 Target terverifikasi "
            f"int32 degE7=({wp5.x}, {wp5.y}), alt_rel={wp5.z:.1f}m"
        )

        # Arm & uji takeoff AUTO
        upload_mission.wait_prearm_and_arm_auto(conn_ctrl, timeout_s=60.0)
        log("[OK] Pesawat ARMED di mode AUTO. Memantau climb takeoff...")

        max_rel_alt = -999.0
        max_airspeed = 0.0
        climb_deadline = time.monotonic() + 25.0
        while time.monotonic() < climb_deadline:
            gpi = conn_ctrl.recv_match(type="GLOBAL_POSITION_INT", blocking=True, timeout=1.0)
            if gpi is not None:
                rel_alt = gpi.relative_alt / 1000.0
                if rel_alt > max_rel_alt:
                    max_rel_alt = rel_alt
            hud = conn_ctrl.recv_match(type="VFR_HUD", blocking=False)
            if hud is not None and hud.airspeed > max_airspeed:
                max_airspeed = float(hud.airspeed)
            if max_rel_alt >= 25.0 and max_airspeed >= 14.0:
                break

        log(
            f"[OK] Climb AUTO tercapai: max_rel_alt={max_rel_alt:.2f} m, "
            f"max_airspeed={max_airspeed:.2f} m/s"
        )
        assert max_rel_alt >= 25.0, f"Pesawat gagal naik >= 25 m (max={max_rel_alt:.2f} m)"
        assert max_airspeed >= 14.0, f"Airspeed terlalu rendah (max={max_airspeed:.2f} m/s)"
        log("=== SEMUA CHECK TAHAP 1 LULUS ===")
        return 0
    finally:
        for c in (conn_mp, conn_br, conn_ctrl):
            if c is not None:
                c.close()
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5.0)
            except subprocess.TimeoutExpired:
                proc.kill()
        sitl_stdout.close()
        LOG_PATH.write_text("\n".join(log_lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
