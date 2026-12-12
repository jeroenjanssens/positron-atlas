#!/usr/bin/env bash
# Launch an isolated Positron with this extension in development mode and CDP enabled.
# Optional: set ATLAS_E2E_COLOR_THEME to override workbench.colorTheme (e.g. "Light Modern").
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
E2E="${E2E_DIR:-/tmp/positron-atlas-e2e}"
PORT="${CDP_PORT:-9333}"
PY="${ATLAS_E2E_PYTHON:-$ROOT/.venv-e2e/bin/python}"
THEME="${ATLAS_E2E_COLOR_THEME:-}"
rm -rf "$E2E/user" "$E2E/logs" && mkdir -p "$E2E/user/User" "$E2E/ext" "$E2E/ws"
THEME_LINE=""
if [ -n "$THEME" ]; then
  THEME_LINE="  \"workbench.colorTheme\": \"$THEME\","
fi
# Optional: extra settings.json members, e.g. ATLAS_E2E_SETTINGS='"positronAtlas.useWebGpu": false,'
# (each member followed by a comma).
EXTRA_SETTINGS="${ATLAS_E2E_SETTINGS:-}"
cat > "$E2E/user/User/settings.json" <<JSON
{
  $THEME_LINE
  $EXTRA_SETTINGS
  "python.defaultInterpreterPath": "$PY",
  "workbench.startupEditor": "none",
  "interpreters.startupBehavior": "manual",
  "security.workspace.trust.enabled": false,
  "telemetry.telemetryLevel": "off",
  "positron.assistant.enable": false,
  "update.mode": "none",
  "extensions.autoUpdate": false,
  "window.restoreWindows": "none",
  "window.dialogStyle": "custom"
}
JSON
export ATLAS_E2E_PYTHON="$PY"
export ATLAS_E2E_SCENARIO="${ATLAS_E2E_SCENARIO:-$ROOT/test/e2e/scenario-small.json}"
export ATLAS_E2E_LOG="$E2E/scenario.log"
rm -f "$ATLAS_E2E_LOG" "$ATLAS_E2E_LOG.reloaded"
APP=/Applications/Positron.app
ARGS=(
  --extensionDevelopmentPath="$ROOT"
  --extensionDevelopmentPath="$ROOT/test/e2e/helper"
  # Debug-level Atlas log: key routing ([keys] lines) for the diagnostics in run.mjs.
  --log=jeroenjanssens.positron-atlas:debug
  --user-data-dir="$E2E/user"
  --extensions-dir="$E2E/ext"
  --logsPath="$E2E/logs"
  --remote-debugging-port="$PORT"
  --disable-workspace-trust
  --skip-welcome --skip-release-notes
  # Keep rendering and timers at full speed while the window is hidden or in the background.
  --disable-backgrounding-occluded-windows
  --disable-renderer-backgrounding
  --disable-background-timer-throttling
  "$E2E/ws"
)
if [ -n "${ATLAS_E2E_FOREGROUND:-}" ]; then
  exec "$APP/Contents/MacOS/Positron" "${ARGS[@]}"
fi
# Default: start Positron in the background (-g: don't activate, -j: hidden, -n: new instance)
# so a test run doesn't steal focus. `open` returns at once; keep this script alive until that
# Positron exits so run.mjs can still wait on it and kill it by its profile path.
ENVS=()
for v in ATLAS_E2E_PYTHON ATLAS_E2E_SCENARIO ATLAS_E2E_LOG ATLAS_E2E_SAVE_DIR E2E_DIR E2E_OUT; do
  if [ -n "${!v:-}" ]; then ENVS+=(--env "$v=${!v}"); fi
done
open -g -j -n -a "$APP" "${ENVS[@]}" --args "${ARGS[@]}"
sleep 3
while pgrep -f -- "--user-data-dir=$E2E/user" > /dev/null; do sleep 2; done
