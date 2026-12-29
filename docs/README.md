# Dokumentasi Modul — ESPYRO Ground Viewer & KRTI LELA Dropping System

Indeks dokumentasi teknis berbahasa Indonesia untuk seluruh komponen inti pada repositori ini. Setiap modul dilengkapi penjelasan berbasis alur kerja, diagram/tangkapan layar nyata (`1440×900`), spesifikasi parameter aktual, serta catatan **Hasil Verifikasi Terakhir**.

## Daftar Dokumen

| Dokumen | Komponen / File Utama | Tag Rilis Terkait | Ringkasan Isi |
| :--- | :--- | :--- | :--- |
| [`lua.md`](lua.md) | `lua/drop_calc.lua`, `lua/modules/drop_config.lua` | — | Diagram alur Mermaid 3 lapis trigger & safety gates, integrator 3-DOF RK4, parameter `DRP_*` presisi `LUA_32BITS`, kontrol Servo 8, telemetri `NAMED_VALUE_FLOAT`, mode uji kampus, dan hasil verifikasi. |
| [`espyro-gcs.md`](espyro-gcs.md) | `viewer/index.html`, `viewer/src/main.js`, `viewer/src/hud.js` | `gcs-v1.0.0` | Alur pakai live bersama Mission Planner, 3 screenshot `1440×900`, HUD PFD/Live Cam, grid telemetri 5×3, input target drop independen, arsitektur Bridge/WebSocket, engine 3D & peta full-Indonesia, dan hasil verifikasi. |
| [`log-viewer.md`](log-viewer.md) | `viewer/logs.html`, `viewer/src/logs.js`, `viewer/src/logCatalog.js`, `viewer/src/logDiagnostics.js`, `viewer/src/chart.js`, `bridge/bin_io.py` | `log-viewer-v2.0.0` | Catatan perubahan mayor `v1.0.0 → v2.0.0`, alur evaluasi 4 langkah, 4 screenshot `1440×900` (`.tlog` & `.BIN`), grafik multi-sumbu interaktif, katalog 36 sinyal + preset kustom, diagnostik otomatis 5 topik, dan hasil verifikasi. |

## Struktur Folder `docs/`

```text
docs/
├── README.md                              # Indeks dokumentasi modul
├── lua.md                                 # Skrip Lua dropping controller + diagram alur Mermaid
├── espyro-gcs.md                          # Panduan & screenshot ESPYRO GCS (Live Monitor)
├── log-viewer.md                          # Panduan & screenshot ESPYRO Log Viewer (v2.0)
└── screenshots/                           # 7 tangkapan layar aktual (1440×900, data SITL nyata)
    ├── gcs-01-overview.png
    ├── gcs-02-hud-livecam-messages.png
    ├── gcs-03-hud-expanded.png
    ├── logs-01-eval-tlog.png
    ├── logs-02-telemetry-tab.png
    ├── logs-03-param-picker.png
    └── logs-04-bin-vibe-threshold.png
```

## Keterkaitan Antar Komponen

```text
ArduPlane 4.7.x (SITL / Pixhawk 6C Mini)
  └─ lua/drop_calc.lua + drop_config.lua (20 Hz)
       │  MAVLink UDP 14551 (Telemetry, WP Sync, DRP_*, Servo 8)
       ▼
Python Bridge (bridge/server.py)
  ├─ LIVE: WebSocket /ws + rekam .tlog otomatis ke logs/tlogs/
  ├─ Tile Proxy: /api/tiles/{layer}/{z}/{x}/{y}.png (cache lokal)
  └─ LOG PARSER: /api/upload_log (.tlog & .bin) + /api/replay_timeline
       │
       ├──► ESPYRO GCS (viewer/index.html)       ── live monitoring & set target drop
       └──► ESPYRO Log Viewer (viewer/logs.html) ── evaluasi pascaterbang & diagnostik
```

- **Panduan instalasi, menjalankan simulasi, & troubleshooting umum**: lihat [`../README.md`](../README.md).
- **Spesifikasi token desain UI/UX & layout**: lihat [`../DESIGN.md`](../DESIGN.md).
