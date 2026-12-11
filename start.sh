#!/usr/bin/env bash
# Launcher Linux / WSL2 untuk ArduPlane 4.7.x SITL + Bridge + Viewer 3D.
# Mode penggunaan:
#   ./start.sh                 -> LIVE SITL + Bridge + Viewer
#   ./start.sh --replay [file] -> REPLAY .tlog + Viewer tanpa SITL
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARDUPILOT_DIR="${ARDUPILOT_DIR:-$HOME/ardupilot}"
MP_HOST="${MP_HOST:-127.0.0.1}"
SPEEDUP="${SPEEDUP:-1}"

PYTHON_BIN="${REPO_ROOT}/.venv/bin/python"
[[ -x "$PYTHON_BIN" ]] || PYTHON_BIN="python3"

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT INT TERM

if [[ "${1:-}" == "--replay" ]]; then
  TLOG_ARG=()
  if [[ -n "${2:-}" ]]; then
    TLOG_ARG=(--tlog "$2")
  fi
  "$PYTHON_BIN" "$REPO_ROOT/bridge/server.py" --mode replay "${TLOG_ARG[@]}" &
  PIDS+=($!)
  npm --prefix "$REPO_ROOT/viewer" run dev &
  PIDS+=($!)
  wait "${PIDS[0]}"
  exit 0
fi

if [[ ! -f "$ARDUPILOT_DIR/Tools/autotest/sim_vehicle.py" ]]; then
  echo "[ERROR] sim_vehicle.py tidak ditemukan di $ARDUPILOT_DIR."
  echo "Clone ArduPilot tag Plane-4.7.3 atau set ARDUPILOT_DIR=/path/to/ardupilot"
  exit 1
fi

RUNTIME_DIR="$REPO_ROOT/sitl/runtime"
mkdir -p "$RUNTIME_DIR/scripts/modules" "$REPO_ROOT/logs/tlogs"

if [[ -d "$REPO_ROOT/lua" ]]; then
  cp -f "$REPO_ROOT/lua/"*.lua "$RUNTIME_DIR/scripts/" 2>/dev/null || true
  if [[ -d "$REPO_ROOT/lua/modules" ]]; then
    cp -f "$REPO_ROOT/lua/modules/"*.lua "$RUNTIME_DIR/scripts/modules/" 2>/dev/null || true
  fi
fi

cd "$RUNTIME_DIR"
"$ARDUPILOT_DIR/Tools/autotest/sim_vehicle.py" \
  -v ArduPlane \
  -f plane \
  --no-mavproxy \
  --speedup "$SPEEDUP" \
  -l "-7.9770000,110.5640000,185.0,90.0" \
  --add-param-file="$REPO_ROOT/sitl/plane_base.parm" \
  --add-param-file="$REPO_ROOT/sitl/lela_drop.parm" \
  -A "--serial0=udpclient:${MP_HOST}:14550 --serial1=udpclient:127.0.0.1:14551 --serial2=tcp:5762" &
PIDS+=($!)

if [[ "${1:-}" == "--upload-mission" ]]; then
  sleep 4
  "$PYTHON_BIN" "$REPO_ROOT/sitl/upload_mission.py" \
    --master tcp:127.0.0.1:5762 \
    --mission "$REPO_ROOT/sitl/mission_drop.waypoints"
fi

if [[ -f "$REPO_ROOT/bridge/server.py" && -f "$REPO_ROOT/viewer/package.json" ]]; then
  "$PYTHON_BIN" "$REPO_ROOT/bridge/server.py" --mode live --mavlink udpin:127.0.0.1:14551 &
  PIDS+=($!)
  npm --prefix "$REPO_ROOT/viewer" run dev &
  PIDS+=($!)
fi

wait "${PIDS[0]}"
