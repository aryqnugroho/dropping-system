# Simulasi Sistem Dropping Paket UAV Fixed-Wing — KRTI LELA

Lingkungan simulasi *end-to-end* untuk memvalidasi algoritma pelepasan paket (*payload drop*) berbasis skrip Lua di flight controller **ArduPlane 4.7.x** (target hardware: **Pixhawk 6C Mini**, ArduPlane 4.7.3 stable) sebelum uji terbang lapangan.

> **Peringatan Keselamatan & Batasan Simulasi**
> Repositori ini adalah **lingkungan simulasi SITL saja** dan **tidak boleh langsung dipakai untuk terbang nyata tanpa uji jatuh (*drop test*) dan kalibrasi lapangan**.
> - Profil angin diasumsikan seragam dari ketinggian lepas hingga permukaan tanah sesuai estimasi EKF (`ahrs:wind_estimate()`), tanpa memodelkan *wind shear* vertikal maupun turbulensi permukaan.
> - Paket dimodelkan sebagai benda titik 3-DOF berdrag kuadratik isotropik ($\mathbf{a}_d = -\frac{1}{2m}\rho C_d A \|\mathbf{v}_{\text{rel}}\|\mathbf{v}_{\text{rel}}$) tanpa gaya angkat, *tumbling* aerodinamis, maupun gangguan aliran baling-baling (*propwash*) saat separasi.
> - Nilai efektif $C_d A$ dan kompensasi `servo_delay` wajib dikalibrasi melalui uji jatuh nyata.

---

## Arsitektur Sistem & Alur Data

```text
+------------------------------------+      UDP 14550      +----------------------------+
| ArduPlane 4.7.x SITL               | ------------------> | Mission Planner (Windows)  |
|  ├─ sitl/plane_base.parm           |   (buat WP & AUTO)  |  Tab Plan + Flight Data    |
|  ├─ sitl/lela_drop.parm            |                     +----------------------------+
|  └─ scripts/drop_calc.lua (20 Hz)  |      UDP 14551      +----------------------------+
|     └─ modules/drop_config.lua     | <=================> | Python Bridge (aiohttp)    |
+------------------------------------+  Telemetri, Sync WP |  ├─ Mode LIVE (+ .tlog)    |
                 ^                      & Set DRP_* Target |  └─ Mode REPLAY (.tlog)    |
                 | TCP 5762                                +--------------+-------------+
        sitl/upload_mission.py                                            | WebSocket /ws
        (opsional upload CLI)                                             v
                                                           +----------------------------+
                                                           | Three.js 3D Viewer (Vite)  |
                                                           |  ├─ /assets/LELA.stl       |
                                                           |  ├─ Input Target Lat/Lon   |
                                                           |  └─ Animasi Jatuh & HUD    |
                                                           +----------------------------+
```

| Komponen | Port / Alamat | Fungsi |
| :--- | :--- | :--- |
| **Mission Planner** | `UDP 14550` | Telemetri GCS, unggah waypoint dari tab *Plan*, serta perintah *Arm* & *AUTO Takeoff* |
| **Bridge MAVLink** | `UDP 14551` | Menerima telemetri SITL, menyinkronkan waypoint dari FC, & mengirim target `DRP_*` |
| **Upload / Test CLI** | `TCP 5762` | Koneksi cadangan untuk skrip Python `sitl/upload_mission.py` & verifikasi otomatis |
| **WebSocket Server** | `ws://127.0.0.1:8765/ws` | Aliran telemetri JSON `LIVE` / `REPLAY` dan kontrol target ke browser |
| **Viewer 3D Web** | `http://127.0.0.1:5173` | Visualisasi 3D wahana `LELA.stl`, waypoint misi, target drop, & animasi jatuh paket |

---

## Persiapan Perangkat dari Nol (Panduan Lengkap)

Bagian ini disiapkan agar siapa saja (termasuk anggota tim baru) bisa langsung menjalankan simulasi di laptop masing-masing.

### A. Perangkat Lunak yang Harus Dipasang (Windows — Direkomendasikan)

1. **Git**: Unduh dari [git-scm.com](https://git-scm.com/downloads) (pilih *Next* sampai selesai).
2. **Python 3.10 – 3.12 (64-bit)**:
   - Unduh dari [python.org](https://www.python.org/downloads/windows/) (**disarankan Python 3.10 atau 3.11** karena `pymavlink` & `numpy` sudah memiliki *prebuilt wheel* stabil; Python 3.15+ sering belum tersedia *wheel* siap pakai).
   - Saat instalasi, **centang `"Add python.exe to PATH"`**.
3. **Node.js LTS (>= 20)**:
   - Unduh dari [nodejs.org](https://nodejs.org/) (versi LTS).
4. **Mission Planner**:
   - Unduh dan pasang dari [firmware.ardupilot.org/Tools/MissionPlanner](https://firmware.ardupilot.org/Tools/MissionPlanner/).

### B. Langkah Instalasi di Laptop Baru (Windows PowerShell)

1. **Izinkan eksekusi skrip PowerShell lokal** (cukup sekali seumur hidup pada Windows baru):
   ```powershell
   Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
   ```
2. **Clone repositori dan masuk ke foldernya**:
   ```powershell
   git clone https://github.com/aryqnugroho/dropping-system.git
   cd dropping-system
   ```
3. **Buat virtual environment Python (`.venv`) dan pasang dependensi**:
   - Cek versi Python yang terpasang di laptop Anda:
     ```powershell
     py -0p
     ```
   - Jika Anda punya Python 3.10 / 3.11 / 3.12, pakai versi tersebut (contoh untuk 3.10):
     ```powershell
     py -3.10 -m venv .venv
     ```
     *(Jika hanya ada satu Python versi 3.10–3.12 sebagai default, cukup jalankan `python -m venv .venv`.)*
   - Pasang library Python (`pymavlink`, `aiohttp`, `numpy`, `pytest`):
     ```powershell
     .\.venv\Scripts\python.exe -m pip install --upgrade pip
     .\.venv\Scripts\python.exe -m pip install -r requirements.txt
     ```
4. **Pasang dependensi web Viewer 3D (Three.js + Vite)**:
   ```powershell
   cd viewer
   npm install
   cd ..
   ```
5. **Unduh binary ArduPlane SITL 4.7.x (`PlaneStable`)** *(opsional, otomatis diunduh saat `.\start.ps1` dijalankan pertama kali)*:
   ```powershell
   .\sitl\setup_sitl.ps1
   ```
   Skrip ini mengunduh `ArduPlane.exe` + DLL Cygwin resmi ArduPilot ke `sitl/bin/` (terisolasi dari folder Mission Planner Anda).

> **Catatan Keamanan File `.env`**:
> Jika ingin memakai variabel lingkungan kustom, salin [`.env.example`](.env.example) menjadi `.env`. **Jangan pernah menaruh token, API key, atau kredensial pribadi ke file yang di-track Git** (`.env` sudah diblokir otomatis di [`.gitignore`](.gitignore)).

### C. Instalasi Alternatif di Linux / WSL2

Jika menggunakan Linux atau WSL2 (butuh clone source ArduPilot pada tag `Plane-4.7.3` yang sudah bisa build SITL):
```bash
git clone https://github.com/aryqnugroho/dropping-system.git
cd dropping-system
cp .env.example .env   # sesuaikan ARDUPILOT_DIR & MP_HOST (di WSL2, MP_HOST = IP host Windows)
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
(cd viewer && npm install)
```

---

## Cara Menjalankan Simulasi (Langkah demi Langkah)

### 1. Mode LIVE Lengkap (Stay di Awal + Mission Planner + Web 3D Viewer)

Jalankan dari PowerShell di folder root `dropping-system`:
```powershell
.\start.ps1
```
Atau di Linux/WSL2:
```bash
./start.sh
```

Secara default, simulasi berjalan dalam posisi **stay di awal** (pesawat *idle* dan *disarmed* di titik Home `-7.6181431, 112.8460063`, `15 m MSL`, heading awal `10°` searah lurus utara runway tanpa mengunggah misi bawaan terlebih dahulu), sehingga Anda bebas merancang misi sendiri:

1. **Hubungkan Mission Planner**:
   - Buka aplikasi **Mission Planner**.
   - Di pojok kanan atas pilih **`UDP`** lalu klik **`Connect`**.
   - Masukkan port **`14550`** lalu klik **OK**.
2. **Buat Waypoint Misi Sendiri di Mission Planner**:
   - Masuk ke tab **Plan**.
   - Tambahkan urutan misi Anda: misalnya `TAKEOFF` (WP 1, misal pitch `15°`, alt `60 m`), lalu waypoint belokan/downwind, lalu leg **approach lurus** melewati area target, dan `LOITER_UNLIM` di akhir.
   - Klik **Write WPs** untuk mengirim misi ke flight controller (SITL).
3. **Buka Viewer 3D & Masukkan Target Drop (Lat / Lon)**:
   - Buka browser ke **`http://127.0.0.1:5173`**.
   - Pastikan badge status di kanan atas berwarna hijau **`CONNECTED`**.
   - Jalur waypoint yang Anda tulis di Mission Planner akan terbaca otomatis dari FC (`Misi FC: X WP`) dan tampil sebagai garis & titik biru.
   - Pada panel **Target Drop (Lat / Lon)** di sisi kanan layar:
     - Isi **Latitude (deg)** dan **Longitude (deg)** titik sasaran dropping (contoh: `-7.6181431` dan `112.8505379`), serta **Elevasi Tanah Rel. Home (m)** (`0.0` jika datar setinggi Home).
     - Peta tanah 3D otomatis menampilkan citra **Satelit** (dengan opsi **OSM** dan **Grid**) berjangkauan luas yang tergeoreferensi tepat ke lokasi Home, dengan cache disk otomatis di `logs/tile_cache/`.
     - Klik **Set Target Drop**. Penanda bullseye merah **`TARGET DROP`** akan berpindah ke koordinat tersebut dan parameter `DRP_LAT_HI/LO`, `DRP_LON_HI/LO` langsung terkirim ke `drop_calc.lua` di FC.
4. **Terbangkan Misi (`AUTO Takeoff`) dari Mission Planner**:
   - Pindah ke tab **Flight Data** $\rightarrow$ subtab **Actions**.
   - Klik **Arm/Throttle**, ubah mode ke **AUTO**, lalu klik **Set Mode** (atau klik **Auto** / **Restart Mission**).
   - Pesawat akan lepas landas otomatis, terbang mengikuti waypoint Anda, dan saat memasuki leg final lurus menuju **Target Drop**, `drop_calc.lua` menghitung titik lepas RK4 secara *real-time* dan memicu **Servo 8** (`1100` $\rightarrow$ `1900 µs`).
   - Di Viewer 3D, objek balok paket oranye akan muncul, jatuh mengikuti lintasan balistik + angin, lalu menampilkan **Sim Impact Miss** (total, *along-track*, dan *cross-track*) dibanding target!

#### Opsi Tambahan `start.ps1` (Untuk Uji Cepat)
| Contoh Perintah | Fungsi |
| :--- | :--- |
| `.\start.ps1 -WindSpeed 5 -WindDir 270` | Menyalakan simulasi dengan angin `5 m/s` bertiup **dari Barat (`270°`)** |
| `.\start.ps1 -WindSpeed 4 -WindDir 0 -Speedup 2` | Angin `4 m/s` dari Utara (`0°`), simulasi `2x` lebih cepat |
| `.\start.ps1 -UploadMission $true` | Langsung mengunggah misi uji bawaan (`sitl/mission_drop.waypoints`) saat start |
| `.\start.ps1 -UploadMission $true -ArmAuto` | Mengunggah misi bawaan lalu langsung *Arm* + *AUTO Takeoff* otomatis |
| `.\start.ps1 -HomeLat -7.9770000 -HomeLon 110.5640000 -HomeAlt 185` | Mengganti titik Home SITL secara custom tanpa mengubah skrip |
| `.\start.ps1 -SitlOnly` | Menyalakan SITL + Mission Planner saja tanpa Bridge & Web Viewer |

### 2. Mode REPLAY `.tlog` (Tanpa Menyalakan SITL)

Setiap penerbangan di mode LIVE otomatis direkam ke `logs/tlogs/live_*.tlog`. Anda dapat memutar ulang rekaman `.tlog` (seperti *UAV Log Viewer* 3D) tanpa menyalakan SITL:
```powershell
.\start.ps1 -Mode replay
```
Atau langsung pilih file log tertentu:
```powershell
.\start.ps1 -Mode replay -Tlog logs\tlogs\sitl_drop_tailwind.tlog
```
Buka **`http://127.0.0.1:5173`** lalu gunakan tombol **Play/Pause**, slider timeline, pemilih file log di toolbar atas, serta kecepatan **`0.25x` – `4x`**.

---

## Panduan Fitur & Elemen Visual ESPYRO Ground Viewer

**ESPYRO Ground Viewer** (`http://127.0.0.1:5173`) dirancang untuk memantau telemetri 3D wahana secara *real-time* sekaligus mengelola target dropping independen dari waypoint Mission Planner.

### 1. Toolbar Atas (Navigasi & Pengaturan Tampilan)
| Kontrol / Chip | Fungsi |
| :--- | :--- |
| **`LIVE` / `REPLAY`** | Beralih antara telemetri langsung SITL (`UDP 14551`) atau pemutaran ulang rekaman `.tlog` di `logs/tlogs/`. |
| **Dropdown `Log`** | *(Muncul di mode `REPLAY`)* Memilih file rekaman `.tlog` yang ingin diputar. |
| **Kamera (`Orbit`, `Follow`, `Chase`, `Target`, `Top`)** | **`Orbit`**: putar bebas sekitar titik fokus; **`Follow`**: kamera mengikuti translasi pesawat secara halus; **`Chase`**: kamera membuntuti ekor pesawat sesuai attitude; **`Target`**: fokus ke bullseye target drop; **`Top`**: tampilan tegak lurus dari atas (*top-down*). |
| **Lapisan Peta (`Satelit`, `OSM`, `Grid`)** | **`Satelit`**: citra Esri World Imagery se-Indonesia (`z=6` Sabang–Merauke + LOD dinamis hingga `z=17`, cache lokal di `logs/tile_cache/`); **`OSM`**: peta jalan OpenStreetMap; **`Grid`**: kisi koordinat gelap ringan tanpa peta foto. |
| **`Skala 1:1`** | Toggle ukuran model 3D `LELA.stl` & balok paket antara skala diperbesar (`10x`/`11x` agar mudah terlihat dari ketinggian di atas citra satelit) dan ukuran fisik nyata **1:1**. |
| **Tombol Fokus Wahana** *(ikon bidik crosshair)* | Mengarahkan ulang pusat kamera seketika ke posisi pesawat saat ini (atau ke area Home–Target bila belum ada telemetri). |
| **Chip Status (`fps`, `X WP`, `CONNECTED`)** | Menampilkan *frame rate* WebGL, jumlah waypoint navigasi aktif di flight controller, dan status koneksi WebSocket ke `bridge/server.py`. |
| **Toggle Panel Kiri / Kanan** *(2 ikon layout paling kanan)* | Melipat atau memunculkan panel telemetri kiri dan panel Target/Console kanan untuk memperluas viewport 3D. |

### 2. Arti Panah & Penanda di Viewport 3D
- **Panah Biru Muda (`#38bdf8`) Mengambang di Atas Wahana**: Menunjukkan **arah tiupan vektor angin** (*wind-to vector* dari `ahrs:wind_estimate()` EKF). Panah menunjuk ke arah **ke mana angin mendorong pesawat & paket** (berlawanan 180° dari pembacaan *"Angin (Dari)"* pada HUD/MAVLink `WIND`), dengan panjang panah proporsional terhadap kecepatan angin.
- **Garis Biru Muda (`#38bdf8`) Lurus ke Depan Hidung Wahana**: Sumbu arah hidung pesawat `LELA.stl` untuk memperjelas *heading* wahana dari jarak jauh, dilengkapi lampu navigasi **merah** di ujung sayap kiri (port) dan **hijau** di ujung sayap kanan (starboard).
- **Garis Vertikal Putih + Cincin Proyeksi Tanah**: Garis tegak lurus (*plumb line*) dan lingkaran bayangan putih-hitam di permukaan tanah yang memudahkan membaca posisi horizontal (*ground footprint*) pesawat terhadap runway maupun target.
- **Jejak Biru Tua (`Jejak UAV`)**: Riwayat lintasan terbang pesawat yang terus digambar selama sesi `LIVE` maupun `REPLAY`.
- **Titik & Garis Abu-abu (`WP1`, `WP2`, ...)**: Rute waypoint misi aktif yang dibaca otomatis dari Mission Planner / flight controller.
- **Cincin Cyan `HOME`**: Posisi titik asal (`WP 0`), menjadi pusat koordinat lokal NED `(0, 0, 0)`.
- **Bullseye Merah (`TARGET DROP`) + Tiang Merah**: Koordinat sasaran jatuhnya paket yang ditetapkan dari panel **Target Drop** (terpisah dari nomor waypoint misi).
- **Oktahedron Putih (`Titik Lepas`)**: Prediksi posisi pesawat di udara saat servo harus dibuka agar paket jatuh ke target setelah mempertimbangkan ketinggian, kecepatan tanah, angin, densitas udara barometrik, dan `servo.delay_s`.
- **Cincin & Pin Kuning (`Prediksi / Impact`) + Garis Merah (`Miss`)**: Titik jatuh prediksi dari FC (`DRP_IMPN/E`), serta hasil simulasi RK4 pasca-rilis (*Sim Impact*) beserta garis merah jarak meleset (*miss distance*) ke pusat bullseye.
- **Balok Oranye & Kurva Oranye**: Animasi jatuhnya paket fisik `14.5 × 7.0 × 6.5 cm` (`0.50 kg`) yang muncul saat Servo 8 aktif (`>= 1700 µs`).

### 3. Panel Kiri (Telemetri & Panduan Dropping)
- **Status Wahana**: Badge **`ARMED` / `DISARMED`**, **`Flight Mode`** (`MANUAL`, `AUTO`, `RTL`, dll.), **`Waypoint`** aktif (`WP X`), dan **`Servo 8`** (`1100 µs` terkunci → `1900 µs` terbuka).
- **Kinematika Penerbangan**: **`Airspeed`**, **`Groundspeed`**, **`Alt AGL`**, dan **`Heading`** kompas (dalam derajat True).
- **Orientasi & Angin**: Kompas grafis menampilkan siluet orientasi pesawat (putih) + panah arah asal angin (biru muda), **`Attitude (R / P)`** (Roll / Pitch), dan **`Angin (Dari)`** yang selalu dinormalisasi ke **`0°–359°`**.
- **Panduan Dropping**:
  - Badge status logika Lua: **`NOT READY`** (`-1`, AHRS belum siap), **`STANDBY`** (`0`, di luar koridor approach, belum arming, masih takeoff, atau ketinggian $\le 30\ \text{m}$), **`FINAL ARMED`** (`1`, seluruh gerbang keselamatan terpenuhi dan menghitung mundur pelepasan), **`GATES BLOCKED`** (`2`, di koridor target namun ada gerbang yang menahan seperti roll/cross-track/mode), dan **`RELEASED!`** (`3`, servo pelepasan telah dipicu).
  - **`Jarak Rilis`** (`DRP_DIST`), **`Time-to-Go`** (`DRP_TGO`), **`Cross-Track`** (`DRP_XTK` terhadap titik lepas terkompensasi angin), **`Prediksi Miss`** (`DRP_MISS` prediksi FC sesaat sebelum/saat trigger), dan **`Sim Impact Miss`** (jarak jatuh simulasi 3D pasca-rilis beserta komponen **`A:` *along-track*** dan **`C:` *cross-track*** sejajar lintasan terbang).

### 4. Panel Kanan (Target Drop, Aksi Misi & Console GCS)
- **Input `Latitude (deg)`, `Longitude (deg)`, & `Elevasi Tanah Rel. Home (m)`**: Mendukung format titik desimal (`-7.6181431`), koma desimal Indonesia (`-7,6181431`), derajat-menit-detik (`7°37'05.31"S`), serta *paste* langsung sepasang `Lat, Lon` dari Mission Planner pada kolom Latitude.
- **`Set Target Drop`**: Mengirim target presisi 7 desimal (`int32 degE7`) ke FC via parameter `DRP_LAT_HI/LO`, `DRP_LON_HI/LO`, dan `DRP_TGT_ALT`, sekaligus mereset penanda drop agar siap untuk pass berikutnya.
- **`Sync Misi`**: Meminta `bridge/server.py` menarik ulang daftar waypoint dari FC segera tanpa menunggu polling 3 detik (berguna langsung setelah klik **Write WPs** di Mission Planner).
- **`Reset Servo`**: Mengirim parameter **`DRP_RESET = 1`** ke `drop_calc.lua` untuk mengembalikan status Lua & **Servo 8** ke kondisi terkunci (`1100 µs`) serta membersihkan visual/animasi drop sebelumnya **tanpa menghapus jejak lintasan terbang** (berguna untuk uji dropping berulang atau *DO_JUMP* pass berikutnya).
- **`Console GCS (STATUSTEXT)` & `Bersihkan`**: Menampilkan pesan diagnostik langsung dari ArduPlane & `drop_calc.lua` (termasuk status `DROP: Ready`, `DROP: Target`, dan ringkasan `DROP: RELEASE!`); tombol **`Bersihkan`** mengosongkan daftar log di layar.

### 5. Bar Kontrol `REPLAY` & Aturan Keselamatan Servo (`drop_calc.lua`)
- **Kontrol Timeline `REPLAY`** *(di bawah viewport saat mode `REPLAY`)*: Tombol **Play/Pause** (shortcut **`Space`**), slider waktu dengan penanda garis vertikal kuning pada detik momen rilis, serta pemilih kecepatan **`0.25x` – `4x`**.
- **Aturan Keselamatan Pelepasan Servo 8 (`lua/modules/drop_config.lua` & `lua/drop_calc.lua`)**:
  Servo pelepasan **hanya diizinkan membuka** ke `1900 µs` apabila **seluruh** kondisi berikut terpenuhi bersamaan:
  1. Wahana dalam kondisi **`ARMED`** (saat disarmed, status selalu `STANDBY` dan Servo 8 dipaksa terkunci di `1100 µs`).
  2. Fase **`TAKEOFF` telah selesai** (`takeoff_cleared == true`, tidak sedang `vehicle:is_taking_off()` / `NAV_TAKEOFF` cmd 22 / `NAV_VTOL_TAKEOFF` cmd 84, dan tidak sedang fase `LAND`).
  3. Ketinggian di atas **`30 m`** (`alt_rel_home > 30.0 m` sekaligus `h_agl > 30.0 m`, dan `<= 150.0 m`), sehingga wahana yang berada di darat atau taxi dekat titik drop tidak akan memicu buka-tutup servo otomatis.
  4. Mode **`AUTO`** dengan **`MISSION_RUNNING`**, *groundspeed* `>= 8.0 m/s`, `roll <= 12°`, `rel_xtk <= 15.0 m`, target tidak sedang berpindah (*settling*), dan waktu menuju titik lepas `t_go <= 0.025 s`.

---

## Struktur Folder

```text
dropping-system/
├── assets/
│   ├── LELA.stl                   # Model 3D wahana (binary STL, satuan mm, span 2020 mm)
│   ├── LELA.stp                   # Model CAD STEP asli
│   ├── convert_step.py            # Utilitas inspeksi STL & konversi .stp -> .stl/.glb
│   ├── logo-espyro-putih.png      # Emblem raster putih ESPYRO
│   └── logo-espyro-putih.svg      # Emblem vektor SVG putih bersih (4 path, viewBox simetris)
├── bridge/
│   ├── server.py                  # Server WebSocket/REST + rate ladder MAVLink & sinkronisasi misi FC
│   ├── tile_proxy.py              # Proxy tile Satelit/OSM dengan cache disk lokal (logs/tile_cache/)
│   └── tlog_io.py                 # Recorder & parser file .tlog (kompatibel Mission Planner)
├── lua/
│   ├── drop_calc.lua              # Skrip Lua FC (RK4 + trigger prediktif t_go + safety gate > 30 m & armed)
│   └── modules/
│       └── drop_config.lua        # Konfigurasi payload, servo, target default, & safety gates
├── model/
│   └── ref_model.py               # Model referensi fisika Python 3-DOF RK4 independen
├── sitl/
│   ├── setup_sitl.ps1             # Pengunduh binary SITL ArduPlane 4.7.x + DLL Cygwin
│   ├── plane_base.parm            # Parameter dasar pesawat SITL (EKF3 aktif)
│   ├── lela_drop.parm             # Parameter drop: SCR_ENABLE, SERVO8_FUNCTION=94, SR1_* 30 Hz, SIM_WIND_*
│   ├── mission_drop.waypoints     # Contoh misi uji QGC WPL 110
│   └── upload_mission.py          # Pengunggah misi MISSION_ITEM_INT (presisi integer degE7)
├── tests/
│   ├── test_ref_model.py          # Unit test pytest fisika jatuh & presisi degE7
│   ├── test_viewer_math.mjs       # Uji konsistensi koordinat, RK4 JS, coordParser, & MotionEngine
│   ├── verify_stage1_sitl.py      # Verifikasi otomatis SITL + Mission Planner + takeoff AUTO
│   ├── verify_stage2_sitl_drop.py # Verifikasi otomatis 4 skenario angin (Lua vs ref_model)
│   └── verify_stage3_e2e.py       # Verifikasi otomatis Bridge, .tlog replay, & JS physics
├── viewer/                        # Aplikasi web Three.js + Vite (ESPYRO Ground Viewer)
│   ├── public/viewer_config.json  # Konfigurasi model 3D, skala, orientasi, & parameter paket
│   └── src/                       # coords.js, coordParser.js, mapTiles.js, motionEngine.js, physics.js, scene.js, main.js
├── AGENTS.md / CLAUDE.md          # Konteks arsitektur & engineering invariants untuk agen AI (EN)
├── DESIGN.md                      # Spesifikasi token UI/UX & layout ESPYRO Ground Viewer (EN)
├── .env.example                   # Contoh variabel lingkungan non-sensitif (aman)
├── .gitignore                     # Mengecualikan .env, .venv, node_modules, logs, sitl/bin
├── requirements.txt               # Dependensi Python (pymavlink, aiohttp, numpy, pytest)
├── start.ps1                      # Launcher satu perintah (Windows)
└── start.sh                       # Launcher satu perintah (Linux / WSL2)
```

---

## Kustomisasi Parameter Paket, Lokasi Home, dan Aset 3D

### 1. Parameter Paket & Servo
Spesifikasi default paket saat ini adalah **balok `14.5 cm × 7.0 cm × 6.5 cm`, bobot `500 gram` (`0.500 kg`)** dengan luas proyeksi rata-rata Cauchy:
$$A_{\text{mean}} = \frac{1}{2}(LW + LH + WH) = 0.0120625\ \text{m}^2, \qquad C_d = 1.05 \implies C_d A = 0.0126656\ \text{m}^2$$
Jika ingin mengganti massa, dimensi, $C_d$, `cd_area_override_m2`, atau `servo.delay_s`, ubah secara sinkron di 3 file:
1. [`lua/modules/drop_config.lua`](lua/modules/drop_config.lua) (`payload` & `servo`)
2. [`model/ref_model.py`](model/ref_model.py) (`PayloadParams`)
3. [`viewer/public/viewer_config.json`](viewer/public/viewer_config.json) (`payload`)

### 2. Mengganti Model 3D Wahana (`assets/`)
1. Taruh file `.stl` baru di folder `assets/`.
2. Periksa ukuran dan sumbu koordinatnya:
   ```powershell
   .\.venv\Scripts\python.exe assets\convert_step.py --inspect assets\LELA.stl
   ```
3. Jika hanya memiliki file CAD `.stp`/`.step`, konversi ke `.stl` atau `.glb` memakai [`assets/convert_step.py`](assets/convert_step.py) (butuh `cadquery`/OCP atau `FreeCADCmd`):
   ```powershell
   .\.venv\Scripts\python.exe assets\convert_step.py --input assets\LELA.stp --output assets\LELA_custom.stl --tolerance 0.5
   ```
4. Sesuaikan `modelUrl`, `unitScale`, `visualScale`, `cgOffsetMm`, dan `rotationOffsetDeg` di [`viewer/public/viewer_config.json`](viewer/public/viewer_config.json).

---

## Dokumentasi Frame Koordinat

1. **Geodetik `int32 degE7` $\rightarrow$ Local NED**:
   Koordinat target dipecah menjadi dua integer `hi*10000 + lo` (`DRP_LAT_HI/LO`, `DRP_LON_HI/LO`) agar tetap presisi penuh 7 desimal (`1e-7 deg`) di VM Lua 32-bit ArduPilot. Jarak horizontal dihitung via `Location:get_distance_NE()` (`LOCATION_SCALING_FACTOR = 0.0111318845 m/1e-7 deg`).
2. **Local NED $\rightarrow$ Three.js (Y-Up)**:
   - $X_{\text{Three}} = E$ (Timur), $Y_{\text{Three}} = -D = \text{Alt}_{\text{AGL}}$ (Atas), $Z_{\text{Three}} = -N$ (Selatan; Utara ke $-Z$).
   - Rotasi attitude menggunakan transformasi kesamaan ortogonal $R_{\text{Three}} = M\, R_{\text{NED}}\, M^T$ di [`viewer/src/coords.js`](viewer/src/coords.js).
3. **Orientasi Aset `assets/LELA.stl`**:
   Mesh bersatuan milimeter dengan hidung di `X=0` mengarah `-X`, sumbu atas `+Y`, dan bentang sayap `2020 mm` pada `Z ∈ [-1010, +1010]`. Parameter `rotationOffsetDeg: [0, -90, 0]` memutar hidung lokal ke `-Z` dan sayap kanan ke `+X` sebelum quaternion attitude NED diterapkan.

---

## Pengujian Otomatis

```powershell
# 1. Unit test model fisika & E2E Bridge/Viewer
.\.venv\Scripts\pytest.exe -v tests\test_ref_model.py tests\verify_stage3_e2e.py

# 2. Uji terbang AUTO multi-angin di ArduPlane SITL (Lua vs ref_model.py)
.\.venv\Scripts\python.exe tests\verify_stage2_sitl_drop.py

# 3. Build produksi Viewer 3D
npm --prefix viewer run build
```

---

## Troubleshooting Umum

| Masalah | Penyebab & Solusi |
| :--- | :--- |
| **`start.ps1 cannot be loaded because running scripts is disabled`** | Jalankan `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` di PowerShell sekali saja. |
| **`pip install pymavlink` gagal compile / tidak ada wheel** | Pastikan membuat `.venv` memakai **Python 3.10 – 3.12** (`py -3.10 -m venv .venv`), bukan Python 3.15 alpha/terlalu baru. |
| **Mission Planner tidak konek di UDP `14550`** | Pastikan `.\start.ps1` sedang berjalan, tidak ada instance SITL/MP lain yang memakai port `14550`, dan izinkan akses firewall lokal jika diminta Windows Defender. |
| **Viewer 3D menampilkan `RECONNECTING...`** | Pastikan `bridge/server.py` (port `8765`) berjalan; jika memakai `.\start.ps1`, tunggu beberapa detik hingga SITL & Bridge selesai inisialisasi lalu refresh browser. |
| **Waypoint yang dibuat di Mission Planner belum muncul di Web** | Pastikan sudah klik **Write WPs** di tab Plan Mission Planner; tunggu <= 3 detik atau klik tombol **Sync Misi** di panel kanan Web Viewer. |

## Referensi API ArduPilot (`Plane-4.7.3`)
Seluruh API Lua pada [`lua/drop_calc.lua`](lua/drop_calc.lua) diverifikasi terhadap `libraries/AP_Scripting/docs/docs.lua`, `libraries/AP_Common/Location.cpp`, `libraries/SITL/SIM_Aircraft.cpp`, `libraries/AP_Scripting/examples/param_add.lua`, dan `libraries/SRV_Channel/SRV_Channel.h` pada tag resmi `Plane-4.7.3`.
