# Drone Radio Console: design spec (2026-09-29, revised 2026-09-30: receive-only)

Status: revised design, awaiting review. Implementation plan: `docs/design/plans/2026-09-29-drone-console.md`.

## Context

The project has separate proofs of concept, each with its own firmware and Python script:
- Passive video discovery (`firmware/esp32_sniffer` v2, `tools/esp32_sniff.py`, `tools/jpegpatch.py`).
- Physical remote nRF/XN297 decode (`firmware/nrf24_sniffer`, `tools/nrf_sniff.py`, `tools/nrf_decode.py`).
- Wi-Fi protocol knowledge (`tools/dronelink.py`): the control, status and ack packet layouts, used here only to label packets the console overhears.

The goal is **one cross-platform desktop app plus one ESP32 firmware** that combines the receive side of these. Plug the ESP32 (with the existing nRF24 wiring) into a Windows, macOS or Linux machine, and the app finds it. The ESP32 sniffs Wi-Fi in promiscuous mode and locks onto a `@@` video source; the app displays that stream. It also shows decoded and hex views of the Wi-Fi command/status packets and the nRF remote/drone packets it overhears. The laptop only processes and displays. It's for a capstone course: it should look like an engineering instrument, not a template.

**Scope: receive only.** The console is a monitor. It never transmits: the ESP32 does not associate with any network, and its nRF24 stays in receive mode. The drone is flown as before, with the phone app or the physical remote, and the console observes that traffic. (The drone only streams video while a client such as the phone app sends heartbeats; KNOWLEDGE §9. So the console shows video whenever the owner is flying with the app.)

Decisions made with the user:
- **Electron + TypeScript**, Web Serial in the renderer, port auto-selected by USB VID:PID.
- **Classic ESP32 + CP2102** (≈89 KB/s → about 1.2–1.7 fps video). The firmware keeps room for an ESP32-S3 build later.
- **Receive only** (revised 2026-09-30). Joining the AP, the control loop and flight input from the first version of this spec are all removed. What remains is monitoring: video, Wi-Fi packets, nRF packets.

## Architecture

```
ESP32 (firmware/drone_console, RX only)                Host (console/, Electron)
 core0: Wi-Fi promiscuous callback ─┐                   main: pick serial port by VID:PID, session recorder, replay
 core1: nRF24 RX task (SPI)         ├─► prio queue ─► COBS ─► renderer:
 loop:  config commands + stats  ───┘              frames      SerialLink → FrameDecoder → EventBus
                                                            ├─ VideoPipeline (JPEG extract, partial patch) → VideoPane
                                                            ├─ WifiDecoder  → WifiPacketPane (table + inspector)
                                                            └─ NrfDecoder   → NrfPacketPane  (table + inspector)
```

The firmware stays thin: receive, timestamp, forward. Protocol knowledge lives on the host, except the one timing-sensitive receive job that stays on the chip: following the nRF remote's channel hops so it can keep overhearing the link.

## Firmware: `firmware/drone_console/` (PlatformIO, Arduino, esp32dev)

Reuse: `firmware/esp32_sniffer/src/sniff.h` (802.11 → LLC → IPv4/UDP → `@@` checks, sources, snapshots) and its gcc host test pattern (`test/test_sniff.c`). Also the nRF register driver and pins from `firmware/nrf24_sniffer/src/main.cpp` (SCK 18, MISO 19, MOSI 23, CSN 22, CE 5+17).

The ESP32 has no transmit path at all: no STA association, no UDP sockets, no control loop, no nRF24 TX. This is enforced by what the firmware doesn't build, not by a runtime check.

Modules (each a header plus a gcc host test where it's pure logic):
- `link.h`: one-way binary serial protocol (device → host, plus a few config commands host → device). COBS frames with `[type u8][seq u16][len u16][payload][crc16]`, delimiter `0x00`. A priority queue: stats/events > nRF packets > Wi-Fi packets > video. Video is dropped first, and a frame is never split across priorities (it's sent whole, or skipped if the queue is behind).
- `wifi_sniff`: the existing v2 hop/lock/source logic. **New:** forward every non-`@@` UDP payload ≤ 256 B on the locked channel as `WIFI_PKT` (addr1/2/3, IPs, ports, 802.11 seq, retry, RSSI, rate, payload). Classification is left to the host, so the overheard phone↔drone traffic (heartbeats `08/09`, `66 14…99` control, `66` status, `ff 53 54` acks) all shows up.
- `video`: the existing snapshot path. Reassembles a locked source's `@@` packets and forwards each frame (or its good prefix) as `VIDEO_PART`/`VIDEO_END`.
- `nrf_sniff`: a FreeRTOS task on core 1, receive only. XN297 preamble trick (address `71 0F 55`, CRC off, 1 Mbps). On-chip descramble + CRC check (C port of `tools/nrf_decode.py` tables) so it can **follow hops**: after overhearing an `e2` packet whose next-channel byte is Y, retune to Y. If nothing arrives for 50 ms, fall back to cycling 54/61/65/63/40. Every raw frame goes out as `NRF_PKT{t_us, ch, crc_ok, raw}`. The host re-decodes it independently.
- `STATS` once a second: current channel, lock state, sources, RSSI, capture %, serial queue drops, nRF packets/s, heap.
- Host → device commands are all configuration of the receiver: `HELLO` (returns fw version + capabilities), `SET_CH` (lock/scan), `RESCAN`, `SNAPS on/off` (video forwarding on/off), `NRF_MODE{follow|fixed chans|off}`, `SELFTEST` (synthetic video frame for bring-up). There is no command that causes a transmission.

## Host app: `console/` (Electron Forge + Vite + React + TypeScript, vitest)

Pure-logic modules in `console/src/core/` with no DOM, all unit-tested:
- `protocol/cobs.ts`, `protocol/frames.ts`: mirror of `link.h`, with a shared test vector file generated by the firmware host test.
- `wifi/classify.ts`: port of `dronelink.py` parsing. Each packet gets a type (heartbeat, video-request, control, status `0x66`, ack `ff5354 08`, board-ID reply, unknown) plus a **field map** (byte ranges → name/value/unit) that the inspector uses. Direction comes from ports/addrs: client→drone, drone→client, self.
- `nrf/xn297.ts`, `nrf/describe.ts`: port of `tools/nrf_decode.py` (descramble, CRC, `e2` / `a0` / bind field maps, 10-bit checksum check). The `e2` remote packets are decoded to show what the pilot is doing (sticks, buttons); they are display only, never re-emitted.
- `video/jpeg.ts` + `video/patch.ts`: info-block strip, `ffd8`→last `ffd9`, plus a port of `jpegpatch.py`'s MCU counter. Partial frames are pasted onto the last good frame in a canvas (browser-native decode, no ffmpeg).
- **Golden tests:** `tools/gen_console_vectors.py` (already built) runs the existing decoders over real captures and writes JSON vectors. The TS tests must match them byte for byte. That proves the port is faithful.

UI (renderer), a dense instrument layout:
```
┌ status bar: port · fw · ch 2 LOCKED · src 78:53:d9:… known · RSSI −52 · link 81 KB/s · q-drops · nRF 284 p/s · REC ● ┐
├──────────── VIDEO (1184×656, fps, partial %) ─────────────┬──── DRONE STATE (observed) ────────────────┤
│ sources list (MAC, ch, pkts/s, confirmed)                 │ from Wi-Fi 0x66: FLYING/LANDED, battery V   │
│                                                           │ from nRF a0: flight state, takeoff/land     │
│                                                           │ from nRF e2: live stick crosshairs L/R,     │
│                                                           │   throttle bar, speed 1-3, active buttons   │
│                                                           │ (read-outs only — the console never sends)  │
├──── Wi-Fi PACKETS (virtual table, filters, pause) ────────┼──── nRF PACKETS (same component) ──────────┤
│ t · dir · type · summary               ▸ inspector: hex dump with fields highlighted on hover, decoded │
└───────────────────────────────────────────────────────────┴────────────────────────────────────────────┘
```
The "drone state" pane is a passive read-out: it mirrors what the pilot is doing (from the overheard nRF `e2` sticks/buttons) and what the drone reports (Wi-Fi `0x66` battery/flying and nRF `a0` flight state). No inputs, no buttons that act on the drone.

Visual rules that keep it from looking vibe-coded: one neutral dark palette with 2 signal colours (amber = remote→drone, cyan = drone→client) plus red only for faults. A monospace font for all numbers and hex, tabular figures, 1 px rules, no gradients, shadows, rounded cards or emoji. Plain CSS modules, no MUI or Tailwind defaults. Resizable split panes. Every number has a unit.

Main process: USB auto-select (`select-serial-port` handler matching `10c4:ea60`, plus the CH340 `1a86:7523` as a fallback) and reconnect on replug. The session log goes to `captures/console_<time>/` (`events.jsonl`, `frames/*.jpg`, `summary.json`) or the user-data dir when packaged. It also has **Replay**: open a console log and push it through the same pipeline, for offline development and demos without the drone.

## Error handling
- Serial loss → UI shows DISCONNECTED and freezes panes. On replug it auto-reconnects and re-sends `HELLO`. Because the console only receives, a disconnect has no effect on the drone.
- A CRC-bad serial frame gets counted and dropped. The desync resyncs on the next `0x00`.
- A firmware/app version mismatch in `HELLO` shows a blocking banner.
- If no nRF chip is found, the nRF pane shows "chip not responding" and everything else keeps working.

## Budget and known risks
- **Serial budget (921600 baud ≈ 89 KB/s):** nRF ≈ 280 pkt/s × ~40 B ≈ 11 KB/s; the overheard Wi-Fi control/status/acks ≈ 60 pkt/s × ~60 B ≈ 4 KB/s; stats < 1 KB/s. That leaves ~70 KB/s for video, about 1.2 fps with everything on. The priority queue keeps packets flowing and drops video first. The status bar shows the drop count.
- **The console needs someone else to be flying:** the drone only streams video (and the remote only transmits) while the owner is flying with the phone app or the physical remote. With nothing flying, the console correctly shows an idle, unlocked state.
- **The unexplained 5–20 s ESP32 reception dropouts (KNOWLEDGE §9)** will still happen. The UI shows them as gaps rather than hiding them.

## Verification
- `pio test -e native` / gcc host tests for `link.h` framing and the XN297 descramble, against the generated vectors.
- `cd console && npx vitest run`: decoders match the golden vectors from real captures, and the COBS vectors match the firmware.
- Existing `tools` tests still pass (`.venv/bin/python -m unittest discover -s tools -p "test_*.py"`).
- Offline end-to-end: open replay of a converted capture. Video, Wi-Fi and nRF panes populate.
- Live, offline-friendly checklist (the user can't be online during drone tests): `docs/console_trip.md` + firmware self-test. (1) Plug in → auto-connect, `HELLO`. (2) Fly with the phone app → the console locks, shows video, and decodes the phone's control/status packets. (3) Fly with the physical remote → nRF packets decoded, hops followed (>250 p/s), sticks/buttons read out. Confirm the firmware exposes no transmit path (no STA join, no nRF TX) by code review and by watching that the drone's behaviour is identical whether the console is plugged in or not.
- Windows check: packaged zip on a Windows machine with the CP210x driver.
