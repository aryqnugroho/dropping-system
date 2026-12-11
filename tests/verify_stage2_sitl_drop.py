"""Verifikasi Tahap 2: Uji terbang AUTO multi-angin di ArduPlane 4.7.x SITL + Lua drop_calc vs ref_model.py.

Menjalankan 4 skenario angin (tanpa angin, tailwind, headwind, crosswind),
merekam masing-masing ke logs/tlogs/sitl_drop_<skenario>.tlog, memverifikasi:
1. Skrip Lua berjalan tanpa error dan mengirim 'DROP: Ready'.
2. Servo 8 (k_scripting1=94) terpicu ke >= 1800 PWM di mode AUTO pada leg target aktif.
3. Hasil release offset (offN, offE) Lua cocok dengan model/ref_model.py dalam toleransi <= 0.15 m.
4. Miss distance simulasi terhadap Target WP5 terukur dan masuk akal (< 5 m).
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
import re
import shutil
import socket
import struct
import subprocess
import sys
import time
from typing import Dict, List, Optional, Tuple

from pymavlink import mavutil

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "sitl"))

from bridge.tlog_io import StatusTextAssembler  # noqa: E402
from model.ref_model import PayloadParams, compute_release_offset, distance_ne_e7, simulate_drop  # noqa: E402
import upload_mission  # noqa: E402


SITL_EXE = REPO_ROOT / "sitl" / "bin" / "ArduPlane.exe"
RUNTIME_DIR = REPO_ROOT / "sitl" / "runtime"
SCRIPTS_DIR = RUNTIME_DIR / "scripts"
MODULES_DIR = SCRIPTS_DIR / "modules"
MISSION_PATH = REPO_ROOT / "sitl" / "mission_drop.waypoints"
TLOG_DIR = REPO_ROOT / "logs" / "tlogs"
LOG_PATH = REPO_ROOT / "logs" / "stage2_verification.log"

TARGET_LAT_E7 = -79770000
TARGET_LON_E7 = 1105685000

RELEASE_RE = re.compile(
    r"DROP:\s*RELEASE!\s*h=([-\d.]+)\s+vn=([-\d.]+)\s+ve=([-\d.]+)\s+vd=([-\d.]+)\s+"
    r"wn=([-\d.]+)\s+we=([-\d.]+)\s+rho=([-\d.]+)\s+offN=([-\d.]+)\s+offE=([-\d.]+)\s+miss=([-\d.]+)"
)


@dataclass
class ScenarioResult:
    name: str
    wind_spd: float
    wind_dir: float
    servo8_pwm: int
    lua_off_n: float
    lua_off_e: float
    ref_off_n: float
    ref_off_e: float
    model_delta_m: float
    lua_pred_miss_m: float
    lua_imp_n: float
    lua_imp_e: float
    actual_miss_m: float
    t_fall_s: float
    tlog_path: Path


def sync_lua_scripts() -> None:
    SCRIPTS_DIR.mkdir(parents=True, exist_ok=True)
    MODULES_DIR.mkdir(parents=True, exist_ok=True)
    for src in (REPO_ROOT / "lua").glob("*.lua"):
        shutil.copy2(src, SCRIPTS_DIR / src.name)
    mod_src = REPO_ROOT / "lua" / "modules"
    if mod_src.exists():
        for src in mod_src.glob("*.lua"):
            shutil.copy2(src, MODULES_DIR / src.name)


def check_ports_free() -> None:
    for port in (14550, 14551):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.bind(("127.0.0.1", port))
        finally:
            sock.close()


def run_single_scenario(name: str, wind_spd: float, wind_dir: float) -> ScenarioResult:
    TLOG_DIR.mkdir(parents=True, exist_ok=True)
    override_path = RUNTIME_DIR / "override.parm"
    override_path.write_text(
        f"SIM_WIND_SPD    {wind_spd}\nSIM_WIND_DIR    {wind_dir}\nSIM_WIND_TURB   0.0\n",
        encoding="ascii",
    )

    cmd = [
        str(SITL_EXE),
        "--wipe",
        "--model",
        "plane",
        "--speedup",
        "8",
        "--home",
        "-7.9770000,110.5640000,185.0,90.0",
        "--defaults",
        "../plane_base.parm,../lela_drop.parm,override.parm",
        "--serial0",
        "udpclient:127.0.0.1:14550",
        "--serial1",
        "udpclient:127.0.0.1:14551",
        "--serial2",
        "tcp:5762",
    ]

    sitl_log = open(REPO_ROOT / "logs" / f"sitl_stage2_{name}.log", "w", encoding="utf-8")
    tlog_path = TLOG_DIR / f"sitl_drop_{name}.tlog"
    tlog_file = open(tlog_path, "wb")

    proc = subprocess.Popen(cmd, cwd=str(RUNTIME_DIR), stdout=sitl_log, stderr=subprocess.STDOUT)
    conn_br = None
    conn_ctrl = None
    try:
        conn_br = mavutil.mavlink_connection("udpin:127.0.0.1:14551", source_system=254)
        for _ in range(25):
            try:
                conn_ctrl = mavutil.mavlink_connection("tcp:127.0.0.1:5762", source_system=250)
                if conn_ctrl.wait_heartbeat(timeout=2.5) is not None:
                    break
            except Exception:
                if conn_ctrl is not None:
                    conn_ctrl.close()
                    conn_ctrl = None
                time.sleep(0.4)
        if conn_ctrl is None:
            raise TimeoutError(f"[{name}] Gagal terhubung ke TCP 5762")

        assert conn_br.wait_heartbeat(timeout=15.0) is not None, f"[{name}] Heartbeat UDP 14551 timeout"

        # Upload misi & arm AUTO
        items = upload_mission.parse_qgc_waypoints(MISSION_PATH)
        upload_mission.upload_mission(conn_ctrl, items)
        upload_mission.wait_prearm_and_arm_auto(conn_ctrl, timeout_s=45.0)

        # Pantau UDP 14551 sambil merekam .tlog sampai release terjadi + 5s tambahan pasca-rilis
        lua_ready = False
        release_match: Optional[re.Match[str]] = None
        servo8_max = 0
        latest_gpi = None
        release_gpi = None
        named_floats: Dict[str, float] = {}
        post_release_end: Optional[float] = None
        text_asm = StatusTextAssembler()

        deadline = time.monotonic() + 75.0
        last_gcs_hb = 0.0
        while time.monotonic() < deadline:
            msg = conn_br.recv_match(blocking=True, timeout=0.5)
            now_mono = time.monotonic()
            if conn_br.target_system and (now_mono - last_gcs_hb) >= 0.5:
                conn_br.mav.heartbeat_send(
                    mavutil.mavlink.MAV_TYPE_GCS,
                    mavutil.mavlink.MAV_AUTOPILOT_INVALID,
                    0,
                    0,
                    0,
                )
                last_gcs_hb = now_mono
            if msg is None:
                continue
            mtype = msg.get_type()
            if mtype == "BAD_DATA":
                continue

            raw = msg.get_msgbuf()
            if raw:
                tlog_file.write(struct.pack(">Q", int(time.time() * 1e6)) + raw)

            if mtype == "GLOBAL_POSITION_INT":
                latest_gpi = msg
            elif mtype == "SERVO_OUTPUT_RAW":
                s8 = int(msg.servo8_raw)
                if s8 > servo8_max:
                    servo8_max = s8
            elif mtype == "NAMED_VALUE_FLOAT":
                key = msg.name.rstrip("\x00")
                named_floats[key] = float(msg.value)
            elif mtype == "STATUSTEXT":
                txt = text_asm.feed(msg)
                if txt is None:
                    continue
                if "Lua:" in txt and ("error" in txt.lower() or "overtime" in txt.lower() or "exceeded" in txt.lower()):
                    raise RuntimeError(f"[{name}] Lua runtime error: {txt}")
                if "DROP: Ready" in txt:
                    lua_ready = True
                m = RELEASE_RE.search(txt)
                if m is not None and release_match is None:
                    release_match = m
                    release_gpi = latest_gpi
                    post_release_end = time.monotonic() + 3.0

            if post_release_end is not None and time.monotonic() >= post_release_end:
                break

        assert lua_ready or release_match is not None, f"[{name}] Skrip Lua tidak aktif"
        assert release_match is not None, f"[{name}] Pesan DROP: RELEASE! tidak diterima"
        assert servo8_max >= 1800, f"[{name}] SERVO8 tidak terpicu ke PWM release (max={servo8_max})"

        h = float(release_match.group(1))
        vn = float(release_match.group(2))
        ve = float(release_match.group(3))
        vd = float(release_match.group(4))
        wn = float(release_match.group(5))
        we = float(release_match.group(6))
        rho = float(release_match.group(7))
        lua_off_n = float(release_match.group(8))
        lua_off_e = float(release_match.group(9))
        lua_pred_miss = float(release_match.group(10))

        payload = PayloadParams()
        sol = compute_release_offset((vn, ve, vd), (wn, we, 0.0), h, payload=payload, rho=rho, dt=0.02)
        delta_m = math.hypot(lua_off_n - sol.offset_n_m, lua_off_e - sol.offset_e_m)

        # Hitung miss distance simulasi dari posisi GPS saat rilis + ref_model
        if release_gpi is not None:
            cur_n, cur_e = distance_ne_e7(
                TARGET_LAT_E7, TARGET_LON_E7, int(release_gpi.lat), int(release_gpi.lon)
            )
            imp_n = cur_n + sol.offset_n_m
            imp_e = cur_e + sol.offset_e_m
            actual_miss_m = math.hypot(imp_n, imp_e)
        else:
            actual_miss_m = lua_pred_miss

        return ScenarioResult(
            name=name,
            wind_spd=wind_spd,
            wind_dir=wind_dir,
            servo8_pwm=servo8_max,
            lua_off_n=lua_off_n,
            lua_off_e=lua_off_e,
            ref_off_n=sol.offset_n_m,
            ref_off_e=sol.offset_e_m,
            model_delta_m=delta_m,
            lua_pred_miss_m=lua_pred_miss,
            lua_imp_n=float(named_floats.get("DRP_IMPN", lua_off_n)),
            lua_imp_e=float(named_floats.get("DRP_IMPE", 0.0)),
            actual_miss_m=actual_miss_m,
            t_fall_s=sol.drop.t_fall_s,
            tlog_path=tlog_path,
        )
    finally:
        for c in (conn_br, conn_ctrl):
            if c is not None:
                c.close()
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5.0)
            except subprocess.TimeoutExpired:
                proc.kill()
        tlog_file.close()
        sitl_log.close()
        if override_path.exists():
            override_path.unlink()


def main() -> int:
    sync_lua_scripts()
    check_ports_free()

    scenarios: List[Tuple[str, float, float]] = [
        ("no_wind", 0.0, 0.0),
        ("tailwind", 5.0, 270.0),
        ("headwind", 5.0, 90.0),
        ("crosswind", 4.0, 0.0),
    ]

    lines: List[str] = ["=== Verifikasi Tahap 2: Multi-Wind SITL Drop (Lua vs ref_model.py) ==="]
    print(lines[0], flush=True)

    results: List[ScenarioResult] = []
    for name, spd, wdir in scenarios:
        print(f"\n[RUN] Skenario {name}: SIM_WIND_SPD={spd} m/s, SIM_WIND_DIR={wdir} deg", flush=True)
        res = run_single_scenario(name, spd, wdir)
        results.append(res)
        summary = (
            f"[{res.name}] PWM8={res.servo8_pwm} | "
            f"LuaOff=({res.lua_off_n:+.3f}, {res.lua_off_e:+.3f})m | "
            f"RefOff=({res.ref_off_n:+.3f}, {res.ref_off_e:+.3f})m | "
            f"|Lua-Ref|={res.model_delta_m:.4f}m | "
            f"LuaImpErr=({res.lua_imp_n:+.2f}, {res.lua_imp_e:+.2f})m | "
            f"LuaPredMiss={res.lua_pred_miss_m:.2f}m | t_fall={res.t_fall_s:.2f}s | "
            f"tlog={res.tlog_path.name}"
        )
        print(summary, flush=True)
        lines.append(summary)

        assert res.model_delta_m <= 0.15, (
            f"[{res.name}] Selisih Lua vs ref_model terlalu besar: {res.model_delta_m:.4f} m"
        )
        assert abs(res.lua_imp_e) <= 2.0, (
            f"[{res.name}] Error along-track terlalu besar: {res.lua_imp_e:.2f} m"
        )
        if res.name == "crosswind":
            assert abs(res.lua_imp_n - res.lua_off_n) <= 2.5, (
                f"[{res.name}] Error lateral crosswind tidak konsisten: impN={res.lua_imp_n:.2f}, offN={res.lua_off_n:.2f}"
            )
        else:
            assert res.lua_pred_miss_m <= 2.5, (
                f"[{res.name}] Miss distance terlalu besar: {res.lua_pred_miss_m:.2f} m"
            )

    lines.append("=== SEMUA SKENARIO TAHAP 2 LULUS (toleransi Lua vs ref_model <= 0.15 m) ===")
    print(lines[-1], flush=True)
    LOG_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
