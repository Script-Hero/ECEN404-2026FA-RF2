# Drone Radio Console Implementation Plan

> **AMENDED 2026-09-30 — RECEIVE-ONLY.** The console is now a passive monitor: it sniffs and decodes Wi-Fi and nRF traffic and shows the drone's own video, and it never transmits (no STA join, no control loop, no nRF TX). See the revised spec `docs/design/specs/2026-09-29-drone-console-design.md`.
>
> **Tasks 1 and 2 are DONE and committed** in receive-only form (commits `8129a84`, `8f22208`, `4f6c987`): `docs/console_protocol.md`, `tools/console_proto.py` (+ tests), `tools/gen_console_vectors.py`, and the generated vectors. Their code blocks below are the original drafts and may still name transmit messages; the committed files are the source of truth. Tasks 3+ (firmware and app) have not been written yet.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One ESP32 firmware and one cross-platform Electron app that together sniff, decode, display and (over Wi-Fi) fly the WE FONE WF22 drone. The ESP32 does all RF RX/TX; the laptop only processes and displays.

**Architecture:** `firmware/drone_console/` (classic ESP32 + nRF24L01+) speaks a COBS-framed binary protocol over the CP2102 at 921600 baud. The firmware does Wi-Fi promiscuous sniffing (video lock and UDP packet forwarding), nRF24 XN297 sniffing with hop following, and on-demand STA join with an on-chip 20 Hz control loop behind a watchdog and a command whitelist. `console/` (Electron + Vite + React + TS) opens the port with Web Serial and decodes everything with TS ports of the Python tools. Golden vectors generated from the Python reference decoders keep those ports faithful. A `.dcap` session recorder and replayer runs the whole pipeline offline.

**Tech Stack:** PlatformIO (espressif32, Arduino), C (gcc host tests), Python 3 stdlib (+pyserial for the monitor), Node 22+, Electron Forge (vite-typescript template), React 19, zustand, react-resizable-panels, @fontsource (IBM Plex Sans, JetBrains Mono), vitest, @testing-library/react, jsdom.

**Spec:** `docs/design/specs/2026-09-29-drone-console-design.md`. Background facts are in `docs/KNOWLEDGE.md` (§3 video/commands, §4 flight packet + nRF link, §9 sniffer).

## Global Constraints

- Serial link: 921600 baud, 8N1, no flow control. The host must never stop reading (KNOWLEDGE §9).
- Hardware: classic ESP32 (esp32dev, CP2102 USB `10c4:ea60`). nRF24 wiring: SCK 18, MISO 19, MOSI 23, CSN 22, CE on **both** GPIO 5 and 17.
- nRF is **sniff-only** in v1. The flight pane shows a disabled nRF section labelled "TX: future work (KNOWLEDGE §5 open question 6e)".
- Wi-Fi TX happens only after the user presses "Take control" (JOIN). The ESP32 is passive until then.
- The firmware must never transmit anything outside the whitelist: `08`/`09` + 4-byte IPv4, `0F`, `28`, and 20-byte `66 14 … <xor> 99` with a valid XOR. **`ff 53 54 00 02` (SD format) and anything starting `D` must be impossible to send.**
- Control timing lives on the ESP32: packets every 50 ms; takeoff/land and stop pulses 1500 ms, calibrate 1000 ms; if no setpoint arrives for 300 ms, send neutral sticks.
- Control packet semantics must match `tools/dronelink.py:build_control` byte for byte (vectors enforce this).
- UI look: dark neutral palette. Cyan `--rx` means received and amber `--tx` means our own transmissions; red `--fault` is only for e-stop and faults. All numbers and hex are in JetBrains Mono with tabular figures, with 1 px rules. No gradients, shadows, rounded cards, emoji or UI kits (no MUI/Tailwind/shadcn). Fonts are bundled locally, because the laptop is offline during drone tests.
- Python tools use the stdlib only (pyserial is allowed for the serial monitor, as it's already in `tools/requirements.txt`).
- `captures/` is read-only evidence: new files may be added but existing ones never modified. `decompiled/` is read-only.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage only the files the task touched (the repo's parent has unrelated uncommitted work in `../demo_2`).

## Review Focus

1. **USB unplugged or ESP32 reset mid-session** (including the reset some boards do when the port opens): the app shows DISCONNECTED, reconnects by itself when the board comes back, and re-sends HELLO until it gets a reply. If this happens while joined, the firmware watchdog neutralises the sticks, and after 3 s with no host while flying it sends one land pulse. Tests: Task 3 (`test_control.c` autoland), Task 13 (`session.test.ts` hello retry and disconnect).
2. **Garbage on the serial line.** The ROM bootloader's 74880-baud output, starting mid-frame, and CRC-bad frames must not crash or wedge the decoder. It resyncs at the next `0x00` and counts the error. Tests: Task 1 (`test_console_proto.py`), Task 8 (`frames.test.ts`).
3. **Window loses focus or keys stay held while flying.** Blur or visibility change centres all sticks and clears held keys (as in `drone_fly.py`). Space is always e-stop while joined, even with the filter text box focused. Tests: Task 12 (`keymap.test.ts`, `sticks.test.ts`).
4. **Serial link saturated by video.** nRF/Wi-Fi packets and control acks keep flowing because video is lowest priority and is interleaved part by part. Queue drops and device→host sequence gaps are shown, not hidden. Tests: Task 2 (`test_txq.c` priority/full), Task 13 (seq-gap counting).
5. **A partial frame before any full frame, a source switch, or a corrupt VIDEO_END (len/sum mismatch):** it's shown on a grey base or dropped with a counter, and never throws. Tests: Task 11 (`assembler.test.ts`, `mcu.test.ts`).

---

## File Structure

```
docs/console_protocol.md                  wire protocol: framing, every message layout (single source of truth)
tools/console_proto.py                    Python reference codec + `monitor` bring-up CLI
tools/test_console_proto.py
tools/gen_console_vectors.py              golden vectors from the Python decoders + real captures
tools/captures_to_dcap.py                 converts old captures into .dcap replay files
firmware/drone_console/
  platformio.ini
  src/proto.h        CRC16, COBS, frame build/parse, message ids/offsets, rx deframer (pure C)
  src/txq.h          length-prefixed message ring buffer (pure C)
  src/control.h      control packet builder, pulses, watchdog, autoland, TX whitelist (pure C)
  src/xn297.h        XN297 enhanced/scrambled decode + hop follower (pure C)
  src/sniff.h        copy of esp32_sniffer/src/sniff.h + addr1/addr3/ports/IPs (pure C)
  src/link.h/.cpp    device serial link: queues, framing, command RX
  src/wifi.h/.cpp    promiscuous sniff, channel lock, sources, WIFI_PKT, video snapshots, stats
  src/sta.h/.cpp     JOIN/LEAVE, UDP sockets, heartbeats, control loop, CTRL_STATE
  src/nrf.h/.cpp     nRF24 register driver + sniff task
  src/main.cpp       setup/loop, command dispatch, HELLO
  test/run.sh        compiles and runs every test/test_*.c with gcc
  test/vectors.h     GENERATED by tools/gen_console_vectors.py
  test/test_proto.c test/test_txq.c test/test_control.c test/test_xn297.c test/test_sniff.c
console/                                   Electron Forge app (vite-typescript template)
  src/main.ts                              Electron main (template file, extended)
  src/preload.ts                           contextBridge API (template file, replaced)
  src/electron/serialSelect.ts             pick the ESP32 by USB id (pure)
  src/electron/recorder.ts                 .dcap writer (node fs)
  src/core/protocol/{crc16,cobs,frames,messages,dcap}.ts
  src/core/nrf/{xn297,remote}.ts
  src/core/wifi/classify.ts
  src/core/video/{assembler,mcu}.ts
  src/core/flight/{sticks,keymap,gamepad,setpoint}.ts
  src/core/session/{transport,session,ring}.ts
  src/core/decoded.ts                      shared Field/Decoded types + hex helpers
  src/renderer/main.tsx App.tsx store.ts bind.ts theme.css fonts.ts
  src/renderer/components/{Pane,StatusBar,PacketPane,HexView,VideoPane,SourcesTable,FlightPane,StickGauge}.tsx (+ .module.css)
  test/*.test.ts(x), test/vectors/*.json (GENERATED), test/fixtures/*.jpg (GENERATED)
docs/console_trip.md                      offline live-test checklist
```

---

### Task 1: Wire protocol document and Python reference codec

**Files:**
- Create: `docs/console_protocol.md`
- Create: `tools/console_proto.py`
- Test: `tools/test_console_proto.py`

**Interfaces:**
- Produces (Python, used by Tasks 2 and 17): `crc16(data, crc=0xFFFF) -> int`, `cobs_encode(bytes) -> bytes`, `cobs_decode(bytes) -> bytes` (raises `ValueError`), `frame(type, seq, payload) -> bytes` (wire bytes incl. trailing `0x00`), `unframe(chunk) -> (type, seq, payload)` (raises `CrcError`/`ValueError`), `class Deframer: feed(bytes) -> list[(type, seq, payload)]` with counters `crc_errors`, `cobs_errors`, `overflows`, `parse(type, payload) -> dict` (camelCase keys, identical to the TS parser's), packers `pack_stats(**kw)`, `pack_source(**kw)`, `pack_wifi(**kw)`, `pack_vpart(frame_id, idx, data)`, `pack_vend(**kw)`, `pack_nrf(t_us, ch, flags, raw)`, `pack_ctrl(**kw)`, `pack_ack(cmd, cmd_seq, result)`, `pack_hello_reply(proto, caps, mac, fw)`, `pack_log(level, text)`, and all message-id constants.
- Produces (document): the byte layouts every later task implements.

- [ ] **Step 1: Write the protocol document**

Create `docs/console_protocol.md` with exactly this content:

````markdown
# Drone console serial protocol, version 1

Link between `firmware/drone_console` (ESP32) and `console/` (app). Reference codec: `tools/console_proto.py`. Golden vectors: `tools/gen_console_vectors.py`.

## Physical
921600 baud, 8N1, no flow control. The host must keep reading. When the host opens the port it sets DTR and RTS to false, so the auto-reset circuit releases EN and GPIO0.

## Framing
```
body  = type u8 | seq u16 LE | payload (0..1590 bytes) | crc u16 LE
crc   = CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, no reflection, no xorout) over type|seq|payload
wire  = COBS(body) 0x00
```
- The payload length is implicit (body length − 5). A body shorter than 5 bytes or with a bad CRC is dropped and counted. The receiver resyncs at the next `0x00`.
- `seq` counts per direction, starting at 0 at boot and wrapping at 65536. On device→host, a gap means frames were lost on the serial link.
- All multi-byte integers are little-endian. IPv4 addresses are 4 bytes in dotted order. MACs are 6 bytes in transmission order.

## Device → host

| id | name | payload |
|---|---|---|
| 0x01 | HELLO_REPLY | proto u8 (=1), caps u8 (bit0 nRF chip ok, bit1 STA capable), mac[6] (ESP32 STA MAC), fwLen u8, fw ASCII |
| 0x02 | LOG | level u8 (0 info, 1 warn, 2 error), text ASCII |
| 0x03 | STATS | 60 bytes, once per second, see below |
| 0x04 | SOURCE | 21 bytes per live video source, once per second, plus immediately on the new/confirmed events |
| 0x10 | WIFI_PKT | 40-byte header + UDP payload (≤ 256 bytes) |
| 0x11 | VIDEO_PART | frameId u16, idx u8, data (one `@@` packet payload, ≤ 1390 bytes) |
| 0x12 | VIDEO_END | 20 bytes, closes frameId |
| 0x20 | NRF_PKT | tUs u32, ch u8, flags u8, raw[32] |
| 0x30 | CTRL_STATE | 35 bytes, 5 Hz while not idle, and on every change |
| 0x31 | CMD_ACK | cmd u8, cmdSeq u16, result u8 |

STATS (60 bytes):

| off | type | field | | off | type | field |
|---|---|---|---|---|---|---|
| 0 | u32 | uptimeS | | 28 | u16 | fdone (frames completed) |
| 4 | u8 | ch | | 30 | u16 | fabandon |
| 5 | u8 | lock (0 search, 1 video, 2 manual, 3 sta) | | 32 | u32 | seqNew |
| 6 | u8 | srcs | | 36 | u32 | seqGap |
| 7 | u8 | conf (confirmed sources) | | 40 | u16 | wifiPkts (WIFI_PKT sent) |
| 8 | u32 | framesAll (802.11 frames heard) | | 42 | u16 | wifiDrop (over the 200/s cap) |
| 12 | u32 | framesData (from video sources) | | 44 | u16 | nrfPkts (raw nRF frames) |
| 16 | u32 | vidPkts | | 46 | u16 | nrfValid (decoded on chip) |
| 20 | u32 | vidBytes | | 48 | u16 | qDrop (queue-full drops) |
| 24 | i8 | rssi (avg, video sources) | | 50 | u16 | videoSent (VIDEO_END sent) |
| 25 | i8 | rssiMin | | 52 | u32 | heap |
| 26 | i8 | rssiMax | | 56 | u16 | staVideo (video pkts via STA socket) |
| 27 | u8 | nrfCh (current nRF channel) | | 58 | u16 | reserved (0) |

SOURCE (21 bytes): mac[6] @0, ch u8 @6, flags u8 @7 (bit0 known label, bit1 confirmed, bit2 event new, bit3 event confirmed), idleMs u16 @8, vid u16 @10, fdone u16 @12, fabandon u16 @14, seqNew u16 @16, seqGap u16 @18, rssi i8 @20.

WIFI_PKT header (40 bytes): tMs u32 @0, ch u8 @4, rssi i8 @5, flags u8 @6 (bit0 802.11 retry, bit1 SELF_TX = sent by this ESP32, bit2 STA_RX = received on the ESP32's own socket, bit3 truncated), ds u8 @7 (802.11 ToDS/FromDS bits), seq u16 @8 (802.11 sequence number, 0 for SELF_TX/STA_RX), addr1[6] @10, addr2[6] @16, addr3[6] @22, srcIp[4] @28, dstIp[4] @32, sport u16 @36, dport u16 @38, then the UDP payload. For SELF_TX/STA_RX the addresses are ESP32/AP MACs as known.

VIDEO_END (20 bytes): frameId u16 @0, src[6] @2, ctr u8 @8, cnt u8 @9, got u8 @10, flags u8 @11 (bit0 partial = only packets 0..got-1, bit1 via STA socket, bit2 self-test), len u32 @12 (sum of part lengths), sum u32 @16 (byte sum of all part data, mod 2^32). The host concatenates the VIDEO_PARTs with the same frameId in idx order 0..got-1. The result is the 44-byte info block + JPEG (KNOWLEDGE §3).

NRF_PKT flags: bit0 = the on-chip XN297 decode found a valid enhanced frame, bit1 = the firmware retuned because of this packet (hop followed).

CTRL_STATE (35 bytes): sta u8 @0 (0 idle, 1 joining, 2 joined, 3 failed), ip[4] @1, gw[4] @5, isFly u8 @9 (0/1, 0xFF unknown), battery u8 @10 (0x66 status byte 1 = V×10, 0xFF unknown), activeFlag u8 @11 (0 none, 1 takeoff/land, 2 stop, 4 calibrate), watchdog u8 @12 (bit0 sticks neutral because setpoints are stale, bit1 autoland fired), lastCtrl[20] @13 (the last control packet sent), acks1s u16 @33 (acks received in the last second).

CMD_ACK result: 0 ok, 1 refused (state forbids it), 2 bad arguments, 3 not joined, 4 blocked by whitelist.

## Host → device
Every command except SETPOINT is answered with CMD_ACK carrying the command's type and seq.

| id | name | payload |
|---|---|---|
| 0x80 | HELLO | (none) → HELLO_REPLY, then CMD_ACK |
| 0x81 | SET_CHANNEL | ch u8 (1..13 lock manually, 0 = automatic scan) |
| 0x82 | SNAPS | on u8 (video snapshots on/off) |
| 0x83 | CLEAR_LABELS | (none), forget the SSID/MAC "known" labels |
| 0x84 | JOIN | ch u8, ssid ASCII (1..32 bytes) |
| 0x85 | LEAVE | force u8 (0: refused while isFly = 1) |
| 0x86 | SETPOINT | roll, pitch, throttle, yaw u8 (0..255, 128 centre), speed u8 (0..2), headless u8, trimRoll, trimPitch, trimYaw i8 (−16..16). No ack |
| 0x87 | PULSE | kind u8 (1 takeoff/land toggle, 4 calibrate; calibrate only when isFly = 0) |
| 0x88 | ESTOP | (none) stop bit for 1.5 s, sticks centred, other pulses cancelled |
| 0x89 | NRF_MODE | mode u8 (0 off, 1 follow hops, 2 fixed list), then channel bytes (fixed: list, dwell 20 ms; follow: optional start list) |
| 0x8A | SELFTEST | cnt u8 (1..64): the firmware sends a synthetic video frame (ctr 200, byte k of the blob = (k*31+7) & 0xFF) |
| 0x8B | QUERY | opcode u8, only 0x0F (board id) or 0x28 (firmware version); needs JOIN |
````

- [ ] **Step 2: Write the failing tests**

Create `tools/test_console_proto.py`:

```python
"""Tests for the console serial protocol reference codec (docs/console_protocol.md)."""
import unittest

import console_proto as cp


class CrcTest(unittest.TestCase):
    def test_check_value(self):
        # CRC-16/CCITT-FALSE check value
        self.assertEqual(cp.crc16(b"123456789"), 0x29B1)


class CobsTest(unittest.TestCase):
    def test_known_vectors(self):
        self.assertEqual(cp.cobs_encode(b""), b"\x01")
        self.assertEqual(cp.cobs_encode(b"\x00"), b"\x01\x01")
        self.assertEqual(cp.cobs_encode(b"\x11\x22\x00\x33"), b"\x03\x11\x22\x02\x33")
        self.assertEqual(cp.cobs_encode(b"\x01" * 254), b"\xff" + b"\x01" * 254 + b"\x01")

    def test_round_trip(self):
        for data in (b"", b"\x00\x00", bytes(range(256)) * 3, b"\x05" * 1000):
            enc = cp.cobs_encode(data)
            self.assertNotIn(0, enc)
            self.assertEqual(cp.cobs_decode(enc), data)

    def test_decode_rejects_overrun(self):
        with self.assertRaises(ValueError):
            cp.cobs_decode(b"\x05\x11")


class FrameTest(unittest.TestCase):
    def test_round_trip(self):
        wire = cp.frame(cp.LOG, 513, b"\x00hi")
        self.assertEqual(wire[-1], 0)
        self.assertNotIn(0, wire[:-1])
        self.assertEqual(cp.unframe(wire[:-1]), (cp.LOG, 513, b"\x00hi"))

    def test_bad_crc(self):
        body = bytearray(cp.cobs_decode(cp.frame(cp.LOG, 1, b"abc")[:-1]))
        body[-1] ^= 0xFF
        with self.assertRaises(cp.CrcError):
            cp.unframe(cp.cobs_encode(bytes(body)))

    def test_deframer_resyncs_after_garbage_and_splits(self):
        garbage = b"ets Jun  8 2016 00:22:57\r\nrst:0x1 (POWERON_RESET)\r\n\xff\xfe"
        wire = garbage + b"\x00" + cp.frame(cp.HELLO_REPLY, 0, b"\x01") + cp.frame(cp.LOG, 1, b"\x00x")
        d = cp.Deframer()
        out = []
        for i in range(0, len(wire), 7):
            out += d.feed(wire[i:i + 7])
        self.assertEqual([(t, s) for t, s, _ in out], [(cp.HELLO_REPLY, 0), (cp.LOG, 1)])
        self.assertEqual(d.crc_errors + d.cobs_errors, 1)

    def test_deframer_overflow_skips_to_next_delimiter(self):
        d = cp.Deframer()
        out = d.feed(b"\x07" * (cp.MAX_BODY + 50) + b"\x00" + cp.frame(cp.LOG, 9, b"\x00ok"))
        self.assertEqual([(t, s) for t, s, _ in out], [(cp.LOG, 9)])
        self.assertEqual(d.overflows, 1)


class MessageTest(unittest.TestCase):
    def test_stats_layout(self):
        pl = cp.pack_stats(uptimeS=5, ch=2, lock=1, rssi=-52, heap=123456, videoSent=3)
        self.assertEqual(len(pl), 60)
        m = cp.parse(cp.STATS, pl)
        self.assertEqual((m["t"], m["uptimeS"], m["ch"], m["rssi"], m["heap"], m["videoSent"]),
                         ("stats", 5, 2, -52, 123456, 3))
        self.assertEqual(pl[52:56], (123456).to_bytes(4, "little"))

    def test_wifi_layout(self):
        pl = cp.pack_wifi(tMs=1000, ch=2, rssi=-40, flags=2, ds=1, seq=77,
                          addr1="78:53:d9:7a:d1:29", addr2="aa:bb:cc:dd:ee:ff", addr3="78:53:d9:7a:d1:29",
                          srcIp="172.16.10.2", dstIp="172.16.10.1", sport=50000, dport=8080,
                          payload=bytes.fromhex("0fac100a02"))
        self.assertEqual(len(pl), 45)
        self.assertEqual(pl[36:40], bytes([0x50, 0xC3, 0x90, 0x1F]))
        m = cp.parse(cp.WIFI_PKT, pl)
        self.assertEqual((m["dstIp"], m["dport"], m["payload"], m["addr2"]),
                         ("172.16.10.1", 8080, "0fac100a02", "aa:bb:cc:dd:ee:ff"))

    def test_other_layouts(self):
        self.assertEqual(len(cp.pack_source(mac="78:53:d9:7a:d1:29", ch=2, flags=3, rssi=-60)), 21)
        self.assertEqual(len(cp.pack_vend(frameId=1, src="78:53:d9:7a:d1:29", ctr=5, cnt=43, got=43,
                                          flags=0, len=60000, sum=1)), 20)
        self.assertEqual(len(cp.pack_ctrl(sta=2, ip="172.16.10.3", gw="172.16.10.1", isFly=0xFF,
                                          battery=0xFF, lastCtrl=bytes(20))), 35)
        self.assertEqual(len(cp.pack_nrf(1, 54, 1, bytes(32))), 38)
        m = cp.parse(cp.HELLO_REPLY, cp.pack_hello_reply(1, 3, "24:0a:c4:00:00:01", "drone_console 1.0.0"))
        self.assertEqual((m["proto"], m["caps"], m["mac"], m["fw"]), (1, 3, "24:0a:c4:00:00:01", "drone_console 1.0.0"))
        self.assertEqual(cp.parse(cp.CMD_ACK, cp.pack_ack(cp.JOIN, 300, 3)),
                         {"t": "ack", "cmd": cp.JOIN, "cmdSeq": 300, "result": 3})


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd /home/neil/Programming/CAPSTONE/drone_reverse_engineering && .venv/bin/python -m unittest tools.test_console_proto -v 2>&1 | tail -5` (if `tools.` import fails, use `cd tools && ../.venv/bin/python -m unittest test_console_proto -v`)
Expected: FAIL with `ModuleNotFoundError: No module named 'console_proto'`

- [ ] **Step 4: Write the implementation**

Create `tools/console_proto.py`:

```python
#!/usr/bin/env python3
"""Reference codec for the drone console serial protocol (docs/console_protocol.md).

The firmware (firmware/drone_console/src/proto.h) and the app
(console/src/core/protocol/) implement the same protocol; the vectors written by
tools/gen_console_vectors.py keep all three in step. parse() returns the same
camelCase keys as the app's parser so the vectors can be compared directly.

    python3 tools/console_proto.py monitor /dev/ttyUSB0              # print what the ESP32 sends
    python3 tools/console_proto.py monitor /dev/ttyUSB0 --selftest 44
"""
import argparse
import struct
import time

PROTO_VERSION = 1
BAUD = 921600
MAX_BODY = 1600

HELLO_REPLY, LOG, STATS, SOURCE = 0x01, 0x02, 0x03, 0x04
WIFI_PKT, VIDEO_PART, VIDEO_END = 0x10, 0x11, 0x12
NRF_PKT = 0x20
CTRL_STATE, CMD_ACK = 0x30, 0x31
HELLO, SET_CHANNEL, SNAPS, CLEAR_LABELS, JOIN, LEAVE = 0x80, 0x81, 0x82, 0x83, 0x84, 0x85
SETPOINT, PULSE, ESTOP, NRF_MODE, SELFTEST, QUERY = 0x86, 0x87, 0x88, 0x89, 0x8A, 0x8B

STATS_FMT = "<IBBBBIIIIbbbBHHIIHHHHHHIHH"
STATS_KEYS = ("uptimeS", "ch", "lock", "srcs", "conf", "framesAll", "framesData", "vidPkts", "vidBytes",
              "rssi", "rssiMin", "rssiMax", "nrfCh", "fdone", "fabandon", "seqNew", "seqGap",
              "wifiPkts", "wifiDrop", "nrfPkts", "nrfValid", "qDrop", "videoSent", "heap", "staVideo",
              "reserved")
SOURCE_FMT = "<6sBBHHHHHHb"
SOURCE_KEYS = ("mac", "ch", "flags", "idleMs", "vid", "fdone", "fabandon", "seqNew", "seqGap", "rssi")
WIFI_FMT = "<IBbBBH6s6s6s4s4sHH"
WIFI_KEYS = ("tMs", "ch", "rssi", "flags", "ds", "seq", "addr1", "addr2", "addr3", "srcIp", "dstIp",
             "sport", "dport")
VEND_FMT = "<H6sBBBBII"
VEND_KEYS = ("frameId", "src", "ctr", "cnt", "got", "flags", "len", "sum")
NRF_FMT = "<IBB32s"
CTRL_FMT = "<B4s4sBBBB20sH"
CTRL_KEYS = ("sta", "ip", "gw", "isFly", "battery", "activeFlag", "watchdog", "lastCtrl", "acks1s")
MAC_KEYS = {"mac", "src", "addr1", "addr2", "addr3"}
IP_KEYS = {"ip", "gw", "srcIp", "dstIp"}


class CrcError(ValueError):
    pass


def crc16(data, crc=0xFFFF):
    """CRC-16/CCITT-FALSE."""
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return crc


def cobs_encode(data):
    out = bytearray([0])
    code_i, code = 0, 1
    for b in data:
        if b == 0:
            out[code_i] = code
            code_i, code = len(out), 1
            out.append(0)
            continue
        out.append(b)
        code += 1
        if code == 0xFF:
            out[code_i] = code
            code_i, code = len(out), 1
            out.append(0)
    out[code_i] = code
    return bytes(out)


def cobs_decode(data):
    out = bytearray()
    i = 0
    while i < len(data):
        code = data[i]
        if code == 0:
            raise ValueError("zero byte inside COBS data")
        i += 1
        if i + code - 1 > len(data):
            raise ValueError("COBS block overruns the chunk")
        out += data[i:i + code - 1]
        i += code - 1
        if code < 0xFF and i < len(data):
            out.append(0)
    return bytes(out)


def frame(type_, seq, payload):
    body = bytes([type_]) + struct.pack("<H", seq & 0xFFFF) + bytes(payload)
    body += struct.pack("<H", crc16(body))
    return cobs_encode(body) + b"\x00"


def unframe(chunk):
    body = cobs_decode(chunk)
    if len(body) < 5:
        raise CrcError("body too short")
    if crc16(body[:-2]) != struct.unpack_from("<H", body, len(body) - 2)[0]:
        raise CrcError("crc mismatch")
    return body[0], struct.unpack_from("<H", body, 1)[0], body[3:-2]


class Deframer:
    """Splits a byte stream at 0x00 delimiters; bad chunks are counted, never raised."""

    def __init__(self):
        self.buf = bytearray()
        self.skip = False
        self.crc_errors = self.cobs_errors = self.overflows = 0

    def feed(self, data):
        out = []
        for b in data:
            if b:
                if self.skip:
                    continue
                if len(self.buf) >= MAX_BODY + 16:
                    self.overflows += 1
                    self.skip = True
                    self.buf = bytearray()
                    continue
                self.buf.append(b)
                continue
            chunk, self.buf = bytes(self.buf), bytearray()
            if self.skip:
                self.skip = False
                continue
            if not chunk:
                continue
            try:
                out.append(unframe(chunk))
            except CrcError:
                self.crc_errors += 1
            except ValueError:
                self.cobs_errors += 1
        return out


def _mac(s):
    return bytes.fromhex(s.replace(":", ""))


def _ip(s):
    return bytes(int(x) for x in s.split("."))


def _fmt_mac(b):
    return ":".join("%02x" % x for x in b)


def _fmt_ip(b):
    return ".".join(str(x) for x in b)


def _pack(fmt, keys, kw, defaults=None):
    vals = []
    for k in keys:
        v = kw.get(k, (defaults or {}).get(k, 0))
        if k in MAC_KEYS:
            v = _mac(v) if v else bytes(6)
        elif k in IP_KEYS:
            v = _ip(v) if v else bytes(4)
        vals.append(v)
    return struct.pack(fmt, *vals)


def _unpack(fmt, keys, payload, t):
    vals = struct.unpack_from(fmt, payload)
    m = {"t": t}
    for k, v in zip(keys, vals):
        if k in MAC_KEYS:
            v = _fmt_mac(v)
        elif k in IP_KEYS:
            v = _fmt_ip(v)
        elif isinstance(v, bytes):
            v = v.hex()
        m[k] = v
    return m


def pack_stats(**kw):
    return _pack(STATS_FMT, STATS_KEYS, kw)


def pack_source(**kw):
    return _pack(SOURCE_FMT, SOURCE_KEYS, kw)


def pack_wifi(payload=b"", **kw):
    return _pack(WIFI_FMT, WIFI_KEYS, kw) + bytes(payload)


def pack_vpart(frame_id, idx, data):
    return struct.pack("<HB", frame_id, idx) + bytes(data)


def pack_vend(**kw):
    return _pack(VEND_FMT, VEND_KEYS, kw)


def pack_nrf(t_us, ch, flags, raw):
    return struct.pack(NRF_FMT, t_us & 0xFFFFFFFF, ch, flags, bytes(raw))


def pack_ctrl(**kw):
    kw.setdefault("lastCtrl", bytes(20))
    return _pack(CTRL_FMT, CTRL_KEYS, kw)


def pack_ack(cmd, cmd_seq, result):
    return struct.pack("<BHB", cmd, cmd_seq, result)


def pack_hello_reply(proto, caps, mac, fw):
    f = fw.encode()
    return struct.pack("<BB6sB", proto, caps, _mac(mac), len(f)) + f


def pack_log(level, text):
    return bytes([level]) + text.encode()


def parse(t, p):
    """Device message payload -> dict (keys match console/src/core/protocol/messages.ts)."""
    if t == HELLO_REPLY:
        n = p[8]
        return {"t": "hello", "proto": p[0], "caps": p[1], "mac": _fmt_mac(p[2:8]),
                "fw": p[9:9 + n].decode("ascii", "replace")}
    if t == LOG:
        return {"t": "log", "level": p[0], "text": p[1:].decode("ascii", "replace")}
    if t == STATS:
        m = _unpack(STATS_FMT, STATS_KEYS, p, "stats")
        del m["reserved"]
        return m
    if t == SOURCE:
        return _unpack(SOURCE_FMT, SOURCE_KEYS, p, "source")
    if t == WIFI_PKT:
        m = _unpack(WIFI_FMT, WIFI_KEYS, p, "wifi")
        m["payload"] = p[40:].hex()
        return m
    if t == VIDEO_PART:
        fid, idx = struct.unpack_from("<HB", p)
        return {"t": "vpart", "frameId": fid, "idx": idx, "data": p[3:].hex()}
    if t == VIDEO_END:
        return _unpack(VEND_FMT, VEND_KEYS, p, "vend")
    if t == NRF_PKT:
        t_us, ch, flags, raw = struct.unpack_from(NRF_FMT, p)
        return {"t": "nrf", "tUs": t_us, "ch": ch, "flags": flags, "raw": raw.hex()}
    if t == CTRL_STATE:
        return _unpack(CTRL_FMT, CTRL_KEYS, p, "ctrl")
    if t == CMD_ACK:
        cmd, seq, res = struct.unpack_from("<BHB", p)
        return {"t": "ack", "cmd": cmd, "cmdSeq": seq, "result": res}
    return {"t": "unknown", "type": t, "payload": bytes(p).hex()}


def monitor(port, selftest=None):
    import serial  # pyserial, tools/requirements.txt

    s = serial.Serial()
    s.port, s.baudrate, s.timeout = port, BAUD, 0.1
    s.dtr = s.rts = False            # don't hold the ESP32 in reset / bootloader
    s.open()
    d, seq, got_hello, last = Deframer(), 0, False, 0.0
    t0 = time.monotonic()
    try:
        while True:
            now = time.monotonic()
            if not got_hello and now - last > 0.5:
                s.write(frame(HELLO, seq, b""))
                seq, last = seq + 1, now
            for t, sq, pl in d.feed(s.read(4096)):
                if t == HELLO_REPLY and not got_hello:
                    got_hello = True
                    if selftest:
                        s.write(frame(SELFTEST, seq, bytes([selftest])))
                        seq += 1
                if t == VIDEO_PART:
                    continue
                print("%9.3f #%-5d %s" % (now - t0, sq, parse(t, pl)), flush=True)
    except KeyboardInterrupt:
        print("crc_errors=%d cobs_errors=%d overflows=%d" % (d.crc_errors, d.cobs_errors, d.overflows))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("monitor")
    m.add_argument("port")
    m.add_argument("--selftest", type=int, metavar="CNT")
    a = ap.parse_args()
    monitor(a.port, a.selftest)


if __name__ == "__main__":
    main()
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd tools && ../.venv/bin/python -m unittest test_console_proto -v 2>&1 | tail -3`
Expected: `OK` (11 tests). Also run the whole suite, `.venv/bin/python -m unittest discover -s tools -p "test_*.py"`, and expect it to still be OK.

- [ ] **Step 6: Commit**

```bash
git add docs/console_protocol.md tools/console_proto.py tools/test_console_proto.py
git commit -m "Add console serial protocol spec and Python reference codec

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Golden vector generator

**Files:**
- Create: `tools/gen_console_vectors.py`
- Generates: `console/test/vectors/{framing,messages,nrf,wifi,jpeg,scale}.json`, `console/test/fixtures/snap_a.jpg`, `console/test/fixtures/snap_b.jpg`, `firmware/drone_console/test/vectors.h`

**Interfaces:**
- Consumes: `tools/console_proto.py` (Task 1), `tools/nrf_decode.py` (`xn297`, `describe`, `Decoder`), `tools/dronelink.py` (`build_control`, `_scale`, `parse_status`, `parse_ack`), `tools/jpegpatch.py` (`count_mcus`, `JpegError`).
- Produces the JSON shapes consumed by the TS tests (Tasks 8–11). Keys are exactly:
  - `framing.json`: `[{type, seq, payloadHex, wireHex}]`
  - `messages.json`: `[{type, payloadHex, parsed}]` (`parsed` = `console_proto.parse` output)
  - `nrf.json`: `[{file, ch, raw, dec, text, describe}]` where `dec` is `null` or `{mode, scr, len, addr, payload, pid?, ack?}` (the `xn297()` dict), `text` = `Decoder(4).decode(raw)` (may be `null`), and `describe` = `describe(payload)` when `dec` is enhanced+scrambled with address `ccddeedd`, else `null`
  - `wifi.json`: `[{hex, sport, dport, kind, values}]`
  - `jpeg.json`: `[{file, cut, n, mx, my, w, h, mcuW, mcuH}]` (`n = -1` means `count_mcus` raised `JpegError`)
  - `scale.json`: `[[256 ints] for speed 0, 1, 2]`
- Produces the C header symbols consumed by Tasks 3–5: `FRAME_VECTORS[]`/`N_FRAME_VECTORS`, `CONTROL_VECTORS[]`/`N_CONTROL_VECTORS`, `SCALE_TABLE[3][256]`, `XN297_VECTORS[]`/`N_XN297_VECTORS` (struct layouts below).

- [ ] **Step 1: Write the generator**

Create `tools/gen_console_vectors.py`:

```python
#!/usr/bin/env python3
"""Golden vectors that keep the console firmware and app faithful to the Python
reference decoders (which are themselves checked against real captures).

    python3 tools/gen_console_vectors.py

Writes console/test/vectors/*.json, console/test/fixtures/snap_{a,b}.jpg and
firmware/drone_console/test/vectors.h. Deterministic: same captures, same output.
"""
import json
import shutil
import struct
from pathlib import Path

import console_proto as cp
import dronelink as dl
import jpegpatch
import nrf_decode

ROOT = Path(__file__).resolve().parent.parent
CAP = ROOT / "captures"
JS_OUT = ROOT / "console" / "test" / "vectors"
FIX_OUT = ROOT / "console" / "test" / "fixtures"
C_OUT = ROOT / "firmware" / "drone_console" / "test" / "vectors.h"

NRF_FILES = ["nrf_rx_20260928_023710_sticks_retry_bind", "nrf_rx_20260928_022132_controls",
             "nrf_rx_20260929_043017_runC2_circle_estop_guided", "nrf_rx_20260929_041444_runB_propsoff_guided",
             "nrf_rx_20260928_022448_drone_off_on"]
SNAP_DIR = CAP / "esp32sniff_20260928_013056" / "snapshots"
FLIGHT = CAP / "flight_20260922_040531"


def framing():
    pattern = bytes((k * 31 + 7) & 0xFF for k in range(3 + 1390))
    cases = [(cp.HELLO, 0, b""), (cp.LOG, 1, b"\x00hello"), (cp.NRF_PKT, 65535, bytes(38)),
             (cp.VIDEO_PART, 7, pattern), (cp.STATS, 300, cp.pack_stats(uptimeS=9, ch=2, rssi=-50)),
             (cp.SETPOINT, 12, bytes([128, 128, 128, 128, 0, 0, 0, 0, 0])), (cp.ESTOP, 0xFFFE, b"")]
    return [{"type": t, "seq": s, "payloadHex": p.hex(), "wireHex": cp.frame(t, s, p).hex()} for t, s, p in cases]


def messages():
    raw = bytes.fromhex("3E5F9626A5AD1A4589AECCC85229EE1F4742979C663B38940FAE9BACFCFE772F")
    pls = [
        (cp.HELLO_REPLY, cp.pack_hello_reply(1, 3, "24:0a:c4:12:34:56", "drone_console 1.0.0")),
        (cp.LOG, cp.pack_log(1, "video lost on ch=2")),
        (cp.STATS, cp.pack_stats(uptimeS=77, ch=2, lock=1, srcs=1, conf=1, framesAll=900, framesData=610,
                                 vidPkts=590, vidBytes=812345, rssi=-52, rssiMin=-60, rssiMax=-44, nrfCh=61,
                                 fdone=10, fabandon=3, seqNew=600, seqGap=4, wifiPkts=48, wifiDrop=0,
                                 nrfPkts=281, nrfValid=270, qDrop=2, videoSent=1, heap=150000, staVideo=0)),
        (cp.SOURCE, cp.pack_source(mac="78:53:d9:7a:d1:29", ch=2, flags=0b1011, idleMs=12, vid=590, fdone=10,
                                   fabandon=3, seqNew=600, seqGap=4, rssi=-52)),
        (cp.WIFI_PKT, cp.pack_wifi(tMs=123456, ch=2, rssi=-48, flags=1, ds=1, seq=2047,
                                   addr1="78:53:d9:7a:d1:29", addr2="6e:c4:2e:53:57:c2", addr3="78:53:d9:7a:d1:29",
                                   srcIp="172.16.10.2", dstIp="172.16.10.1", sport=40000, dport=8080,
                                   payload=dl.build_control(128, 128, 128, 128))),
        (cp.VIDEO_PART, cp.pack_vpart(9, 42, b"\x00\x00\x01\xa1" + bytes(20))),
        (cp.VIDEO_END, cp.pack_vend(frameId=9, src="78:53:d9:7a:d1:29", ctr=17, cnt=43, got=40, flags=1,
                                    len=55600, sum=7000000)),
        (cp.NRF_PKT, cp.pack_nrf(4000000123, 65, 3, raw)),
        (cp.CTRL_STATE, cp.pack_ctrl(sta=2, ip="172.16.10.3", gw="172.16.10.1", isFly=1, battery=37,
                                     activeFlag=2, watchdog=1, lastCtrl=dl.build_control(128, 128, 128, 128, flags=2),
                                     acks1s=22)),
        (cp.CMD_ACK, cp.pack_ack(cp.PULSE, 4242, 1)),
    ]
    return [{"type": t, "payloadHex": p.hex(), "parsed": cp.parse(t, p)} for t, p in pls]


def nrf_lines(name):
    rows = []
    for line in open(CAP / name / "packets.txt"):
        f = line.split()
        if len(f) == 4 and f[0] == "P":
            rows.append((int(f[2]), f[3]))
    return rows


def nrf():
    out = []
    dec = nrf_decode.Decoder(4)
    for name in NRF_FILES:
        rows = nrf_lines(name)
        step = max(1, len(rows) // 60)
        picked = rows[::step][:60] + [r for r in rows if r[0] == 40][:10]
        for ch, hx in picked:
            raw = bytes.fromhex(hx)
            r = nrf_decode.xn297(raw, 4)
            desc = None
            if r and r["mode"] == "enh" and r["scr"] and r["addr"] == "ccddeedd":
                desc = nrf_decode.describe(bytes.fromhex(r["payload"]))
            out.append({"file": name, "ch": ch, "raw": hx.lower(), "dec": r, "text": dec.decode(raw),
                        "describe": desc})
    return out


def wifi():
    out = []

    def add(hx, sport, dport, kind, values):
        out.append({"hex": hx, "sport": sport, "dport": dport, "kind": kind, "values": values})

    seen = set()
    for line in list(open(FLIGHT / "sent.csv"))[1:]:
        hx = line.split(",")[1].strip().replace(" ", "")
        if hx in seen:
            continue
        seen.add(hx)
        p = bytes.fromhex(hx)
        x = 0
        for b in p[2:18]:
            x ^= b
        add(hx, 40000, 8080, "control", {
            "roll": p[2], "pitch": p[3], "throttle": p[4], "yaw": p[5],
            "takeoff": p[6] & 1, "stop": p[6] >> 1 & 1, "calibrate": p[6] >> 2 & 1,
            "speed": (p[6] >> 6) - 1, "headless": p[7] & 1, "xorOk": int(x == p[18])})
        if len(seen) >= 40:
            break
    for line in list(open(FLIGHT / "status.csv"))[1:400:20]:
        hx = line.split(",")[1].strip().replace(" ", "")
        b1, b2 = dl.parse_status(bytes.fromhex(hx))
        add(hx, 50000, 8081, "status", {"battery": b1, "b2": b2, "isFly": b2 >> 4 & 1})
    for line in list(open(FLIGHT / "acks.csv"))[1:200:10]:
        xx = int(line.split(",")[1])
        hx = (dl.ACK_PREFIX + bytes([xx])).hex()
        add(hx, 8080, 40000, "ack", {"xx": dl.parse_ack(bytes.fromhex(hx))})
    add("09ac100a02", 40000, 8080, "heartbeat", {"ip": "172.16.10.2"})
    add("08ac100a02", 40000, 8080, "video-request", {"ip": "172.16.10.2"})
    add("0f", 40000, 8080, "query", {"opcode": 0x0F})
    add("aaff0301010a0a0119010100" "35", 8080, 40000, "board-id",
        {"chipMaker": 3, "chipType": 1, "transport": 1, "frameRate": 25, "deviceId": 53})
    add(b"V4.4.5".hex(), 8080, 40000, "text", {"text": "V4.4.5"})
    add(b"drone0\n".hex(), 8080, 40000, "text", {"text": "drone0\n"})
    add("ff5354331600", 8080, 40000, "camera-index", {"camera": 0})
    add("deadbeef", 1234, 5678, "unknown", {})
    return out


def jpeg():
    snaps = sorted(SNAP_DIR.glob("*_match.jpg"))[:2]
    FIX_OUT.mkdir(parents=True, exist_ok=True)
    out = []
    for name, src in zip(("snap_a.jpg", "snap_b.jpg"), snaps):
        shutil.copyfile(src, FIX_OUT / name)
        data = src.read_bytes()
        for cut in (300, 1000, 2000, 5000, 10000, 20000, 30000, len(data) // 2, len(data) - 3000, len(data)):
            try:
                n, mx, my, w, h, mw, mh = jpegpatch.count_mcus(data[:cut])
            except jpegpatch.JpegError:
                n, mx, my, w, h, mw, mh = -1, 0, 0, 0, 0, 0, 0
            out.append({"file": name, "cut": cut, "n": n, "mx": mx, "my": my, "w": w, "h": h,
                        "mcuW": mw, "mcuH": mh})
    return out


def scale():
    return [[dl._scale(v, s) for v in range(256)] for s in range(3)]


def control_cases():
    cases = []
    for s in range(3):
        cases.append((128, 128, 128, 128, s, 0, 0, (0, 0, 0)))
    for v in (0, 1, 64, 113, 127, 129, 143, 192, 254, 255):
        cases.append((v, 255 - v, v, (v * 7) & 0xFF, 1, 0, 0, (0, 0, 0)))
    for t in ((16, -16, 5), (-16, 16, -5), (1, 0, -1)):
        cases.append((200, 50, 128, 30, 2, 1, 0, t))
    for flags in (dl.TAKEOFF, dl.STOP, dl.CALIBRATE):
        cases.append((10, 240, 200, 100, 0, 1, flags, (3, -3, 0)))
    return [(c, dl.build_control(c[0], c[1], c[2], c[3], c[4], bool(c[5]), c[6], c[7])) for c in cases]


def c_bytes(b):
    return "{" + ",".join("0x%02x" % x for x in b) + "}" if b else "{0}"


def write_c(frames, controls, sc, nrf_rows):
    L = ["// GENERATED by tools/gen_console_vectors.py -- do not edit.", "#pragma once", "#include <stdint.h>", ""]
    L.append("typedef struct { uint8_t type; uint16_t seq; const uint8_t *pl; int pn; const uint8_t *wire; int wn; } frame_vec_t;")
    L.append("static const frame_vec_t FRAME_VECTORS[] = {")
    for f in frames:
        pl, wire = bytes.fromhex(f["payloadHex"]), bytes.fromhex(f["wireHex"])
        L.append("  {%d, %d, (const uint8_t[])%s, %d, (const uint8_t[])%s, %d}," % (
            f["type"], f["seq"], c_bytes(pl), len(pl), c_bytes(wire), len(wire)))
    L += ["};", "#define N_FRAME_VECTORS (int)(sizeof(FRAME_VECTORS) / sizeof(FRAME_VECTORS[0]))", ""]
    L.append("typedef struct { uint8_t roll, pitch, thr, yaw, speed, headless, flags; int8_t trim[3]; uint8_t pkt[20]; } control_vec_t;")
    L.append("static const control_vec_t CONTROL_VECTORS[] = {")
    for c, pkt in controls:
        L.append("  {%d, %d, %d, %d, %d, %d, %d, {%d, %d, %d}, %s}," % (c[:7] + c[7] + (c_bytes(pkt),)))
    L += ["};", "#define N_CONTROL_VECTORS (int)(sizeof(CONTROL_VECTORS) / sizeof(CONTROL_VECTORS[0]))", ""]
    L.append("static const uint8_t SCALE_TABLE[3][256] = {")
    for row in sc:
        L.append("  " + c_bytes(row) + ",")
    L += ["};", ""]
    L.append("typedef struct { uint8_t raw[32]; int ok; int plen; uint8_t payload[32]; } xn297_vec_t;")
    L.append("static const xn297_vec_t XN297_VECTORS[] = {")
    n = 0
    for r in nrf_rows:
        d = r["dec"]
        if d is not None and not (d["mode"] == "enh" and d["scr"]):
            continue                       # firmware only decodes enhanced + scrambled
        pl = bytes.fromhex(d["payload"]) if d else b""
        L.append("  {%s, %d, %d, %s}," % (c_bytes(bytes.fromhex(r["raw"])), 1 if d else 0, len(pl), c_bytes(pl)))
        n += 1
        if n >= 150:
            break
    L += ["};", "#define N_XN297_VECTORS (int)(sizeof(XN297_VECTORS) / sizeof(XN297_VECTORS[0]))", ""]
    C_OUT.parent.mkdir(parents=True, exist_ok=True)
    C_OUT.write_text("\n".join(L))


def dump(name, obj):
    JS_OUT.mkdir(parents=True, exist_ok=True)
    (JS_OUT / name).write_text(json.dumps(obj, indent=1) + "\n")


def main():
    fr, nr, sc = framing(), nrf(), scale()
    dump("framing.json", fr)
    dump("messages.json", messages())
    dump("nrf.json", nr)
    dump("wifi.json", wifi())
    dump("jpeg.json", jpeg())
    dump("scale.json", sc)
    write_c(fr, control_cases(), sc, nr)
    ok = sum(1 for r in nr if r["dec"])
    print("framing %d, nrf %d (%d decoded), wifi/jpeg/scale written, C header %s" % (len(fr), len(nr), ok, C_OUT))


if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Run it and check the output**

Run: `cd tools && python3 gen_console_vectors.py && python3 -c "import json;d=json.load(open('../console/test/vectors/nrf.json'));print(len(d), sum(1 for r in d if r['describe']), sum(1 for r in d if r['describe'] and r['describe'].startswith('bind')))"`
Expected: it prints a line like `framing 7, nrf ~350 (… decoded)`. The second command prints three numbers, and the last one (bind packets) is ≥ 1. If there are 0 bind packets, add more ch-40 rows from `nrf_rx_20260928_023710_sticks_retry_bind` (raise `[:10]`). Also run `head -c 300 ../firmware/drone_console/test/vectors.h` and check that it's valid-looking C.

- [ ] **Step 3: Check that jpeg.json has usable cuts**

Run: `python3 -c "import json;print([(r['cut'],r['n']) for r in json.load(open('console/test/vectors/jpeg.json'))])"` (from the repo root)
Expected: small cuts show `-1` or `0`, the full-length cut shows `3034` (74×41 MCUs), and the middle values increase with the cut.

- [ ] **Step 4: Commit**

```bash
git add tools/gen_console_vectors.py console/test/vectors console/test/fixtures firmware/drone_console/test/vectors.h
git commit -m "Add golden vector generator for console firmware and app

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
