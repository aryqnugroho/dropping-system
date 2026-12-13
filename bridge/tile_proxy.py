"""Proxy tile peta (Satelit Esri & OpenStreetMap) dengan cache disk lokal untuk viewer 3D."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Dict

from aiohttp import ClientSession, ClientTimeout, web


REPO_ROOT = Path(__file__).resolve().parent.parent
TILE_CACHE_DIR = REPO_ROOT / "logs" / "tile_cache"

TILE_URLS: Dict[str, str] = {
    "osm": "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    "satellite": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
}

HTTP_SESSION_KEY = web.AppKey("tile_http_session", ClientSession)
TILE_SEM_KEY = web.AppKey("tile_sem", asyncio.Semaphore)


def _save_atomic(path: Path, payload: bytes) -> None:
    """Simpan tile peta secara atomik ke disk agar tidak korup saat pembacaan paralel."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(payload)
    tmp.replace(path)


async def handle_tile(request: web.Request) -> web.Response:
    """Sajikan tile peta dari cache disk lokal atau unduh dari upstream jika belum tersimpan."""
    layer = request.match_info["layer"]
    if layer not in TILE_URLS:
        return web.json_response({"ok": False, "error": "Layer peta tidak dikenal"}, status=400)
    try:
        z = int(request.match_info["z"])
        x = int(request.match_info["x"])
        y = int(request.match_info["y"])
    except ValueError:
        return web.json_response({"ok": False, "error": "Koordinat tile invalid"}, status=400)

    max_idx = 1 << z
    if not (0 <= z <= 19 and 0 <= x < max_idx and 0 <= y < max_idx):
        return web.json_response({"ok": False, "error": "Indeks tile di luar batas"}, status=400)

    cache_path = TILE_CACHE_DIR / layer / str(z) / str(x) / f"{y}.png"
    if cache_path.exists() and cache_path.stat().st_size > 0:
        data = await asyncio.to_thread(cache_path.read_bytes)
        ctype = "image/jpeg" if data.startswith(b"\xff\xd8") else "image/png"
        return web.Response(
            body=data,
            content_type=ctype,
            headers={"Cache-Control": "public, max-age=604800"},
        )

    url = TILE_URLS[layer].format(z=z, x=x, y=y)
    app = request.app
    session = app.get(HTTP_SESSION_KEY)
    if session is None:
        return web.Response(status=503, text="HTTP session belum siap")

    try:
        async with app[TILE_SEM_KEY]:
            async with session.get(url) as resp:
                if resp.status != 200:
                    return web.Response(status=502, text=f"Upstream tile HTTP {resp.status}")
                data = await resp.read()
    except Exception as exc:
        return web.Response(status=502, text=f"Gagal mengambil tile: {exc}")

    if not data:
        return web.Response(status=502, text="Tile kosong")

    await asyncio.to_thread(_save_atomic, cache_path, data)
    ctype = "image/jpeg" if data.startswith(b"\xff\xd8") else "image/png"
    return web.Response(
        body=data,
        content_type=ctype,
        headers={"Cache-Control": "public, max-age=604800"},
    )


def setup_tile_proxy(app: web.Application) -> None:
    """Daftarkan route `/api/tiles/...` dan lifecycle HTTP session ke aplikasi aiohttp."""
    app[TILE_SEM_KEY] = asyncio.Semaphore(12)
    app.router.add_get("/api/tiles/{layer}/{z}/{x}/{y}.png", handle_tile)

    async def on_startup(app_ref: web.Application) -> None:
        app_ref[HTTP_SESSION_KEY] = ClientSession(
            headers={"User-Agent": "KRTI-LELA-DropViewer/1.0 (+https://github.com/aryqnugroho/dropping-system)"},
            timeout=ClientTimeout(total=10.0),
        )

    async def on_cleanup(app_ref: web.Application) -> None:
        session = app_ref.get(HTTP_SESSION_KEY)
        if session is not None and not session.closed:
            await session.close()

    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
