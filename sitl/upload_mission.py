"""Pengunggah misi QGC WPL 110 ke ArduPlane SITL memakai MISSION_ITEM_INT (presisi degE7)."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
import re
import sys
import time
from typing import List

from pymavlink import mavutil


@dataclass(frozen=True)
class WaypointItem:
    seq: int
    current: int
    frame: int
    command: int
    param1: float
    param2: float
    param3: float
    param4: float
    x_e7: int
    y_e7: int
    z_m: float
    autocontinue: int


_DMS_RE = re.compile(
    r"""^\s*([+-]?\d+(?:[.,]\d+)?)\s*(?:°|deg)\s*(?:(\d+(?:[.,]\d+)?)\s*(?:'|’|′|m))?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:"|”|″|s))?\s*([NSEWnsew])?\s*$"""
)


def _norm_num_str(raw: str) -> str:
    s = raw.strip().replace("°", "").replace("\u00a0", "").replace(" ", "")
    # Normalisasi koma desimal lokal Indonesia (contoh "-7,6181431" -> "-7.6181431")
    if "," in s and "." not in s:
        s = s.replace(",", ".")
    elif "," in s and "." in s:
        # Jika ada pemisah ribuan + desimal, ambil pemisah paling kanan sebagai titik desimal
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    return s


def deg_str_to_e7(value: str) -> int:
    """Konversi string derajat desimal, koma lokal, atau DMS ke integer degE7 tanpa presisi hilang."""
    raw = str(value).strip()
    m = _DMS_RE.match(raw)
    if m and ("'" in raw or "’" in raw or "′" in raw or '"' in raw or "”" in raw or "″" in raw or (m.group(4) is not None)):
        d = Decimal(_norm_num_str(m.group(1)))
        mins = Decimal(_norm_num_str(m.group(2))) if m.group(2) else Decimal("0")
        secs = Decimal(_norm_num_str(m.group(3))) if m.group(3) else Decimal("0")
        sign = Decimal("-1") if d < 0 else Decimal("1")
        mag = abs(d) + (mins / Decimal("60")) + (secs / Decimal("3600"))
        hemi = (m.group(4) or "").upper()
        if hemi in ("S", "W"):
            sign = Decimal("-1")
        elif hemi in ("N", "E"):
            sign = Decimal("1")
        deg_dec = sign * mag
    else:
        norm = _norm_num_str(raw)
        hemi = ""
        if norm and norm[-1].upper() in ("N", "S", "E", "W"):
            hemi = norm[-1].upper()
            norm = norm[:-1]
        deg_dec = Decimal(norm)
        if hemi in ("S", "W"):
            deg_dec = -abs(deg_dec)
        elif hemi in ("N", "E"):
            deg_dec = abs(deg_dec)

    scaled = (deg_dec * Decimal("10000000")).quantize(
        Decimal("1"), rounding=ROUND_HALF_UP
    )
    return int(scaled)


def parse_qgc_waypoints(path: Path) -> List[WaypointItem]:
    """Parse file misi format QGC WPL 110 menjadi daftar WaypointItem."""
    lines = path.read_text(encoding="utf-8").splitlines()
    if not lines or not lines[0].strip().startswith("QGC WPL"):
        raise ValueError(f"Header QGC WPL tidak ditemukan di {path}")

    items: List[WaypointItem] = []
    for line_no, raw in enumerate(lines[1:], start=2):
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = stripped.split("\t")
        if len(parts) < 12:
            parts = stripped.split()
        if len(parts) != 12:
            raise ValueError(f"Baris {line_no} invalid (butuh 12 kolom): {raw!r}")

        items.append(
            WaypointItem(
                seq=int(parts[0]),
                current=int(parts[1]),
                frame=int(parts[2]),
                command=int(parts[3]),
                param1=float(parts[4]),
                param2=float(parts[5]),
                param3=float(parts[6]),
                param4=float(parts[7]),
                x_e7=deg_str_to_e7(parts[8]),
                y_e7=deg_str_to_e7(parts[9]),
                z_m=float(parts[10]),
                autocontinue=int(parts[11]),
            )
        )

    if not items:
        raise ValueError(f"Tidak ada item misi di {path}")
    return items


def wait_heartbeat(conn: mavutil.mavfile, timeout_s: float = 30.0) -> None:
    """Menunggu heartbeat awal dari ArduPlane."""
    hb = conn.wait_heartbeat(timeout=timeout_s)
    if hb is None:
        raise TimeoutError(f"Heartbeat tidak diterima dalam {timeout_s:.1f}s")


def upload_mission(
    conn: mavutil.mavfile, items: List[WaypointItem], timeout_s: float = 25.0
) -> None:
    """Mengunggah daftar waypoint memakai protokol MISSION_ITEM_INT (auto-retry jika storage belum siap)."""
    target_sys = conn.target_system
    target_comp = conn.target_component
    mission_type = mavutil.mavlink.MAV_MISSION_TYPE_MISSION

    max_attempts = 10
    for attempt in range(1, max_attempts + 1):
        conn.mav.mission_clear_all_send(target_sys, target_comp, mission_type)
        ack = conn.recv_match(type="MISSION_ACK", blocking=True, timeout=5.0)
        if ack is None:
            raise TimeoutError("Tidak menerima MISSION_ACK setelah mission_clear_all")

        conn.mav.mission_count_send(target_sys, target_comp, len(items), mission_type)

        sent_seqs = set()
        retry_no_space = False
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            msg = conn.recv_match(
                type=["MISSION_REQUEST_INT", "MISSION_REQUEST", "MISSION_ACK"],
                blocking=True,
                timeout=2.0,
            )
            if msg is None:
                continue

            msg_type = msg.get_type()
            if msg_type in ("MISSION_REQUEST_INT", "MISSION_REQUEST"):
                seq = int(msg.seq)
                if seq < 0 or seq >= len(items):
                    raise IndexError(f"SITL meminta seq={seq}, di luar rentang 0..{len(items)-1}")
                wp = items[seq]
                conn.mav.mission_item_int_send(
                    target_sys,
                    target_comp,
                    wp.seq,
                    wp.frame,
                    wp.command,
                    wp.current,
                    wp.autocontinue,
                    wp.param1,
                    wp.param2,
                    wp.param3,
                    wp.param4,
                    wp.x_e7,
                    wp.y_e7,
                    wp.z_m,
                    mission_type,
                )
                sent_seqs.add(seq)
            elif msg_type == "MISSION_ACK":
                if msg.type == mavutil.mavlink.MAV_MISSION_ACCEPTED:
                    if len(sent_seqs) != len(items):
                        raise RuntimeError(
                            f"MISSION_ACK diterima sebelum semua item terkirim ({len(sent_seqs)}/{len(items)})"
                        )
                    return
                if (
                    msg.type == mavutil.mavlink.MAV_MISSION_NO_SPACE
                    and attempt < max_attempts
                ):
                    print(
                        f"[INFO] Storage misi SITL belum siap (MISSION_ACK type=4), "
                        f"mencoba ulang ({attempt}/{max_attempts})..."
                    )
                    retry_no_space = True
                    time.sleep(1.5)
                    break
                raise RuntimeError(f"Upload misi ditolak: MISSION_ACK type={msg.type}")

        if not retry_no_space:
            raise TimeoutError("Timeout menunggu proses upload MISSION_ITEM_INT selesai")

    raise RuntimeError("Upload misi ditolak terus-menerus (MAV_MISSION_NO_SPACE)")


def verify_mission_readback(
    conn: mavutil.mavfile, expected: List[WaypointItem], timeout_s: float = 15.0
) -> None:
    """Membaca kembali seluruh item misi dari FC dan memvalidasi koordinat int32."""
    target_sys = conn.target_system
    target_comp = conn.target_component
    mission_type = mavutil.mavlink.MAV_MISSION_TYPE_MISSION

    conn.mav.mission_request_list_send(target_sys, target_comp, mission_type)
    count_msg = conn.recv_match(type="MISSION_COUNT", blocking=True, timeout=timeout_s)
    if count_msg is None:
        raise TimeoutError("Timeout menunggu MISSION_COUNT saat readback")
    if int(count_msg.count) != len(expected):
        raise AssertionError(
            f"Jumlah misi readback {count_msg.count} != expected {len(expected)}"
        )

    for seq, exp in enumerate(expected):
        conn.mav.mission_request_int_send(target_sys, target_comp, seq, mission_type)
        item = conn.recv_match(type="MISSION_ITEM_INT", blocking=True, timeout=5.0)
        if item is None:
            raise TimeoutError(f"Timeout membaca MISSION_ITEM_INT seq={seq}")
        if int(item.seq) != exp.seq or int(item.command) != exp.command:
            raise AssertionError(
                f"Seq {seq} command mismatch: got {item.command}, expected {exp.command}"
            )
        # Seq 0 (Home) diisi SITL dari EKF/GPS setelah --home (bisa (0,0) saat baru boot 1x);
        # untuk semua waypoint misi (seq >= 1) presisi int32 degE7 harus persis.
        if seq == 0 and int(item.x) == 0 and int(item.y) == 0:
            continue
        tol = 10 if seq == 0 else 0
        if abs(int(item.x) - exp.x_e7) > tol or abs(int(item.y) - exp.y_e7) > tol:
            raise AssertionError(
                f"Seq {seq} koordinat mismatch: got ({item.x}, {item.y}), "
                f"expected ({exp.x_e7}, {exp.y_e7})"
            )


def wait_prearm_and_arm_auto(conn: mavutil.mavfile, timeout_s: float = 60.0) -> None:
    """Menunggu pre-arm check sehat, pindah ke mode AUTO, lalu arm pesawat."""
    prearm_bit = mavutil.mavlink.MAV_SYS_STATUS_PREARM_CHECK
    deadline = time.monotonic() + timeout_s

    print("[INFO] Menunggu EKF3 & pre-arm check siap...")
    while time.monotonic() < deadline:
        sys_msg = conn.recv_match(type="SYS_STATUS", blocking=True, timeout=2.0)
        if sys_msg is not None and (sys_msg.onboard_control_sensors_health & prearm_bit):
            break
    else:
        raise TimeoutError("Pre-arm check belum siap sebelum timeout")

    mode_map = conn.mode_mapping()
    if not mode_map or "AUTO" not in mode_map:
        raise RuntimeError(f"Mode AUTO tidak tersedia di mode_mapping: {mode_map}")
    auto_mode_id = mode_map["AUTO"]

    conn.mav.set_mode_send(
        conn.target_system,
        mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
        auto_mode_id,
    )

    # Konfirmasi mode AUTO sebelum arming
    mode_deadline = time.monotonic() + 10.0
    while time.monotonic() < mode_deadline:
        hb = conn.recv_match(type="HEARTBEAT", blocking=True, timeout=1.0)
        if hb is not None and hb.custom_mode == auto_mode_id:
            break
    else:
        raise TimeoutError("Gagal berpindah ke mode AUTO")

    conn.mav.command_long_send(
        conn.target_system,
        conn.target_component,
        mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM,
        0,
        1,
        0,
        0,
        0,
        0,
        0,
        0,
    )

    arm_deadline = time.monotonic() + 15.0
    while time.monotonic() < arm_deadline:
        hb = conn.recv_match(type="HEARTBEAT", blocking=True, timeout=1.0)
        if hb is not None and (hb.base_mode & mavutil.mavlink.MAV_MODE_FLAG_SAFETY_ARMED):
            print("[OK] Pesawat ARMED dalam mode AUTO.")
            return
    raise TimeoutError("Gagal arming dalam mode AUTO")


def main() -> int:
    parser = argparse.ArgumentParser(description="Upload misi QGC WPL 110 ke ArduPlane SITL")
    parser.add_argument(
        "--master",
        default="tcp:127.0.0.1:5762",
        help="Alamat MAVLink SITL (default: tcp:127.0.0.1:5762)",
    )
    parser.add_argument(
        "--mission",
        type=Path,
        default=Path(__file__).resolve().parent / "mission_drop.waypoints",
        help="Path file .waypoints (default: sitl/mission_drop.waypoints)",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        default=True,
        help="Baca kembali misi untuk memverifikasi presisi degE7",
    )
    parser.add_argument(
        "--no-verify",
        action="store_false",
        dest="verify",
        help="Lewati verifikasi readback",
    )
    parser.add_argument(
        "--arm-auto",
        action="store_true",
        help="Tunggu EKF siap, pindah ke mode AUTO, dan arm pesawat",
    )
    args = parser.parse_args()

    items = parse_qgc_waypoints(args.mission)
    print(f"[INFO] Memuat {len(items)} item misi dari {args.mission}")

    # Retry koneksi TCP beberapa kali jika SITL baru saja diluncurkan
    conn = None
    last_err: Exception | None = None
    for _ in range(15):
        try:
            conn = mavutil.mavlink_connection(args.master, source_system=250)
            wait_heartbeat(conn, timeout_s=4.0)
            break
        except Exception as exc:
            last_err = exc
            if conn is not None:
                conn.close()
                conn = None
            time.sleep(1.0)

    if conn is None:
        print(f"[ERROR] Gagal terhubung ke {args.master}: {last_err}", file=sys.stderr)
        return 1

    try:
        upload_mission(conn, items)
        print(f"[OK] {len(items)} item misi berhasil diunggah (MISSION_ITEM_INT).")
        if args.verify:
            verify_mission_readback(conn, items)
            print("[OK] Verifikasi readback misi cocok persis (presisi degE7).")
        if args.arm_auto:
            wait_prearm_and_arm_auto(conn)
    finally:
        conn.close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
