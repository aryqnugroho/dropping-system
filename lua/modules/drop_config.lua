-- Konfigurasi terpusat skrip Lua drop_calc.lua (ArduPlane 4.7.x)
-- Catatan: Nilai default payload disinkronkan dengan model/ref_model.py dan viewer/public/viewer_config.json.

local M = {
    -- Parameter fisik paket: balok/kubus 14.5 cm x 7.0 cm x 6.5 cm, bobot 500 gram
    payload = {
        shape = "box",
        mass_kg = 0.500,
        length_m = 0.145,
        width_m = 0.070,
        height_m = 0.065,
        cd = 1.05,
        -- Isi angka (m^2) jika sudah memiliki nilai kalibrasi Cd*A dari uji jatuh nyata;
        -- jika nil, dihitung otomatis via teorema Cauchy: cd * 0.5 * (L*W + L*H + W*H)
        cd_area_override_m2 = nil,
    },

    -- Servo pelepasan (Pixhawk 6C Mini PWM8 -> SERVO8_FUNCTION = 94 / k_scripting1)
    servo = {
        func_num = 94,
        pwm_locked = 1975,
        pwm_release = 1200,
        func_num = 94,
        pwm_locked = 1100,
        pwm_release = 1900,
        delay_s = 0.15,
    },

    -- Koordinat target drop default (int32 degE7), independen dari nomor waypoint!
    -- Dapat diubah langsung dari Web Viewer lewat parameter DRP_LAT_HI/LO, DRP_LON_HI/LO, DRP_TGT_ALT.
    target = {
        default_lat_e7 = -76181431,
        default_lon_e7 = 1128505379,
        default_alt_rel_home_m = 0.0,
        default_active = 1,
    },

    -- Syarat keselamatan & validasi approach lurus sebelum melepas paket
    gates = {
        plane_mode_auto = 10,
        drop_wp_index = 7,          -- 0 = bebas; isi nomor WP tujuan drop pass (misal 4)
        min_alt_agl_m = 30.0,
        min_alt_home_m = 30.0,
        require_post_takeoff = true,
        max_alt_agl_m = 150.0,
        min_groundspeed_ms = 8.0,
        max_crosstrack_m = 5.0,
        max_pred_miss_m = 4.0,
        max_roll_deg = 8.0,
        max_climb_rate_ms = 2.0,
        approach_activate_dist_m = 650.0,
        approach_activate_xtk_m = 80.0,
        min_tgo_s = -0.15,
    },

    -- Fallback emergency drop jika sudah sangat dekat/melewati titik lepas di WP target
    emergency = {
        enabled = true,
        min_tgo_s = -1.0,
        near_tgt_along_m = 15.0,
        max_crosstrack_m = 20.0,
        max_roll_deg = 20.0,
    },

    -- Parameter integrasi numerik RK4 & laju update
    sim = {
        dt_s = 0.02,
        max_fall_s = 25.0,
        use_baro_density = true,
        use_vertical_wind = false,
        rho_default = 1.225,
        loop_ms = 50,           -- 20 Hz
        telemetry_ms = 200,     -- 5 Hz NAMED_VALUE_FLOAT
        status_text_ms = 2000,  -- 0.5 Hz STATUSTEXT saat final approach
    },

    -- Mode uji darat/kampus tanpa gate (buka servo langsung saat masuk radius target)
    -- PENTING: Set enabled = false sebelum terbang kompetisi!
    simple_wp_test = {
        enabled = false,
        radius_m = 5.0,
        require_armed = false,
        require_auto = false,
    },
}

return M
