"""Verifikasi Tahap 3: Bridge (LIVE & REPLAY .tlog), STEP/STL inspector, dan konsistensi physics.js."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import subprocess
import sys

from aiohttp.test_utils import TestClient, TestServer
import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from assets.convert_step import inspect_stl  # noqa: E402
from bridge.bin_io import load_bin_timeline, load_log_timeline  # noqa: E402
from bridge.server import BridgeRuntime, build_app, split_e7  # noqa: E402
from bridge.tlog_io import apply_mavlink_message, load_tlog_timeline, make_empty_state  # noqa: E402
from model.ref_model import PayloadParams, simulate_drop  # noqa: E402


def test_stl_asset_inspection() -> None:
    """Pastikan assets/LELA.stl terinspeksi bersih dengan dimensi 2020 mm span."""
    info = inspect_stl(REPO_ROOT / "assets" / "LELA.stl")
    assert info["triangles"] == 5256
    assert info["bbox"]["z_span"] == pytest.approx(2020.0, abs=0.5)
    assert info["bbox"]["x_span"] == pytest.approx(1059.16, abs=0.5)


def test_viewer_js_math_and_physics_match_python() -> None:
    """Jalankan test_viewer_math.mjs di Node dan bandingkan hasil RK4 JS vs Python ref_model."""
    proc = subprocess.run(
        ["node", str(REPO_ROOT / "tests" / "test_viewer_math.mjs")],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    assert "OK: JS physics & coords verified" in proc.stdout

    # Ekstrak impactE dari output JS dan bandingkan dengan ref_model.py (n0=0, e0=440)
    py_drop = simulate_drop((0.0, 20.0, 0.0), (0.0, 0.0, 0.0), 60.0, payload=PayloadParams())
    expected_e = 440.0 + py_drop.impact_e_m
    assert f"impactE={expected_e:.3f}m" in proc.stdout


def test_tlog_replay_contains_release_and_named_floats() -> None:
    """Pastikan .tlog rekaman Stage 2 memuat release servo8 >= 1800 dan DRP_* telemetry."""
    tlog_files = sorted((REPO_ROOT / "logs" / "tlogs").glob("sitl_drop_*.tlog"))
    assert tlog_files, "Belum ada file sitl_drop_*.tlog; jalankan verify_stage2_sitl_drop.py"

    tl = load_tlog_timeline(tlog_files[0])
    assert tl.duration_s > 10.0
    assert len(tl.frames) > 50
    assert len(tl.release_times_s) >= 1
    last_frame = tl.frames[-1]
    assert last_frame["servo8_pwm"] >= 1800
    assert "DRP_STAT" in last_frame["drop"]
    assert last_frame["drop"]["DRP_STAT"] == pytest.approx(3.0)


def test_bridge_http_and_websocket_replay() -> None:
    """Uji REST /api/*, /assets/LELA.stl, dan WebSocket REPLAY + seek di aiohttp TestClient."""
    tlog_files = sorted((REPO_ROOT / "logs" / "tlogs").glob("sitl_drop_*.tlog"))
    assert tlog_files, "Belum ada file sitl_drop_*.tlog"

    async def _run() -> None:
        runtime = BridgeRuntime(
            mode="replay",
            mavlink_addr="udpin:127.0.0.1:14551",
            tlog_path=tlog_files[0],
            mission_path=REPO_ROOT / "sitl" / "mission_drop.waypoints",
            record_live=False,
        )
        app = build_app(runtime)
        server = TestServer(app)
        client = TestClient(server)
        await client.start_server()
        try:
            r_status = await client.get("/api/status")
            assert r_status.status == 200
            st = await r_status.json()
            assert st["ok"] is True
            assert st["mode"] == "replay"
            assert st["duration_s"] > 10.0

            # Uji split_e7 & endpoint POST /api/target presisi 7 desimal (termasuk koma Indonesia & DMS)
            assert split_e7(-79765432) == (-7976, -5432)
            assert split_e7(1105691234) == (110569, 1234)
            assert split_e7(-76179999) == (-7617, -9999)
            r_tgt = await client.post(
                "/api/target",
                json={"lat": "-7.9765432", "lon": "110.5691234", "alt_rel_home_m": 2.5},
            )
            assert r_tgt.status == 200
            tgt_json = await r_tgt.json()
            assert tgt_json["ok"] is True
            assert tgt_json["target"]["lat_e7"] == -79765432
            assert tgt_json["target"]["lon_e7"] == 1105691234
            assert tgt_json["target"]["alt_rel_home_m"] == pytest.approx(2.5)

            r_comma = await client.post(
                "/api/target",
                json={"lat": "-7,6179999", "lon": "112,8460063", "alt_rel_home_m": 0.0},
            )
            assert r_comma.status == 200
            comma_json = await r_comma.json()
            assert comma_json["target"]["lat_e7"] == -76179999
            assert comma_json["target"]["lon_e7"] == 1128460063

            r_dms = await client.post(
                "/api/target",
                json={"lat": "7°37'05.31\"S", "lon": "112°50'45.62\"E", "alt_rel_home_m": 0.0},
            )
            assert r_dms.status == 200
            dms_json = await r_dms.json()
            assert abs(dms_json["target"]["lat_e7"] - (-76181417)) <= 2
            assert abs(dms_json["target"]["lon_e7"] - 1128460056) <= 2

            r_logo = await client.get("/assets/logo-espyro-putih.png")
            assert r_logo.status == 200
            assert len(await r_logo.read()) > 1000

            r_svg = await client.get("/assets/logo-espyro-putih.svg")
            assert r_svg.status == 200
            svg_txt = await r_svg.text()
            assert 'viewBox="4.43 4 880 615"' in svg_txt
            assert svg_txt.count("<path") == 4

            r_stl = await client.get("/assets/LELA.stl")
            assert r_stl.status == 200
            stl_bytes = await r_stl.read()
            assert len(stl_bytes) == 262884

            r_tl = await client.get("/api/replay_timeline")
            assert r_tl.status == 200
            tl_json = await r_tl.json()
            assert tl_json["ok"] is True
            assert len(tl_json["frames"]) > 50
            assert "pos_boot_ms" in tl_json["frames"][0]
            assert "att_boot_ms" in tl_json["frames"][0]

            r_bad_tile = await client.get("/api/tiles/invalid/1/0/0.png")
            assert r_bad_tile.status == 400

            async with client.ws_connect("/ws") as ws:
                meta = json.loads(await ws.receive_str())
                assert meta["type"] == "metadata"
                assert meta["mode"] == "replay"
                assert len(meta["mission"]["waypoints"]) == 8
                assert len(meta["release_events"]) >= 1

                # Seek ke akhir log setelah momen release
                await ws.send_str(json.dumps({"action": "seek", "time_s": meta["duration_s"]}))
                got_release_frame = False
                for _ in range(10):
                    raw = await ws.receive_str()
                    pkt = json.loads(raw)
                    if pkt.get("type") == "telemetry" and pkt["frame"]["servo8_pwm"] >= 1800:
                        got_release_frame = True
                        break
                assert got_release_frame, "Seek WebSocket tidak menghasilkan frame pasca-release"
        finally:
            await client.close()

    asyncio.run(_run())


def test_wind_normalization_and_safety_configs() -> None:
    """Verifikasi normalisasi arah angin 0..359, rate stream <= 40 Hz, dan aturan safety Lua > 30 m."""
    state = make_empty_state()

    class DummyWind:
        def __init__(self, direction: float, speed: float) -> None:
            self.direction = direction
            self.speed = speed

        def get_type(self) -> str:
            return "WIND"

    apply_mavlink_message(state, DummyWind(-90.1, 3.8))
    assert state["wind_from_deg"] == pytest.approx(269.9, abs=1e-6)
    apply_mavlink_message(state, DummyWind(-180.0, 0.0))
    assert state["wind_from_deg"] == pytest.approx(180.0, abs=1e-6)

    class DummyVfrHud:
        def __init__(self, airspeed: float, groundspeed: float, heading: float, throttle: int) -> None:
            self.airspeed = airspeed
            self.groundspeed = groundspeed
            self.heading = heading
            self.throttle = throttle

        def get_type(self) -> str:
            return "VFR_HUD"

    apply_mavlink_message(state, DummyVfrHud(19.5, 21.0, 92.0, 64))
    assert state["throttle"] == 64

    parm_txt = (REPO_ROOT / "sitl" / "lela_drop.parm").read_text(encoding="utf-8")
    assert "SERIAL1_BAUD     921" in parm_txt
    assert "SR1_EXTRA1      30" in parm_txt
    assert "SR1_POSITION    30" in parm_txt

    cfg_txt = (REPO_ROOT / "lua" / "modules" / "drop_config.lua").read_text(encoding="utf-8")
    assert "min_alt_agl_m = 30.0" in cfg_txt
    assert "min_alt_home_m = 30.0" in cfg_txt
    assert "require_post_takeoff = true" in cfg_txt

    lua_txt = (REPO_ROOT / "lua" / "drop_calc.lua").read_text(encoding="utf-8")
    assert "takeoff_cleared" in lua_txt
    assert "DRP_RHO" in lua_txt
    assert "rel_xtk" in lua_txt
    assert "set_servo_release(is_armed, alt_rel_home, h_agl, in_takeoff, takeoff_cleared)" in lua_txt


def test_wp_target_mode_and_emergency_failsafe_config() -> None:
    """Verifikasi parameter DRP_TGT_WP, fallback emergency 3-lapis, dan sinkronisasi Bridge."""
    cfg_txt = (REPO_ROOT / "lua" / "modules" / "drop_config.lua").read_text(encoding="utf-8")
    assert "default_lat_e7 = -76185007" in cfg_txt
    assert "default_lon_e7 = 1128459299" in cfg_txt
    assert "default_tgt_wp = 0" in cfg_txt
    assert "wp_poll_ms = 500" in cfg_txt
    assert "min_tgo_s = -1.5" in cfg_txt
    assert "near_tgt_ahead_m = 30.0" in cfg_txt
    assert "near_tgt_past_m = 25.0" in cfg_txt
    assert "max_crosstrack_m = 25.0" in cfg_txt
    assert "max_roll_deg = 25.0" in cfg_txt
    assert "drop_wp_index" not in cfg_txt

    lua_txt = (REPO_ROOT / "lua" / "drop_calc.lua").read_text(encoding="utf-8")
    assert 'param:add_table(PARAM_TABLE_KEY, "DRP_", 8)' in lua_txt
    assert '"TGT_WP"' in lua_txt
    assert "mission:get_item(" in lua_txt
    assert "mission:num_commands()" in lua_txt
    assert "(cur_wp == active_tgt_wp) or (cur_wp == active_tgt_wp + 1)" in lua_txt
    assert "drop_wp_index" not in lua_txt
    assert "wind_vec and wind_vec:x() or 0.0" in lua_txt
    assert "DROP: EMERGENCY RELEASE (NO-RK4)!" in lua_txt

    runtime = BridgeRuntime(
        mode="live",
        mavlink_addr="udpin:127.0.0.1:14551",
        tlog_path=None,
        mission_path=REPO_ROOT / "sitl" / "mission_drop.waypoints",
        record_live=False,
    )
    runtime.set_target("-7.6181431", "112.8505379", alt_rel_home_m=0.0)
    assert "DRP_TGT_WP" in runtime._pending_params
    assert runtime._pending_params["DRP_TGT_WP"]["value"] == 0.0


def test_extended_telemetry_mavlink_parsing() -> None:
    """Verifikasi parsing baterai, GPS, jarak WP, RSSI radio/RC, dan link quality (plus sentinel invalid)."""
    state = make_empty_state()

    class DummySysStatus:
        voltage_battery = 15840
        current_battery = 1235
        battery_remaining = 78
        drop_rate_comm = 250

        def get_type(self) -> str:
            return "SYS_STATUS"

    class DummyBatteryStatus:
        current_consumed = 1420
        current_battery = 1300
        battery_remaining = 77
        voltages = [3950, 3960, 3960, 3970, 65535]

        def get_type(self) -> str:
            return "BATTERY_STATUS"

    class DummyGps:
        fix_type = 3
        satellites_visible = 14
        eph = 92

        def get_type(self) -> str:
            return "GPS_RAW_INT"

    class DummyNav:
        wp_dist = 185.5
        nav_roll = 14.25
        nav_pitch = -2.5
        xtrack_error = 6.75

        def get_type(self) -> str:
            return "NAV_CONTROLLER_OUTPUT"

    class DummyServo:
        servo1_raw = 1480
        servo2_raw = 1520
        servo3_raw = 1650
        servo4_raw = 1505
        servo8_raw = 1100

        def get_type(self) -> str:
            return "SERVO_OUTPUT_RAW"

    class DummyRadio:
        rssi = 190

        def get_type(self) -> str:
            return "RADIO_STATUS"

    class DummyRc:
        rssi = 200

        def get_type(self) -> str:
            return "RC_CHANNELS"

    apply_mavlink_message(state, DummySysStatus())
    assert state["battery_v"] == pytest.approx(15.84)
    assert state["battery_a"] == pytest.approx(12.35)
    assert state["battery_pct"] == 78
    assert state["link_drop_pct"] == pytest.approx(2.5)

    apply_mavlink_message(state, DummyBatteryStatus())
    assert state["battery_mah"] == 1420
    # SYS_STATUS values stay primary when already populated
    assert state["battery_v"] == pytest.approx(15.84)
    assert state["battery_a"] == pytest.approx(12.35)
    assert state["battery_pct"] == 78

    apply_mavlink_message(state, DummyGps())
    assert state["gps_fix"] == 3
    assert state["gps_sats"] == 14
    assert state["gps_hdop"] == pytest.approx(0.92)

    apply_mavlink_message(state, DummyNav())
    assert state["wp_dist_m"] == pytest.approx(185.5)
    assert state["nav_roll_deg"] == pytest.approx(14.25)
    assert state["nav_pitch_deg"] == pytest.approx(-2.5)
    assert state["xtrack_error_m"] == pytest.approx(6.75)

    apply_mavlink_message(state, DummyServo())
    assert state["servo1_pwm"] == 1480
    assert state["servo2_pwm"] == 1520
    assert state["servo3_pwm"] == 1650
    assert state["servo4_pwm"] == 1505
    assert state["servo8_pwm"] == 1100

    apply_mavlink_message(state, DummyRadio())
    assert state["radio_rssi"] == 190

    apply_mavlink_message(state, DummyRc())
    assert state["rc_rssi"] == 200

    # Fallback BATTERY_STATUS + invalid sentinel ignoring
    empty = make_empty_state()

    class DummyInvalidSys:
        voltage_battery = 65535
        current_battery = -1
        battery_remaining = -1
        drop_rate_comm = 0

        def get_type(self) -> str:
            return "SYS_STATUS"

    class DummyInvalidGps:
        fix_type = 1
        satellites_visible = 255
        eph = 65535

        def get_type(self) -> str:
            return "GPS_RAW_INT"

    class DummyInvalidRadio:
        rssi = 255

        def get_type(self) -> str:
            return "RADIO_STATUS"

    apply_mavlink_message(empty, DummyInvalidSys())
    assert empty["battery_v"] is None
    assert empty["battery_a"] is None
    assert empty["battery_pct"] == -1

    apply_mavlink_message(empty, DummyBatteryStatus())
    assert empty["battery_v"] == pytest.approx(15.84)
    assert empty["battery_a"] == pytest.approx(13.0)
    assert empty["battery_pct"] == 77
    assert empty["battery_mah"] == 1420

    apply_mavlink_message(empty, DummyInvalidGps())
    assert empty["gps_fix"] == 1
    assert empty["gps_sats"] == 0
    assert empty["gps_hdop"] is None

    apply_mavlink_message(empty, DummyInvalidRadio())
    assert empty["radio_rssi"] is None


def _build_synthetic_bin(path: Path) -> None:
    """Bangun file DataFlash .bin sintetis valid untuk menguji bridge/bin_io.py."""
    import struct

    def df_fmt(mtype: int, name: str, fmt: str, cols: str) -> bytes:
        py_fmt = "<" + fmt.replace("Q", "Q").replace("L", "i").replace("Z", "64s").replace("n", "4s").replace("N", "16s")
        # Map DataFlash format characters to struct size
        size_map = {"B": 1, "b": 1, "H": 2, "h": 2, "I": 4, "i": 4, "L": 4, "f": 4, "Q": 8, "Z": 64, "n": 4, "N": 16}
        length = 3 + sum(size_map[ch] for ch in fmt)
        return (
            b"\xa3\x95\x80"
            + struct.pack(
                "<BB4s16s64s",
                mtype,
                length,
                name.encode("ascii"),
                fmt.encode("ascii"),
                cols.encode("ascii"),
            )
        )

    def df_pkt(mtype: int, st_fmt: str, *vals) -> bytes:
        return b"\xa3\x95" + bytes([mtype]) + struct.pack("<" + st_fmt, *vals)

    chunks = [
        # FMT self-definition + message schemas
        df_fmt(0x80, "FMT", "BBnNZ", "Type,Length,Name,Format,Columns"),
        df_fmt(1, "ORGN", "QBLLf", "TimeUS,Type,Lat,Lng,Alt"),
        df_fmt(2, "CMD", "QHHHLLf", "TimeUS,CTot,CNum,CId,Lat,Lng,Alt"),
        df_fmt(3, "MODE", "QBB", "TimeUS,Mode,ModeNum"),
        df_fmt(4, "EV", "QB", "TimeUS,Id"),
        df_fmt(5, "POS", "QLLfff", "TimeUS,Lat,Lng,Alt,RelHomeAlt,RelOriginAlt"),
        df_fmt(6, "GPS", "QBBBffLLf", "TimeUS,I,Status,NSats,HDop,Spd,Lat,Lng,Alt"),
        df_fmt(7, "ATT", "Qfffff", "TimeUS,DesRoll,Roll,DesPitch,Pitch,Yaw"),
        df_fmt(8, "ARSP", "QBf", "TimeUS,I,Airspeed"),
        df_fmt(9, "CTUN", "Qff", "TimeUS,ThO,As"),
        df_fmt(10, "NTUN", "Qff", "TimeUS,WpDist,XT"),
        df_fmt(11, "BAT", "QBfff", "TimeUS,Inst,Volt,Curr,CurrTot"),
        df_fmt(12, "RCOU", "QHHHHH", "TimeUS,C1,C2,C3,C4,C8"),
        df_fmt(13, "VIBE", "QBfffI", "TimeUS,IMU,VibeX,VibeY,VibeZ,Clip"),
        df_fmt(14, "MSG", "QZ", "TimeUS,Message"),
        df_fmt(15, "TECS", "Qff", "TimeUS,hdem,spdem"),
        # Data records
        df_pkt(1, "QBii f".replace(" ", ""), 1_000_000, 0, -76181431, 1128460063, 15.0),
        df_pkt(2, "QHHHiif", 1_050_000, 2, 0, 16, -76181431, 1128460063, 15.0),
        df_pkt(2, "QHHHiif", 1_060_000, 2, 1, 16, -76185007, 1128459299, 60.0),
        df_pkt(3, "QBB", 1_100_000, 10, 10),  # AUTO
        df_pkt(4, "QB", 1_100_000, 10),       # Armed
        df_pkt(6, "QBBBffiif", 1_200_000, 0, 3, 14, 0.9, 18.5, -76181431, 1128460063, 75.0),
        df_pkt(5, "Qiifff", 1_200_000, -76181431, 1128460063, 75.0, 60.0, 60.0),
        df_pkt(7, "Qfffff", 1_200_000, 10.0, 8.5, 2.0, 1.5, 90.0),
        df_pkt(8, "QBf", 1_200_000, 0, 17.2),
        df_pkt(9, "Qff", 1_200_000, 0.62, 17.2),
        df_pkt(10, "Qff", 1_200_000, 250.0, 4.25),
        df_pkt(11, "QBfff", 1_200_000, 0, 23.4, 18.5, 420.0),
        df_pkt(12, "QHHHHH", 1_200_000, 1490, 1510, 1680, 1500, 1100),
        df_pkt(13, "QBfffI", 1_200_000, 0, 12.5, 14.0, 32.5, 0),
        df_pkt(15, "Qff", 1_200_000, 60.0, 18.0),
        # Snapshot frame after all 1.2s sensors populated
        df_pkt(5, "Qiifff", 1_500_000, -76182000, 1128460000, 75.0, 60.0, 60.0),
        # Release event 3s later
        df_pkt(5, "Qiifff", 4_200_000, -76185007, 1128459299, 75.0, 60.0, 60.0),
        df_pkt(12, "QHHHHH", 4_200_000, 1500, 1500, 1680, 1500, 1900),
        df_pkt(14, "Q64s", 4_200_000, b"DROP: RELEASE!"),
    ]
    path.write_bytes(b"".join(chunks))


def test_bin_parser_and_upload_endpoint(tmp_path: Path) -> None:
    """Verifikasi load_bin_timeline (.bin DataFlash) dan POST /api/upload_log menerima .bin."""
    import math

    bin_file = tmp_path / "flight_test.bin"
    _build_synthetic_bin(bin_file)

    tl = load_log_timeline(bin_file)
    assert tl.log_format == "bin"
    assert len(tl.frames) >= 2
    assert tl.home is not None
    assert tl.home["lat_e7"] == -76181431
    assert len(tl.waypoints) == 2
    assert len(tl.release_times_s) >= 1

    f_air = tl.frames[-1]
    assert f_air["mode"] == "AUTO"
    assert f_air["armed"] is True
    assert f_air["roll"] == pytest.approx(math.radians(8.5), abs=1e-4)
    assert f_air["pitch"] == pytest.approx(math.radians(1.5), abs=1e-4)
    assert f_air["nav_roll_deg"] == pytest.approx(10.0, abs=1e-2)
    assert f_air["xtrack_error_m"] == pytest.approx(4.25, abs=1e-2)
    assert f_air["throttle"] == 62
    assert f_air["battery_v"] == pytest.approx(23.4, abs=1e-2)
    assert f_air["vibe_z"] == pytest.approx(32.5, abs=1e-2)
    assert f_air["tecs_sp_dem"] == pytest.approx(18.0, abs=1e-2)
    assert f_air["servo1_pwm"] == 1500
    assert f_air["servo8_pwm"] == 1900
    assert any(fr["servo1_pwm"] == 1490 for fr in tl.frames)

    # Pastikan file .bin bisa dihapus bersih di Windows setelah close()
    raw_bytes = bin_file.read_bytes()
    bin_file.unlink()
    assert not bin_file.exists()

    async def _run() -> None:
        runtime = BridgeRuntime(
            mode="live",
            mavlink_addr="udpin:127.0.0.1:14551",
            tlog_path=None,
            mission_path=REPO_ROOT / "sitl" / "mission_drop.waypoints",
            record_live=False,
        )
        app = build_app(runtime)
        server = TestServer(app)
        client = TestClient(server)
        await client.start_server()
        try:
            r_bin = await client.post(
                "/api/upload_tlog",
                data=raw_bytes,
                headers={"X-Filename": "real_flight.bin"},
            )
            assert r_bin.status == 200
            body = await r_bin.json()
            assert body["ok"] is True
            assert body["log_format"] == "bin"
            assert len(body["waypoints"]) == 2
            assert len(body["frames"]) >= 2

            r_alias = await client.post(
                "/api/upload_log",
                data=raw_bytes,
                headers={"X-Filename": "real_flight_alias.bin"},
            )
            assert r_alias.status == 200
        finally:
            await client.close()

    asyncio.run(_run())


def test_replay_timeline_security_and_upload_validation() -> None:
    """Pastikan ?file= menolak path traversal dan /api/upload_tlog menolak payload kosong/bukan .tlog."""

    async def _run() -> None:
        runtime = BridgeRuntime(
            mode="live",
            mavlink_addr="udpin:127.0.0.1:14551",
            tlog_path=None,
            mission_path=REPO_ROOT / "sitl" / "mission_drop.waypoints",
            record_live=False,
        )
        app = build_app(runtime)
        server = TestServer(app)
        client = TestClient(server)
        await client.start_server()
        try:
            r_trav = await client.get("/api/replay_timeline?file=../bad.tlog")
            assert r_trav.status == 400

            r_ext = await client.get("/api/replay_timeline?file=notes.txt")
            assert r_ext.status == 400

            r_empty = await client.post(
                "/api/upload_tlog",
                data=b"",
                headers={"X-Filename": "empty.tlog"},
            )
            assert r_empty.status == 400

            r_bad_ext = await client.post(
                "/api/upload_tlog",
                data=b"abc",
                headers={"X-Filename": "bad.txt"},
            )
            assert r_bad_ext.status == 400
        finally:
            await client.close()

    asyncio.run(_run())
