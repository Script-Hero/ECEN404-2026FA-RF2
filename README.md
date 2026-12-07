# Team RF2: Passive Drone Detection (ECEN 403/404)

A receive-only console that detects a consumer FPV drone (WE FONE WF22) and its remote without transmitting anything. A 2.4 GHz horn antenna and a Wilkinson splitter feed a two-ESP32 receiver board. One ESP32 scans Wi-Fi channels 1–13 for drones streaming video, the other locks onto the selected drone, and an nRF24L01+ follows the remote's XN297 frequency-hopping link. A desktop app (Electron) shows the drone's own video, its state and the pilot's stick inputs. The drone's Wi-Fi protocol and the remote's radio link were reverse-engineered for this project.

Sponsor: Roman Venegas (MTT-S TAMU). TA: Wenzhe Xu.

| Subsystem | Owner | Scope |
|---|---|---|
| Power | Joseph Stefanski (project leader) | AC/DC charging board, 12 V battery, twin-rail 3.3 V / 5 V buck board |
| Antenna | Luisa Garza Valdes | Compact aluminum-lined horn, tripod with pan/tilt, 3D-printed enclosure |
| RF & MCU hardware | Luke Bollenbacher | Dual-ESP32 receiver board, Wilkinson splitter on Rogers RO4350B |
| Software & firmware | Neil Aylor | Protocol reverse engineering, ESP32 firmware, desktop console, test tools |

## Start here

- **Final report:** [report/ECEN404_Final_Report_RF2.pdf](report/ECEN404_Final_Report_RF2.pdf) ([DOCX](report/ECEN404_Final_Report_RF2.docx))
- **Final presentation:** [presentations/final/final404.pdf](presentations/final/final404.pdf)
- **Showcase video:** [videos/showcase_final.mp4](videos/showcase_final.mp4)
- **Evidence behind each validation ID:** [Evidence index](#evidence-index) below (report Appendix A)

## Repository layout

```
README.md
report/            final report (PDF, DOCX)
presentations/
  final/           final404 (.pptx + .pdf)
  status_updates/  SU1 … SU5 (.pptx + .pdf)
  showcase/        showcase_slides (.pptx + .pdf), video_script.md
  technical/       software deep-dive decks (.pptx + .pdf)
videos/            showcase_final.mp4, sniffed_drone_video.mp4, demos/
photos/            project photos
hardware/          receiver board (KiCad), splitter Gerbers, ECEN 403 RF board (Altium); antenna and power files pending (see hardware/README.md)
firmware/          ESP32 firmware: console, emulator, sniffers, link test (report Appendix B)
console/           desktop app (Electron + React + TypeScript)
tools/             Python decoders, sniffers, bench suite, generators
captures/          raw evidence as recorded; sessions/ holds the desktop app's .dcap recordings
docs/              KNOWLEDGE.md, protocol notes, design/ specs and plans, drone manual, deck generators
media/             drone_frame.jpg (test fixture for tools/test_jpegpatch.py)
```

`firmware/`, `console/`, `tools/`, `captures/` and `docs/` keep the names used in the report, so every path in Tables A-1 and B-1 resolves from the repository root.

## Evidence index

Report Table A-1 with links. `bench` = [`captures/pcb_rx_test_20261008_093847/`](captures/pcb_rx_test_20261008_093847/), `fw` = [`firmware/drone_console/`](firmware/drone_console/). Slide references open the PDF export of the deck; page number = slide number.

| Validation ID | Record or source | Tool or additional locator |
|---|---|---|
| V-SW-01 | [`fw/src/wifi.cpp`](firmware/drone_console/src/wifi.cpp), [`fw/src/main_scan.cpp`](firmware/drone_console/src/main_scan.cpp), [`fw/src/nrf.cpp`](firmware/drone_console/src/nrf.cpp) | [`docs/console_protocol.md`](docs/console_protocol.md), host-to-device commands |
| V-SW-02, V-SYS-01 | [`bench/results.json`](captures/pcb_rx_test_20261008_093847/results.json) (`wifi_lock`); [`captures/esp32detect_20260928_011858.txt`](captures/esp32detect_20260928_011858.txt) | [`tools/pcb_rx_test.py`](tools/pcb_rx_test.py); [final404](presentations/final/final404.pdf) slide 15, Scenario 1 test run |
| V-SW-03 | [`bench/results.json`](captures/pcb_rx_test_20261008_093847/results.json) (`wifi_channels`) | [`tools/pcb_rx_test.py`](tools/pcb_rx_test.py) |
| V-SW-04 | [`captures/esp32sniff_20260928_010349`](captures/esp32sniff_20260928_010349/) (no-drone scan) | [`tools/esp32_sniff.py`](tools/esp32_sniff.py) |
| V-SW-05, V-SW-06 | [`bench/results.json`](captures/pcb_rx_test_20261008_093847/results.json); [`bench/frame_*.jpg`](captures/pcb_rx_test_20261008_093847/); [`captures/esp32sniff_20260928_013942`](captures/esp32sniff_20260928_013942/) | [`tools/pcb_rx_test.py`](tools/pcb_rx_test.py) |
| V-SW-07 | [`docs/KNOWLEDGE.md` §4](docs/KNOWLEDGE.md#4-flight-control-packet-format-from-code-takeofflandstop-verified-props-off), control and remote captures (`captures/nrf_rx_*`) | [`tools/test_nrf_decode.py`](tools/test_nrf_decode.py); [`tools/test_dronelink.py`](tools/test_dronelink.py); [`fw/test/test_xn297.c`](firmware/drone_console/test/test_xn297.c) |
| V-SW-08 | Section 7.11, live PCB `.dcap` sessions in [`captures/sessions/`](captures/sessions/) | Desktop session recorder |
| V-SW-09, V-SYS-06 | Separate timings: [`captures/README_20261123_remote_discovery.md`](captures/README_20261123_remote_discovery.md); paired survey/lock: [`docs/KNOWLEDGE.md` §5](docs/KNOWLEDGE.md#5-open-questions--next-steps) item 6 | App recording [`console_2026-11-30T14-47-24.dcap`](captures/sessions/console_2026-11-30T14-47-24.dcap); [`fw/test/test_nrf_survey.c`](firmware/drone_console/test/test_nrf_survey.c); [`console/test/controllerSurvey.test.ts`](console/test/controllerSurvey.test.ts) |
| V-SW-10 | [`docs/KNOWLEDGE.md` §5](docs/KNOWLEDGE.md#5-open-questions--next-steps) item 10; [`bench/results.json`](captures/pcb_rx_test_20261008_093847/results.json) (`pcb_selftest`) | `SELFTEST` ([`fw/src/main.cpp`](firmware/drone_console/src/main.cpp)); [`console/test/protocol.test.ts`](console/test/protocol.test.ts) |
| V-SW-11 | [`captures/pcb_link_test_20261105_101941.txt`](captures/pcb_link_test_20261105_101941.txt) | [`firmware/pcb_link_test/`](firmware/pcb_link_test/) |
| V-SYS-02 | [`bench/results.json`](captures/pcb_rx_test_20261008_093847/results.json) (`wifi_video_lost`); [final404](presentations/final/final404.pdf) slide 15; Section 7.11 (live loss) | [`tools/pcb_rx_test.py`](tools/pcb_rx_test.py) |
| V-SYS-03 | [`docs/KNOWLEDGE.md` §5](docs/KNOWLEDGE.md#5-open-questions--next-steps) item 11; [final404](presentations/final/final404.pdf) slide 15 (bench) | [`fw/test/test_select.c`](firmware/drone_console/test/test_select.c); [`fw/test/test_scan.c`](firmware/drone_console/test/test_scan.c) |
| V-SYS-04 | [final404](presentations/final/final404.pdf) slide 15, reconnect demonstration | [`console/test/esp32usb.test.ts`](console/test/esp32usb.test.ts) |
| V-SYS-05 = V-PWR-03 | [SU5](presentations/status_updates/SU5.pdf) slide 8; [final404](presentations/final/final404.pdf) slide 7, endurance figure | Report Section 3 endurance record |
| V-INT-01 | [SU5](presentations/status_updates/SU5.pdf) slides 4–5, integrated housing photos | Report Section 2.3 assembly views (Figure 2-3) |
| V-ANT-01–03 | Antenna gain/pattern simulation and match data, report Section 4 | Ansys models; VNA readings |
| V-ANT-04–06 | WR-340 operating band, fabrication and tripod records, report Section 4 | Band comparison, horn assembly and mount photos ([photos/](photos/)) |
| V-RF-01, V-RF-05 | [SU5](presentations/status_updates/SU5.pdf) slide 11, board bring-up; report Section 5, connector and board views | DMM, boot output and SPI read-back for bring-up |
| V-RF-02, V-RF-03 | Report Section 5 splitter simulations; [SU5](presentations/status_updates/SU5.pdf) slide 10, VNA figures | ADS Momentum (division); VNA (isolation/through path) |
| V-RF-04, V-RF-06 | [SU5](presentations/status_updates/SU5.pdf) slides 4 and 13, reception demonstration; FSR §3.3.1, link budget | Console reception logs; link-budget calculation |
| V-PWR-01, V-PWR-02, V-PWR-04 | [SU5](presentations/status_updates/SU5.pdf) slide 8; report Section 3, power validation | Supply-output, rail-load and charge-current checks |
| V-PWR-05 | FSR §3.3.2, power budget; [final404](presentations/final/final404.pdf) slide 7, endurance | Peak budget and endurance-based average estimate |
| ConOps §4.6 replay | Report Figure 6-15; [`console/test/fixtures/sample.dcap`](console/test/fixtures/sample.dcap) | [`console/test/replay.test.ts`](console/test/replay.test.ts) |

## Presentations

Decks the report cites are named by the key the report uses (`final404`, `SU1`–`SU5`). Every deck has a PDF export (LibreOffice) next to the `.pptx`, because GitHub can't preview PowerPoint.

| Report key | File | Original file name | Slides |
|---|---|---|---:|
| final404 | [presentations/final/final404.pdf](presentations/final/final404.pdf) | `404 Final Presentation RF2.pptx` | 17 |
| SU1 | [presentations/status_updates/SU1.pdf](presentations/status_updates/SU1.pdf) | `Status Update 1(2).pptx` | 17 |
| SU2 | [presentations/status_updates/SU2.pdf](presentations/status_updates/SU2.pdf) | `Status Update 2(1).pptx` | 21 |
| SU3 | [presentations/status_updates/SU3.pdf](presentations/status_updates/SU3.pdf) | `Status Update 3.pptx` | 24 |
| SU4 | [presentations/status_updates/SU4.pdf](presentations/status_updates/SU4.pdf) | `Status Update 4.pptx` | 22 |
| SU5 | [presentations/status_updates/SU5.pdf](presentations/status_updates/SU5.pdf) | `Status Update 5(1).pptx` | 18 |

Other decks keep their own names:

- [presentations/showcase/](presentations/showcase/): virtual showcase slides and the narration script ([video_script.md](presentations/showcase/video_script.md)).
- [presentations/technical/](presentations/technical/): software deep dives. `drone_capstone_presentation` (the drone's Wi-Fi link), `drone_status_update`, `drone_discovery_protocol` (passive discovery from video packets), `drone_remote_radio` (the remote's XN297 link), `drone_decoding_detail` (how each protocol field was worked out) and `luke_rf_simulation_results` (amplifier chain and splitter simulations). Generators for four of them are in [docs/deck_src/](docs/deck_src/).

## Videos

All MP4 (H.264), each under 50 MB.

- [videos/showcase_final.mp4](videos/showcase_final.mp4): the virtual showcase video (final cut).
- [videos/demos/](videos/demos/): screen recordings of the console. `01-wifi-detection`, `02-two-wifi-sources-bench`, `03-two-remote-links`, plus the three showcase scenarios (detection with no setup, reading the pilot's sticks, more than one drone) in `scenario-cuts/`, `scenario-native/` and `scenario-native-lab/`.
- [videos/sniffed_drone_video.mp4](videos/sniffed_drone_video.mp4): the drone's video stream decoded from [`captures/drone_stream/`](captures/drone_stream/).

## Quick start

Python tools (stdlib + ffmpeg; `drone_fly.py` also needs pygame):

```sh
python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
.venv/bin/python -m unittest discover -s tools -p "test_*.py"
```

Desktop console:

```sh
cd console && npm ci
npx vitest run      # tests
npm start           # run the app; "Open replay…" plays any .dcap in captures/sessions/
```

Firmware (PlatformIO for the ESP32 builds; host tests need only gcc):

```sh
firmware/drone_console/test/run.sh
firmware/drone_emulator/test/run.sh
gcc -Wall -o /tmp/test_sniff firmware/esp32_sniffer/test/test_sniff.c && /tmp/test_sniff
pio run -d firmware/drone_console        # see platformio.ini for the pcb_lock / pcb_scan envs
```

Flying the drone from a laptop (join its Wi-Fi `WE FONE FPV-…` first): `.venv/bin/python tools/drone_fly.py`. Offline: `python3 tools/fake_drone.py`, then `drone_fly.py --host 127.0.0.1`. Never send the SD-format command (`ff 53 54 00 02`), and keep the props off for flight-control experiments.

[`docs/KNOWLEDGE.md`](docs/KNOWLEDGE.md) holds everything learned about the drone: network facts, the command and video protocol, the flight-control packet layout, the remote's radio link, dead ends and open questions. Facts there are marked **[verified]** (seen on the drone or in a capture) or **[from code]** (read in the vendor app).

## Project status

- **Receive-only console.** One ESP32 firmware ([`firmware/drone_console/`](firmware/drone_console/)) and one desktop app ([`console/`](console/), Electron + React + TypeScript). The ESP32 sniffs Wi-Fi (video lock and overheard UDP) and receives the remote's nRF link (hop following, on-chip XN297 decode), and forwards everything over one COBS/CRC serial protocol ([`docs/console_protocol.md`](docs/console_protocol.md)). The app shows video, the observed drone and pilot state, and hex plus decoded Wi-Fi/nRF packets. It never transmits: Wi-Fi runs in `WIFI_MODE_NULL` + promiscuous mode and the nRF24 only in `PRIM_RX`. The TypeScript decoders are ports of the Python tools, held to them by golden vectors from real captures ([`tools/gen_console_vectors.py`](tools/gen_console_vectors.py)).
- **Console PCB bench-tested (2026-10-08).** The custom board ([`hardware/console_pcb/`](hardware/console_pcb/), ESP32-WROOM-32UE U2, external FTDI on J2, external 3.3 V on J2 pin 4) runs `drone_console` and passes all 15 Wi-Fi/link tests of [`tools/pcb_rx_test.py`](tools/pcb_rx_test.py) against [`firmware/drone_emulator`](firmware/drone_emulator/), which replays captured video, status UDP and XN297 remote/drone frames. The 6 nRF tests skip until an nRF24 is fitted in J1 (mounted mirrored, see KNOWLEDGE §5 item 9).
- **Two-ESP32 scan + lock (2026-11-05; on the PCB 2026-12-02).** U3 (`pcb_scan` env) scans channels 1–13 for every drone streaming video and reports to U2 over IO33 (UART, 1 Mbaud). U2 (`pcb_lock`) locks onto the drone picked in the app's source table, and the app shows it lost/resumed without switching on its own. On 2026-12-02 both drones were detected and selecting one worked. Spec and plan: [`docs/design/`](docs/design/).
- **Two drones, two remotes (2026-12-02).** The console finds both WF22 remotes over nRF (by hop cycle and remote ID; the lock follows only the selected one) and both drones over Wi-Fi on the console PCB. Details: KNOWLEDGE §5 items 6 and 11.
- **Console audit fixes (2026-11-17).** Firmware 1.2 collects the next video frame while one is being sent, counts bad-FCS frames and retries, and logs serial pacing. Scanner 1.1 lists idle (beacon-only) drones. The app pastes partial frames and shows phone-app sticks, the pilot's device and time since power-on. Details: KNOWLEDGE §5 item 10.
- **Passive video with an ESP32** ([`firmware/esp32_sniffer`](firmware/esp32_sniffer/) v2 + [`tools/esp32_sniff.py`](tools/esp32_sniff.py) `--stream`). Finds the drone by its `@@` video packets alone (no SSID or MAC), locks in under 1 s, and the sniffed JPEGs are byte-identical to the direct feed (~1.7 fps over serial). Someone still has to send heartbeats: the drone stops streaming ~3 s after the last one. Some runs show unexplained 5–20 s ESP32 reception dropouts.
- **Remote link decoded** ([`firmware/nrf24_sniffer`](firmware/nrf24_sniffer/) + [`tools/nrf_sniff.py`](tools/nrf_sniff.py), ESP32 + nRF24L01+). XN297 enhanced/scrambled at 1 Mbps, address `CCDDEEDD`, hops 54→61→65→63, bind on channel 40 hands over the hop list. 16-byte `e2` packets carry the four sticks, speed, takeoff/land, gyro calibration, headless, photo, record, emergency stop, flip, Circle Fly, High Speed Rotation, the camera tilt wheel and a 10-bit checksum. The drone answers with `a0` telemetry (flight state, takeoff/land events). Manual: [`docs/drone_manual.pdf`](docs/drone_manual.pdf).
- **The drone flies from a laptop** with [`tools/drone_fly.py`](tools/drone_fly.py) (pygame): live video, HUD, keyboard sticks, takeoff/land, emergency stop, speed, headless, calibrate, trim and recording. Outdoor flights are logged in `captures/flight_*`. Telemetry is minimal: `0x66` byte 1 = battery V×10 (auto-lands near 3.0 V), byte 2 bit 4 = flying. There is no attitude, altitude or position data, and no position hold.
- **Open:** transmitting from the nRF24 to fly without Wi-Fi, per-axis stick checks, link-loss behaviour. See KNOWLEDGE §5.

## Not included

- **The vendor phone apps** (APKs and decompiled sources) are the vendor's copyrighted code. They are `com.vison.macrochip.wffpvv2` ("WF FPV V2" 1.1.7, the app whose protocol the project decoded) and `com.lwcx.wffpv2` ("WF FPV" 2.5, an older app for the same flight controller). Paths under `apk/` and `decompiled/` in KNOWLEDGE.md refer to that local material; §7 lists where each file came from.
- **`captures/phone/`**, a PCAPdroid VPN capture of personal phone traffic with no drone data. KNOWLEDGE.md §7 still lists it.
- **ECEN 403 working material** (semester 1 documents and decks).
- **Simulation projects and measurement sweeps** (Ansys, ADS, MATLAB, LTspice, WEBENCH, VNA exports). The report shows their results. PCB and CAD files from the other subsystems still have to come from their owners; [hardware/README.md](hardware/README.md) lists what is missing.
