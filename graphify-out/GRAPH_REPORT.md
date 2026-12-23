# Graph Report - dropping-system  (2026-12-23)

## Corpus Check
- 34 files · ~38,321 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 11 file(s) not represented in the graph (top: .woff2 4, .parm 2, .example 1)

## Summary
- 474 nodes · 1001 edges · 17 communities (15 shown, 2 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 97 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `2fc3a79c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- upload_mission.py
- server.py
- DropScene3D
- BridgeRuntime
- verify_stage2_sitl_drop.py
- boot
- test_viewer_math.mjs
- drop_calc.lua
- FlightHud
- package.json
- Mission Planner GCS (UDP 14550)
- ESPYRO White Emblem (logo-espyro-putih.png)
- verify_stage2_sitl_drop.py
- tlog_io.py
- verify_stage3_e2e.py
- TlogWriter

## God Nodes (most connected - your core abstractions)
1. `DropScene3D` - 35 edges
2. `boot()` - 32 edges
3. `BridgeRuntime` - 30 edges
4. `build_app()` - 23 edges
5. `FlightHud` - 22 edges
6. `PayloadParams` - 19 edges
7. `simulate_drop()` - 18 edges
8. `MapTileManager` - 16 edges
9. `MotionEngine` - 13 edges
10. `load_tlog_timeline()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `Flat-By-Default Tonal Layering` --rationale_for--> `DropScene3D`  [INFERRED]
  DESIGN.md → viewer/src/scene.js
- `UI: Replay Transport Bar` --shares_data_with--> `TlogTimeline`  [INFERRED]
  viewer/index.html → bridge/tlog_io.py
- `Frontend Performance & Input Protection Rules` --rationale_for--> `boot()`  [INFERRED]
  DESIGN.md → viewer/src/main.js
- `viewer/public/viewer_config.json` --shares_data_with--> `boot()`  [INFERRED]
  AGENTS.md → viewer/src/main.js
- `Synchronized Payload & Actuator Spec (3-File Lock)` --conceptually_related_to--> `computeCdArea()`  [INFERRED]
  AGENTS.md → viewer/src/physics.js

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Servo 8 Armed + Post-Takeoff + >30m Release Gate** — agents_servo8_safety_gates, lua_drop_calc_set_servo_release, lua_modules_drop_config, readme_servo8_safety_rules, readme_reset_servo_drp_reset [EXTRACTED 1.00]
- **Stay-at-Home SITL + Mission Planner + Viewer Loop** — start_ps1_start, agents_mission_planner_gcs, bridge_server_bridgeruntime, lua_drop_calc, viewer_src_main_boot, viewer_index_target_drop_form [EXTRACTED 1.00]
- **3-File Synchronized Payload & Servo Spec** — agents_synchronized_payload_spec, lua_modules_drop_config, model_ref_model_payloadparams, viewer_public_viewer_config, viewer_src_physics_computecdarea [EXTRACTED 1.00]

## Communities (17 total, 2 thin omitted)

### Community 0 - "upload_mission.py"
Cohesion: 0.10
Nodes (14): CLI Mission Uploader (sitl/upload_mission.py, TCP 5762), deg_str_to_e7(), main(), _norm_num_str(), parse_qgc_waypoints(), upload_mission(), verify_mission_readback(), wait_heartbeat() (+6 more)

### Community 1 - "server.py"
Cohesion: 0.12
Nodes (3): handle_tile(), _save_atomic(), setup_tile_proxy()

### Community 2 - "DropScene3D"
Cohesion: 0.07
Nodes (26): Local NED to Three.js Y-Up Coordinate Frame, Full-Indonesia 3D Map & Anti-Z-Fighting Layering, Three-Region Persistent Workbench Layout, UI: Camera, Map Layer, Scale & Rail Toolbar, degE7ToNED(), _euler, LOCATION_SCALING_FACTOR, longitudeScaleE7() (+18 more)

### Community 3 - "BridgeRuntime"
Cohesion: 0.06
Nodes (16): LIVE & REPLAY Trajectory Interpolation Architecture, BridgeRuntime, build_app(), broadcaster_task(), handle_tlogs(), on_startup(), cors_middleware(), format_e7() (+8 more)

### Community 4 - "verify_stage2_sitl_drop.py"
Cohesion: 0.09
Nodes (20): _accel_ned(), air_density_kg_m3(), compute_release_offset(), distance_ne_e7(), DropResult, longitude_scale_e7(), offset_location_e7(), PayloadParams (+12 more)

### Community 5 - "boot"
Cohesion: 0.15
Nodes (19): Full-Perimeter State Highlighting, UI: Console GCS (STATUSTEXT) Panel, UI: Target Drop Form & Mission/Servo Actions, decStrToE7(), formatE7(), normalizeNumToken(), parseCoordToE7(), trySplitCoordPair() (+11 more)

### Community 6 - "test_viewer_math.mjs"
Cohesion: 0.06
Nodes (32): cdA, cfg, eng1, eng30, mid, nosePitch, noseWorld, outP (+24 more)

### Community 7 - "drop_calc.lua"
Cohesion: 0.14
Nodes (19): MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat, Armed + Post-Takeoff + >30m Servo 8 Safety Gate, Synchronized Payload & Actuator Spec (3-File Lock), emit_named_telemetry(), format_e7(), get_air_density(), is_nav_coord_cmd(), make_location_e7() (+11 more)

### Community 8 - "FlightHud"
Cohesion: 0.23
Nodes (5): clamp(), FlightHud, HEADING_LABELS, loadPrefs(), savePrefs()

### Community 9 - "package.json"
Cohesion: 0.10
Nodes (20): Python 3.10 .venv & Node Vite Toolchain, Automated Test & Build Verification Suite, three, vite, aiohttp >= 3.9.0, numpy >= 1.24.0, pymavlink >= 2.4.41, pytest >= 8.0.0 (+12 more)

### Community 10 - "Mission Planner GCS (UDP 14550)"
Cohesion: 0.09
Nodes (16): Mission Planner GCS (UDP 14550), Wind Vector Sign Convention (Wind-To vs Wind-From), CLAUDE.md Agent Onboarding & Graphify Workflow, Semantic Color Tokens & Aviation State Roles, Live Vector Compass Specification, Matte Avionics Telemetry Desk Design System, Replay Scrubber Release Markers Specification, Offline Public Sans & JetBrains Mono Typography (+8 more)

### Community 11 - "ESPYRO White Emblem (logo-espyro-putih.png)"
Cohesion: 0.16
Nodes (17): Monochrome White ESPYRO Brand Variant for Dark Backgrounds, Three-Bladed Downward Tail Fin and Precision Drop Vector Motif, ESPYRO White Emblem (logo-espyro-putih.png), Upper Four-Point Star Spire with Flanking Arcs and U-Shaped Collar, ESPYRO Ground Viewer Dark-Themed Interface Branding, ESPYRO White Vector Emblem (logo-espyro-putih.svg), ESPYRO Ground Viewer Brand Logo Role, 4-Path White (#FFFFFF) Vector Geometry (+9 more)

### Community 13 - "verify_stage2_sitl_drop.py"
Cohesion: 0.16
Nodes (10): convert_with_cadquery(), convert_with_freecad(), inspect_stl(), main(), main(), check_ports_free(), main(), run_single_scenario() (+2 more)

### Community 14 - "tlog_io.py"
Cohesion: 0.24
Nodes (5): apply_mavlink_message(), load_tlog_timeline(), make_empty_state(), _snapshot(), StatusTextAssembler

### Community 15 - "verify_stage3_e2e.py"
Cohesion: 0.17
Nodes (3): test_stl_asset_inspection(), test_tlog_replay_contains_release_and_named_floats(), test_wind_normalization_and_safety_configs()

## Knowledge Gaps
- **11 isolated node(s):** `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Replay Scrubber Release Markers Specification`, `Offline Public Sans & JetBrains Mono Typography`, `Full-Perimeter State Highlighting` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 167 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `boot()` connect `boot` to `DropScene3D`, `BridgeRuntime`, `FlightHud`, `Mission Planner GCS (UDP 14550)`, `ESPYRO White Emblem (logo-espyro-putih.png)`?**
  _High betweenness centrality (0.200) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `DropScene3D` (e.g. with `Flat-By-Default Tonal Layering` and `Reset Servo Action (DRP_RESET = 1)`) actually correct?**
  _`DropScene3D` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Replay Scrubber Release Markers Specification` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `upload_mission.py` be split into smaller, more focused modules?**
  _Cohesion score 0.09523809523809523 - nodes in this community are weakly interconnected._
- **Why does `DropScene3D` connect `DropScene3D` to `Mission Planner GCS (UDP 14550)`, `ESPYRO White Emblem (logo-espyro-putih.png)`, `boot`, `drop_calc.lua`?**
  _High betweenness centrality (0.138) - this node is a cross-community bridge._
- **Are the 17 inferred relationships involving `boot()` (e.g. with `Frontend Performance & Input Protection Rules` and `UI: Console GCS (STATUSTEXT) Panel`) actually correct?**
  _`boot()` has 17 INFERRED edges - model-reasoned connections that need verification._
- **Should `server.py` be split into smaller, more focused modules?**
  _Cohesion score 0.11594202898550725 - nodes in this community are weakly interconnected._