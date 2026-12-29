# Graph Report - dropping-system  (2026-12-29)

## Corpus Check
- 40 files · ~60,665 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 17 file(s) not represented in the graph (top: .woff2 10, .parm 2, .example 1)

## Summary
- 626 nodes · 1387 edges · 25 communities (22 shown, 3 thin omitted)
- Extraction: 92% EXTRACTED · 8% INFERRED · 0% AMBIGUOUS · INFERRED: 110 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `90d2fa3b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- DropScene3D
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
- MotionEngine
- server.py
- convert_step.py
- apply_mavlink_message
- nedToThree
- verify_stage2_sitl_drop.py
- TlogTimeline
- scene.js
- main
- _timeline_json
- TlogWriter

## God Nodes (most connected - your core abstractions)
1. `boot()` - 51 edges
2. `DropScene3D` - 41 edges
3. `boot()` - 35 edges
4. `BridgeRuntime` - 34 edges
5. `build_app()` - 29 edges
6. `FlightHud` - 24 edges
7. `PayloadParams` - 19 edges
8. `degE7ToNED()` - 19 edges
9. `simulate_drop()` - 18 edges
10. `MapTileManager` - 16 edges

## Surprising Connections (you probably didn't know these)
- `Flat-By-Default Tonal Layering` --rationale_for--> `DropScene3D`  [INFERRED]
  DESIGN.md → viewer/src/scene.js
- `Reset Servo Action (DRP_RESET = 1)` --conceptually_related_to--> `DropScene3D`  [INFERRED]
  README.md → viewer/src/scene.js
- `3D Wind Vector Arrow (#38bdf8)` --references--> `DropScene3D`  [INFERRED]
  README.md → viewer/src/scene.js
- `viewer/public/viewer_config.json` --shares_data_with--> `DropScene3D`  [INFERRED]
  AGENTS.md → viewer/src/scene.js
- `UI: Mode Controls (LIVE / REPLAY & .tlog Select)` --conceptually_related_to--> `TlogTimeline`  [INFERRED]
  viewer/index.html → bridge/tlog_io.py

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Servo 8 Armed + Post-Takeoff + >30m Release Gate** — agents_servo8_safety_gates, lua_drop_calc_set_servo_release, lua_modules_drop_config, readme_servo8_safety_rules, readme_reset_servo_drp_reset [EXTRACTED 1.00]
- **Stay-at-Home SITL + Mission Planner + Viewer Loop** — start_ps1_start, agents_mission_planner_gcs, bridge_server_bridgeruntime, lua_drop_calc, viewer_src_main_boot, viewer_index_target_drop_form [EXTRACTED 1.00]
- **3-File Synchronized Payload & Servo Spec** — agents_synchronized_payload_spec, lua_modules_drop_config, model_ref_model_payloadparams, viewer_public_viewer_config, viewer_src_physics_computecdarea [EXTRACTED 1.00]

## Communities (25 total, 3 thin omitted)

### Community 0 - "DropScene3D"
Cohesion: 0.17
Nodes (4): clearThreeGroup(), DropScene3D, makeRingMesh(), makeTextSprite()

### Community 1 - "boot"
Cohesion: 0.06
Nodes (69): avail, badDiag, badFrames, benchDiag, benchFrames, defaultProf, fourSDiag, healthSeries (+61 more)

### Community 2 - "MapTileManager"
Cohesion: 0.09
Nodes (13): Full-Indonesia 3D Map & Anti-Z-Fighting Layering, handle_tile(), _save_atomic(), setup_tile_proxy(), Three-Region Persistent Workbench Layout, UI: Camera, Map Layer, Scale & Rail Toolbar, disposeThreeObject(), latLonDegToMercXY() (+5 more)

### Community 3 - "BridgeRuntime"
Cohesion: 0.05
Nodes (19): BridgeRuntime, build_app(), broadcaster_task(), handle_tlogs(), on_startup(), cors_middleware(), format_e7(), list_tlogs() (+11 more)

### Community 4 - "verify_stage2_sitl_drop.py"
Cohesion: 0.08
Nodes (25): _accel_ned(), air_density_kg_m3(), compute_release_offset(), distance_ne_e7(), DropResult, longitude_scale_e7(), offset_location_e7(), PayloadParams (+17 more)

### Community 5 - "boot"
Cohesion: 0.08
Nodes (40): Full-Perimeter State Highlighting, Live Vector Compass Specification, Replay Scrubber Release Markers Specification, Offline Public Sans & JetBrains Mono Typography, Reset Servo Action (DRP_RESET = 1), UI: Console GCS (STATUSTEXT) Panel, UI: Left Telemetry & Drop Guidance HUD, UI: Mode Controls (LIVE / REPLAY & .tlog Select) (+32 more)

### Community 6 - "test_viewer_math.mjs"
Cohesion: 0.07
Nodes (27): cdA, cfg, eng1, eng30, engGap, engReplay, mid, nosePitch (+19 more)

### Community 7 - "drop_calc.lua"
Cohesion: 0.15
Nodes (18): MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat, Armed + Post-Takeoff + >30m Servo 8 Safety Gate, Synchronized Payload & Actuator Spec (3-File Lock), emit_named_telemetry(), format_e7(), get_air_density(), is_nav_coord_cmd(), make_location_e7() (+10 more)

### Community 8 - "FlightHud"
Cohesion: 0.23
Nodes (5): clamp(), FlightHud, HEADING_LABELS, loadPrefs(), savePrefs()

### Community 9 - "package.json"
Cohesion: 0.08
Nodes (25): Python 3.10 .venv & Node Vite Toolchain, Automated Test & Build Verification Suite, tailwindcss, @tailwindcss/vite, three, vite, aiohttp >= 3.9.0, numpy >= 1.24.0 (+17 more)

### Community 10 - "Mission Planner GCS (UDP 14550)"
Cohesion: 0.12
Nodes (11): Mission Planner GCS (UDP 14550), Wind Vector Sign Convention (Wind-To vs Wind-From), CLAUDE.md Agent Onboarding & Graphify Workflow, Semantic Color Tokens & Aviation State Roles, Matte Avionics Telemetry Desk Design System, Default Stay-at-Home Operating Workflow, Sync Misi Manual Waypoint Pull, 3D Wind Vector Arrow (#38bdf8) (+3 more)

### Community 11 - "ESPYRO White Emblem (logo-espyro-putih.png)"
Cohesion: 0.19
Nodes (15): Monochrome White ESPYRO Brand Variant for Dark Backgrounds, Three-Bladed Downward Tail Fin and Precision Drop Vector Motif, ESPYRO White Emblem (logo-espyro-putih.png), Upper Four-Point Star Spire with Flanking Arcs and U-Shaped Collar, ESPYRO Ground Viewer Dark-Themed Interface Branding, ESPYRO White Vector Emblem (logo-espyro-putih.svg), ESPYRO Ground Viewer Brand Logo Role, 4-Path White (#FFFFFF) Vector Geometry (+7 more)

### Community 13 - "LogChart"
Cohesion: 0.22
Nodes (8): computeRange(), DEFAULT_MODE_STYLE, findNearestIndex(), fmtClock(), fmtClockPrecise(), fmtTick(), LogChart, MODE_STYLES

### Community 14 - "MotionEngine"
Cohesion: 0.16
Nodes (4): LIVE & REPLAY Trajectory Interpolation Architecture, evalHermitePos(), MotionEngine, getFlightModeColor()

### Community 16 - "convert_step.py"
Cohesion: 0.21
Nodes (5): convert_with_cadquery(), convert_with_freecad(), inspect_stl(), main(), test_stl_asset_inspection()

### Community 17 - "apply_mavlink_message"
Cohesion: 0.16
Nodes (4): apply_mavlink_message(), StatusTextAssembler, test_extended_telemetry_mavlink_parsing(), test_wind_normalization_and_safety_configs()

### Community 18 - "nedToThree"
Cohesion: 0.30
Nodes (5): Local NED to Three.js Y-Up Coordinate Frame, LELA.stl 3D Mesh Orientation & CAD Conversion, viewer/public/viewer_config.json, nedEulerToThreeQuaternion(), nedToThree()

### Community 19 - "verify_stage2_sitl_drop.py"
Cohesion: 0.15
Nodes (10): CLI Mission Uploader (sitl/upload_mission.py, TCP 5762), deg_str_to_e7(), main(), _norm_num_str(), parse_qgc_waypoints(), upload_mission(), verify_mission_readback(), wait_heartbeat() (+2 more)

### Community 20 - "TlogTimeline"
Cohesion: 0.18
Nodes (9): _finite_float(), _is_primary(), load_bin_timeline(), load_log_timeline(), _to_e7(), load_tlog_timeline(), make_empty_state(), _snapshot() (+1 more)

### Community 21 - "scene.js"
Cohesion: 0.33
Nodes (8): accelNed(), computeCdArea(), G_ACCEL, isDropReleased(), isServoReleased(), sampleDropTrajectory(), simulateDropTrajectory(), FLIGHT_MODE_COLORS

### Community 22 - "main"
Cohesion: 0.22
Nodes (4): check_ports_free(), drain_channel_telemetry(), main(), request_param()

### Community 23 - "_timeline_json"
Cohesion: 0.67
Nodes (4): handle_replay_timeline(), handle_upload_tlog(), _timeline_json(), _timeline_sample_hz()

## Knowledge Gaps
- **11 isolated node(s):** `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Three-Region Persistent Workbench Layout`, `Full-Perimeter State Highlighting`, `Live Vector Compass Specification` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 206 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `boot()` connect `boot` to `DropScene3D`, `MapTileManager`, `FlightHud`, `MotionEngine`, `nedToThree`?**
  _High betweenness centrality (0.220) - this node is a cross-community bridge._
- **Are the 5 inferred relationships involving `boot()` (e.g. with `.resetZoom()` and `.setViewRange()`) actually correct?**
  _`boot()` has 5 INFERRED edges - model-reasoned connections that need verification._
- **What connects `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Three-Region Persistent Workbench Layout` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `boot` be split into smaller, more focused modules?**
  _Cohesion score 0.056962025316455694 - nodes in this community are weakly interconnected._
- **Why does `DropScene3D` connect `DropScene3D` to `boot`, `MapTileManager`, `boot`, `Mission Planner GCS (UDP 14550)`, `MotionEngine`, `nedToThree`, `scene.js`?**
  _High betweenness centrality (0.208) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `DropScene3D` (e.g. with `Flat-By-Default Tonal Layering` and `Reset Servo Action (DRP_RESET = 1)`) actually correct?**
  _`DropScene3D` has 6 INFERRED edges - model-reasoned connections that need verification._
- **Should `MapTileManager` be split into smaller, more focused modules?**
  _Cohesion score 0.0873440285204991 - nodes in this community are weakly interconnected._