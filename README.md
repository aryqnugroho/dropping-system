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
                                                           | ESPYRO Ground Viewer       |
                                                           |  ├─ Three.js + Vite 6      |
                                                           |  ├─ Tailwind CSS v4 Light  |
                                                           |  └─ HUD, 5×3 & Pop-up Msg  |
                                                           +----------------------------+
```

| Komponen | Port / Alamat | Fungsi |
| :--- | :--- | :--- |
| **Mission Planner** | `UDP 14550` | Telemetri GCS, unggah waypoint dari tab *Plan*, serta perintah *Arm* & *AUTO Takeoff* |
| **Bridge MAVLink** | `UDP 14551` | Menerima telemetri SITL (`GLOBAL_POSITION_INT`, `ATTITUDE`, `VFR_HUD`, `SERVO_OUTPUT_RAW`, `WIND`, `SYS_STATUS`, `BATTERY_STATUS`, `GPS_RAW_INT`, `NAV_CONTROLLER_OUTPUT`, `RC_CHANNELS`, `RADIO_STATUS`), menyinkronkan waypoint dari FC, & mengirim target `DRP_*` |
| **Upload / Test CLI** | `TCP 5762` | Koneksi cadangan untuk skrip Python `sitl/upload_mission.py` & verifikasi otomatis |
| **WebSocket Server** | `ws://127.0.0.1:8765/ws` | Aliran telemetri JSON `LIVE` / `REPLAY` dan kontrol target ke browser |
| **Viewer 3D Web** | `http://127.0.0.1:5173` | Visualisasi 3D wahana `LELA.stl` (Three.js + Vite 6 + Tailwind CSS v4, tema Light ESPYRO Base), HUD/Live Cam, telemetri real-time, target drop, & pop-up `Messages` |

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
4. **Pasang dependensi web Viewer 3D (Three.js + Vite 6 + Tailwind CSS v4)**:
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
   - Pada bagian bawah **panel kiri** (seksi **DROPPING**):
     - Isi **Latitude (deg)** dan **Longitude (deg)** titik sasaran dropping (default: `-7.6185007` dan `112.8459299`), serta **Elevasi Tanah Rel. Home (m)** (`0.0` jika datar setinggi Home).
     - Peta tanah 3D otomatis menampilkan citra **Satelit** (dengan opsi **OSM** dan **Grid**) berjangkauan luas yang tergeoreferensi tepat ke lokasi Home, dengan cache disk otomatis di `logs/tile_cache/`.
     - Klik **Set Target Drop**. Penanda bullseye merah **`TARGET DROP`** akan berpindah ke koordinat tersebut dan parameter `DRP_LAT_HI/LO`, `DRP_LON_HI/LO` langsung terkirim ke `drop_calc.lua` di FC.
4. **Terbangkan Misi (`AUTO Takeoff`) dari Mission Planner**:
   - Pindah ke tab **Flight Data** $\rightarrow$ subtab **Actions**.
   - Klik **Arm/Throttle**, ubah mode ke **AUTO**, lalu klik **Set Mode** (atau klik **Auto** / **Restart Mission**).
   - Pesawat akan lepas landas otomatis, terbang mengikuti waypoint Anda, dan saat memasuki leg final lurus menuju **Target Drop**, `drop_calc.lua` menghitung titik lepas RK4 secara *real-time* dan memicu **Servo 8** (`1975` $\rightarrow$ `1200 µs`).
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

### 2. Mode REPLAY `.tlog` (Backend Bridge — Tanpa Menyalakan SITL)

Setiap penerbangan di mode LIVE otomatis direkam ke `logs/tlogs/live_*.tlog`. Backend `bridge/server.py` mendukung mode replay beserta endpoint `/api/replay_timeline`:
```powershell
.\start.ps1 -Mode replay
```
Atau langsung pilih file log tertentu:
```powershell
.\start.ps1 -Mode replay -Tlog logs\tlogs\sitl_drop_tailwind.tlog
```
> **Catatan UI:** Saat ini antarmuka web **ESPYRO Ground Viewer** difokuskan pada pemantauan **LIVE** real-time (gaya Mission Planner). Kontrol timeline **REPLAY** dan evaluasi log `.tlog`/`.bin` di antarmuka web sedang dalam tahap pengembangan berikutnya, sementara fitur replay tetap aktif di backend/WebSocket & pengujian otomatis.

---

## Panduan Fitur & Elemen Visual ESPYRO Ground Viewer

**ESPYRO Ground Viewer** (`http://127.0.0.1:5173`) dirancang untuk memantau telemetri 3D wahana secara *real-time* sekaligus mengelola target dropping independen dari waypoint Mission Planner.

### 1. Toolbar Atas (Navigasi & Pengaturan Tampilan)
| Kontrol / Chip | Fungsi |
| :--- | :--- |
| **Brand (`assets/logo-espyro.png`) & Judul** | Menampilkan logo ESPYRO, judul **ESPYRO Ground Viewer**, bintang aksen `#f2c900`, dan spesifikasi singkat payload (`massa | dimensi | Cd`). |
| **Kamera (`Follow`, `Chase`, `Target`, `Top`)** | **`Follow`**: kamera mengikuti translasi pesawat secara halus; **`Chase`**: kamera membuntuti ekor pesawat sesuai attitude; **`Target`**: fokus ke bullseye target drop; **`Top`**: tampilan tegak lurus dari atas (*top-down*). |
| **Lapisan Peta (`Satelit`, `OSM`, `Grid`)** | **`Satelit`**: citra Esri World Imagery se-Indonesia (`z=6` Sabang–Merauke + LOD dinamis hingga `z=17`, cache lokal di `logs/tile_cache/`); **`OSM`**: peta jalan OpenStreetMap; **`Grid`**: kisi koordinat ringan tanpa peta foto. |
| **`Skala 1:1`** | Toggle ukuran model 3D `LELA.stl` & balok paket antara skala diperbesar (`10x`/`11x` agar mudah terlihat dari ketinggian di atas citra satelit) dan ukuran fisik nyata **1:1**. |
| **Tombol Fokus Wahana** *(ikon bidik crosshair)* | Mengarahkan ulang pusat kamera seketika ke posisi pesawat saat ini (atau ke area Home–Target bila belum ada telemetri). |
| **Chip Status (`fps`, `X WP`, `CONNECTED`)** | Menampilkan *frame rate* WebGL, jumlah waypoint navigasi aktif di flight controller, dan status koneksi WebSocket ke `bridge/server.py`. |
| **Tombol `Messages`** *(dengan badge unread `#f2c900`)* | Membuka/menutup pop-up mengambang **Messages (`STATUSTEXT`)** di pojok kanan atas viewport. Badge angka kuning otomatis muncul saat ada pesan baru masuk sementara pop-up sedang tertutup. |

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
- **Balok Oranye & Kurva Oranye**: Animasi jatuhnya paket fisik `14.5 × 7.0 × 6.5 cm` (`0.50 kg`) yang muncul saat Servo 8 aktif (lepas ke `1200 µs`).

### 3. Panel Kiri (Resizable — HUD, Telemetri 5×3 & `DROPPING`)
Panel kiri **selalu tampil** (tidak bisa disembunyikan) dan lebarnya dapat **diubah dengan drag** pada garis pemisah di tepi kanannya (`240–560 px`, tersimpan otomatis di `localStorage`; **klik ganda** untuk reset ke `308 px`).

- **HUD (`PFD` / `Live Cam`)**:
  - Proporsional (`aspect-ratio: 16/10`) sehingga otomatis membesar saat panel kiri dilebarkan, dan dapat diperbesar sebagai kartu mengambang di atas viewport dengan tombol **Expand**.
  - Mode **`PFD`** menampilkan horizon buatan, pitch ladder, bank arc, heading tape, altitude AGL tape + `WP`, banner `DISARMED`, status strip (`Mode`, `ARMED/DISARMED`, `THR`), serta angka **`GS`** dan **`AS`** bertumpuk di bawah tape kecepatan kiri.
  - Mode **`Live Cam`** mendukung overlay HUD di atas kamera **USB / Lokal** maupun **Stream URL** (`WebRTC WHEP`, `MJPEG`, atau `Video URL`).
- **Grid Telemetri Penerbangan 5×3** *(header kolom tebal & rata tengah, gaya Mission Planner Quick)*:

  | Baris | Kolom 1 | Kolom 2 | Kolom 3 |
  | :--- | :--- | :--- | :--- |
  | **1** | **Baterai** (`V` + `%`, `SYS_STATUS` / fallback `BATTERY_STATUS`) | **Arus** (`A` + `mAh`) | **Status GPS** (`Fix` + `sat · HDOP`, `GPS_RAW_INT`) |
  | **2** | **AS** (`m/s`) | **GS** (`m/s`) | **Altitude** (`Alt AGL m`) |
  | **3** | **Roll** (`°`) | **Pitch** (`°`) | **Yaw** (`0–360°`) |
  | **4** | **Jarak Home** (`m`/`km`, dihitung via `degE7ToNED` dari `HOME_POSITION` / WP 0) | **Jarak WP** (`NAV_CONTROLLER_OUTPUT.wp_dist` + fallback koordinat WP) | **WP Tujuan** (`WP n`) |
  | **5** | **Dist Traveled** (`m`/`km`, akumulasi jarak saat armed) | **Time in Air** (`MM:SS`, timer GCS saat terbang) | **Sinyal** (`%` dari `RADIO_STATUS` → `RC_CHANNELS` → fallback `Link` quality) |

- **Seksi `DROPPING`** *(dipisahkan garis tegas di bawah grid penerbangan)*:
  - **Metrik Dropping**: **`Jarak Rilis`** (`DRP_DIST`), **`Time-to-Go`** (`DRP_TGO`), **`Cross-Track`** (`DRP_XTK`), **`Prediksi Miss`** (`DRP_MISS`), dan **`Sim Impact Miss`** (jarak jatuh simulasi 3D pasca-rilis beserta komponen **`A:` *along-track*** dan **`C:` *cross-track***).
  - **Input `Latitude (deg)`, `Longitude (deg)`, & `Elevasi Tanah Rel. Home (m)`**: Mendukung format titik desimal (`-7.6185007`), koma desimal Indonesia (`-7,6185007`), derajat-menit-detik (`7°37'05.31"S`), serta *paste* langsung sepasang `Lat, Lon` dari Mission Planner pada kolom Latitude.
  - **`Set Target Drop`**: Mengirim target presisi 7 desimal (`int32 degE7`) ke FC via parameter `DRP_LAT_HI/LO`, `DRP_LON_HI/LO`, dan `DRP_TGT_ALT`, sekaligus mereset penanda drop agar siap untuk pass berikutnya.
  - **`Sync Misi`**: Meminta `bridge/server.py` menarik ulang daftar waypoint dari FC segera tanpa menunggu polling 3 detik (berguna langsung setelah klik **Write WPs** di Mission Planner).
  - **`Reset Servo`**: Mengirim parameter **`DRP_RESET = 1`** ke `drop_calc.lua` untuk mengembalikan status Lua & **Servo 8** ke kondisi terkunci (`1975 µs`) serta membersihkan visual/animasi drop sebelumnya **tanpa menghapus jejak lintasan terbang**.

### 4. Pop-up `Messages (STATUSTEXT)`
- Dibuka/tutup melalui tombol **`Messages`** di kanan atas header (atau tombol `×` / **`Esc`**), tampil sebagai kartu putih solid di pojok kanan atas viewport tanpa *blur* agar FPS WebGL tetap stabil.
- Menampilkan riwayat pesan diagnostik langsung dari ArduPlane & `drop_calc.lua` (pesan `RELEASE!` disorot penuh dengan warna aksen `#f2c900`).
- **Sengaja tidak menyediakan tombol hapus/bersihkan** untuk mencegah riwayat pesan penerbangan terhapus secara tidak sengaja.

### 5. Aturan Keselamatan Servo (`drop_calc.lua`)
Servo pelepasan **hanya diizinkan membuka** (`1975` $\rightarrow$ `1200 µs`) apabila syarat pada [`lua/modules/drop_config.lua`](lua/modules/drop_config.lua) & [`lua/drop_calc.lua`](lua/drop_calc.lua) terpenuhi:
1. Wahana dalam kondisi **`ARMED`** (saat disarmed, status selalu `STANDBY` dan Servo 8 dipaksa terkunci di `1975 µs`).
2. Fase **`TAKEOFF` telah selesai** (`takeoff_cleared == true`, tidak sedang `vehicle:is_taking_off()` / `NAV_TAKEOFF` cmd 22 / `NAV_VTOL_TAKEOFF` cmd 84, dan tidak sedang fase `LAND`).
3. Ketinggian di atas **`30 m`** (`alt_rel_home > 30.0 m` sekaligus `h_agl > 30.0 m`, dan `<= 150.0 m`), sehingga wahana yang berada di darat atau taxi dekat titik drop tidak akan memicu pelepasan.
4. Mode **`AUTO`** dengan **`MISSION_RUNNING`**, *groundspeed* `>= 8.0 m/s`, `climb_rate <= 2.0 m/s`, serta batas koridor normal **`roll <= 8°`**, **`rel_xtk <= 5.0 m`**, **`pred_miss <= 4.0 m`** (dengan fallback *emergency drop* jika sudah sangat dekat/melewati titik lepas hingga `roll <= 25°` dan `crosstrack <= 25 m`).

---

## Dokumentasi Modul (`docs/`)

Penjelasan teknis lengkap tiap komponen utama dipisahkan ke dalam folder [`docs/`](docs/README.md):

| Modul | Dokumen | Tag Rilis |
| :--- | :--- | :--- |
| **Lua Dropping Controller** | [`docs/lua.md`](docs/lua.md) | — |
| **ESPYRO GCS (Live Monitor)** | [`docs/espyro-gcs.md`](docs/espyro-gcs.md) | `gcs-v1.0.0` |
| **ESPYRO Log Viewer** | [`docs/log-viewer.md`](docs/log-viewer.md) | `log-viewer-v2.0.0` |

---

## Struktur Folder

```text
dropping-system/
├── assets/
│   ├── LELA.stl                   # Model 3D wahana (binary STL, satuan mm, span 2020 mm)
│   ├── LELA.stp                   # Model CAD STEP asli
│   ├── convert_step.py            # Utilitas inspeksi STL & konversi .stp -> .stl/.glb
│   ├── logo-espyro.png            # Logo warna ESPYRO (hasil trim) untuk topbar Light
│   ├── logo-espyro-putih.png      # Emblem raster putih ESPYRO
│   └── logo-espyro-putih.svg      # Emblem vektor SVG putih bersih (4 path, viewBox simetris)
├── bridge/
│   ├── bin_io.py                  # Parser log DataFlash ArduPilot (.bin)
│   ├── server.py                  # Server WebSocket/REST + rate ladder MAVLink & sinkronisasi misi FC
│   ├── tile_proxy.py              # Proxy tile Satelit/OSM dengan cache disk lokal (logs/tile_cache/)
│   └── tlog_io.py                 # Recorder & parser file .tlog (kompatibel Mission Planner)
├── docs/
│   ├── README.md                  # Indeks dokumentasi modul
│   ├── lua.md                     # Dokumentasi skrip Lua dropping controller & safety gates
│   ├── espyro-gcs.md              # Dokumentasi halaman utama ESPYRO GCS (Live Monitor)
│   └── log-viewer.md              # Dokumentasi halaman ESPYRO Log Viewer (v2.0)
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
├── viewer/                        # Aplikasi web Three.js + Vite 6 + Tailwind CSS v4 (ESPYRO Ground Viewer)
│   ├── index.html                 # Layout utama (Header, Panel Kiri resizable + 5×3 + Dropping, Pop-up Messages)
│   ├── logs.html                  # Halaman evaluasi pascaterbang (.tlog & .bin)
│   ├── style.css                  # Tailwind v4 @import + @theme ESPYRO Base Light + komponen state JS
│   ├── vite.config.js             # Konfigurasi Vite + @tailwindcss/vite + proxy /ws, /api, /assets
│   ├── public/
│   │   ├── fonts/                 # Font offline self-hosted (Sora, Inter, IBM Plex Mono)
│   │   ├── logo-espyro-navy.svg   # Favicon & logo SVG warna Hangar (#0a1e33)
│   │   └── viewer_config.json     # Konfigurasi model 3D, skala, orientasi, & parameter paket
│   └── src/                       # coords.js, coordParser.js, hud.js, mapTiles.js, motionEngine.js, physics.js, scene.js, main.js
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
| **Waypoint yang dibuat di Mission Planner belum muncul di Web** | Pastikan sudah klik **Write WPs** di tab Plan Mission Planner; tunggu <= 3 detik atau klik tombol **Sync Misi** di panel kiri (seksi **DROPPING**) Web Viewer. |

## Referensi API ArduPilot (`Plane-4.7.3`)
Seluruh API Lua pada [`lua/drop_calc.lua`](lua/drop_calc.lua) diverifikasi terhadap `libraries/AP_Scripting/docs/docs.lua`, `libraries/AP_Common/Location.cpp`, `libraries/SITL/SIM_Aircraft.cpp`, `libraries/AP_Scripting/examples/param_add.lua`, dan `libraries/SRV_Channel/SRV_Channel.h` pada tag resmi `Plane-4.7.3`.
