# Graph Report - dropping-system  (2026-12-16)

## Corpus Check
- 33 files · ~33,925 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 11 file(s) not represented in the graph (top: .woff2 4, .parm 2, .example 1)

## Summary
- 450 nodes · 945 edges · 18 communities (15 shown, 3 thin omitted)
- Extraction: 89% EXTRACTED · 11% INFERRED · 0% AMBIGUOUS · INFERRED: 102 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `4d331331`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- upload_mission.py
- server.py
- scene.js
- BridgeRuntime
- verify_stage2_sitl_drop.py
- boot
- test_viewer_math.mjs
- drop_calc.lua
- MapTileManager
- package.json
- Mission Planner GCS (UDP 14550)
- ESPYRO White Emblem (logo-espyro-putih.png)
- DropScene3D
- convert_step.py
- MotionEngine
- physics.js

## God Nodes (most connected - your core abstractions)
1. `DropScene3D` - 41 edges
2. `boot()` - 36 edges
3. `BridgeRuntime` - 29 edges
4. `build_app()` - 23 edges
5. `PayloadParams` - 19 edges
6. `simulate_drop()` - 18 edges
7. `MapTileManager` - 16 edges
8. `MotionEngine` - 13 edges
9. `load_tlog_timeline()` - 12 edges
10. `compute_release_offset()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `Flat-By-Default Tonal Layering` --rationale_for--> `DropScene3D`  [INFERRED]
  DESIGN.md → viewer/src/scene.js
- `MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat` --references--> `BridgeRuntime`  [EXTRACTED]
  AGENTS.md → bridge/server.py
- `UI: Camera, Map Layer, Scale & Rail Toolbar` --conceptually_related_to--> `setup_tile_proxy()`  [INFERRED]
  viewer/index.html → bridge/tile_proxy.py
- `Default Stay-at-Home Operating Workflow` --conceptually_related_to--> `sync_target_from_params()`  [INFERRED]
  README.md → lua/drop_calc.lua
- `UI: Target Drop Form & Mission/Servo Actions` --shares_data_with--> `sync_target_from_params()`  [INFERRED]
  viewer/index.html → lua/drop_calc.lua

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Servo 8 Armed + Post-Takeoff + >30m Release Gate** — agents_servo8_safety_gates, lua_drop_calc_set_servo_release, lua_modules_drop_config, readme_servo8_safety_rules, readme_reset_servo_drp_reset [EXTRACTED 1.00]
- **Stay-at-Home SITL + Mission Planner + Viewer Loop** — start_ps1_start, agents_mission_planner_gcs, bridge_server_bridgeruntime, lua_drop_calc, viewer_src_main_boot, viewer_index_target_drop_form [EXTRACTED 1.00]
- **3-File Synchronized Payload & Servo Spec** — agents_synchronized_payload_spec, lua_modules_drop_config, model_ref_model_payloadparams, viewer_public_viewer_config, viewer_src_physics_computecdarea [EXTRACTED 1.00]

## Communities (18 total, 3 thin omitted)

### Community 0 - "upload_mission.py"
Cohesion: 0.10
Nodes (14): CLI Mission Uploader (sitl/upload_mission.py, TCP 5762), deg_str_to_e7(), main(), _norm_num_str(), parse_qgc_waypoints(), upload_mission(), verify_mission_readback(), wait_heartbeat() (+6 more)

### Community 1 - "server.py"
Cohesion: 0.06
Nodes (11): handle_tile(), _save_atomic(), setup_tile_proxy(), apply_mavlink_message(), load_tlog_timeline(), make_empty_state(), _snapshot(), StatusTextAssembler (+3 more)

### Community 2 - "scene.js"
Cohesion: 0.18
Nodes (13): Local NED to Three.js Y-Up Coordinate Frame, degE7ToNED(), _euler, LOCATION_SCALING_FACTOR, longitudeScaleE7(), _M, _MT, nedEulerToThreeQuaternion() (+5 more)

### Community 3 - "BridgeRuntime"
Cohesion: 0.06
Nodes (18): LIVE & REPLAY Trajectory Interpolation Architecture, BridgeRuntime, build_app(), broadcaster_task(), handle_tlogs(), on_startup(), cors_middleware(), format_e7() (+10 more)

### Community 4 - "verify_stage2_sitl_drop.py"
Cohesion: 0.08
Nodes (25): _accel_ned(), air_density_kg_m3(), compute_release_offset(), distance_ne_e7(), DropResult, longitude_scale_e7(), offset_location_e7(), PayloadParams (+17 more)

### Community 5 - "boot"
Cohesion: 0.15
Nodes (25): Full-Perimeter State Highlighting, UI: Console GCS (STATUSTEXT) Panel, UI: Target Drop Form & Mission/Servo Actions, decStrToE7(), formatE7(), normalizeNumToken(), parseCoordToE7(), trySplitCoordPair() (+17 more)

### Community 6 - "test_viewer_math.mjs"
Cohesion: 0.08
Nodes (20): cdA, cfg, eng1, eng30, mid, nosePitch, noseWorld, outP (+12 more)

### Community 7 - "drop_calc.lua"
Cohesion: 0.10
Nodes (24): MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat, Armed + Post-Takeoff + >30m Servo 8 Safety Gate, Synchronized Payload & Actuator Spec (3-File Lock), Wind Vector Sign Convention (Wind-To vs Wind-From), Live Vector Compass Specification, Offline Public Sans & JetBrains Mono Typography, emit_named_telemetry(), format_e7() (+16 more)

### Community 8 - "MapTileManager"
Cohesion: 0.14
Nodes (9): Full-Indonesia 3D Map & Anti-Z-Fighting Layering, clearThreeGroup(), disposeThreeObject(), latLonDegToMercXY(), lonLatToTileXY(), MapTileManager, MERC_CIRC, MERC_HALF (+1 more)

### Community 9 - "package.json"
Cohesion: 0.10
Nodes (20): Python 3.10 .venv & Node Vite Toolchain, Automated Test & Build Verification Suite, three, vite, aiohttp >= 3.9.0, numpy >= 1.24.0, pymavlink >= 2.4.41, pytest >= 8.0.0 (+12 more)

### Community 10 - "Mission Planner GCS (UDP 14550)"
Cohesion: 0.13
Nodes (9): Mission Planner GCS (UDP 14550), CLAUDE.md Agent Onboarding & Graphify Workflow, Semantic Color Tokens & Aviation State Roles, Matte Avionics Telemetry Desk Design System, Default Stay-at-Home Operating Workflow, Sync Misi Manual Waypoint Pull, Windows & Linux Launchers (start.ps1 / start.sh), start.sh script (+1 more)

### Community 11 - "ESPYRO White Emblem (logo-espyro-putih.png)"
Cohesion: 0.19
Nodes (15): Monochrome White ESPYRO Brand Variant for Dark Backgrounds, Three-Bladed Downward Tail Fin and Precision Drop Vector Motif, ESPYRO White Emblem (logo-espyro-putih.png), Upper Four-Point Star Spire with Flanking Arcs and U-Shaped Collar, ESPYRO Ground Viewer Dark-Themed Interface Branding, ESPYRO White Vector Emblem (logo-espyro-putih.svg), ESPYRO Ground Viewer Brand Logo Role, 4-Path White (#FFFFFF) Vector Geometry (+7 more)

### Community 13 - "DropScene3D"
Cohesion: 0.17
Nodes (3): Three-Region Persistent Workbench Layout, UI: Camera, Map Layer, Scale & Rail Toolbar, DropScene3D

### Community 14 - "convert_step.py"
Cohesion: 0.21
Nodes (5): convert_with_cadquery(), convert_with_freecad(), inspect_stl(), main(), test_stl_asset_inspection()

### Community 17 - "physics.js"
Cohesion: 0.47
Nodes (5): accelNed(), computeCdArea(), G_ACCEL, sampleDropTrajectory(), simulateDropTrajectory()

## Knowledge Gaps
- **11 isolated node(s):** `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Replay Scrubber Release Markers Specification`, `Offline Public Sans & JetBrains Mono Typography`, `Full-Perimeter State Highlighting` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 160 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `boot()` connect `boot` to `BridgeRuntime`, `drop_calc.lua`, `MapTileManager`, `DropScene3D`, `.updateTelemetry`?**
  _High betweenness centrality (0.168) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `DropScene3D` (e.g. with `Flat-By-Default Tonal Layering` and `Reset Servo Action (DRP_RESET = 1)`) actually correct?**
  _`DropScene3D` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Replay Scrubber Release Markers Specification` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `upload_mission.py` be split into smaller, more focused modules?**
  _Cohesion score 0.09682539682539683 - nodes in this community are weakly interconnected._
- **Why does `DropScene3D` connect `DropScene3D` to `scene.js`, `boot`, `drop_calc.lua`, `MapTileManager`, `Mission Planner GCS (UDP 14550)`, `.updateTelemetry`?**
  _High betweenness centrality (0.153) - this node is a cross-community bridge._
- **Are the 19 inferred relationships involving `boot()` (e.g. with `Frontend Performance & Input Protection Rules` and `UI: Console GCS (STATUSTEXT) Panel`) actually correct?**
  _`boot()` has 19 INFERRED edges - model-reasoned connections that need verification._
- **Should `server.py` be split into smaller, more focused modules?**
  _Cohesion score 0.06140350877192982 - nodes in this community are weakly interconnected._