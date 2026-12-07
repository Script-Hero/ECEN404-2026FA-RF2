# Console offline live-test checklist

The console is **receive-only**: it never transmits, so nothing here can move the drone.
Fly with the phone app or the physical remote as usual; the console just watches.
(The laptop loses internet while on the drone Wi-Fi — but the console doesn't need the
drone Wi-Fi at all, since the ESP32 sniffs. Only leave the app recording.)

Flash first: `cd firmware/drone_console && pio run -t upload`.

1. **Plug in the ESP32.** Launch the app (`cd console && npm start`), click **Connect
   ESP32**. Expect: status bar shows `fw drone_console 1.1.0 (rx-only)`, the green dot,
   and a rising link KB/s. If the nRF chip is missing you'll see a log line saying so
   and the nRF pane stays empty; everything else still works.
2. **Fly with the phone app.** Expect within ~1 s: `ch N LOCKED`, a video source listed,
   live video, and the Wi-Fi pane filling with `control` (amber, client→drone),
   `status` and `ack` (cyan) rows. Click a `control` row: the hex inspector highlights
   the stick bytes. The drone-state pane shows FLYING/LANDED and battery volts.
3. **Fly with the physical remote.** Expect: nRF pane fills with `e2 remote` (amber) and
   `a0 drone` (cyan) rows at >250 p/s, the status bar nRF channel follows the hops, and
   the drone-state pane shows live stick crosshairs, speed and any pressed buttons.
4. **Record.** Click **Record** during a flight; a `.dcap` is written under the app's
   user-data `captures/`. Later, **Open replay…** it (offline) and confirm every pane
   replays. Bring the `.dcap` back to a networked machine to share.
5. **Confirm no transmit.** The drone must behave identically whether the console is
   plugged in or not: it should not respond to the console in any way, because the
   firmware has no transmit path (WIFI_MODE_NULL + promiscuous, nRF PRIM_RX only).

Notes: video runs ~1.2–1.7 fps (the CP2102 serial ceiling); partial frames show the
top of the picture and are marked "partial". The 5–20 s ESP32 reception dropouts
(KNOWLEDGE §9) still appear as video gaps.

## Console PCB with two ESP32s (U3 scans, U2 locks), from 2026-11-05

Design: `docs/design/specs/2026-11-05-dual-esp32-scan-lock-design.md`. U3 hops
channels 1–13 and reports every drone streaming video. U2 locks onto the one you
click in the app's source table and sends only that drone's video and Wi-Fi packets.

**Flash with one FTDI, one chip at a time (power-cycle to enter the bootloader):**
1. FTDI on **J3**, hold **SW2**, power-cycle, then
   `cd firmware/drone_console && pio run -e pcb_scan -t upload`.
   Check: `pio device monitor -b 115200` prints `drone_console-scan 1.0.0`, then
   `scan ch=N drones=M` once a second.
2. FTDI on **J2**, hold **SW1**, power-cycle, then `pio run -e pcb_lock -t upload`.
   Power-cycle again without SW1. The FTDI stays on J2 from now on.
3. First time only: `firmware/pcb_link_test` (envs `u3_tx` / `u2_rx`) checks the
   IO33 link before flashing the real images (Task 1 of the plan).

**Bench (emulator on the devkit):** `.venv/bin/python tools/pcb_rx_test.py --only scan,select`,
then the full suite. Hold U3 in reset (SW2 + EN) and run
`tools/pcb_rx_test.py --no-scanner --only scanner_absent` to check U2 works on its own.

**No hardware:** in the app, **Open replay…** `console/test/fixtures/two_drones.dcap`
(made by `tools/gen_two_drone_dcap.py`). You should see two rows, A selected, A lost
from 8 s to 16 s with the "signal lost" overlay, then A resuming.

**Field test (real drone + emulator), offline.** The laptop is on the drone's Wi-Fi.
Run `.venv/bin/python tools/two_drone_log.py` (type a row number + Enter to select,
q to quit; output in `captures/two_drone_<time>/`).
1. Fly or heartbeat the real drone (`tools/drone_fly.py`). Emulator `ch` set to a
   different channel from the drone (e.g. `ch 11`). Expect both rows within ~2 s, with
   the first one auto-selected.
2. Select the other row. Expect its video within a couple of seconds, then select
   back.
3. Emulator `ch` = the drone's channel. Expect only the selected MAC's video, with no
   mixed frames.
4. While one is selected, `video off` on the emulator (or power the drone off). The
   row goes lost and the overlay shows. It must not switch to the other drone. Turn it
   back on and it resumes by itself, even on a new channel.

## Firmware 1.2 / scanner 1.1 (2026-11-17 audit fixes): first run on hardware

Built and host-tested only. Rollback: `git checkout pre-audit-fixes-20261117` and reflash.
Background: KNOWLEDGE §5 item 10.

1. Flash U2 (`pio run -e pcb_lock -t upload`) and U3 (`-e pcb_scan`). The app's status
   bar should read `fw drone_console 1.2.0 (rx-only)`.
2. Bench: `.venv/bin/python tools/pcb_rx_test.py` against the emulator. Everything that
   passed before should still pass.
3. In the app's log / `tools/console_proto.py monitor`, note:
   - `heap` in STATS. It was ~119 KB; expect ~60 KB. Below ~40 KB, or a
     "video pool smaller than planned" log line: set `STAGE_CHUNKS` to 5 in `wifi.cpp`.
   - The video pane's fps with the real drone (was 1.3 complete + 1.1 partial per second).
   - `air NN%`, `rty`, `fcs` in the status bar. `fcs` close to the number of missing
     packets per second means they arrive corrupted; `fcs` near 0 with `air` still
     below ~97 % means they never reach the driver. Rebuild with `-DSNIFF_RX_BUFS=0`
     and compare `air`.
   - The `tx diag:` log line every 5 s (line idle share, longest loop pass, pool full).
4. Scanner: power the drone on with no phone connected. Within ~15 s the source table
   should show it as "on, no video" with its SSID and "on m:ss". Connect the phone:
   the row turns live.
5. App only (no hardware): **Open replay…** any recording in
   `~/.config/Drone Radio Console/captures/`. Partial frames now refresh only the top of
   the picture; the drone-state pane shows the pilot's device and "switched on for".
   The pilot line lists hostnames the phone looked up; use a phone you don't mind
   showing on a projector, or delete the `names` block in `DroneStatePane.tsx`.

## Controller discovery: audit first, survey second

1. **Baseline:** on `console-audit-fixes` (`18b132d`), run the firmware 1.2 checklist above. Record Wi-Fi video and nRF traffic with one physical remote. If changing antennas, repeat that recording on the same audit build with the horn feeding U2/U3 through the Wilkinson and an omni on J1's nRF module. Keep the antenna placement unchanged for the remaining checks.
2. **Upgrade U2 and the app only:** `git switch console-controller-discovery`. From `firmware/drone_console`, flash `pio run -e pcb_lock -t upload` via J2/SW1. Leave U3 on the tested scanner build. Check U2 identifies as 1.3.0. With the emulator connected and other controllers off, run `.venv/bin/python tools/pcb_rx_test.py --only controller_survey` from the project directory. A skip is not a pass: check J1 orientation/power and U2 firmware.
3. **Start after bind, props off:** close the bench tool and launch the feature branch's app (`cd console && npm start`). Record remote A alone and B alone, then both together. Before each run, have the remote(s) already bound and hopping when you power up U2. Note each address, hop order, time to first row, and whether one remote alone produces duplicate rows. A partial sighting shouldn't create a selectable row. Two units with identical signatures should still give one row; the emulator copies the known remote, so it cannot establish that real units differ.
4. **Exercise lock with distinguishable links:** select A, then move only B's sticks. B must not drive A's display. Switch Wi-Fi video sources: the nRF selection must stay on A. Power A off with B still active: the selection must go lost without switching to B. Power A back on; the same signature should resume. Unlock to resume surveying B. Replay the `.dcap` and compare the table and selected controls with the live session.

To return to the audit baseline, switch to `console-audit-fixes`, reflash U2's `pcb_lock`, and restart that branch's app. A Git switch alone does not roll back a flashed board.
