# DIY flight controller: design

Date: 2026-09-22. Status: implemented (`tools/drone_fly.py`, `dronelink.py`, `fake_drone.py`). Added after the spec: calibrate (C), trim (I/K, J/L, U/O, 0), battery low/critical banners.

## Goal

A laptop app that replaces the phone app for the WE FONE FPV drone. It shows live video with a telemetry HUD and is flown with the keyboard. It builds on the protocol facts in `docs/KNOWLEDGE.md` (§3 video/commands, §4 flight control).

Out of scope for this version: gamepad input, trim, gyro calibration, onboard recording/photo commands, and any command not already listed in KNOWLEDGE.md.

## Files

| File | Purpose | Depends on |
|---|---|---|
| `tools/dronelink.py` | All drone I/O, no GUI. Heartbeats, 20 Hz control sender, video reassembly, status/ack parsing, session logging. | stdlib |
| `tools/drone_fly.py` | pygame app: keyboard → stick state, HUD rendering, safety logic. | pygame, `dronelink` |
| `tools/fake_drone.py` | Local drone simulator for offline development and tests. | stdlib |
| `tools/test_dronelink.py` | Unit and integration tests (`python3 -m unittest`). | stdlib, `dronelink`, `fake_drone` |
| `tools/requirements.txt` | `pygame` | |

The venv lives at `.venv/` in the project (git-ignored). Existing tools stay as they are.

## `dronelink` interface

```python
link = DroneLink(host="172.16.10.1", log_dir=Path | None)
link.start()                      # starts threads; returns immediately
link.set_sticks(roll, pitch, throttle, yaw)   # ints 0..255, 128 = centre
link.set_speed(level)             # 0, 1, 2
link.set_headless(on)             # bool
link.takeoff_land()               # bit0 held 1.5 s; ignored while a pulse is running
link.emergency_stop()             # bit1 held 1.5 s; centres sticks, cancels takeoff pulse
link.latest_frame()               # (jpeg_bytes, frame_seq) or (None, 0)
link.state()                      # LinkState snapshot (below)
link.set_recording(path | None)   # append raw JPEG frames to an .mjpeg file
link.close()                      # stop pulse if flying, then stop threads
```

`LinkState` holds: `link_up` (an ack within the last 1 s), `send_error`, `is_fly` (0x66 byte 2 bit4, or None before the first packet), `battery_raw` (0x66 byte 1), `ack_value` (last XX), `acks_per_s`, `video_fps`, `frames`, `dropped`, `connected_since` (monotonic time of the first ack after the last link-down; drives the auto-off timer), `flags_active` (`"takeoff"`/`"stop"`/None), and `sticks`.

Packet building is the same as `drone_motor_test.control_packet`, generalised:
- bytes 2–5 = roll, pitch, throttle, yaw after the app's speed scaling on roll/pitch/yaw (×0.5/0.8/0.9 around 128); throttle is not scaled
- byte 6 = flags | (speed+1) << 6
- byte 7 = 0x02 | headless
- XOR checksum, trailer 0x99

While a stop pulse is active, sticks are always sent centred.

Threads: heartbeat (1 s), control sender (50 ms, drift-free), cmd-socket receiver, :8081 notice receiver, :8888 video receiver. Send errors are caught and flagged, never fatal. The receive paths reuse the proven logic from `drone_session.py`.

Logging (when `log_dir` is set): `events.log`, `sent.csv` (non-neutral packets only), `status.csv` (every 0x66 packet), `acks.csv`.

## `drone_fly` behaviour

**Loop:** 60 fps. Each frame reads the held keys, updates the sticks, calls `set_sticks`, and draws.

**Stick model:** each axis has a target of −1, 0 or +1 from its key pair (both keys held = 0). The commanded value moves toward the target at 1/0.3 s (full deflection in 0.3 s), and moves back to centre at the same rate on release. Output = 128 + 127 × value, clamped to 0..255.

**Keys:**
- W/S throttle, A/D yaw, ↑/↓ pitch, ←/→ roll
- T takeoff/land
- Space emergency stop
- 1/2/3 speed level 0/1/2 (default 0)
- H headless
- R record to `captures/flight_<ts>/video.mjpeg`
- Esc quit

**Safety:**
- Window focus lost → all targets and values reset to centre immediately.
- Space works in every state and has no confirmation.
- Esc while `is_fly` == 1 → banner "press Esc again to STOP and quit" for 2 s. A second Esc sends the stop, waits for the pulse to finish, then quits. Closing the window counts as Esc-Esc.
- `link.close()` always sends a stop pulse if `is_fly` is 1 or unknown.
- The takeoff key is ignored while `link_up` is false (the banner shows why).
- Startup requires no confirmation prompt (this is the flying app). The window title and the first banner remind you to use a clear area.

**Screen:** 1184×656 video area plus a 200 px panel below; the window is resizable and the video scales to fit.
- Before the first frame: "waiting for video…" on a dark background.
- HUD over the video (semi-transparent boxes):
  - top-left: link (fps, acks/s, XX, LINK DOWN in red)
  - top-right: battery raw value as `~X.X V?` plus a bar from 3.3 to 4.2 V, marked "unverified"
  - top-centre: FLYING/LANDED badge, speed 1/2/3, HEADLESS, ● REC
  - power-on timer mm:ss since `connected_since`: white, then orange at 4:00, red at 4:45
- Panel: left stick gauge (yaw x, throttle y), right stick gauge (roll x, pitch y), the key reference, and the last 4 events.
- Red full-width banners: LINK DOWN, EMERGENCY STOP (while the pulse is active), and the quit confirmation.

## Fake drone

`fake_drone.py` listens on 127.0.0.1:8080 and behaves like the real drone:
- acks every packet with `ff 53 54 08 XX` (XX drifts between 70 and 85)
- answers `0f`/`28` with the recorded replies
- streams generated JPEG test frames (Pillow if available, otherwise a stored frame from `media/drone_frame.jpg`) at 13.75 fps using the real packet format and 44-byte info block
- sends `66 29 <status> …` at 5 Hz
- toggles `isFly` when bit0 has been held for ≥1.4 s and clears it on bit1 within 0.4 s
- logs any packet with an unexpected flag bit, a bad checksum or the SD-format command as `VIOLATION`

`DroneLink(host="127.0.0.1")` and `drone_fly.py --host 127.0.0.1` use it.

## Testing

- **Unit:** packet builder (checksums against the verified packets from the motor test, speed scaling, stop centres sticks, headless bit), video reassembly (with loss and wraparound), notice/ack parsing.
- **Integration:** start `fake_drone` in a thread and a `DroneLink` against it. Check: frames arrive, `is_fly` goes 1 after `takeoff_land()` and 0 after `emergency_stop()`, the control rate is 20 ± 1 Hz, and there are no VIOLATIONs.
- **GUI:** a headless smoke test (`SDL_VIDEODRIVER=dummy`) that runs `drone_fly` for ~3 s against the fake drone with scripted key events and checks there are no exceptions and that the expected packets were sent. Final manual check by the user with the real drone: props off first, then the first flight.
