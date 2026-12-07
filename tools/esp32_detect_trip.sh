#!/usr/bin/env bash
# One offline trip: test payload-only video detection (firmware v2) against the drone.
# Setup: drone on, laptop joined to its Wi-Fi, ESP32 (v2 firmware) on /dev/ttyUSB0,
# drone_view.py / drone_fly.py closed. No flight commands are sent. Takes ~2.5 min.
#   bash tools/esp32_detect_trip.sh
# Runs (each resets the ESP32, so each measures acquisition from scratch):
#   0. serial self-test
#   A. labels cleared (no SSID prefix, no MAC): must still find and lock the drone
#      from its video alone; sniffed JPEGs checked byte-for-byte against the direct stream
#   B. labels on: same source should now show as "known drone"
#   C. labels cleared, client stops at 25 s then restarts at 45 s: video loss -> rescan -> relock
# Writes captures/esp32sniff_<time>/ per run and captures/esp32detect_<time>.txt (all summaries).
cd "$(dirname "$0")/.."
out="captures/esp32detect_$(date +%Y%m%d_%H%M%S).txt"
log() { echo "$*" | tee -a "$out"; }

log "ESP32 payload-only detection trip, $(date '+%Y-%m-%d %H:%M')"
if ss -Hlun 'sport = :8888' | grep -q .; then
    # its socket would lose the video to ours, and its heartbeats would spoil run C
    echo "UDP :8888 is in use: close drone_fly.py / drone_view.py first" | tee -a "$out"
    exit 1
fi
if ! nmcli -t -f ACTIVE,SSID dev wifi 2>/dev/null | grep -q '^yes:WE FONE'; then
    log "WARNING: laptop does not look joined to the drone Wi-Fi; runs A-C need it"
fi

run() {
    local name="$1"; shift
    log ""
    log "=== $name: esp32_sniff.py $*"
    python3 tools/esp32_sniff.py "$@" 2>&1 | grep -E "esp32: (ready|channel|video lost|source|known)|client" | tee -a "$out"
    local d
    d=$(ls -d captures/esp32sniff_* | tail -1)
    log "--- $d/summary.txt"
    cat "$d/summary.txt" | tee -a "$out"
}

log ""
log "=== 0: selftest"
python3 tools/esp32_sniff.py --selftest 2>&1 | tail -1 | tee -a "$out"

run "A (labels cleared)" --forget-known --duration 60
run "B (labels on)" --duration 30
run "C (video loss + relock, labels cleared)" --forget-known --duration 75 --client-gap 25:45

log ""
log "Done. Reconnect to the internet and share $out"
