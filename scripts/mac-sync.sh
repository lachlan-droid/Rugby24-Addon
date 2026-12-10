#!/bin/bash
# Runs the Rugby24 -> OK.ru + TheSportsDB sync on this Mac on a schedule.
# (Rugby24.net blocks data-centre IPs such as GitHub Actions, but allows home connections.)
#
#   ./scripts/mac-sync.sh install     # every 30 min + daily 5:30am (local time)
#   ./scripts/mac-sync.sh uninstall
#   ./scripts/mac-sync.sh status
#   ./scripts/mac-sync.sh run-now     # one sync immediately
#   tail -f ~/Library/Logs/rugby24-sync.log
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
LOG="$HOME/Library/Logs/rugby24-sync.log"
FREQ_LABEL="com.rugby24addon.sync"
DAILY_LABEL="com.rugby24addon.sync-daily"

write_plist() {
  local label="$1" args="$2" schedule="$3"
  cat > "$AGENTS/$label.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>WorkingDirectory</key><string>$REPO_DIR</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string><string>-lc</string>
    <string>echo "=== \$(date) ($label) ===" &amp;&amp; "$NODE" scripts/backfill-rugby24.mjs $args</string>
  </array>
  $schedule
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
}

case "${1:-}" in
  install)
    NODE="$(command -v node || true)"
    if [ -z "$NODE" ]; then echo "node not found on PATH"; exit 1; fi
    if [ ! -f "$REPO_DIR/.dev.vars" ]; then echo "Missing $REPO_DIR/.dev.vars (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID)"; exit 1; fi
    mkdir -p "$AGENTS" "$(dirname "$LOG")"
    write_plist "$FREQ_LABEL" "--days=3 --refresh-days=3 --enrich=15" \
      "<key>StartInterval</key><integer>1800</integer><key>RunAtLoad</key><true/>"
    write_plist "$DAILY_LABEL" "--days=7 --refresh-days=7 --enrich=30" \
      "<key>StartCalendarInterval</key><dict><key>Hour</key><integer>5</integer><key>Minute</key><integer>30</integer></dict>"
    for label in "$FREQ_LABEL" "$DAILY_LABEL"; do
      launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
      launchctl bootstrap "gui/$(id -u)" "$AGENTS/$label.plist"
    done
    echo "Installed: sync every 30 minutes + daily 5:30am. Log: $LOG"
    ;;
  uninstall)
    for label in "$FREQ_LABEL" "$DAILY_LABEL"; do
      launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
      rm -f "$AGENTS/$label.plist"
    done
    echo "Removed scheduled Rugby24 syncs."
    ;;
  status)
    launchctl list | grep rugby24addon || echo "Not installed."
    echo "--- last log lines ---"; tail -n 15 "$LOG" 2>/dev/null || true
    ;;
  run-now)
    cd "$REPO_DIR" && node scripts/backfill-rugby24.mjs --days=3 --refresh-days=3 --enrich=15
    ;;
  *)
    echo "Usage: $0 install | uninstall | status | run-now"; exit 1
    ;;
esac
