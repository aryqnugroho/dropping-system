# Dokumentasi ESPYRO GCS — Live Ground Viewer (`viewer/index.html`)

**Tag rilis saat ini:** `gcs-v1.0.0`  
**Alamat lokal:** `http://127.0.0.1:5173/` (via Vite dev server yang terhubung ke `bridge/server.py` di `:8765`)

**ESPYRO Ground Viewer** adalah antarmuka monitoring 3D *real-time* untuk operasi pelepasan paket **KRTI LELA**. Halaman ini melengkapi **Mission Planner** dengan menjawab dua kebutuhan utama operator di lapangan maupun saat uji SITL:

1. **Memantau posisi, sikap pesawat, angin, dan prediksi jatuh secara visual dalam 3D** di atas citra satelit beresolusi tinggi tanpa berpindah-pindah tab.
2. **Mengubah titik target drop secara cepat & presisi (`degE7`)** tanpa harus membongkar ulang rencana waypoint misi di Mission Planner.

**File utama:** [`viewer/index.html`](../viewer/index.html), [`viewer/src/main.js`](../viewer/src/main.js), [`viewer/src/hud.js`](../viewer/src/hud.js), [`viewer/src/scene.js`](../viewer/src/scene.js), [`viewer/src/mapTiles.js`](../viewer/src/mapTiles.js), [`viewer/src/motionEngine.js`](../viewer/src/motionEngine.js), [`viewer/src/physics.js`](../viewer/src/physics.js), [`viewer/src/coords.js`](../viewer/src/coords.js), [`viewer/src/coordParser.js`](../viewer/src/coordParser.js).

---

## Alur Penggunaan (Sesi Terbang Live)

1. Jalankan `.\start.ps1` di root repositori (menyalakan **ArduPlane SITL**, **Python Bridge `:8765`**, dan **Vite Viewer `:5173`**).
2. Hubungkan **Mission Planner** ke `UDP 14550`, susun sirkuit terbang di tab **Plan**, lalu klik **Write WPs**. Waypoint otomatis tersinkronisasi ke viewer 3D (maks. 3 detik, atau instan lewat tombol **Sync Misi**).
3. Buka `http://127.0.0.1:5173/` dan pastikan badge koneksi di kanan atas berwarna hijau **`CONNECTED`**.
4. Masukkan koordinat target pada seksi **Dropping** (mendukung desimal titik, koma lokal Indonesia, DMS, maupun *paste* `Lat, Lon` sekaligus), lalu klik **Set Target Drop**.
5. Lakukan **Arm** dan **AUTO Takeoff** dari Mission Planner. Pantau **`Jarak Rilis`**, **`Time-to-Go`**, **`Cross-Track`**, **`Prediksi Miss`**, **`Sim Impact Miss`**, dan pesan **`Messages (STATUSTEXT)`**. Untuk menguji ulang pass berikutnya, tekan **Reset Servo**.

---

## Tampilan Antarmuka (`1440×900`)

Seluruh tangkapan layar berikut diambil dari aplikasi yang berjalan di `http://127.0.0.1:5173/` pada ukuran viewport desktop `1440×900`.

### 1. Tampilan Utama Live Monitoring
Tiga zona persisten: topbar (mode kamera, lapisan peta, skala 1:1, FPS, jumlah WP, status koneksi, Messages, tautan Log Viewer), panel kiri *resizable* (HUD PFD, grid telemetri 5×3, kartu Dropping & form target), dan viewport 3D dengan model `LELA.stl`, penanda `HOME`, vektor hidung/angin, dan target cincin merah di atas citra satelit Esri World Imagery.

![Tampilan Utama ESPYRO GCS](screenshots/gcs-01-overview.png)

### 2. Mode HUD Live Cam & Pop-up Messages (`STATUSTEXT`)
Saat tombol **`Live Cam`** dipilih, kartu HUD menampilkan panel sumber kamera (**`USB / Lokal`** atau **`Stream URL`** WebRTC WHEP / MJPEG / Video URL). Tombol **`Messages`** membuka pop-up riwayat pesan langsung dari ArduPlane di pojok kanan atas viewport tanpa mengganggu render WebGL.

![HUD Live Cam dan Pop-up Messages](screenshots/gcs-02-hud-livecam-messages.png)

### 3. HUD PFD Diperbesar Melayang
Tombol ikon *expand* pada kartu HUD melepaskan PFD dari panel kiri menjadi panel melayang besar di atas viewport 3D agar *artificial horizon*, pita *airspeed*, *altitude*, *heading*, dan status `ARMED`/`DISARMED` mudah dipantau dari jarak pandang operator.

![HUD PFD Diperbesar Melayang](screenshots/gcs-03-hud-expanded.png)

---

## Arsitektur Komunikasi & API (`bridge/server.py`)

Halaman ini berjalan berdampingan dengan **Mission Planner** (`UDP 14550`) melalui [`bridge/server.py`](../bridge/server.py) (`UDP 14551` ↔ `ws://127.0.0.1:8765/ws`):

- **Mode `LIVE` otomatis merekam `.tlog`** ke `logs/tlogs/live_YYYYMMDD_HHMMSS.tlog` (kompatibel Mission Planner & Log Viewer).
- **Heartbeat GCS `1 Hz`**: Bridge mengirim `MAV_TYPE_GCS` di `UDP 14551` agar ArduPilot mengirimkan `NAMED_VALUE_FLOAT` (`DRP_*`).
- **Stream rate ladder `COMMAND_ACK`-aware**: meminta laju pesan aman di bawah batas `0.8 × SCHED_LOOP_RATE` (`50 Hz → max 40 Hz`), dengan *fallback* otomatis:
  - `GLOBAL_POSITION_INT` (33) & `ATTITUDE` (30): `30 → 20 → 10 Hz`
  - `VFR_HUD` (74) & `SERVO_OUTPUT_RAW` (36): `20 → 10 Hz`
  - `WIND` (168): `5 → 2 Hz`
  - `SYS_STATUS` (1), `GPS_RAW_INT` (24), `NAV_CONTROLLER_OUTPUT` (62): `2 → 1 Hz`
  - `BATTERY_STATUS` (147) & `RC_CHANNELS` (65): `1 Hz`
- **Sinkronisasi misi otomatis**: polling `MISSION_REQUEST_LIST` setiap `3 detik` (atau instan saat tombol **Sync Misi** ditekan / ada pesan `STATUSTEXT` mengandung `"Mission"` atau `"WP"`).

### Perintah WebSocket & Endpoint REST

| Antarmuka | Fungsi |
| :--- | :--- |
| WS `set_target` / `POST /api/target` | Simpan target drop presisi `degE7` & kirim `DRP_TGT_WP=0`, `DRP_LAT_HI/LO`, `DRP_LON_HI/LO`, `DRP_TGT_ALT`, `DRP_TGT_ACT` |
| WS `reset_drop` / `POST /api/reset_drop` | Kirim `DRP_RESET = 1` ke Lua FC untuk mengunci ulang Servo 8 |
| WS `sync_mission` / `POST /api/sync_mission` | Paksa sinkronisasi ulang daftar waypoint langsung dari FC |
| `GET /api/status` | Status mode Bridge, jumlah klien WS, jumlah paket live, jumlah WP, target aktif |
| `GET /api/mission` | Daftar Home & Waypoint hasil sinkronisasi FC |
| `GET /api/tiles/{layer}/{z}/{x}/{y}.png` | Proxy tile peta Satelit/OSM ber-cache disk lokal (`logs/tile_cache/`) |

---

## Rincian Kontrol & Fitur Utama

### Kontrol Topbar
| Kontrol | Opsi / Perilaku |
| :--- | :--- |
| **Mode Kamera** | `Follow` (mengikuti UAV), `Chase` (belakang ekor), `Target` (fokus target drop), `Top` (tampak atas) |
| **Lapisan Peta** | `Satelit` (Esri World Imagery), `OSM` (OpenStreetMap), `Grid` (tanpa tile internet) |
| **Skala 1:1** | Toggle antara `visualScale: 10.0` (default agar kontras di peta satelit) dan skala fisik `1:1` |
| **Fokus UAV** | Tombol ikon bidik untuk mengembalikan kamera ke wahana |
| **Status Chips** | `FPS` render 3D, jumlah `WP` aktif di FC, serta badge koneksi (`CONNECTING` / `CONNECTED` / `RECONNECTING`) |
| **Messages** | Pop-up `STATUSTEXT` dengan lencana *unread count* (maks. 50 pesan terbaru; pesan `RELEASE!` disorot; tutup via `×` atau `Esc`) |
| **Log Viewer** | Membuka `/logs.html` di **tab baru** (`target="_blank"`) agar sesi monitoring live tidak terputus |

### Panel Kiri Resizable & Grid Telemetri 5×3
Lebar panel kiri dapat digeser lewat handle vertikal (`240–560 px`, klik ganda untuk reset ke `308 px`). Preferensi tersimpan di `localStorage` (`espyro.layout.leftWidth`) dan dipakai bersama oleh halaman Log Viewer.

| Baris | Kolom 1 | Kolom 2 | Kolom 3 |
| :--- | :--- | :--- | :--- |
| **1. Daya & GPS** | **Baterai** (`V` & `%`) | **Arus** (`A` & `mAh`) | **Status GPS** (`No GPS`, `No Fix`, `2D/3D/DGPS/RTK` + satelit) |
| **2. Kecepatan & Tinggi** | **AS** (*Airspeed*, `m/s`) | **GS** (*Groundspeed*, `m/s`) | **Altitude** (`m` AGL) |
| **3. Attitude** | **Roll** (`°`) | **Pitch** (`°`) | **Yaw** (`°`) |
| **4. Navigasi** | **Jarak Home** (`m` / `km`) | **Jarak WP** (`m` / `km`) | **WP Tujuan** (`WP N`) |
| **5. Misi & Link** | **Dist Traveled** (akumulasi jarak tempuh) | **Time in Air** (`MM:SS`) | **Sinyal** (`%` + sumber Radio/RC/Link) |

### Seksi Dropping & Input Target Drop Independen
- **4 kartu panduan dari `lua/drop_calc.lua`**: **`Jarak Rilis`** (`DRP_DIST`), **`Time-to-Go`** (`DRP_TGO`), **`Cross-Track`** (`DRP_XTK`), dan **`Prediksi Miss`** (`DRP_MISS`).
- **`Sim Impact Miss`**: hasil simulasi independen **3-DOF RK4** di browser ([`viewer/src/physics.js`](../viewer/src/physics.js)) memakai `DRP_RHO`, `servo_delay_s = 0.15 s`, dan `alt_rel_home_m`, dilengkapi komponen *along-track* (`A:`) dan *cross-track* (`C:`).
- **Format koordinat fleksibel** ([`viewer/src/coordParser.js`](../viewer/src/coordParser.js)): desimal titik (`-7.6185007`), koma lokal Indonesia (`-7,6185007`), DMS (`7°37'05.31"S`), serta *paste* pasangan `Lat, Lon` sekaligus ke kolom Latitude. Input dilindungi flag `targetFormDirty` agar broadcast metadata berkala tidak menimpa ketikan operator.
- **Tombol aksi**: **`Set Target Drop`**, **`Sync Misi`**, dan **`Reset Servo`** (`DRP_RESET = 1` + bersihkan visual drop 3D).

### Engine 3D, Peta Full-Indonesia & Motion Engine
- **Transformasi Koordinat ([`viewer/src/coords.js`](../viewer/src/coords.js))**: Local NED → Three.js Y-Up ($X = E$, $Y = -D = \text{Alt}_{\text{AGL}}$, $Z = -N$), rotasi attitude $R_{\text{Three}} = M\, R_{\text{NED}}\, M^T$. Model `assets/LELA.stl` (mm, rentang sayap `2020 mm`) diselaraskan dengan `unitScale: 0.001`, `cgOffsetMm: [310, 20, 0]`, dan `rotationOffsetDeg: [0, -90, 0]`.
- **Legenda 5 penanda 3D**: `#00e5ff` Jejak UAV · `#38bdf8` Vektor Angin/Hidung · `#eceef2` Titik Lepas · `#d29922` Prediksi/Impact · `#e5534b` Target Drop.
- **Motion Engine ([`viewer/src/motionEngine.js`](../viewer/src/motionEngine.js))**: *adaptive lookback delay* (`90–1250 ms`) + interpolasi **Cubic Hermite** dan **Quaternion SLERP** (`60–144 FPS`).
- **Peta Full-Indonesia ([`viewer/src/mapTiles.js`](../viewer/src/mapTiles.js))**: peta dasar permanen seluruh Indonesia (`z=6`, `tx=48..57, ty=30..34`) + dynamic LOD (`z=7..17`) LRU via [`bridge/tile_proxy.py`](../bridge/tile_proxy.py) (`logs/tile_cache/`). Seluruh tile peta di `y = 0` (`depthWrite: false, depthTest: false, renderOrder = z`) dan marker penerbangan di `renderOrder >= 25` untuk mencegah Z-fighting.

---

## Hasil Verifikasi Terakhir (29 Des 2026)

- **Build produksi**: `npm --prefix viewer run build` **lulus** (`3.72s`).
- **Otomatis (matematika, fisika JS, & API Bridge)**:
  - `node tests/test_viewer_math.mjs` **lulus** (`tFall=4.2369s, impactE=488.876m`).
  - `tests/verify_stage3_e2e.py`: **7/9 lulus** (`test_stl_asset_inspection`, `test_viewer_js_math_and_physics_match_python`, `test_wind_normalization_and_safety_configs`, `test_wp_target_mode_and_emergency_failsafe_config`, `test_extended_telemetry_mavlink_parsing`, `test_bin_parser_and_upload_endpoint`, `test_replay_timeline_security_and_upload_validation`).
  - **2 tes belum dapat dijalankan** pada sesi ini (`test_tlog_replay_contains_release_and_named_floats`, `test_bridge_http_and_websocket_replay`) karena file fixture `logs/tlogs/sitl_drop_*.tlog` hasil skrip Stage 2 belum tersedia di disk.
- **Browser (`1440×900`, Microsoft Edge headless CDP)**:
  - Halaman utama terhubung ke WebSocket (`CONNECTED`), tile satelit & model 3D `LELA.stl` ter-render tanpa console error (`[CONSOLE ERRORS] none`).
  - Pergantian HUD `PFD` ↔ `Live Cam`, pop-up `Messages`, dan *expand/dock* HUD melayang terverifikasi secara visual.
- **Catatan kecil yang teramati**: pada mode `Live Cam` sebelum ada sumber kamera aktif, teks placeholder sempat bertumpuk di belakang garis instrumen PFD (lihat gambar 2).
- **Belum diuji**: streaming kamera fisik USB/WHEP/MJPEG, uji terbang nyata dengan Pixhawk 6C Mini, dan eksekusi ulang 2 tes replay Stage 2.
