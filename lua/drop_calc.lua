-- ==============================================================================
-- drop_calc.lua - Perhitungan Titik Lepas Paket UAV Fixed-Wing (ArduPlane 4.7.x)
-- Diverifikasi terhadap libraries/AP_Scripting/docs/docs.lua tag Plane-4.7.3.
-- Target drop independen dari nomor waypoint: diatur lewat parameter DRP_*
-- (dapat diisi dari Web Viewer tanpa mengubah rencana misi di Mission Planner).
-- Catatan: Khusus simulasi SITL; wajib kalibrasi uji jatuh nyata sebelum terbang.
-- ==============================================================================

local cfg = require("drop_config")

local G_ACCEL = 9.80665
local R_AIR = 287.058
local MAV_SEVERITY_INFO = 6
local MAV_SEVERITY_WARNING = 4

local function split_e7(val)
    local sign = (val < 0) and -1 or 1
    local mag = math.abs(val)
    return sign * (mag // 10000), sign * (mag % 10000)
end

local function round_int(x)
    if x >= 0 then
        return math.floor(x + 0.5)
    end
    return math.ceil(x - 0.5)
end

-- Registrasi tabel parameter DRP_ agar target drop dapat diubah live dari Web / GCS
local PARAM_TABLE_KEY = 77
local def_lat_hi, def_lat_lo = split_e7(cfg.target.default_lat_e7)
local def_lon_hi, def_lon_lo = split_e7(cfg.target.default_lon_e7)

assert(param:add_table(PARAM_TABLE_KEY, "DRP_", 7), "Gagal mendaftarkan tabel parameter DRP_")
assert(param:add_param(PARAM_TABLE_KEY, 1, "LAT_HI", def_lat_hi), "Gagal tambah DRP_LAT_HI")
assert(param:add_param(PARAM_TABLE_KEY, 2, "LAT_LO", def_lat_lo), "Gagal tambah DRP_LAT_LO")
assert(param:add_param(PARAM_TABLE_KEY, 3, "LON_HI", def_lon_hi), "Gagal tambah DRP_LON_HI")
assert(param:add_param(PARAM_TABLE_KEY, 4, "LON_LO", def_lon_lo), "Gagal tambah DRP_LON_LO")
assert(param:add_param(PARAM_TABLE_KEY, 5, "TGT_ALT", cfg.target.default_alt_rel_home_m), "Gagal tambah DRP_TGT_ALT")
assert(param:add_param(PARAM_TABLE_KEY, 6, "TGT_ACT", cfg.target.default_active), "Gagal tambah DRP_TGT_ACT")
assert(param:add_param(PARAM_TABLE_KEY, 7, "RESET", 0), "Gagal tambah DRP_RESET")

local P_LAT_HI = Parameter("DRP_LAT_HI")
local P_LAT_LO = Parameter("DRP_LAT_LO")
local P_LON_HI = Parameter("DRP_LON_HI")
local P_LON_LO = Parameter("DRP_LON_LO")
local P_TGT_ALT = Parameter("DRP_TGT_ALT")
local P_TGT_ACT = Parameter("DRP_TGT_ACT")
local P_RESET = Parameter("DRP_RESET")

local function compute_cd_area(p)
    if p.cd_area_override_m2 ~= nil then
        return p.cd_area_override_m2
    end
    if p.shape == "box" then
        local a_mean = 0.5 * (p.length_m * p.width_m + p.length_m * p.height_m + p.width_m * p.height_m)
        return p.cd * a_mean
    elseif p.shape == "sphere" then
        local r = 0.5 * p.width_m
        return p.cd * math.pi * r * r
    end
    error("Bentuk payload tidak didukung: " .. tostring(p.shape))
end

local CD_AREA_M2 = compute_cd_area(cfg.payload)
local MASS_KG = cfg.payload.mass_kg
local DT_S = cfg.sim.dt_s

-- State internal
local released = false
local release_info = nil
local takeoff_cleared = false
local last_servo_pwm = nil
local last_telem_ms = 0
local last_stat_ms = 0
local ready_announced = false
local active_lat_e7 = nil
local active_lon_e7 = nil
local active_tgt_loc = nil
local pending_tgt_announce_ms = nil

local function get_air_density()
    if not cfg.sim.use_baro_density then
        return cfg.sim.rho_default
    end
    local p_pa = baro:get_pressure()
    local t_c = baro:get_temperature()
    if p_pa ~= nil and t_c ~= nil and p_pa >= 50000.0 and p_pa <= 120000.0 and t_c >= -50.0 and t_c <= 70.0 then
        return p_pa / (R_AIR * (t_c + 273.15))
    end
    return cfg.sim.rho_default
end

-- Integrasi RK4 gerak jatuh 3-DOF berdrag kuadratik (inlined agar hemat instruksi Lua VM)
local function simulate_drop_rk4(vn0, ve0, vd0, wn, we, wd, height_m, rho)
    local pn, pe, pd = 0.0, 0.0, 0.0
    local vn, ve, vd = vn0, ve0, vd0
    local k_drag = 0.5 * rho * CD_AREA_M2 / MASS_KG
    local dt = DT_S
    local half_dt = 0.5 * dt
    local dt6 = dt / 6.0
    local t = 0.0
    local max_steps = math.ceil(cfg.sim.max_fall_s / dt)
    local sqrt = math.sqrt

    for _ = 1, max_steps do
        local pn_prev, pe_prev, pd_prev = pn, pe, pd
        local t_prev = t

        local rn1 = vn - wn
        local re1 = ve - we
        local rd1 = vd - wd
        local rm1 = sqrt(rn1 * rn1 + re1 * re1 + rd1 * rd1)
        local k1_vn = -k_drag * rm1 * rn1
        local k1_ve = -k_drag * rm1 * re1
        local k1_vd = G_ACCEL - k_drag * rm1 * rd1

        local vn2 = vn + half_dt * k1_vn
        local ve2 = ve + half_dt * k1_ve
        local vd2 = vd + half_dt * k1_vd
        local rn2 = vn2 - wn
        local re2 = ve2 - we
        local rd2 = vd2 - wd
        local rm2 = sqrt(rn2 * rn2 + re2 * re2 + rd2 * rd2)
        local k2_vn = -k_drag * rm2 * rn2
        local k2_ve = -k_drag * rm2 * re2
        local k2_vd = G_ACCEL - k_drag * rm2 * rd2

        local vn3 = vn + half_dt * k2_vn
        local ve3 = ve + half_dt * k2_ve
        local vd3 = vd + half_dt * k2_vd
        local rn3 = vn3 - wn
        local re3 = ve3 - we
        local rd3 = vd3 - wd
        local rm3 = sqrt(rn3 * rn3 + re3 * re3 + rd3 * rd3)
        local k3_vn = -k_drag * rm3 * rn3
        local k3_ve = -k_drag * rm3 * re3
        local k3_vd = G_ACCEL - k_drag * rm3 * rd3

        local vn4 = vn + dt * k3_vn
        local ve4 = ve + dt * k3_ve
        local vd4 = vd + dt * k3_vd
        local rn4 = vn4 - wn
        local re4 = ve4 - we
        local rd4 = vd4 - wd
        local rm4 = sqrt(rn4 * rn4 + re4 * re4 + rd4 * rd4)
        local k4_vn = -k_drag * rm4 * rn4
        local k4_ve = -k_drag * rm4 * re4
        local k4_vd = G_ACCEL - k_drag * rm4 * rd4

        pn = pn + dt6 * (vn + 2.0 * vn2 + 2.0 * vn3 + vn4)
        pe = pe + dt6 * (ve + 2.0 * ve2 + 2.0 * ve3 + ve4)
        pd = pd + dt6 * (vd + 2.0 * vd2 + 2.0 * vd3 + vd4)
        vn = vn + dt6 * (k1_vn + 2.0 * k2_vn + 2.0 * k3_vn + k4_vn)
        ve = ve + dt6 * (k1_ve + 2.0 * k2_ve + 2.0 * k3_ve + k4_ve)
        vd = vd + dt6 * (k1_vd + 2.0 * k2_vd + 2.0 * k3_vd + k4_vd)
        t = t + dt

        if pd >= height_m then
            local dpd = pd - pd_prev
            local frac = 1.0
            if dpd > 1e-9 then
                frac = (height_m - pd_prev) / dpd
                if frac < 0.0 then frac = 0.0 elseif frac > 1.0 then frac = 1.0 end
            end
            return true,
                t_prev + frac * dt,
                pn_prev + frac * (pn - pn_prev),
                pe_prev + frac * (pe - pe_prev)
        end
    end
    return false, 0.0, 0.0, 0.0
end

local function make_location_e7(lat_e7, lon_e7)
    local loc = Location()
    loc:lat(lat_e7)
    loc:lng(lon_e7)
    return loc
end

local function format_e7(val_e7)
    local sign = (val_e7 < 0) and "-" or ""
    local mag = math.abs(val_e7)
    local deg = mag // 10000000
    local frac = mag % 10000000
    return string.format("%s%d.%07d", sign, deg, frac)
end

local function set_servo_locked()
    if last_servo_pwm ~= cfg.servo.pwm_locked then
        SRV_Channels:set_output_pwm(cfg.servo.func_num, cfg.servo.pwm_locked)
        last_servo_pwm = cfg.servo.pwm_locked
    end
end

local function set_servo_release(is_armed, alt_rel_home, h_agl, in_takeoff, tkoff_done)
    -- Defense-in-depth: servo tidak boleh terbuka bila belum arming, masih takeoff, atau ketinggian <= 30 m
    if not (is_armed
        and (not in_takeoff)
        and ((not cfg.gates.require_post_takeoff) or tkoff_done)
        and (alt_rel_home > cfg.gates.min_alt_home_m)
        and (h_agl > cfg.gates.min_alt_agl_m)) then
        set_servo_locked()
        return false
    end
    SRV_Channels:set_output_pwm(cfg.servo.func_num, cfg.servo.pwm_release)
    last_servo_pwm = cfg.servo.pwm_release
    return true
end

local function sync_target_from_params(now_ms)
    local lat_e7 = round_int(P_LAT_HI:get()) * 10000 + round_int(P_LAT_LO:get())
    local lon_e7 = round_int(P_LON_HI:get()) * 10000 + round_int(P_LON_LO:get())
    if active_tgt_loc == nil or lat_e7 ~= active_lat_e7 or lon_e7 ~= active_lon_e7 then
        local changed = (active_tgt_loc ~= nil)
        active_lat_e7 = lat_e7
        active_lon_e7 = lon_e7
        active_tgt_loc = make_location_e7(lat_e7, lon_e7)
        if changed then
            released = false
            release_info = nil
            set_servo_locked()
            pending_tgt_announce_ms = now_ms + 350
        end
    end

    if pending_tgt_announce_ms ~= nil and now_ms >= pending_tgt_announce_ms then
        pending_tgt_announce_ms = nil
        gcs:send_text(MAV_SEVERITY_INFO, string.format(
            "DROP: Target %s, %s", format_e7(active_lat_e7), format_e7(active_lon_e7)))
    end
    return pending_tgt_announce_ms ~= nil
end

local function emit_named_telemetry(stat, dist_m, tgo_s, xtk_m, off_n, off_e, imp_n, imp_e, miss_m, t_fall, rho)
    gcs:send_named_float("DRP_STAT", stat)
    gcs:send_named_float("DRP_DIST", dist_m)
    gcs:send_named_float("DRP_TGO", tgo_s)
    gcs:send_named_float("DRP_XTK", xtk_m)
    gcs:send_named_float("DRP_OFFN", off_n)
    gcs:send_named_float("DRP_OFFE", off_e)
    gcs:send_named_float("DRP_IMPN", imp_n)
    gcs:send_named_float("DRP_IMPE", imp_e)
    gcs:send_named_float("DRP_MISS", miss_m)
    gcs:send_named_float("DRP_TFAL", t_fall)
    gcs:send_named_float("DRP_RHO", rho or cfg.sim.rho_default)
end

local function update()
    local now_ms = millis():tofloat()

    if not ready_announced then
        local ch = SRV_Channels:find_channel(cfg.servo.func_num)
        set_servo_locked()
        if ch ~= nil then
            gcs:send_text(MAV_SEVERITY_INFO, string.format(
                "DROP: Ready ch=%d m=%.3fkg CdA=%.5fm2", ch + 1, MASS_KG, CD_AREA_M2))
        else
            gcs:send_text(MAV_SEVERITY_WARNING, string.format(
                "DROP: SERVOx_FUNCTION=%d belum dipetakan!", cfg.servo.func_num))
        end
        ready_announced = true
    end

    local target_settling = sync_target_from_params(now_ms)

    -- Reset manual via parameter DRP_RESET=1 atau kunci penuh saat belum arming
    local is_armed = arming:is_armed()
    if P_RESET:get() >= 1.0 then
        P_RESET:set(0)
        released = false
        release_info = nil
        set_servo_locked()
        gcs:send_text(MAV_SEVERITY_INFO, "DROP: Reset servo -> LOCKED")
    end

    if not is_armed then
        takeoff_cleared = false
        if released then
            released = false
            release_info = nil
            set_servo_locked()
            gcs:send_text(MAV_SEVERITY_INFO, "DROP: Disarmed -> LOCKED")
        else
            set_servo_locked()
        end
        if now_ms - last_telem_ms >= cfg.sim.telemetry_ms then
            last_telem_ms = now_ms
            emit_named_telemetry(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, get_air_density())
        end
        return update, cfg.sim.loop_ms
    end

    if not released then
        set_servo_locked()
    end

    if not ahrs:healthy() then
        if now_ms - last_telem_ms >= cfg.sim.telemetry_ms then
            last_telem_ms = now_ms
            emit_named_telemetry(-1, 0, 0, 0, 0, 0, 0, 0, 0, 0, get_air_density())
        end
        return update, cfg.sim.loop_ms
    end

    local cur_loc = ahrs:get_location()
    local ned_home = ahrs:get_relative_position_NED_home()
    local vel_ned = ahrs:get_velocity_NED()
    if cur_loc == nil or ned_home == nil or vel_ned == nil then
        return update, cfg.sim.loop_ms
    end

    if released and release_info ~= nil then
        if now_ms - last_telem_ms >= cfg.sim.telemetry_ms then
            last_telem_ms = now_ms
            emit_named_telemetry(
                release_info.stat or 3, 0.0, 0.0, release_info.xtk,
                release_info.off_n, release_info.off_e,
                release_info.imp_n, release_info.imp_e,
                release_info.miss_m, release_info.t_fall,
                release_info.rho
            )
        end
        return update, cfg.sim.loop_ms
    end

    local tgt_active = (P_TGT_ACT:get() >= 0.5) and (active_lat_e7 ~= 0 or active_lon_e7 ~= 0)
    if not tgt_active then
        if now_ms - last_telem_ms >= cfg.sim.telemetry_ms then
            last_telem_ms = now_ms
            emit_named_telemetry(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, get_air_density())
        end
        return update, cfg.sim.loop_ms
    end

    local vn = vel_ned:x()
    local ve = vel_ned:y()
    local vd = vel_ned:z()
    local vg = math.sqrt(vn * vn + ve * ve)
    local alt_rel_home = -ned_home:z()
    local h_agl = alt_rel_home - P_TGT_ALT:get()

    local nav_id = mission:get_current_nav_id()
    local cur_wp = mission:get_current_nav_index()
    local wp_ok = (cfg.gates.drop_wp_index <= 0) or (cur_wp == cfg.gates.drop_wp_index)
    local in_takeoff = vehicle:is_taking_off() or (nav_id == 22) or (nav_id == 84)
    local in_landing = vehicle:is_landing() or (nav_id == 21) or (nav_id == 85)
    if (not in_takeoff) and (not in_landing) and (alt_rel_home > cfg.gates.min_alt_home_m) then
        takeoff_cleared = true
    end

    if in_takeoff or in_landing
        or (not wp_ok)
        or (cfg.gates.require_post_takeoff and (not takeoff_cleared))
        or (alt_rel_home <= cfg.gates.min_alt_home_m)
        or (h_agl <= cfg.gates.min_alt_agl_m)
        or (vg < cfg.gates.min_groundspeed_ms) then
        if now_ms - last_telem_ms >= cfg.sim.telemetry_ms then
            last_telem_ms = now_ms
            emit_named_telemetry(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, get_air_density())
        end
        return update, cfg.sim.loop_ms
    end

    -- Cek geometri approach lurus terhadap target aktif (independen dari nomor waypoint)
    local to_tgt = cur_loc:get_distance_NE(active_tgt_loc)
    local u_gn = vn / vg
    local u_ge = ve / vg
    local d_tgt_along = to_tgt:x() * u_gn + to_tgt:y() * u_ge
    local track_xtk = math.abs(to_tgt:x() * (-u_ge) + to_tgt:y() * u_gn)

    if d_tgt_along < -40.0 or d_tgt_along > cfg.gates.approach_activate_dist_m or track_xtk > cfg.gates.approach_activate_xtk_m then
        if now_ms - last_telem_ms >= cfg.sim.telemetry_ms then
            last_telem_ms = now_ms
            emit_named_telemetry(0, d_tgt_along, 99.0, track_xtk, 0, 0, 0, 0, 0, 0, get_air_density())
        end
        return update, cfg.sim.loop_ms
    end

    local wind_vec = ahrs:wind_estimate()
    local wn = wind_vec:x()
    local we = wind_vec:y()
    local wd = cfg.sim.use_vertical_wind and wind_vec:z() or 0.0
    local rho = get_air_density()

    local h_eff = h_agl - vd * cfg.servo.delay_s
    if h_eff <= 1.0 then
        return update, cfg.sim.loop_ms
    end
    local ok, t_fall, imp_rel_n, imp_rel_e = simulate_drop_rk4(vn, ve, vd, wn, we, wd, h_eff, rho)
    if not ok then
        return update, cfg.sim.loop_ms
    end

    -- Kompensasi travel selama servo_delay sebelum paket benar-benar lepas
    local off_n = vn * cfg.servo.delay_s + imp_rel_n
    local off_e = ve * cfg.servo.delay_s + imp_rel_e

    local rel_loc = active_tgt_loc:copy()
    rel_loc:offset(-off_n, -off_e)
    local to_rel = cur_loc:get_distance_NE(rel_loc)

    local err_imp_n = off_n - to_tgt:x()
    local err_imp_e = off_e - to_tgt:y()
    local pred_miss_m = math.sqrt(err_imp_n * err_imp_n + err_imp_e * err_imp_e)

    local d_along = to_rel:x() * u_gn + to_rel:y() * u_ge
    local rel_xtk = math.abs(to_rel:x() * (-u_ge) + to_rel:y() * u_gn)
    local t_go = d_along / vg

    local mode = vehicle:get_mode()
    local mstate = mission:state()
    local roll_deg = math.abs(math.deg(ahrs:get_roll_rad()))
    local abs_vd = math.abs(vd)
    local hard_gates_ok = (mode == cfg.gates.plane_mode_auto)
        and is_armed
        and wp_ok
        and (not target_settling)
        and (not in_takeoff)
        and (not in_landing)
        and ((not cfg.gates.require_post_takeoff) or takeoff_cleared)
        and (mstate == mission.MISSION_RUNNING)
        and (alt_rel_home > cfg.gates.min_alt_home_m)
        and (h_agl > cfg.gates.min_alt_agl_m)
        and (h_agl <= cfg.gates.max_alt_agl_m)
        and (vg >= cfg.gates.min_groundspeed_ms)

    local gates_ok = hard_gates_ok
        and (rel_xtk <= cfg.gates.max_crosstrack_m)
        and (pred_miss_m <= cfg.gates.max_pred_miss_m)
        and (roll_deg <= cfg.gates.max_roll_deg)
        and (abs_vd <= cfg.gates.max_climb_rate_ms)

    local half_dt = 0.5 * (cfg.sim.loop_ms / 1000.0)
    local precision_trigger = gates_ok and (t_go <= half_dt) and (t_go >= cfg.gates.min_tgo_s)

    local emrg = cfg.emergency
    local emrg_window = ((t_go < cfg.gates.min_tgo_s) and (t_go >= emrg.min_tgo_s))
        or ((d_tgt_along <= emrg.near_tgt_along_m) and (d_tgt_along >= -emrg.near_tgt_along_m))
    local emergency_trigger = (not precision_trigger)
        and emrg.enabled
        and hard_gates_ok
        and emrg_window
        and (rel_xtk <= emrg.max_crosstrack_m)
        and (roll_deg <= emrg.max_roll_deg)

    if precision_trigger or emergency_trigger then
        if set_servo_release(is_armed, alt_rel_home, h_agl, in_takeoff, takeoff_cleared) then
            local rel_stat = emergency_trigger and 4 or 3
            released = true
            release_info = {
                stat = rel_stat,
                xtk = rel_xtk,
                off_n = off_n,
                off_e = off_e,
                imp_n = err_imp_n,
                imp_e = err_imp_e,
                miss_m = pred_miss_m,
                t_fall = t_fall,
                rho = rho,
            }
            emit_named_telemetry(rel_stat, d_along, t_go, rel_xtk, off_n, off_e, err_imp_n, err_imp_e, pred_miss_m, t_fall, rho)
            local rel_prefix = emergency_trigger and "DROP: EMERGENCY RELEASE!" or "DROP: RELEASE!"
            gcs:send_text(MAV_SEVERITY_INFO, string.format(
                "%s h=%.2f vn=%.2f ve=%.2f vd=%.2f wn=%.2f we=%.2f rho=%.4f offN=%.3f offE=%.3f miss=%.2f",
                rel_prefix, h_eff, vn, ve, vd, wn, we, rho, off_n, off_e, pred_miss_m))
        end
        return update, cfg.sim.loop_ms
    end

    local stat = gates_ok and 1 or 2
    if now_ms - last_telem_ms >= cfg.sim.telemetry_ms then
        last_telem_ms = now_ms
        emit_named_telemetry(stat, d_along, t_go, rel_xtk, off_n, off_e, err_imp_n, err_imp_e, pred_miss_m, t_fall, rho)
    end

    if now_ms - last_stat_ms >= cfg.sim.status_text_ms then
        last_stat_ms = now_ms
        gcs:send_text(MAV_SEVERITY_INFO, string.format(
            "DROP: s=%d d=%.1fm t=%.2fs x=%.1fm m=%.1fm r=%.1fd",
            stat, d_along, t_go, rel_xtk, pred_miss_m, roll_deg))
    end

    return update, cfg.sim.loop_ms
end

return update, 1000
