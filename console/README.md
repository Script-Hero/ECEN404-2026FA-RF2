# Drone Radio Console

Cross-platform **receive-only** monitor for the WE FONE WF22 drone. All radio work
is done by an ESP32 (Wi-Fi promiscuous sniff + nRF24L01+ receive) running
`firmware/drone_console`; this app decodes and displays what the ESP32 forwards over
USB serial. It never transmits to the drone.

Panes: live video (from the drone's own Wi-Fi stream), the observed drone/pilot state,
and hex+decoded views of the Wi-Fi and nRF packets it overhears.

On survey-capable firmware, **Controller links** lists the observed nRF address
and four-hop cycle, independently of the Wi-Fi source table. A row is a radio
link, not a physical controller ID. **Lock** pauses discovery and shows only
readings attributable to that link. Other rows age while scanning is paused;
losing the selected link does not select a replacement. **Unlock** resumes
survey. Replays show the recorded table and selection without sending commands.

## Develop / run

```bash
cd console
npm install
npm test          # vitest: decoders vs. golden vectors + end-to-end replay
npm run typecheck # tsc --noEmit
npm start         # launch the Electron app (needs a display)
npm run package   # build an unpacked app for this platform
npm run make      # build installers (zip / squirrel / deb)
```

Plug in the ESP32 and click **Connect ESP32**; the app auto-selects the board by its
USB id (CP2102 `10c4:ea60`, CH340 `1a86:7523`).

## Flash the firmware

ESP32 devkit: `cd firmware/drone_console && pio run -t upload`.

Console PCB (two ESP32s: U3 scans, U2 locks), one chip at a time with an external FTDI:

1. FTDI on **J3**, hold **SW2**, power-cycle, then
   `cd firmware/drone_console && pio run -e pcb_scan -t upload`.
2. FTDI on **J2**, hold **SW1**, power-cycle, then `pio run -e pcb_lock -t upload`.
   Power-cycle again without SW1. The FTDI stays on J2 for use with the app.

## Offline, no drone

`npm test` and replay need no hardware. Build a replay from real captures:

```bash
python3 ../tools/captures_to_dcap.py \
  --nrf ../captures/nrf_rx_20260928_022132_controls \
  --flight ../captures/flight_20260922_040531 \
  --video ../captures/esp32sniff_20260928_013056 \
  -o ../captures/replay_demo.dcap
```

then **Open replay…** in the app.

## Faithfulness

The TypeScript decoders are ports of the Python tools (`dronelink.py`, `nrf_decode.py`,
`jpegpatch.py`). `tools/gen_console_vectors.py` runs those references over real captures
and writes `test/vectors/*.json`; the vitest suite requires the TS output to match them
byte-for-byte, and the firmware's gcc tests use the same vectors.
