# Graph Report - dropping-system  (2026-12-27)

## Corpus Check
- 36 files · ~47,461 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 17 file(s) not represented in the graph (top: .woff2 10, .parm 2, .example 1)

## Summary
- 545 nodes · 1175 edges · 25 communities (21 shown, 4 thin omitted)
- Extraction: 91% EXTRACTED · 9% INFERRED · 0% AMBIGUOUS · INFERRED: 103 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `8b15435c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- verify_stage2_sitl_drop.py
- boot
- MapTileManager
- BridgeRuntime
- verify_stage2_sitl_drop.py
- boot
- test_viewer_math.mjs
- drop_calc.lua
- FlightHud
- package.json
- Mission Planner GCS (UDP 14550)
- ESPYRO White Emblem (logo-espyro-putih.png)
- LogChart
- DropScene3D
- verify_stage1_sitl.py
- load_tlog_timeline
- server.py
- TlogWriter
- upload_mission.py
- nedToThree
- MotionEngine
- scene.js
- degE7ToNED
- ._animate

## God Nodes (most connected - your core abstractions)
1. `DropScene3D` - 39 edges
2. `boot()` - 35 edges
3. `BridgeRuntime` - 32 edges
4. `build_app()` - 27 edges
5. `boot()` - 25 edges
6. `FlightHud` - 24 edges
7. `PayloadParams` - 19 edges
8. `simulate_drop()` - 18 edges
9. `degE7ToNED()` - 17 edges
10. `MapTileManager` - 16 edges

## Surprising Connections (you probably didn't know these)
- `Flat-By-Default Tonal Layering` --rationale_for--> `DropScene3D`  [INFERRED]
  DESIGN.md → viewer/src/scene.js
- `Frontend Performance & Input Protection Rules` --rationale_for--> `boot()`  [INFERRED]
  DESIGN.md → viewer/src/main.js
- `viewer/public/viewer_config.json` --shares_data_with--> `boot()`  [INFERRED]
  AGENTS.md → viewer/src/main.js
- `Reset Servo Action (DRP_RESET = 1)` --conceptually_related_to--> `DropScene3D`  [INFERRED]
  README.md → viewer/src/scene.js
- `3D Wind Vector Arrow (#38bdf8)` --references--> `DropScene3D`  [INFERRED]
  README.md → viewer/src/scene.js

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Servo 8 Armed + Post-Takeoff + >30m Release Gate** — agents_servo8_safety_gates, lua_drop_calc_set_servo_release, lua_modules_drop_config, readme_servo8_safety_rules, readme_reset_servo_drp_reset [EXTRACTED 1.00]
- **Stay-at-Home SITL + Mission Planner + Viewer Loop** — start_ps1_start, agents_mission_planner_gcs, bridge_server_bridgeruntime, lua_drop_calc, viewer_src_main_boot, viewer_index_target_drop_form [EXTRACTED 1.00]
- **3-File Synchronized Payload & Servo Spec** — agents_synchronized_payload_spec, lua_modules_drop_config, model_ref_model_payloadparams, viewer_public_viewer_config, viewer_src_physics_computecdarea [EXTRACTED 1.00]

## Communities (25 total, 4 thin omitted)

### Community 0 - "verify_stage2_sitl_drop.py"
Cohesion: 0.16
Nodes (10): convert_with_cadquery(), convert_with_freecad(), inspect_stl(), main(), check_ports_free(), main(), run_single_scenario(), ScenarioResult (+2 more)

### Community 1 - "boot"
Cohesion: 0.14
Nodes (27): boot(), applyLeftWidth(), applyTimelinePayload(), clampLeftWidth(), paintAtTime(), playbackLoop(), renderMessages(), renderModeLegend() (+19 more)

### Community 2 - "MapTileManager"
Cohesion: 0.09
Nodes (14): Full-Indonesia 3D Map & Anti-Z-Fighting Layering, handle_tile(), _save_atomic(), setup_tile_proxy(), Three-Region Persistent Workbench Layout, UI: Camera, Map Layer, Scale & Rail Toolbar, clearThreeGroup(), disposeThreeObject() (+6 more)

### Community 3 - "BridgeRuntime"
Cohesion: 0.06
Nodes (16): BridgeRuntime, build_app(), broadcaster_task(), handle_tlogs(), on_startup(), cors_middleware(), format_e7(), list_tlogs() (+8 more)

### Community 4 - "verify_stage2_sitl_drop.py"
Cohesion: 0.09
Nodes (20): _accel_ned(), air_density_kg_m3(), compute_release_offset(), distance_ne_e7(), DropResult, longitude_scale_e7(), offset_location_e7(), PayloadParams (+12 more)

### Community 5 - "boot"
Cohesion: 0.12
Nodes (27): Full-Perimeter State Highlighting, Reset Servo Action (DRP_RESET = 1), UI: Console GCS (STATUSTEXT) Panel, UI: Mode Controls (LIVE / REPLAY & .tlog Select), UI: Target Drop Form & Mission/Servo Actions, decStrToE7(), formatE7(), normalizeNumToken() (+19 more)

### Community 6 - "test_viewer_math.mjs"
Cohesion: 0.07
Nodes (23): cdA, cfg, eng1, eng30, mid, nosePitch, noseWorld, outP (+15 more)

### Community 7 - "drop_calc.lua"
Cohesion: 0.10
Nodes (25): MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat, Armed + Post-Takeoff + >30m Servo 8 Safety Gate, Synchronized Payload & Actuator Spec (3-File Lock), Wind Vector Sign Convention (Wind-To vs Wind-From), Live Vector Compass Specification, Replay Scrubber Release Markers Specification, Offline Public Sans & JetBrains Mono Typography, emit_named_telemetry() (+17 more)

### Community 8 - "FlightHud"
Cohesion: 0.23
Nodes (5): clamp(), FlightHud, HEADING_LABELS, loadPrefs(), savePrefs()

### Community 9 - "package.json"
Cohesion: 0.08
Nodes (25): Python 3.10 .venv & Node Vite Toolchain, Automated Test & Build Verification Suite, tailwindcss, @tailwindcss/vite, three, vite, aiohttp >= 3.9.0, numpy >= 1.24.0 (+17 more)

### Community 10 - "Mission Planner GCS (UDP 14550)"
Cohesion: 0.12
Nodes (10): Mission Planner GCS (UDP 14550), CLAUDE.md Agent Onboarding & Graphify Workflow, Semantic Color Tokens & Aviation State Roles, Matte Avionics Telemetry Desk Design System, CLI Mission Uploader (sitl/upload_mission.py, TCP 5762), Default Stay-at-Home Operating Workflow, Sync Misi Manual Waypoint Pull, Windows & Linux Launchers (start.ps1 / start.sh) (+2 more)

### Community 11 - "ESPYRO White Emblem (logo-espyro-putih.png)"
Cohesion: 0.16
Nodes (17): Monochrome White ESPYRO Brand Variant for Dark Backgrounds, Three-Bladed Downward Tail Fin and Precision Drop Vector Motif, ESPYRO White Emblem (logo-espyro-putih.png), Upper Four-Point Star Spire with Flanking Arcs and U-Shaped Collar, ESPYRO Ground Viewer Dark-Themed Interface Branding, ESPYRO White Vector Emblem (logo-espyro-putih.svg), ESPYRO Ground Viewer Brand Logo Role, 4-Path White (#FFFFFF) Vector Geometry (+9 more)

### Community 13 - "LogChart"
Cohesion: 0.22
Nodes (8): computeRange(), DEFAULT_MODE_STYLE, findNearestIndex(), fmtClock(), fmtClockPrecise(), fmtTick(), LogChart, MODE_STYLES

### Community 14 - "DropScene3D"
Cohesion: 0.26
Nodes (3): DropScene3D, makeRingMesh(), makeTextSprite()

### Community 15 - "verify_stage1_sitl.py"
Cohesion: 0.24
Nodes (4): check_ports_free(), drain_channel_telemetry(), main(), request_param()

### Community 16 - "load_tlog_timeline"
Cohesion: 0.11
Nodes (12): handle_replay_timeline(), handle_upload_tlog(), _timeline_json(), _timeline_sample_hz(), apply_mavlink_message(), load_tlog_timeline(), make_empty_state(), _snapshot() (+4 more)

### Community 19 - "upload_mission.py"
Cohesion: 0.15
Nodes (9): deg_str_to_e7(), main(), _norm_num_str(), parse_qgc_waypoints(), upload_mission(), verify_mission_readback(), wait_heartbeat(), wait_prearm_and_arm_auto() (+1 more)

### Community 20 - "nedToThree"
Cohesion: 0.32
Nodes (3): Local NED to Three.js Y-Up Coordinate Frame, nedEulerToThreeQuaternion(), nedToThree()

### Community 21 - "MotionEngine"
Cohesion: 0.25
Nodes (3): LIVE & REPLAY Trajectory Interpolation Architecture, evalHermitePos(), MotionEngine

### Community 22 - "scene.js"
Cohesion: 0.33
Nodes (8): accelNed(), computeCdArea(), G_ACCEL, isDropReleased(), isServoReleased(), sampleDropTrajectory(), simulateDropTrajectory(), FLIGHT_MODE_COLORS

### Community 23 - "degE7ToNED"
Cohesion: 0.25
Nodes (8): degE7ToNED(), _euler, LOCATION_SCALING_FACTOR, longitudeScaleE7(), _M, _MT, _rNed, _rThree

## Knowledge Gaps
- **11 isolated node(s):** `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Full-Perimeter State Highlighting`, `Three-Region Persistent Workbench Layout`, `Replay Scrubber Release Markers Specification` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 178 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `boot()` connect `boot` to `MapTileManager`, `drop_calc.lua`, `FlightHud`, `ESPYRO White Emblem (logo-espyro-putih.png)`, `DropScene3D`, `nedToThree`, `degE7ToNED`?**
  _High betweenness centrality (0.215) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `DropScene3D` (e.g. with `Flat-By-Default Tonal Layering` and `Reset Servo Action (DRP_RESET = 1)`) actually correct?**
  _`DropScene3D` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Full-Perimeter State Highlighting` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `boot` be split into smaller, more focused modules?**
  _Cohesion score 0.13763440860215054 - nodes in this community are weakly interconnected._
- **Why does `DropScene3D` connect `DropScene3D` to `boot`, `MapTileManager`, `boot`, `drop_calc.lua`, `Mission Planner GCS (UDP 14550)`, `ESPYRO White Emblem (logo-espyro-putih.png)`, `nedToThree`, `scene.js`, `._animate`?**
  _High betweenness centrality (0.191) - this node is a cross-community bridge._
- **Are the 15 inferred relationships involving `boot()` (e.g. with `Frontend Performance & Input Protection Rules` and `UI: Console GCS (STATUSTEXT) Panel`) actually correct?**
  _`boot()` has 15 INFERRED edges - model-reasoned connections that need verification._
- **Should `MapTileManager` be split into smaller, more focused modules?**
  _Cohesion score 0.08739495798319327 - nodes in this community are weakly interconnected._