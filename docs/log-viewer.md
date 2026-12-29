# Dokumentasi ESPYRO Log Viewer (`viewer/logs.html`)

**Tag rilis saat ini:** `log-viewer-v2.0.0` (sebelumnya `log-viewer-v1.0.0`)  
**Alamat lokal:** `http://127.0.0.1:5173/logs.html` (dibuka dari tombol **Log Viewer** di topbar halaman utama)

**ESPYRO Log Viewer** adalah ruang kerja evaluasi pascaterbang untuk menganalisis log telemetri MAVLink (**`.tlog`**) maupun log DataFlash kartu SD (**`.bin`/`.BIN`**) secara visual dan terstruktur. Halaman ini menyelesaikan dua kendala evaluasi tim:

1. **Sulitnya melacak penyebab *miss* atau anomali** dari grafik mentah Mission Planner yang tersebar dan tidak sinkron dengan posisi 3D wahana.
2. **Perbedaan struktur pesan antara `.tlog` (MAVLink) dan `.bin` (DataFlash)** yang kini diseragamkan menjadi satu alur evaluasi otomatis.

**File utama:**
- Frontend: [`viewer/logs.html`](../viewer/logs.html), [`viewer/src/logs.js`](../viewer/src/logs.js), [`viewer/src/logCatalog.js`](../viewer/src/logCatalog.js), [`viewer/src/logDiagnostics.js`](../viewer/src/logDiagnostics.js), [`viewer/src/chart.js`](../viewer/src/chart.js).
- Backend: [`bridge/bin_io.py`](../bridge/bin_io.py), [`bridge/tlog_io.py`](../bridge/tlog_io.py), [`bridge/server.py`](../bridge/server.py).

---

## Alur Evaluasi Cepat (4 Langkah)

1. Klik tombol **`Upload Log`** di tengah topbar lalu pilih file **`.tlog`** (rekaman Bridge/MP) atau **`.bin`/`.BIN`** (DataFlash ArduPilot, maks. `128 MB`).
2. Periksa ringkasan penerbangan (**Durasi**, **Jarak**, **Alt Maks**, **Release**) dan badge status 5 topik di tab **`Evaluasi`** (`Aman`, `Cek`, `Risiko`, `Rilis`, `Info`).
3. Klik topik evaluasi atau dropdown **`Lompat momen...`** untuk langsung men-zoom grafik & memindahkan playhead ke momen krusial (`Takeoff`, `Final Pass`, `Release`, `Min AS/GS`, `Max XTK`, `Min Batt`, `Landing`).
4. Tekan **`+ Parameter`** untuk menambah/menghapus kurva dari katalog 36 sinyal, pindahkan sumbu `L`/`R`, atau simpan kombinasi favorit sebagai **Preset Kustom**.

---

## Tampilan Antarmuka (`1440×900`)

Seluruh tangkapan layar berikut direkam memakai data log SITL nyata (`live_20261227_165523.tlog` dan `00000035.BIN`) pada viewport desktop `1440×900`.

### 1. Evaluasi `.tlog` & Grafik Dropping (`live_20261227_165523.tlog`)
Mengunggah log `.tlog` (`1.23 MB`, durasi `03:21`, jarak `3.31 km`, alt maks `100.8 m`) otomatis mengaktifkan topik **Dropping** dan men-zoom ke jendela rilis `@ 02:53`. Di viewport 3D tampak lintasan penuh beserta busur jatuh paket simulasi dari pesawat, sementara grafik menunjukkan `DRP_DIST`, `DRP_XTK`, `DRP_MISS`, dan transisi `Servo 8` (`1975 → 1200 µs`) tepat di garis kuning **`REL`**.

![Evaluasi Log TLOG dan Grafik Dropping](screenshots/logs-01-eval-tlog.png)

### 2. Tab Telemetri 5×3, HUD PFD & Pop-up Pesan Interaktif
Tab **`Telemetri`** di panel kiri menyandingkan mini HUD PFD dengan grid 5×3 (+ **`Mode`** & **`Servo 8`**) yang mengikuti playhead secara presisi (`11.98 V · 72%`, `36.8 A`, `RTK Fix 10 sat`, `29.8 m/s`, `99.9 m`, `WP 6`, `2.46 km`, `01:23`, `100% Link`). Pop-up **`Pesan Log (Klik Lompat)`** di kanan atas memungkinkan operator mengklik baris pesan mana pun untuk langsung melakukan *seek* ke timestamp pesan tersebut.

![Tab Telemetri 5x3, HUD PFD, dan Pop-up Pesan](screenshots/logs-02-telemetry-tab.png)

### 3. Grafik Jalur & Speed + Parameter Picker Drawer
Saat memilih topik **`Jalur & Speed`**, grafik menampilkan pita transisi flight mode (`MANUAL` → `AUTO`), kurva `Airspeed`, `Groundspeed`, dan `Altitude AGL`, lengkap dengan garis batas putus-putus **`Stall 13.0 m/s`**. Drawer kanan *docked* (**`Parameter Grafik`**) menyediakan pencarian, filter kategori, tombol sumbu `L`/`R`, serta penyimpanan **Preset Kustom** tanpa menutupi viewport 3D.

![Grafik Jalur & Speed dengan Parameter Picker Drawer](screenshots/logs-03-param-picker.png)

### 4. Analisis DataFlash `.BIN`, Getaran IMU & Popover Ambang Evaluasi (`00000035.BIN`)
Mengunggah log DataFlash **`00000035.BIN`** (`01:47`, jarak `3.14 km`, alt maks `62.7 m`, `1× @ 01:36`) pada topik **`GPS & Sensor`** otomatis menampilkan kurva getaran **`Getaran X/Y/Z (IMU)`** beserta garis **`Batas Vibe 30`**. Ikon roda gigi di topbar membuka popover **`Ambang Evaluasi`** untuk menyesuaikan `Stall Speed`, `Jumlah Sel Baterai`, dan `Batas Habis per Sel`.

![Analisis DataFlash BIN, Getaran IMU, dan Popover Ambang Evaluasi](screenshots/logs-04-bin-vibe-threshold.png)

---

## Ringkasan Perubahan Mayor (`v1.0.0` → `v2.0.0`)

Perubahan besar pada rilis `log-viewer-v2.0.0` (commit `cd1d770`):

### Ditambahkan (`Added`)
- **Dukungan penuh log DataFlash `.bin`** melalui parser baru [`bridge/bin_io.py`](../bridge/bin_io.py) yang menyeragamkan output ke `TlogTimeline`, termasuk data `TECS`, `VIBE`, `RCOU`, `CMD` (waypoint misi), `XKF1/2`, `NKF1/2`, `BAT`, `RSSI`, dan `MSG`.
- **Mesin diagnostik otomatis 5 topik** ([`viewer/src/logDiagnostics.js`](../viewer/src/logDiagnostics.js)) dengan badge status (`Aman`, `Cek`, `Risiko`, `Rilis`, `Info`) serta popover **Ambang Evaluasi**.
- **Katalog 36 sinyal dalam 6 kategori** ([`viewer/src/logCatalog.js`](../viewer/src/logCatalog.js)) + **Parameter Picker Drawer** (panel kanan *docked*) dan **Preset Kustom** di `localStorage`.
- **Grafik multi-sumbu interaktif** ([`viewer/src/chart.js`](../viewer/src/chart.js)): dual Y-axis, zoom wheel berpusat di kursor, drag-pan, auto-follow playhead, pita flight mode, garis ambang diagnostik, marker vertikal `REL`, hover tooltip, dan dropdown **Lompat Momen**.
- **Tab `Telemetri` di panel kiri** berisi mini HUD PFD dan grid 5×3 (+ Mode & PWM Servo 8) yang mengikuti playhead.
- **Test otomatis tambahan**: [`tests/test_log_diagnostics.mjs`](../tests/test_log_diagnostics.mjs) dan perluasan [`tests/verify_stage3_e2e.py`](../tests/verify_stage3_e2e.py).

### Diubah (`Changed`)
- Tata letak `viewer/logs.html` diseragamkan dengan tema ESPYRO Light pada halaman utama, dengan tombol `Upload Log` terpusat di topbar dan dukungan `.tlog` maupun `.bin`.
- **Pop-up `Pesan`** (`STATUSTEXT`/`MSG`) interaktif: klik baris pesan untuk langsung *seek* ke timestamp pesan tersebut.
- Endpoint unggah memiliki alias `POST /api/upload_log` (mendukung `.tlog` dan `.bin`, batas ukuran `128 MB`).

### Diperbaiki (`Fixed`)
- Perbaikan jitter visual pada replay 3D ([`viewer/src/motionEngine.js`](../viewer/src/motionEngine.js), [`viewer/src/scene.js`](../viewer/src/scene.js)).
- Penilaian baterai minimum memprioritaskan fase *airborne* / *armed* agar penurunan tegangan saat baterai dicabut di meja (*bench*) tidak memicu peringatan palsu.

---

## Format Log & Pemrosesan Backend

| Aspek | `.tlog` ([`bridge/tlog_io.py`](../bridge/tlog_io.py)) | `.bin` ([`bridge/bin_io.py`](../bridge/bin_io.py)) |
| :--- | :--- | :--- |
| **Sumber** | Rekaman MAVLink Bridge (`logs/tlogs/`) / Mission Planner | Kartu SD flight controller (ArduPilot DataFlash) |
| **Pesan utama yang dibaca** | `GLOBAL_POSITION_INT`, `ATTITUDE`, `VFR_HUD`, `SERVO_OUTPUT_RAW`, `WIND`, `SYS_STATUS`, `BATTERY_STATUS`, `GPS_RAW_INT`, `NAV_CONTROLLER_OUTPUT`, `RC_CHANNELS`, `RADIO_STATUS`, `NAMED_VALUE_FLOAT` (`DRP_*`), `STATUSTEXT` | `MODE`, `POS`, `GPS`, `ATT`, `ARSP`, `CTUN`, `NTUN`, `TECS`, `RCOU`, `RSSI`, `BAT`, `VIBE`, `MSG`, `EV`, `STAT`, `ORGN`, `CMD`, `XKF1`, `XKF2`, `NKF1`, `NKF2`, `WIND` |
| **Waypoint misi** | Dari misi default / metadata | Dibaca langsung dari record `CMD` di dalam file `.bin` |
| **Data khas** | Telemetri Lua `DRP_*` lengkap (`DRP_STAT`, `DRP_DIST`, `DRP_XTK`, `DRP_MISS`, `DRP_TGO`, `DRP_RHO`) | Data getaran IMU `VIBE` (`VibeX/Y/Z`, clipping) & target energi `TECS` (`spdem`, `hdem`) |

### Endpoint Backend & Adaptive Downsampling
- `POST /api/upload_log` (alias `POST /api/upload_tlog`): menerima `multipart/form-data` (field `file`) maupun raw body (`X-Filename`), maksimal `128 MB`.
- `GET /api/replay_timeline?file=<nama.tlog>`: mengambil timeline `.tlog` yang tersimpan di server (cache LRU 3 file).
- **Adaptive downsampling** (`_timeline_sample_hz()` di [`bridge/server.py`](../bridge/server.py)):
  - `<= 2 MB`: **`20 Hz`** · `> 2 MB`: **`15 Hz`** · `> 10 MB`: **`10 Hz`** · `> 25 MB`: **`8 Hz`**
- Setelah payload JSON diterima sekali oleh browser, seluruh *scrubbing*, animasi 3D, HUD, dan grafik berjalan **100% lokal** di `requestAnimationFrame` (`60–144 FPS`).

---

## Kontrol Playback, Grafik & Pintasan Keyboard

- **Playback**: tombol **`Play` / `Pause`**, readout waktu `MM:SS.d / MM:SS.d`, scrubber dengan marker kuning `RELEASE` dan pita zoom (`scrubber-zoom-band`), pilihan kecepatan **`0.5x`**, **`1x`**, **`2x`**, **`4x`**.
- **Grafik Multi-Sumbu**:
  - **Dual Y-Axis (`L` / `R`)**: auto-range sesuai jendela zoom aktif (termasuk garis ambang).
  - **Scroll wheel**: zoom masuk/keluar berpusat di kursor (rentang minimum `3.0 s`).
  - **Drag horizontal**: geser (*pan*) saat dalam mode zoom; **double-click** atau **`Reset Zoom`** untuk kembali ke rentang penuh.
  - **Auto-follow playhead**: jendela zoom otomatis mengikuti playhead saat playback berjalan.
  - **Legend klik-toggle**: klik nama seri di atas grafik untuk menyembunyikan/menampilkan kurva.
- **Pintasan keyboard**:
  - `Space`: Play / Pause (saat fokus tidak berada di input/select/button).
  - `Esc`: menutup berurutan Parameter Drawer → Popover Ambang → Pop-up Pesan.

---

## Katalog 36 Sinyal (`viewer/src/logCatalog.js`)

Drawer kanan menampilkan 36 parameter dengan pencarian bebas, filter 6 kategori, label satuan, penanda `kosong` bila tidak tersedia di log, tombol sumbu **`L`/`R`**, palet kontras tinggi 10 warna (+ *golden-angle HSL* fallback), **`Reset ke topik aktif`**, serta penyimpanan **Preset Kustom** di `localStorage` (`espyro.logs.customPresets.v1`).

| Kategori | Parameter (Jumlah) | Sumber Utama |
| :--- | :--- | :--- |
| **Terbang & Angin** (10) | Airspeed (AS), Target Speed (TECS), Groundspeed (GS), Altitude AGL, Target Alt (TECS), Throttle, Kecepatan Angin, Arah Angin (Dari), Cross-Track Error (XTK), Jarak ke WP | `VFR_HUD`, `ARSP`, `TECS`, `POS`, `CTUN`, `WIND`, `XKF2`, `NTUN` |
| **Attitude & Kontrol** (5) | Roll (Aktual), Target Roll, Pitch (Aktual), Target Pitch, Yaw / Heading | `ATTITUDE`, `ATT`, `NAV_CONTROLLER_OUTPUT` |
| **Aktuator / Servo** (5) | Servo 1 (CH1), Servo 2 (CH2), Servo 3 (CH3 / Motor), Servo 4 (CH4), Servo 8 (Drop) | `SERVO_OUTPUT_RAW`, `RCOU` |
| **Daya** (4) | Tegangan Baterai, Arus Motor, Konsumsi Energi (`mAh`), Sisa Baterai (`%`) | `SYS_STATUS`, `BATTERY_STATUS`, `BAT` |
| **GPS, Link & Getaran** (6) | Satelit GPS, GPS HDOP, Kualitas Sinyal (`%`), Getaran X, Getaran Y, Getaran Z | `GPS_RAW_INT`, `GPS`, `RADIO_STATUS`, `RC_CHANNELS`, `RSSI`, `VIBE` |
| **Dropping** (6) | `DRP_DIST`, `DRP_XTK`, `DRP_MISS`, `DRP_TGO`, `DRP_RHO`, `DRP_STAT` | `NAMED_VALUE_FLOAT` (`.tlog`) |

**Perilaku adaptif topik**:
- Topik `Dropping` otomatis memakai fallback (`XTK`, `Kecepatan Angin`, `Altitude AGL`, `Servo 8`) bila file log tidak memuat `DRP_*` (mis. file `.bin`).
- Topik `GPS & Sensor` otomatis beralih menampilkan `Vibe X/Y/Z` ketika data getaran `.bin` terdeteksi.

---

## Mesin Diagnostik Otomatis & Ambang Default

Aturan penilaian otomatis pada [`viewer/src/logDiagnostics.js`](../viewer/src/logDiagnostics.js):

| Topik | Logika Penilaian | Status `Cek` (`warn`) | Status `Risiko` (`danger`) |
| :--- | :--- | :--- | :--- |
| **Dropping** | Cek `DRP_XTK` (atau fallback `xtrack_error_m`) saat rilis pertama | `|XTK| > 15.0 m` (`maxXtkWarnM`) | — *(valid & `<= 15 m`: `Rilis`; tanpa rilis: `Info`)* |
| **Jalur & Speed** | Cek minimum `AS` (fallback `GS`) & maks `|XTK|` fase *airborne* | `Min AS < 15.0 m/s` (`stall + margin 2.0`) atau `|XTK| > 15.0 m` | `Min AS < 13.0 m/s` (`stallSpeedMs`) |
| **Attitude & Servo** | Cek galat maks `|roll - nav_roll|`, `|pitch - nav_pitch|`, & saturasi servo `CH1/2/4` | Galat `> 12.0°` (`maxAttErrWarnDeg`) atau PWM `<= 1020 / >= 1980 µs` | — |
| **Daya & Propulsi** | Auto-deteksi jumlah sel (`<13.5V→3S`, `<18V→4S`, `<26.5V→6S`, lainnya `8S`) bila `cellCount=0`; cek tegangan min fase *airborne*/*armed* | `Min V < sel × 3.8 V` (`warnCellV`) | `Min V < sel × 3.7 V` (`minCellV`) |
| **GPS & Sensor** | Cek satelit GPS, HDOP, kualitas sinyal, getaran puncak IMU, dan `vibe_clip` | `Vibe >= 30 m/s²`, `HDOP > 2.0`, atau `sats < 8` | `vibe_clip > 0` atau `Vibe >= 60 m/s²` |

- **Ubah permanen (level proyek)**: edit `logDiagnostics` pada [`viewer/public/viewer_config.json`](../viewer/public/viewer_config.json).
- **Ubah sementara (browser lokal)**: klik ikon pengaturan di topbar untuk menimpa `Stall Speed`, `Jumlah Sel Baterai`, dan `Batas Habis per Sel` (`localStorage`: `espyro.logs.profile.v1`).

---

## Hasil Verifikasi Terakhir (29 Des 2026)

- **Otomatis**:
  - `node tests/test_log_diagnostics.mjs` **lulus** (`OK: logDiagnostics & logCatalog verified`).
  - `pytest tests/verify_stage3_e2e.py`: `test_bin_parser_and_upload_endpoint` dan `test_replay_timeline_security_and_upload_validation` **lulus** (total **7/9 lulus**; 2 tes replay `sitl_drop_*.tlog` belum dapat dijalankan karena fixture Stage 2 belum tersedia).
  - `npm --prefix viewer run build` **lulus** (`3.72s`).
- **Browser (`1440×900`, Microsoft Edge headless CDP)**:
  - Unggah nyata **`live_20261227_165523.tlog`** (`1.23 MB`): terdeteksi `TLOG`, durasi `03:21`, jarak `3.31 km`, alt maks `100.8 m`, `1× @ 02:53` (`XTK 2.9 m · Miss 3.2 m · Roll 5° · Angin 0.5 m/s`), `3S · Min 11.9 V`, `10 sat · HDOP 1.21 · Vibe 4 · Sig 100%`.
  - Unggah nyata **`00000035.BIN`** (`2.64 MB`): terdeteksi `BIN`, durasi `01:47`, jarak `3.14 km`, alt maks `62.7 m`, `1× @ 01:36` (`XTK 0.1 m · Roll 0° · Angin 0.5 m/s`), kurva `Getaran X/Y/Z` & `Batas Vibe 30` tampil rapi.
  - Seluruh interaksi (pindah topik, tab `Telemetri`, pop-up `Pesan`, drawer `Parameter`, popover `Ambang Evaluasi`) berjalan tanpa console error (`[CONSOLE ERRORS] none`).
- **Belum diuji**: unggah file log lapangan nyata berukuran sangat besar (`> 50 MB`) dari Pixhawk 6C Mini dan pengujian di layar tablet/mobile.
