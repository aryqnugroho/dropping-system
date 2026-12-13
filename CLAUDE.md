# CLAUDE.md

This file guides Claude Code when working in `dropping-system` (**ESPYRO Ground Viewer** / **KRTI LELA** UAV Payload Drop Simulation).

## Start Here

1. Read [`AGENTS.md`](AGENTS.md) for architecture, ports (`UDP 14550` Mission Planner, `UDP 14551` Bridge, `TCP 5762` CLI, `8765` WS/HTTP, `5173` Vite), synchronized payload/servo specs, ArduPilot `LUA_32BITS` invariants, and PowerShell/Python environment rules.
2. Read [`DESIGN.md`](DESIGN.md) before modifying UI styles, layout, colors, or assets in `viewer/`.

## graphify

This project maintains a persistent codebase knowledge graph at `graphify-out/`:
- Check [`graphify-out/GRAPH_REPORT.md`](graphify-out/GRAPH_REPORT.md) first for god nodes, community hubs, and cross-language connections.
- Before answering broad architecture or dataflow questions, query the graph:
  ```powershell
  graphify query "<question>"
  ```
- After structural code or doc changes, update the graph incrementally:
  ```powershell
  graphify update
  ```
- Do not bypass `graphify-out/` with slow full-repo scans when a targeted `graphify query` answers the relationship directly.

## Key Verification Commands

```powershell
# Unit & E2E tests (Python physics, Node math/coords, Bridge HTTP/WS, SVG/PNG & tile checks)
.\.venv\Scripts\python.exe -m pytest -v tests\test_ref_model.py tests\verify_stage3_e2e.py

# Frontend build
npm --prefix viewer run build

# Full 4-wind SITL drop verification (stop any running SITL/Bridge first)
.\.venv\Scripts\python.exe tests\verify_stage2_sitl_drop.py
```

## Safety & Precision Non-Negotiables

- **Simulation only**: Never remove safety disclaimers or claim real-flight readiness without field drop-test calibration of `Cd*A` and `servo_delay`.
- **No float32 lat/lon in Lua**: Always split `int32 degE7` via integer `// 10000` and `% 10000` (`DRP_LAT_HI/LO`, `DRP_LON_HI/LO`).
- **Keep 3 payload definitions identical**: `lua/modules/drop_config.lua`, `model/ref_model.py`, and `viewer/public/viewer_config.json`.
