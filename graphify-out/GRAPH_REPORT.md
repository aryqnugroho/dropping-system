# Graph Report - dropping-system  (2026-12-13)

## Corpus Check
- Corpus is ~31,876 words - fits in a single context window. You may not need a graph.

## Summary
- 448 nodes · 946 edges · 13 communities (12 shown, 1 thin omitted)
- Extraction: 89% EXTRACTED · 11% INFERRED · 0% AMBIGUOUS · INFERRED: 102 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- SITL Verification & STEP Tools
- MAVLink HTTP/WS Server & Tile Proxy
- 3D Scene & Coordinate Math
- Bridge Runtime & Trajectory Engine
- Python Ballistic Drop Model
- Viewer HUD & Coordinate Parser
- JS Math & Physics Tests
- Flight Controller Lua & Safety Gates
- Full-Indonesia 3D Map & Layout
- Frontend Build & Toolchain Specs
- Design System & Operating Workflow
- ESPYRO Brand Identity & Emblems

## God Nodes (most connected - your core abstractions)
1. `DropScene3D` - 41 edges
2. `boot()` - 36 edges
3. `BridgeRuntime` - 29 edges
4. `build_app()` - 23 edges
5. `PayloadParams` - 19 edges
6. `simulate_drop()` - 18 edges
7. `MapTileManager` - 16 edges
8. `run_single_scenario()` - 13 edges
9. `MotionEngine` - 13 edges
10. `load_tlog_timeline()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `Flat-By-Default Tonal Layering` --rationale_for--> `DropScene3D`  [INFERRED]
  DESIGN.md → viewer/src/scene.js
- `UI: Camera, Map Layer, Scale & Rail Toolbar` --conceptually_related_to--> `setup_tile_proxy()`  [INFERRED]
  viewer/index.html → bridge/tile_proxy.py
- `Default Stay-at-Home Operating Workflow` --conceptually_related_to--> `sync_target_from_params()`  [INFERRED]
  README.md → lua/drop_calc.lua
- `UI: Target Drop Form & Mission/Servo Actions` --shares_data_with--> `sync_target_from_params()`  [INFERRED]
  viewer/index.html → lua/drop_calc.lua
- `MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat` --conceptually_related_to--> `emit_named_telemetry()`  [INFERRED]
  AGENTS.md → lua/drop_calc.lua

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **3-File Synchronized Payload & Servo Spec** — agents_synchronized_payload_spec, lua_modules_drop_config, model_ref_model_payloadparams, viewer_public_viewer_config, viewer_src_physics_computecdarea [EXTRACTED 1.00]
- **Stay-at-Home SITL + Mission Planner + Viewer Loop** — start_ps1_start, agents_mission_planner_gcs, bridge_server_bridgeruntime, lua_drop_calc, viewer_src_main_boot, viewer_index_target_drop_form [EXTRACTED 1.00]
- **Servo 8 Armed + Post-Takeoff + >30m Release Gate** — agents_servo8_safety_gates, lua_drop_calc_set_servo_release, lua_modules_drop_config, readme_servo8_safety_rules, readme_reset_servo_drp_reset [EXTRACTED 1.00]

## Communities (13 total, 1 thin omitted)

### Community 0 - "SITL Verification & STEP Tools"
Cohesion: 0.06
Nodes (25): convert_with_cadquery(), convert_with_freecad(), inspect_stl(), main(), main(), CLI Mission Uploader (sitl/upload_mission.py, TCP 5762), deg_str_to_e7(), main() (+17 more)

### Community 1 - "MAVLink HTTP/WS Server & Tile Proxy"
Cohesion: 0.06
Nodes (15): split_e7(), handle_tile(), _save_atomic(), setup_tile_proxy(), apply_mavlink_message(), load_tlog_timeline(), make_empty_state(), _snapshot() (+7 more)

### Community 2 - "3D Scene & Coordinate Math"
Cohesion: 0.09
Nodes (18): Local NED to Three.js Y-Up Coordinate Frame, degE7ToNED(), _euler, LOCATION_SCALING_FACTOR, longitudeScaleE7(), _M, _MT, nedEulerToThreeQuaternion() (+10 more)

### Community 3 - "Bridge Runtime & Trajectory Engine"
Cohesion: 0.06
Nodes (16): LIVE & REPLAY Trajectory Interpolation Architecture, MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat, BridgeRuntime, build_app(), broadcaster_task(), handle_tlogs(), on_startup(), cors_middleware() (+8 more)

### Community 4 - "Python Ballistic Drop Model"
Cohesion: 0.09
Nodes (20): _accel_ned(), air_density_kg_m3(), compute_release_offset(), distance_ne_e7(), DropResult, longitude_scale_e7(), offset_location_e7(), PayloadParams (+12 more)

### Community 5 - "Viewer HUD & Coordinate Parser"
Cohesion: 0.12
Nodes (26): Full-Perimeter State Highlighting, Reset Servo Action (DRP_RESET = 1), UI: Console GCS (STATUSTEXT) Panel, UI: Target Drop Form & Mission/Servo Actions, decStrToE7(), formatE7(), normalizeNumToken(), parseCoordToE7() (+18 more)

### Community 6 - "JS Math & Physics Tests"
Cohesion: 0.08
Nodes (24): cdA, cfg, eng1, eng30, mid, nosePitch, noseWorld, outP (+16 more)

### Community 7 - "Flight Controller Lua & Safety Gates"
Cohesion: 0.13
Nodes (20): Armed + Post-Takeoff + >30m Servo 8 Safety Gate, Synchronized Payload & Actuator Spec (3-File Lock), Wind Vector Sign Convention (Wind-To vs Wind-From), Live Vector Compass Specification, emit_named_telemetry(), format_e7(), get_air_density(), make_location_e7() (+12 more)

### Community 8 - "Full-Indonesia 3D Map & Layout"
Cohesion: 0.14
Nodes (10): Full-Indonesia 3D Map & Anti-Z-Fighting Layering, Three-Region Persistent Workbench Layout, UI: Camera, Map Layer, Scale & Rail Toolbar, disposeThreeObject(), latLonDegToMercXY(), lonLatToTileXY(), MapTileManager, MERC_CIRC (+2 more)

### Community 9 - "Frontend Build & Toolchain Specs"
Cohesion: 0.10
Nodes (20): Python 3.10 .venv & Node Vite Toolchain, Automated Test & Build Verification Suite, three, vite, aiohttp >= 3.9.0, numpy >= 1.24.0, pymavlink >= 2.4.41, pytest >= 8.0.0 (+12 more)

### Community 10 - "Design System & Operating Workflow"
Cohesion: 0.15
Nodes (9): Mission Planner GCS (UDP 14550), CLAUDE.md Agent Onboarding & Graphify Workflow, Semantic Color Tokens & Aviation State Roles, Matte Avionics Telemetry Desk Design System, Default Stay-at-Home Operating Workflow, Sync Misi Manual Waypoint Pull, Windows & Linux Launchers (start.ps1 / start.sh), start.sh script (+1 more)

### Community 11 - "ESPYRO Brand Identity & Emblems"
Cohesion: 0.19
Nodes (15): Monochrome White ESPYRO Brand Variant for Dark Backgrounds, Three-Bladed Downward Tail Fin and Precision Drop Vector Motif, ESPYRO White Emblem (logo-espyro-putih.png), Upper Four-Point Star Spire with Flanking Arcs and U-Shaped Collar, ESPYRO Ground Viewer Dark-Themed Interface Branding, ESPYRO White Vector Emblem (logo-espyro-putih.svg), ESPYRO Ground Viewer Brand Logo Role, 4-Path White (#FFFFFF) Vector Geometry (+7 more)

## Knowledge Gaps
- **11 isolated node(s):** `pymavlink >= 2.4.41`, `aiohttp >= 3.9.0`, `numpy >= 1.24.0`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `ESPYRO Ground Viewer Brand Logo Role` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 158 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `boot()` connect `Viewer HUD & Coordinate Parser` to `Full-Indonesia 3D Map & Layout`, `3D Scene & Coordinate Math`, `Bridge Runtime & Trajectory Engine`, `Flight Controller Lua & Safety Gates`?**
  _High betweenness centrality (0.168) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `DropScene3D` (e.g. with `Flat-By-Default Tonal Layering` and `Reset Servo Action (DRP_RESET = 1)`) actually correct?**
  _`DropScene3D` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `pymavlink >= 2.4.41`, `aiohttp >= 3.9.0`, `numpy >= 1.24.0` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `SITL Verification & STEP Tools` be split into smaller, more focused modules?**
  _Cohesion score 0.06400409626216078 - nodes in this community are weakly interconnected._
- **Why does `DropScene3D` connect `3D Scene & Coordinate Math` to `Full-Indonesia 3D Map & Layout`, `Design System & Operating Workflow`, `Viewer HUD & Coordinate Parser`, `Flight Controller Lua & Safety Gates`?**
  _High betweenness centrality (0.154) - this node is a cross-community bridge._
- **Are the 19 inferred relationships involving `boot()` (e.g. with `Frontend Performance & Input Protection Rules` and `UI: Console GCS (STATUSTEXT) Panel`) actually correct?**
  _`boot()` has 19 INFERRED edges - model-reasoned connections that need verification._
- **Should `MAVLink HTTP/WS Server & Tile Proxy` be split into smaller, more focused modules?**
  _Cohesion score 0.05706214689265537 - nodes in this community are weakly interconnected._