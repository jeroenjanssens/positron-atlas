#!/usr/bin/env bash
# Launch Positron for R spike probes.
# Uses test/e2e/spike-r/helper instead of test/e2e/helper.
# Usage: R_SPIKE_PROBE=1 bash test/e2e/spike-r/launch-r.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
E2E="${E2E_DIR:-/tmp/positron-atlas-e2e}"
PORT="${CDP_PORT:-9333}"
PY="${ATLAS_E2E_PYTHON:-$ROOT/.venv-e2e/bin/python}"

rm -rf "$E2E/user" "$E2E/logs" && mkdir -p "$E2E/user/User" "$E2E/ext" "$E2E/ws"

cat > "$E2E/user/User/settings.json" <<JSON
{
  "python.defaultInterpreterPath": "$PY",
  "workbench.startupEditor": "none",
  "interpreters.startupBehavior": "manual",
  "security.workspace.trust.enabled": false,
  "telemetry.telemetryLevel": "off",
  "positron.assistant.enable": false,
  "update.mode": "none",
  "extensions.autoUpdate": false,
  "window.restoreWindows": "none"
}
JSON

export R_SPIKE_OUT="${R_SPIKE_OUT:-/tmp/r-spike}"
export R_SPIKE_LOG="${R_SPIKE_LOG:-/tmp/r-spike/log.txt}"
export R_SPIKE_PROBE="${R_SPIKE_PROBE:-1}"
mkdir -p "$R_SPIKE_OUT"
rm -f "$R_SPIKE_LOG"

exec /Applications/Positron.app/Contents/MacOS/Positron \
  --extensionDevelopmentPath="$ROOT" \
  --extensionDevelopmentPath="$ROOT/test/e2e/spike-r/helper" \
  --user-data-dir="$E2E/user" \
  --extensions-dir="$E2E/ext" \
  --logsPath="$E2E/logs" \
  --remote-debugging-port="$PORT" \
  --disable-workspace-trust \
  --skip-welcome --skip-release-notes \
  "$E2E/ws"
