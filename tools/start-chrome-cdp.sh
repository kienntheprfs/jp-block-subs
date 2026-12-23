#!/usr/bin/env bash
# Launch the dedicated JP-BLOCK-SUBS Chrome for Testing GUI profile.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE="${XDG_CACHE_HOME:-$HOME/.cache}/jp-block-subs"
CHROME="${CHROME_BIN:-$BASE/chrome-for-testing/chrome-linux64/chrome}"
PROFILE="${CHROME_PROFILE:-$BASE/chrome-cft-cdp-retry}"
PORT="${CDP_PORT:-9222}"
[[ "$PORT" =~ ^[0-9]+$ ]] && (( PORT >= 1024 && PORT <= 65535 )) || { echo "Invalid CDP_PORT" >&2; exit 1; }
[[ -x "$CHROME" ]] || { echo "Chrome not executable: $CHROME" >&2; exit 1; }
# Reuse a running instance; never kill or restart a user's browser.
if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
  echo "CDP already available on $PORT; existing Chrome flags are unchanged."
  exit 0
fi
if pgrep -u "$(id -u)" -f -- "--user-data-dir=$PROFILE" >/dev/null; then
  echo "Profile is already in use; close that Chrome instance first." >&2
  exit 1
fi
# Obtain the actual GUI session, not a hard-coded DISPLAY.
if [[ -z "${DISPLAY:-}" || -z "${XAUTHORITY:-}" ]]; then
  pid="$(pgrep -u "$(id -u)" -x gnome-shell | head -n 1 || true)"
  [[ -n "$pid" ]] || { echo "No gnome-shell session found; set DISPLAY and XAUTHORITY." >&2; exit 1; }
  while IFS= read -r -d '' entry; do
    case "$entry" in DISPLAY=*|XAUTHORITY=*) export "$entry";; esac
  done < "/proc/$pid/environ"
fi
[[ -n "${DISPLAY:-}" && -n "${XAUTHORITY:-}" ]] || { echo "GUI environment unavailable." >&2; exit 1; }
mkdir -p "$PROFILE"
echo "Launching Chrome GUI with CDP on localhost:$PORT"
# Basic password store is for this development profile only.
nohup "$CHROME" --password-store=basic --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port="$PORT" --user-data-dir="$PROFILE" \
  --load-extension="$ROOT" --no-first-run --no-default-browser-check \
  about:blank >"$BASE/chrome-cdp.log" 2>&1 </dev/null &
echo "PID $!; log: $BASE/chrome-cdp.log"
for i in {1..15}; do
  if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
    echo "CDP ready: http://127.0.0.1:$PORT"; exit 0
  fi
  sleep 1
done
echo "CDP not ready; inspect $BASE/chrome-cdp.log" >&2
exit 1
