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
from bridge.server import BridgeRuntime, build_app, split_e7  # noqa: E402
from bridge.tlog_io import load_tlog_timeline  # noqa: E402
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

            # Uji split_e7 & endpoint POST /api/target presisi 7 desimal
            assert split_e7(-79765432) == (-7976, -5432)
            assert split_e7(1105691234) == (110569, 1234)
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
