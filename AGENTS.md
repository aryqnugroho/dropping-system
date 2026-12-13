# AGENTS.md — ESPYRO Ground Viewer / KRTI LELA Dropping System

> **Audience**: AI coding agents (**Antigravity**, **Codex**, **Claude Code**) and contributors working in this repository.

## 1. Quick Orientation & Knowledge Graph (`graphify-out/`)

Before scanning files broadly, consult the prebuilt repository knowledge graph:
- Read [`graphify-out/GRAPH_REPORT.md`](graphify-out/GRAPH_REPORT.md) for community hubs, god nodes (`DropScene3D`, `boot()`, `BridgeRuntime`, `build_app()`, `PayloadParams`, `simulate_drop()`), and cross-module relationships.
- Query architectural or symbol relationships directly via Graphify:
  ```powershell
  graphify query "How does drop target Lat/Lon flow from the web viewer to drop_calc.lua?"
  ```
- After structural code changes or adding/deleting modules, refresh the graph incrementally:
  ```powershell
  graphify update
  ```
- For UI/UX tokens, layout geometry, colors, typography, and slop rules, read [`DESIGN.md`](DESIGN.md) before modifying `viewer/`.

---

## 2. Project Overview & Safety Scope

This repository implements an end-to-end **ArduPlane 4.7.x SITL** simulation, flight-controller Lua payload release controller, Python reference physics model, MAVLink-to-WebSocket bridge, and Three.js 3D telemetry workbench (**ESPYRO Ground Viewer**) for the **KRTI LELA** fixed-wing UAV competition.

- **Target Autopilot**: Pixhawk 6C Mini running **ArduPlane 4.7.3 stable** (SITL binary pinned to `PlaneStable` 4.7.x).
- **Simulation-Only Boundary**:
  - **Do not treat simulated parameters as flight-ready.** Real flight requires field drop tests to calibrate effective $C_d A$ and mechanical `servo.delay_s`.
  - **Physics Model Assumptions**: 3-DOF point-mass RK4 solver (`dt = 0.02 s`) with isotropic quadratic aerodynamic drag ($\mathbf{a}_d = -\frac{1}{2m}\rho C_d A \|\mathbf{v}_{\text{rel}}\|\mathbf{v}_{\text{rel}}$), barometric air density, and vertically uniform wind taken from EKF (`ahrs:wind_estimate()`). Propwash, tumbling lift/pitching moments, and wind shear are not modeled.

---

## 3. System Architecture & Stay-at-Home Workflow

```text
+--------------------------------------+      UDP 14550      +----------------------------+
| ArduPlane 4.7.x SITL                 | <-----------------> | Mission Planner (Windows)  |
|  ├─ sitl/plane_base.parm             |  Plan WPs, Arm &    |  Plan Tab + Flight Data    |
|  ├─ sitl/lela_drop.parm              |  AUTO Takeoff       +----------------------------+
|  └─ lua/drop_calc.lua (20 Hz)        |      UDP 14551      +----------------------------+
|     └─ lua/modules/drop_config.lua   | <=================> | Bridge (bridge/server.py)  |
+--------------------------------------+  50Hz Telemetry,    |  ├─ LIVE (+ .tlog record)  |
                 ^                        WP Sync, DRP_*     |  ├─ REPLAY (/api/replay_*) |
                 | TCP 5762                                  |  └─ Cached Tile Proxy      |
        sitl/upload_mission.py                               +--------------+-------------+
        (optional CLI upload)                                               | WS /ws & HTTP
                                                                            v
                                                             +----------------------------+
                                                             | ESPYRO Ground Viewer (3D)  |
                                                             |  ├─ viewer/ (Vite 5173)    |
                                                             |  ├─ assets/LELA.stl        |
                                                             |  └─ Hermite+SLERP & OSM/Sat|
                                                             +----------------------------+
```

### Default Stay-at-Home Operating Flow
By default, `.\start.ps1` boots SITL **idle and disarmed at Home** (`-UploadMission $false`) so the operator plans waypoints manually in Mission Planner:
1. Launch `.\start.ps1` in PowerShell (starts Cygwin `ArduPlane.exe` + `bridge/server.py` on `:8765` + Vite viewer on `:5173`).
2. Connect **Mission Planner** via `UDP` port **`14550`**, draw the flight circuit in **Plan**, and click **Write WPs**. The bridge automatically syncs FC waypoints over `UDP 14551` (3 s poll or manual **Sync Misi**).
3. Open `http://127.0.0.1:5173` (**ESPYRO Ground Viewer**), enter the independent **Target Drop** Lat/Lon/Alt (decoupled from waypoint numbers), and click **Set Target Drop** (`DRP_LAT_HI/LO`, `DRP_LON_HI/LO`, `DRP_TGT_ALT`).
4. Trigger **Arm** and **AUTO Takeoff** from Mission Planner. When entering the straight final pass within safety gates, `lua/drop_calc.lua` triggers Servo 8 (`1100 -> 1900 µs`) using predictive time-to-release (`t_go`).

---

## 4. Repository Structure

| Path | Role |
| :--- | :--- |
| `lua/drop_calc.lua` | ArduPlane FC Lua script: registers `DRP_` params, RK4 solver, strict `> 30 m` / armed / post-takeoff gate, `STATUSTEXT` & `NAMED_VALUE_FLOAT` (`DRP_*`, `DRP_RHO`). |
| `lua/modules/drop_config.lua` | Centralized Lua config (box dimensions, mass, `Cd`, servo PWM/delay, default target `degE7`, `min_alt_agl_m = 30.0`, `min_alt_home_m = 30.0`, `require_post_takeoff = true`, rates). |
| `model/ref_model.py` | Independent Python 3-DOF RK4 reference solver (`PayloadParams`, `simulate_drop`, `compute_release_offset`, `distance_ne_e7`). |
| `sitl/` | SITL downloader (`setup_sitl.ps1`), base/drop params (`plane_base.parm`, `lela_drop.parm`), sample mission (`mission_drop.waypoints`), CLI uploader (`upload_mission.py`). |
| `bridge/server.py` | `aiohttp` HTTP + WebSocket server: MAVLink stream rate ladder (`COMMAND_ACK`-aware), live `.tlog` recording, FC WP sync, split-int `DRP_*` sender, `/api/replay_timeline`. |
| `bridge/tile_proxy.py` | Disk-cached `/api/tiles/{layer}/{z}/{x}/{y}.png` proxy for Esri World Imagery satellite & OSM tiles. |
| `bridge/tlog_io.py` | MAVLink `.tlog` writer/parser, `StatusTextAssembler`, `pos_boot_ms`/`att_boot_ms` extraction, normalized `wind_from_deg` (`% 360`), `TlogTimeline`. |
| `viewer/` | Vite + Three.js frontend (`index.html`, `style.css`, `src/main.js`, `src/scene.js`, `src/coords.js`, `src/coordParser.js`, `src/mapTiles.js`, `src/motionEngine.js`, `src/physics.js`, `public/viewer_config.json`, `public/fonts/`). |
| `assets/` | `LELA.stl` (mm, 5,256 tris, 2020 mm span), `LELA.stp`, `convert_step.py`, `logo-espyro-putih.svg` (clean 4-path white emblem, `viewBox="4.43 4 880 615"`), `logo-espyro-putih.png`. |
| `tests/` | `test_ref_model.py`, `test_viewer_math.mjs`, `verify_stage1_sitl.py`, `verify_stage2_sitl_drop.py`, `verify_stage3_e2e.py`. |
| `start.ps1` / `start.sh` | Single-command launchers for Windows native Cygwin SITL (`start.ps1`) and Linux/WSL2 `sim_vehicle.py` (`start.sh`). |

---

## 5. Synchronized Domain Parameters & Default Coordinates

### Payload & Actuator Spec (Keep in Sync Across 3 Files!)
Whenever payload mass, dimensions, `Cd`, or `servo_delay_s` change, update all three files identically:
1. [`lua/modules/drop_config.lua`](lua/modules/drop_config.lua)
2. [`model/ref_model.py`](model/ref_model.py) (`PayloadParams`)
3. [`viewer/public/viewer_config.json`](viewer/public/viewer_config.json)

Current locked competition defaults:
- **Shape / Size**: Rectangular prism (`box`), `L = 0.145 m`, `W = 0.070 m`, `H = 0.065 m`, `mass_kg = 0.500 kg`.
- **Aerodynamic Drag**: `Cd = 1.05`, Cauchy mean tumbling area $A_{\text{mean}} = \frac{1}{2}(LW + LH + WH) = 0.0120625\ \text{m}^2 \implies C_d A = 0.012665625\ \text{m}^2$.
- **Drop Servo**: `SERVO8_FUNCTION = 94` (`k_scripting1`), `pwm_locked = 1100`, `pwm_release = 1900`, `servo_delay = 0.15 s`.

### Default Home & Runway Alignment
- **Default Home**: `-7.6181431, 112.8460063`, `15.0 m MSL`, heading **`10.0°` True** (aligned straight northbound along the concrete runway centerline at Lapter Raci/Pasuruan). Override at launch via `.\start.ps1 -HomeLat ... -HomeLon ... -HomeAlt ... -HomeHeading ...`.
- **Default Target Drop**: `-7.6181431, 112.8505379` (~500 m East of Home, `alt_rel_home_m = 0.0`).

---

## 6. Critical Engineering Invariants & Pitfalls

1. **ArduPilot `LUA_32BITS` Precision**:
   - ArduPilot's Lua VM uses 32-bit floats for Lua numbers (`float32` has only 24 mantissa bits) and 32-bit ints for `Location:lat()`/`lng()`.
   - **Never** store or multiply `lat_e7`/`lon_e7` as Lua floats. Target coordinates travel over MAVLink `PARAM_SET` as exact split integers `hi * 10000 + lo == val_e7` (`DRP_LAT_HI/LO`, `DRP_LON_HI/LO`).
   - Inside `lua/drop_calc.lua`, always use integer floor division (`mag // 10000`) and modulo (`mag % 10000`) — never `math.floor(mag / 10000)`, which suffers float32 rounding jumps (up to `10,000 degE7` ≈ `111 m`).
2. **Wind Sign Convention**:
   - `ahrs:wind_estimate()` returns the NED **air-mass velocity vector** (direction wind blows **TO**), so relative airspeed is `v_rel = v_ground - wind_estimate`.
   - `SIM_WIND_DIR` and MAVLink `WIND.direction` follow the meteorological convention (direction wind blows **FROM**), so `bridge/tlog_io.py` negates `(cos, sin)` when computing `wind_n`/`wind_e`.
3. **GCS Heartbeat, MAVLink Stream Rate Cap & Safety Gates**:
   - ArduPilot `GCS::send_named_float` only emits `NAMED_VALUE_FLOAT` (`DRP_*`) to channels with an active GCS heartbeat. `bridge/server.py` (and stage-2 tests) must send a 1 Hz `MAV_TYPE_GCS` `HEARTBEAT` on `UDP 14551`.
   - ArduPlane 4.7 (`SCHED_LOOP_RATE = 50 Hz`) rejects individual `MAV_CMD_SET_MESSAGE_INTERVAL` requests exceeding `0.8 * 50 Hz = 40 Hz` (`MAV_RESULT_DENIED`), falling back to 1 Hz! Keep `SR1_POSITION = 30`, `SR1_EXTRA1 = 30` in `sitl/lela_drop.parm` and let `bridge/server.py` negotiate a `30 -> 20 -> 10 Hz` rate ladder via `COMMAND_ACK`.
   - `lua/drop_calc.lua` enforces **armed + post-takeoff (`takeoff_cleared`) + `alt_rel_home > 30.0 m` & `h_agl > 30.0 m` + settled target + `rel_xtk <= 15.0 m`** before opening Servo 8.
   - In SITL, `--serial3` is reserved for simulated `GPS1` — never override it. Cygwin `ArduPlane.exe` `--defaults` must use forward-slash paths relative to `sitl/runtime/`.
4. **Coordinate Frames & Viewer Motion Engine**:
   - Local NED $\rightarrow$ Three.js Y-up (`viewer/src/coords.js`): $X = E$, $Y = -D = \text{Alt}_{\text{AGL}}$, $Z = -N$ (North is $-Z$). Attitude uses $R_{\text{Three}} = M R_{\text{NED}} M^T$.
   - `assets/LELA.stl` is in mm (nose `-X`, up `+Y`, right wing `-Z`); `cgOffsetMm: [310, 20, 0]`, `unitScale: 0.001`, `rotationOffsetDeg: [0, -90, 0]` align it cleanly before NED attitude is applied. `visualScale: 10.0` improves satellite contrast (`Skala 1:1` toggles true 1:1 scale).
   - **LIVE Smoothness (`viewer/src/motionEngine.js`)**: Adapts interpolation lookback delay (`90–1250 ms`) to measured packet cadence with monotonic forward-only extrapolation and Cubic Hermite + Quaternion SLERP at 60–144 FPS.
   - **REPLAY Smoothness**: Browser fetches `GET /api/replay_timeline` once and scrubs/interpolates locally in `requestAnimationFrame` at 60–144+ FPS.
   - **Full-Indonesia 3D Map (`viewer/src/mapTiles.js`)**: Permanent `z=6` Indonesia base (`tx=48..57, ty=30..34`) + camera-driven LRU dynamic LOD (`z=7..17`) via cached `bridge/tile_proxy.py`. All map tiles sit on `y = 0` with `depthWrite: false, depthTest: false, renderOrder = z`, while foreground markers sit at `renderOrder >= 25` to eliminate Z-fighting at every zoom distance.
   - **Drop Physics Alignment (`viewer/src/physics.js`)**: Uses FC barometric `DRP_RHO`, `servo_delay_s = 0.15 s`, `target.alt_rel_home_m`, and along/cross-track velocity projection for `Sim Impact Miss`.
5. **Mission Planner Locale & Input Protection**:
   - Both `sitl/upload_mission.py` (`deg_str_to_e7`) and `viewer/src/main.js` (`parseCoordToE7`, `trySplitCoordPair`) accept decimal dots, Indonesian comma decimals (`-7,6181431`), DMS (`7°37'05.31"S`), and pasted `Lat, Lon` pairs.
   - `bridge/server.py` avoids `HOME_POSITION` flip-flopping, and `main.js` guards form inputs with `targetFormDirty` so `metadata` broadcasts never clobber edits.

---

## 7. Environment, Shell Rules & Verification Commands

- **Host OS & Toolchains**: Windows (also supports Linux/WSL2 via `start.sh`). PowerShell 5.1 does **not** support `&&` or `||` chaining — separate commands with `;` and check `$LASTEXITCODE`.
- **Python Environment**: `.venv` built on **Python 3.10** (`.venv\Scripts\python.exe`). Requirements: `pymavlink`, `aiohttp`, `numpy`, `pytest`.
- **Node Environment**: Vite + Three.js in `viewer/` (`npm --prefix viewer install`).
- **Secrets Hygiene**: `.env`, `*.pem`, `*.key`, `logs/`, `sitl/bin/`, `sitl/runtime/`, and `.venv/` are excluded in `.gitignore`. Copy `.env.example` for non-sensitive overrides only; never commit secrets.

### Standard Verification Commands (PowerShell)
```powershell
# 1. Physics model, JS math/coords, and Bridge/API/E2E suite (14 tests)
.\.venv\Scripts\python.exe -m pytest -v tests\test_ref_model.py tests\verify_stage3_e2e.py

# 2. Production frontend bundle check
npm --prefix viewer run build

# 3. Static UI/UX slop & craft audit (when impeccable CLI is installed)
& "$env:USERPROFILE\.gemini\config\skills\impeccable\scripts\impeccable.cmd" detect --json viewer/index.html viewer/style.css viewer/src/main.js viewer/src/scene.js viewer/src/mapTiles.js viewer/src/motionEngine.js viewer/src/coordParser.js

# 4. Live SITL 4-wind verification (requires ports 14550/14551 free)
.\.venv\Scripts\python.exe tests\verify_stage2_sitl_drop.py

# 5. Launch full stay-at-home simulation (SITL + Bridge + Viewer)
.\start.ps1
```
