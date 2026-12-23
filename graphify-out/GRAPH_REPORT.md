# Graph Report - dropping-system (2026-12-23)

## Corpus Check

- 34 files · ~38,188 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 11 file(s) not represented in the graph (top: .woff2 4, .parm 2, .example 1)

## Summary

- 472 nodes · 999 edges · 13 communities (12 shown, 1 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 97 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Graph Freshness

- Built from commit: `177b0b9e`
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
- setup_tile_proxy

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

- `Flat-By-Default Tonal Layering` --rationale_for--> `DropScene3D` [INFERRED]
  DESIGN.md → viewer/src/scene.js
- `UI: Replay Transport Bar` --shares_data_with--> `TlogTimeline` [INFERRED]
  viewer/index.html → bridge/tlog_io.py
- `Synchronized Payload & Actuator Spec (3-File Lock)` --conceptually_related_to--> `computeCdArea()` [INFERRED]
  AGENTS.md → viewer/src/physics.js
- `Reset Servo Action (DRP_RESET = 1)` --conceptually_related_to--> `DropScene3D` [INFERRED]
  README.md → viewer/src/scene.js
- `3D Wind Vector Arrow (#38bdf8)` --references--> `DropScene3D` [INFERRED]
  README.md → viewer/src/scene.js

## Import Cycles

- None detected.

## Hyperedges (group relationships)

- **Servo 8 Armed + Post-Takeoff + >30m Release Gate** — agents_servo8_safety_gates, lua_drop_calc_set_servo_release, lua_modules_drop_config, readme_servo8_safety_rules, readme_reset_servo_drp_reset [EXTRACTED 1.00]
- **Stay-at-Home SITL + Mission Planner + Viewer Loop** — start_ps1_start, agents_mission_planner_gcs, bridge_server_bridgeruntime, lua_drop_calc, viewer_src_main_boot, viewer_index_target_drop_form [EXTRACTED 1.00]
- **3-File Synchronized Payload & Servo Spec** — agents_synchronized_payload_spec, lua_modules_drop_config, model_ref_model_payloadparams, viewer_public_viewer_config, viewer_src_physics_computecdarea [EXTRACTED 1.00]

## Communities (14 total, 1 thin omitted)

### Community 0 - "upload_mission.py"

Cohesion: 0.07
Nodes (23): convert_with_cadquery(), convert_with_freecad(), inspect_stl(), main(), CLI Mission Uploader (sitl/upload_mission.py, TCP 5762), deg_str_to_e7(), main(), \_norm_num_str() (+15 more)

### Community 1 - "server.py"

Cohesion: 0.06
Nodes (15): split_e7(), handle_tile(), \_save_atomic(), setup_tile_proxy(), apply_mavlink_message(), load_tlog_timeline(), make_empty_state(), \_snapshot() (+7 more)

### Community 2 - "DropScene3D"

Cohesion: 0.07
Nodes (27): Local NED to Three.js Y-Up Coordinate Frame, Full-Indonesia 3D Map & Anti-Z-Fighting Layering, Three-Region Persistent Workbench Layout, UI: Camera, Map Layer, Scale & Rail Toolbar, degE7ToNED(), \_euler, LOCATION_SCALING_FACTOR, longitudeScaleE7() (+19 more)

### Community 3 - "BridgeRuntime"

Cohesion: 0.07
Nodes (14): LIVE & REPLAY Trajectory Interpolation Architecture, BridgeRuntime, build_app(), broadcaster_task(), handle_tlogs(), on_startup(), cors_middleware(), format_e7() (+6 more)

### Community 4 - "verify_stage2_sitl_drop.py"

Cohesion: 0.08
Nodes (21): \_accel_ned(), air_density_kg_m3(), compute_release_offset(), distance_ne_e7(), DropResult, longitude_scale_e7(), offset_location_e7(), PayloadParams (+13 more)

### Community 5 - "boot"

Cohesion: 0.11
Nodes (24): Full-Perimeter State Highlighting, Live Vector Compass Specification, Replay Scrubber Release Markers Specification, Offline Public Sans & JetBrains Mono Typography, UI: Console GCS (STATUSTEXT) Panel, UI: Left Telemetry & Drop Guidance HUD, UI: Replay Transport Bar, UI: Target Drop Form & Mission/Servo Actions (+16 more)

### Community 6 - "test_viewer_math.mjs"

Cohesion: 0.06
Nodes (29): cdA, cfg, eng1, eng30, mid, nosePitch, noseWorld, outP (+21 more)

### Community 7 - "drop_calc.lua"

Cohesion: 0.15
Nodes (18): MAVLink Stream Rate Ladder & 1 Hz GCS Heartbeat, Armed + Post-Takeoff + >30m Servo 8 Safety Gate, Synchronized Payload & Actuator Spec (3-File Lock), emit_named_telemetry(), format_e7(), get_air_density(), is_nav_coord_cmd(), make_location_e7() (+10 more)

### Community 8 - "FlightHud"

Cohesion: 0.23
Nodes (5): clamp(), FlightHud, HEADING_LABELS, loadPrefs(), savePrefs()

### Community 9 - "package.json"

Cohesion: 0.10
Nodes (20): Python 3.10 .venv & Node Vite Toolchain, Automated Test & Build Verification Suite, three, vite, aiohttp >= 3.9.0, numpy >= 1.24.0, pymavlink >= 2.4.41, pytest >= 8.0.0 (+12 more)

### Community 10 - "Mission Planner GCS (UDP 14550)"

Cohesion: 0.12
Nodes (11): Mission Planner GCS (UDP 14550), Wind Vector Sign Convention (Wind-To vs Wind-From), CLAUDE.md Agent Onboarding & Graphify Workflow, Semantic Color Tokens & Aviation State Roles, Matte Avionics Telemetry Desk Design System, Default Stay-at-Home Operating Workflow, Sync Misi Manual Waypoint Pull, 3D Wind Vector Arrow (#38bdf8) (+3 more)

### Community 11 - "ESPYRO White Emblem (logo-espyro-putih.png)"

Cohesion: 0.16
Nodes (17): Monochrome White ESPYRO Brand Variant for Dark Backgrounds, Three-Bladed Downward Tail Fin and Precision Drop Vector Motif, ESPYRO White Emblem (logo-espyro-putih.png), Upper Four-Point Star Spire with Flanking Arcs and U-Shaped Collar, ESPYRO Ground Viewer Dark-Themed Interface Branding, ESPYRO White Vector Emblem (logo-espyro-putih.svg), ESPYRO Ground Viewer Brand Logo Role, 4-Path White (#FFFFFF) Vector Geometry (+9 more)

### Community 13 - "setup_tile_proxy"

Cohesion: 0.15
Nodes (5): handle_tile(), \_save_atomic(), setup_tile_proxy(), Three-Region Persistent Workbench Layout, UI: Camera, Map Layer, Scale & Rail Toolbar

## Knowledge Gaps

- **11 isolated node(s):** `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Three-Region Persistent Workbench Layout`, `Full-Perimeter State Highlighting`, `Live Vector Compass Specification` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 165 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions

_Questions this graph is uniquely positioned to answer:_

- **Why does `boot()` connect `boot` to `ESPYRO White Emblem (logo-espyro-putih.png)`, `FlightHud`, `DropScene3D`, `BridgeRuntime`?**
  _High betweenness centrality (0.200) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `DropScene3D` (e.g. with `Flat-By-Default Tonal Layering` and `Reset Servo Action (DRP_RESET = 1)`) actually correct?**
  _`DropScene3D` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `ESPYRO Ground Viewer Brand Logo Role`, `visioncortex VTracer 1.0.0-alpha.4 Vectorization`, `Three-Region Persistent Workbench Layout` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `upload_mission.py` be split into smaller, more focused modules?**
  _Cohesion score 0.06896551724137931 - nodes in this community are weakly interconnected._
- **Why does `DropScene3D` connect `DropScene3D` to `Mission Planner GCS (UDP 14550)`, `ESPYRO White Emblem (logo-espyro-putih.png)`, `boot`, `drop_calc.lua`?**
  _High betweenness centrality (0.139) - this node is a cross-community bridge._
- **Are the 17 inferred relationships involving `boot()` (e.g. with `Frontend Performance & Input Protection Rules` and `UI: Console GCS (STATUSTEXT) Panel`) actually correct?**
  _`boot()` has 17 INFERRED edges - model-reasoned connections that need verification._
- **Should `server.py` be split into smaller, more focused modules?**
  _Cohesion score 0.05552617662612375 - nodes in this community are weakly interconnected._
