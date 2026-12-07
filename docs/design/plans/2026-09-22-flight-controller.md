# Flight Controller Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pygame keyboard flight controller with live video and a HUD for the WE FONE FPV drone.

**Architecture:** `dronelink.py` (stdlib, threads) owns all UDP I/O and exposes a small thread-safe API. `drone_fly.py` is a 60 fps pygame loop that maps keys to sticks and draws a HUD. `fake_drone.py` simulates the drone on localhost so everything can be tested offline.

**Tech Stack:** Python 3.12, stdlib `socket`/`threading`/`unittest`, pygame (in `.venv/`).

**Spec:** `docs/design/specs/2026-09-22-flight-controller-design.md`

## Global Constraints

- Neutral packet `66 14 80 80 80 80 40 02 00…00 42 99`. Takeoff `…41 02…43 99`. Stop `…42 02…40 99`. These are verified bytes and must match exactly.
- Never send `ff 53 54 00 02` (SD format), and never send the calibrate bit.
- Pulses: takeoff/land bit0 and stop bit1 are each held 1.5 s. Stop forces centred sticks and cancels takeoff.
- Control rate 20 Hz. Heartbeat `09`+IP and `08`+IP every 1 s.
- Speed scaling on roll/pitch/yaw only: ×0.5 / 0.8 / 0.9 for levels 0 / 1 / 2.
- Ports: cmd drone:8080, notices laptop:8081, video laptop:8888.
- Logs go to `captures/flight_<YYYYmmdd_HHMMSS>/`.

---

### Task 1: Environment
**Files:** create `tools/requirements.txt` (`pygame>=2.5`); modify `.gitignore` (+`.venv/`).
- [ ] `python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt`
- [ ] Verify with `.venv/bin/python -c "import pygame"`. Commit.

### Task 2: Packet and parsing functions (`dronelink.py`, pure part)
**Produces:**
- `build_control(roll, pitch, throttle, yaw, speed=0, headless=False, flags=0) -> bytes`. Applies speed scaling. If `flags & STOP`, the sticks are centred.
- `parse_status(data) -> (b1, b2) | None` for 10-byte `0x66` packets.
- `parse_ack(data) -> int | None` for `ff 53 54 08 XX`.
- `FrameAssembler.feed(pkt) -> (jpeg, info) | None`, plus the `.dropped` counter.
- Constants `TAKEOFF=1`, `STOP=2`.

**Tests (`tools/test_dronelink.py`):**
- the three verified packets
- speed scaling: roll 255 at speed 0 → 191, at speed 2 → 242
- throttle unscaled
- stop centres the sticks
- headless sets byte 7 = 0x03
- invalid flags or out-of-range values raise ValueError
- parse functions
- assembler: builds a frame from 3 packets, drops a frame with a missing packet, handles the counter wrap from 255 to 0

- [ ] Write the tests → run (fail) → implement → run (pass) → commit.

### Task 3: Fake drone (`fake_drone.py`)
**Produces:** `FakeDrone(host="127.0.0.1").start()/.stop()`, `.violations: list[str]`, `.is_fly`, `.control_count`. Also a CLI `python3 tools/fake_drone.py`.

**Behaviour:** as in the spec's "Fake drone" section. Frames are the committed `media/drone_frame.jpg` bytes wrapped in the real 44-byte info block and split into ≤1390-byte `@@…##` packets.
- [ ] Covered by the Task 4 integration tests. Commit with Task 4.

### Task 4: `DroneLink` class
**Consumes:** Task 2 functions.

**Produces:** the API from the spec's "`dronelink` interface" section, with `LinkState` as a dataclass. `connected_since` resets when `link_up` goes from false to true.

**Integration tests (FakeDrone in-process, ports are the real fixed ones on 127.0.0.1):**
- frames arrive within 2 s
- `is_fly` becomes 1 within 3 s of `takeoff_land()`
- `emergency_stop()` → `is_fly` 0 within 1 s
- 2 s of running gives 36–44 control packets
- `violations == []`
- after `close()`, the last flagged packets were stops
- [ ] Tests → fail → implement → pass → commit.

### Task 5: GUI (`drone_fly.py`)
**Consumes:** `DroneLink`.

**Produces:**
- `StickModel` (pure): `update(dt, targets: dict[str, int]) -> dict[str, int]` (0..255), and `reset()`.
- `App(link, headless_test=False)` with `.run(max_seconds=None, script=None)`. `script` is a list of `(t, pygame_event)` for the smoke test.

**Tests:**
- `StickModel` ramps to 255 in 0.3 s, springs back, and opposing keys cancel.
- Smoke test with `SDL_VIDEODRIVER=dummy` against FakeDrone: press T, hold W for 0.5 s, press Space, then Esc. No exceptions, the fake saw a takeoff and a stop, and no violations.
- [ ] Tests → fail → implement → pass → commit.

### Task 6: Docs
- [ ] Add the new tools to the `KNOWLEDGE.md` files table, add a usage note to `CLAUDE.md`, and commit and push.
