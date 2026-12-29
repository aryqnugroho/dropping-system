# Dokumentasi Skrip Lua — Dropping Controller (`drop_calc.lua`)

Panduan teknis untuk skrip pelepasan paket otonom pada flight controller **ArduPlane 4.7.x**:
- [`lua/drop_calc.lua`](../lua/drop_calc.lua) — logika kontrol, solver 3-DOF RK4, safety gates, sinkronisasi target, dan telemetri.
- [`lua/modules/drop_config.lua`](../lua/modules/drop_config.lua) — konfigurasi terpusat parameter payload, servo, target default, batas keselamatan, dan laju eksekusi.

Skrip ini dirancang untuk menyelesaikan tiga tantangan utama *payload dropping* fixed-wing di ArduPlane:

1. **Prediksi titik lepas akurat di bawah angin nyata** melalui integrasi numerik 3-DOF RK4 dengan drag kuadratik dan densitas udara barometrik.
2. **Presisi koordinat 7 desimal (`degE7`) di Lua VM 32-bit** melalui penyimpanan *split integer* (`DRP_LAT_HI/LO`, `DRP_LON_HI/LO`).
3. **Keamanan pelepasan berlapis** agar kait servo tidak pernah terbuka di darat, saat takeoff/landing, maupun saat pesawat belum lurus di jalur final.

> **Peringatan Keselamatan & Batasan Simulasi**
> Parameter bawaan ditujukan untuk **lingkungan simulasi SITL** dan **wajib dikalibrasi melalui uji jatuh lapangan** sebelum terbang nyata (terutama `cd_area_override_m2` dan `servo.delay_s`). Model mengasumsikan angin seragam vertikal dari EKF tanpa *wind shear*, propwash, maupun gaya angkat/momen *tumbling*.

---

## Diagram Alur Keputusan (`update()` @ 20 Hz)

```mermaid
flowchart TD
    A["Mulai siklus update() 20 Hz"] --> B{"DRP_RESET >= 1.0?"}
    B -- Ya --> B1["Reset DRP_RESET=0, released=false, Kunci Servo 8 (1975 us)"]
    B -- Tidak --> C{"simple_wp_test.enabled?"}
    B1 --> C

    C -- Ya --> C1["Mode Uji Kampus: buka jika dist <= 5.0 m (tanpa gate > 30 m)"]
    C -- Tidak --> D{"is_armed & AHRS sehat?"}

    D -- Tidak --> D1["Pastikan Servo Terkunci + emit DRP_STAT = 0 atau -1"]
    D -- Ya --> E{"Target aktif & sudah di luar Takeoff/Landing?"}

    E -- Tidak --> D1
    E -- Ya --> F{"Di koridor approach? (-40..650 m, track_xtk <= 80 m)"}

    F -- Tidak --> D1
    F -- Ya --> G["Baca angin EKF + densitas barometrik (DRP_RHO)"]

    G --> H{"Hard Gates OK? (AUTO, MISSION_RUNNING, >30 m & <=150 m, vg>=8 m/s, !settling)"}
    G --> I["Jalankan simulate_drop_rk4() (dt=0.02 s, kompensasi delay 0.15 s)"]

    I -- "RK4 OK" --> J{"Lapis 1 Precision? (xtk<=5m, miss<=4m, roll<=8 deg, |vd|<=2 m/s, t_go -0.15..+0.025 s)"}
    J -- Ya --> K["set_servo_release() -> Defense-in-Depth -> PWM 1200 us (DRP_STAT = 3)"]
    J -- Tidak --> L{"Lapis 2 Emergency? (t_go -1.5..-0.15 s atau near_tgt, xtk<=25m, roll<=25 deg)"}

    I -- "RK4 Gagal" --> M{"Lapis 3 Failsafe NO-RK4? (Balistik vakum O(1), xtk<=25m, roll<=25 deg)"}

    H -- "Tidak" --> D1
    L -- Ya --> N["set_servo_release() -> Defense-in-Depth -> PWM 1200 us (DRP_STAT = 4)"]
    M -- Ya --> N
    L -- Tidak --> O["Emit telemetry 5 Hz (DRP_STAT = 1 Siap / 2 Approach)"]
    M -- Tidak --> O
```

---

## 1. Ringkasan & Laju Eksekusi

| Aspek | Nilai Default | Keterangan |
| :--- | :--- | :--- |
| **Target Autopilot** | ArduPlane `4.7.3` (`Plane-4.7.3`) | Diverifikasi terhadap `docs.lua`, `Location.cpp`, `SRV_Channel.h` |
| **Target Hardware** | Pixhawk 6C Mini | Kanal `PWM8` (`SERVO8_FUNCTION = 94` / `k_scripting1`) |
| **Loop Kontrol** | `20 Hz` (`loop_ms = 50`) | Evaluasi gate, RK4, dan trigger rilis |
| **Telemetri `NAMED_VALUE_FLOAT`** | `5 Hz` (`telemetry_ms = 200`) | 11 nilai numerik `DRP_*` ke GCS/Bridge |
| **Pesan `STATUSTEXT`** | `0.5 Hz` (`status_text_ms = 2000`) | Ringkasan progres saat final approach |
| **Polling Waypoint (`DRP_TGT_WP > 0`)** | `2 Hz` (`wp_poll_ms = 500`) | Deteksi perubahan misi Mission Planner secara live |

---

## 2. Model Fisika 3-DOF RK4 & Kerapatan Udara

Skrip menjalankan integrator **Runge-Kutta orde 4 (RK4)** secara *inlined* di dalam `simulate_drop_rk4()` untuk menghemat instruksi pada Lua VM flight controller:

- **Langkah waktu & batas**: `dt_s = 0.02 s`, `max_fall_s = 25.0 s`, gravitasi $g = 9.80665\ \text{m/s}^2$.
- **Persamaan drag kuadratik isotropik**:
  $$\mathbf{a}_d = -\frac{1}{2m}\,\rho\, C_d A\,\|\mathbf{v}_{\text{rel}}\|\,\mathbf{v}_{\text{rel}}, \qquad \mathbf{v}_{\text{rel}} = \mathbf{v}_{\text{ground}} - \mathbf{w}$$
  Vektor angin $\mathbf{w}$ dibaca dari `ahrs:wind_estimate()` (konvensi NED **wind-TO**). Secara default `use_vertical_wind = false`, sehingga komponen angin vertikal diset `0.0`.
- **Spesifikasi paket default (`cfg.payload`)**:
  - Bentuk: `box` (`0.145 m × 0.070 m × 0.065 m`), massa `0.500 kg`, $C_d = 1.05$.
  - Luas proyeksi rata-rata Cauchy (*tumbling*):
    $$A_{\text{mean}} = \frac{1}{2}(LW + LH + WH) = 0.0120625\ \text{m}^2 \implies C_d A = 0.012665625\ \text{m}^2$$
  - Juga mendukung `shape = "sphere"` ($A = \pi r^2$, $r = 0.5\,W$) dan override manual `cd_area_override_m2` dari hasil uji jatuh nyata.
- **Kerapatan udara barometrik (`get_air_density()`)**:
  - Jika `use_baro_density = true`, menghitung $\rho = \frac{P}{R_{\text{air}}(T + 273.15)}$ dengan $R_{\text{air}} = 287.058\ \text{J/(kg·K)}$ dari `baro:get_pressure()` dan `baro:get_temperature()`.
  - Guard rentang valid: tekanan `50000–120000 Pa` dan suhu `-50..70 °C`. Jika sensor tidak valid, fallback ke `rho_default = 1.225 kg/m³`.
- **Interpolasi titik impak**: ketika `pd >= height_m`, waktu dan posisi impak diinterpolasi linear terhadap langkah sebelumnya agar akurat di antara titik diskrit `0.02 s`.

---

## 3. Sistem Target Ganda & Presisi `LUA_32BITS`

ArduPilot menjalankan Lua VM 32-bit (`float32` hanya memiliki 24 bit mantissa). Menyimpan atau membagi koordinat `degE7` langsung sebagai float menimbulkan lompatan pembulatan hingga puluhan meter. Karena itu, koordinat target disimpan sebagai **split integer**:

$$\text{val\_e7} = \text{HI} \times 10000 + \text{LO}$$

Di dalam Lua, pemecahan memakai pembagian lantai dan modulo integer (`mag // 10000`, `mag % 10000`) serta format teks berbasis integer (`format_e7()`), **bukan** `math.floor(mag / 10000)`.

### Tabel Parameter `DRP_` (`PARAM_TABLE_KEY = 77`)

| Parameter | Default | Fungsi |
| :--- | :--- | :--- |
| `DRP_LAT_HI` | `-7618` | Bagian atas latitude target (`val_e7 // 10000`, bertanda) |
| `DRP_LAT_LO` | `-5007` | Bagian bawah latitude target (`val_e7 % 10000`, bertanda) |
| `DRP_LON_HI` | `112845` | Bagian atas longitude target (`val_e7 // 10000`, bertanda) |
| `DRP_LON_LO` | `9299` | Bagian bawah longitude target (`val_e7 % 10000`, bertanda) |
| `DRP_TGT_ALT` | `0.0` | Elevasi tanah target relatif terhadap Home (meter) |
| `DRP_TGT_ACT` | `1` | Aktifkan (`>= 0.5`) atau nonaktifkan target drop |
| `DRP_RESET` | `0` | Tulis `1` untuk reset status rilis & mengunci servo (otomatis kembali `0`) |
| `DRP_TGT_WP` | `0` | `0` = target manual (`DRP_LAT/LON`); `> 0` = baca otomatis dari WP ke-N di misi FC |

*(Default koordinat: `-7.6185007, 112.8459299`.)*

### Mode Sumber Target
1. **Manual / Web Viewer (`DRP_TGT_WP = 0`)**: memakai `DRP_LAT_HI/LO` dan `DRP_LON_HI/LO`. Saat salah satu parameter berubah, skrip menerapkan *debounce* `350 ms` (`target_settling`) agar keempat parameter sempat terkirim utuh.
2. **Waypoint Misi (`DRP_TGT_WP > 0`)**: setiap `500 ms`, skrip membaca `mission:get_item(tgt_wp)` (command navigasi `16, 17, 18, 19, 31, 82`). Saat evaluasi gate, `cur_wp == active_tgt_wp` **atau** `active_tgt_wp + 1` diizinkan agar pergantian WP dini akibat `WP_RADIUS` tidak memblokir rilis lurus.

Setiap perubahan target yang valid otomatis mereset `released = false` dan mengunci kembali servo.

---

## 4. Rincian 3 Lapis Trigger & Safety Gates

- **Koridor Approach**: `d_tgt_along` di rentang `[-max(40.0, near_tgt_past_m + 15.0), 650.0 m]` dan `track_xtk <= 80.0 m`.
- **Hard Gates & Defense-in-Depth (`set_servo_release`)**: mode `AUTO` (`10`), `armed`, `MISSION_RUNNING`, `wp_ok`, bukan `in_takeoff` (`22/84`) maupun `in_landing` (`21/85`), `takeoff_cleared == true` (`require_post_takeoff = true`), `alt_rel_home > 30.0 m`, `30.0 m < h_agl <= 150.0 m`, `vg >= 8.0 m/s`, dan `!target_settling`.
- **Lapis 1 — Precision Trigger (`DRP_STAT = 3`)**: RK4 sukses dengan $h_{\text{eff}} = h_{\text{agl}} - v_d \cdot \text{delay\_s}$ dan $\text{off}_{N,E} = v_{N,E} \cdot \text{delay\_s} + \text{imp\_rel}_{N,E}$; syarat `rel_xtk <= 5.0 m`, `pred_miss_m <= 4.0 m`, `|roll| <= 8.0°`, `|vd| <= 2.0 m/s`, dan `t_go` dalam `[-0.15 s, +0.025 s]`.
- **Lapis 2 — Emergency Trigger saat RK4 OK (`DRP_STAT = 4`)**: `emergency.enabled = true`, `hard_gates_ok`, lewat jendela presisi (`-1.5 s <= t_go < -0.15 s`) atau dekat target (`-25.0 m <= d_tgt_along <= 30.0 m`), `xtk <= 25.0 m`, dan `|roll| <= 25.0°`.
- **Lapis 3 — Failsafe NO-RK4 (`DRP_STAT = 4`)**: bila RK4 gagal/tidak konvergen, gunakan estimasi balistik vakum $O(1)$ ($t_{\text{fall}} = \sqrt{2\,h_{\text{safe}}/g}$, $t_{\text{tot}} = \text{delay\_s} + t_{\text{fall}}$) pada batas `xtk <= 25.0 m` dan `|roll| <= 25.0°`.

---

## 5. Aktuator Servo 8, Telemetri & Mode Uji Kampus

| Parameter (`cfg.servo`) | Nilai | Keterangan |
| :--- | :--- | :--- |
| `func_num` | `94` (`k_scripting1`) | Dipetakan ke `SERVO8_FUNCTION = 94` di `.parm` |
| `pwm_locked` | `1975 µs` | Posisi terkunci (default saat idle / disarmed / reset) |
| `pwm_release` | `1200 µs` | Posisi terbuka untuk melepas paket |
| `delay_s` | `0.15 s` | Kompensasi keterlambatan mekanis servo & kait |

### 11 Metrik `NAMED_VALUE_FLOAT` (`5 Hz`)

| Nama | Satuan | Makna |
| :--- | :--- | :--- |
| `DRP_STAT` | enum | `-1`: AHRS tidak sehat · `0`: Idle / luar koridor · `1`: Gates OK · `2`: Approach · `3`: Precision Released · `4`: Emergency Released |
| `DRP_DIST` | `m` | Jarak sepanjang lintasan ke titik lepas (atau ke target saat di luar koridor) |
| `DRP_TGO` | `s` | *Time-to-Go* menuju titik lepas (`99.0` di luar koridor) |
| `DRP_XTK` | `m` | *Cross-track error* terhadap titik lepas / target |
| `DRP_OFFN` / `DRP_OFFE` | `m` | Offset horizontal Utara/Timur dari titik rilis ke titik impak (termasuk kompensasi delay servo) |
| `DRP_IMPN` / `DRP_IMPE` | `m` | Prediksi galat impak Utara/Timur terhadap target |
| `DRP_MISS` | `m` | Magnitudo prediksi *miss distance* terhadap target |
| `DRP_TFAL` | `s` | Durasi jatuh paket hasil RK4 (tidak termasuk `delay_s`) |
| `DRP_RHO` | `kg/m³` | Kerapatan udara barometrik yang dipakai solver RK4 |

### Mode Uji Darat / Kampus (`simple_wp_test`)
Fungsi `update_simple_wp_test()` membuka servo saat jarak mendatar `<= radius_m` (`5.0 m`) dengan opsi `require_armed = false` dan `require_auto = false`.

> [!CAUTION]
> **Wajib set `simple_wp_test.enabled = false` sebelum terbang kompetisi.** Saat mode ini aktif, seluruh *safety gate* ketinggian, *post-takeoff*, *roll*, dan *cross-track* dilewati.

---

## 6. Sinkronisasi Parameter (3 File Wajib Identik)

Setiap kali massa, dimensi, $C_d$, `cd_area_override_m2`, atau `servo.delay_s` berubah, perbarui ketiga file berikut bersamaan:
1. [`lua/modules/drop_config.lua`](../lua/modules/drop_config.lua) (`payload` & `servo`)
2. [`model/ref_model.py`](../model/ref_model.py) (`PayloadParams`)
3. [`viewer/public/viewer_config.json`](../viewer/public/viewer_config.json) (`payload`)

---

## Hasil Verifikasi Terakhir (29 Des 2026)

- **Otomatis (fisika referensi & konfigurasi keselamatan)**:
  - `pytest tests/test_ref_model.py`: **10/10 lulus** (geometri & $C_d A$ Cauchy, konvergensi RK4, simetri headwind/tailwind, crosswind drift, scaling ketinggian `30–120 m`, kompensasi delay servo, densitas udara, dan round-trip `int32 degE7`).
  - `tests/verify_stage3_e2e.py`: `test_wind_normalization_and_safety_configs` dan `test_wp_target_mode_and_emergency_failsafe_config` **lulus**.
- **Data SITL nyata**: pada file log `live_20261227_165523.tlog` (rilis `@ 02:53`, alt `100.8 m`), Lua berhasil membuka Servo 8 dengan `XTK 2.9 m`, `Miss 3.2 m`, `Roll 5°`, dan angin `0.5 m/s`.
- **Belum diuji**: kalibrasi uji jatuh nyata di lapangan untuk `cd_area_override_m2` dan `servo.delay_s`, serta eksekusi ulang live 4-angin `tests/verify_stage2_sitl_drop.py` pada sesi ini.
