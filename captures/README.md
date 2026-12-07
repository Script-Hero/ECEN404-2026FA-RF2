# captures/

Raw evidence, kept exactly as recorded. Tests, replays and report Appendix A read these files directly, so don't edit or rename them. Add new captures with a descriptive, timestamped name.

| Pattern | What it is | Produced by |
|---|---|---|
| `session_*`, `motor_*`, `flight_*` | Direct Wi-Fi sessions with the drone: command log, status CSV, events | `tools/drone_session.py`, `tools/drone_motor_test.py`, `tools/drone_fly.py` |
| `drone_stream/` | Raw concatenated UDP video packets (15 s); source of `videos/sniffed_drone_video.mp4` | `tools/drone_probe.py` |
| `wifi_monitor/` | Monitor-mode pcaps and text/CSV exports | Laptop Wi-Fi card |
| `esp32sniff_*`, `esp32detect_*.txt` | Passive ESP32 Wi-Fi sniffer runs (snapshots, stats) | `firmware/esp32_sniffer` + `tools/esp32_sniff.py`, `tools/esp32_detect_trip.sh` |
| `nrf_scan_*`, `nrf_rx_*` | Remote-link captures from the nRF24 sniffer (raw 32-byte frames); `tools/test_nrf_decode.py` reads them | `firmware/nrf24_sniffer` + `tools/nrf_sniff.py` |
| `pcb_rx_test_*` | Console PCB bench suite: `results.json`, `events.log`, `frame_*.jpg` | `tools/pcb_rx_test.py` |
| `pcb_link_test_*.txt` | U3 → U2 inter-processor UART test | `firmware/pcb_link_test` |
| `console_survey_*.txt`, `README_20261123_remote_discovery.md` | Remote/controller discovery runs (2026-11-23) | `firmware/drone_console` 1.3.0 survey, logged over serial |
| `sessions/console_*.dcap` | Desktop-app session recordings from 2026-11-19 to 2026-12-03, including the live PCB sessions behind report Section 7.11 / V-SW-08 and `console_2026-11-30T14-47-24.dcap` (V-SW-09) | Desktop app session recorder |

`pcb_rx_test_20261008_093847/` is the run the report calls `bench`.

`.dcap` files open in the desktop app with **Open replay…**. `tools/captures_to_dcap.py` builds one from the raw folders above.

Not included: `phone/`, a PCAPdroid VPN capture of personal phone traffic with no drone data.
