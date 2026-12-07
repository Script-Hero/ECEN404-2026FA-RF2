# Drone console serial protocol, version 2

Link between `firmware/drone_console` (ESP32) and `console/` (app). Reference codec: `tools/console_proto.py`. Golden vectors: `tools/gen_console_vectors.py`.

**Receive-only console (revised 2026-09-30).** The device only reports what it overhears. Host → device messages configure the receiver; none of them cause a radio transmission. There is no association, no flight control, and no drone command on this link.

## Physical
3000000 baud (3 Mbaud; was 921600 before 2026-10-29, see LINK_BAUD in firmware/drone_console/src/link.h), 8N1, no flow control. The host must keep reading. When the host opens the port it sets DTR and RTS to false, so the auto-reset circuit releases EN and GPIO0.

**Version 2 (2026-11-05):** adds `SCAN`, `SELECT_SOURCE`, the `SOURCE` selected/lost flags, `STATS.lock` 4 and `HELLO_REPLY.caps` bit1, for the two-ESP32 console PCB (U3 scans, U2 locks; `docs/design/specs/2026-11-05-dual-esp32-scan-lock-design.md`).

**U3 → U2 link (PCB only):** U3's UART2 TX on IO33 → U2's UART2 RX on IO33, 1 000 000 baud, 8N1, the same framing as below. U3 sends `SCAN` and `LOG`; U2 relays both to the host unchanged (with its own seq). U3 also sends an empty `SCAN` (no payload) once a second as a heartbeat; U2 uses it for `caps` bit1 and doesn't relay it. IO32 (U2 → U3) is wired but unused.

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
| 0x01 | HELLO_REPLY | proto u8 (=1), caps u8 (bit0 nRF chip ok), mac[6] (ESP32 MAC, identity only), fwLen u8, fw ASCII |
| 0x02 | LOG | level u8 (0 info, 1 warn, 2 error), text ASCII |
| 0x03 | STATS | 60 bytes, once per second, see below |
| 0x04 | SOURCE | 25 bytes (21 before firmware 1.2) per live video source, once per second, plus immediately on the new/confirmed events. The selected source is always reported, even when lost |
| 0x05 | SCAN | 18 + n bytes (14 + n before scanner 1.1) per drone the U3 scanner hears (relayed by U2), once per second plus immediately when new, see below |
| 0x10 | WIFI_PKT | 40-byte header + UDP payload (≤ 256 bytes) |
| 0x11 | VIDEO_PART | frameId u16, idx u8, data (one `@@` packet payload, ≤ 1390 bytes) |
| 0x12 | VIDEO_END | 20 bytes, closes frameId |
| 0x20 | NRF_PKT | tUs u32, ch u8, flags u8, raw[32] |
| 0x21 | NRF_SURVEY | U2 firmware 1.3: full controller-link table and receiver mode (layout below) |
| 0x31 | CMD_ACK | cmd u8, cmdSeq u16, result u8 |

STATS (60 bytes):

| off | type | field | | off | type | field |
|---|---|---|---|---|---|---|
| 0 | u32 | uptimeS | | 28 | u16 | fdone (frames completed) |
| 4 | u8 | ch | | 30 | u16 | fabandon |
| 5 | u8 | lock (0 search, 1 video, 2 manual, 3 sta, 4 selected source lost) | | 32 | u32 | seqNew |
| 6 | u8 | srcs | | 36 | u32 | seqGap |
| 7 | u8 | conf (confirmed sources) | | 40 | u16 | wifiPkts (WIFI_PKT sent) |
| 8 | u32 | framesAll (802.11 frames heard from video sources, incl. their beacons) | | 42 | u16 | wifiDrop (over the 200/s cap) |
| 12 | u32 | framesData (from video sources) | | 44 | u16 | nrfPkts (raw nRF frames) |
| 16 | u32 | vidPkts | | 46 | u16 | nrfValid (decoded on chip) |
| 20 | u32 | vidBytes | | 48 | u16 | qDrop (queue-full drops) |
| 24 | i8 | rssi (avg, video sources) | | 50 | u16 | videoSent (VIDEO_END sent) |
| 25 | i8 | rssiMin | | 52 | u32 | heap |
| 26 | i8 | rssiMax | | 56 | u16 | retry (data frames from video sources with the 802.11 retry bit; 0 before fw 1.2) |
| 27 | u8 | nrfCh (current nRF channel) | | 58 | u16 | fcsFail (bad-FCS frames whose transmitter address is a video source; 0 before fw 1.2) |

SOURCE (21 bytes): mac[6] @0, ch u8 @6, flags u8 @7 (bit0 known label, bit1 confirmed, bit2 event new, bit3 event confirmed, bit4 selected, bit5 lost (selected and no video for 5 s)). A lost or not-yet-heard selected source is reported with counts 0, ch = the channel U2 waits on, and idleMs capped at 65535, idleMs u16 @8, vid u16 @10, fdone u16 @12, fabandon u16 @14, seqNew u16 @16, seqGap u16 @18, rssi i8 @20, tsfS u32 @21 (firmware 1.2+: the timestamp of the last beacon from this MAC, in seconds = time since its access point started; 0 if none heard. Parsers accept the 21-byte form). seqNew/seqGap count the video's 802.11 sequence numbers, including other QoS frames the source sends on the same TID (its status and ack packets), which share that counter.

WIFI_PKT header (40 bytes): tMs u32 @0, ch u8 @4, rssi i8 @5, flags u8 @6 (bit0 802.11 retry, bit3 truncated; bits 1–2 reserved 0), ds u8 @7 (802.11 ToDS/FromDS bits), seq u16 @8 (802.11 sequence number), addr1[6] @10, addr2[6] @16, addr3[6] @22, srcIp[4] @28, dstIp[4] @32, sport u16 @36, dport u16 @38, then the UDP payload. Every WIFI_PKT is a frame overheard on the air (the console is never itself a party to the traffic).

VIDEO_END (20 bytes): frameId u16 @0, src[6] @2, ctr u8 @8, cnt u8 @9, got u8 @10, flags u8 @11 (bit0 partial = only packets 0..got-1, bit2 self-test; bit1 reserved 0), len u32 @12 (sum of part lengths), sum u32 @16 (byte sum of all part data, mod 2^32). Since firmware 1.2 the next frame is collected while one is being sent, and a partial frame is only sent when nothing complete is available 120 ms after the sender went idle. The host concatenates the VIDEO_PARTs with the same frameId in idx order 0..got-1. The result is the 44-byte info block + JPEG (KNOWLEDGE §3).

NRF_PKT flags: bit0 = valid enhanced XN297 frame; bit1 = hop followed. Firmware 1.3 records `ch` **before** retuning. Bit3 marks packets received in survey or controller-lock mode; only bit2 marks a packet attributed to the lock. Keep other packets in the inspector, not in the selected controller's stick display. Older recordings lack these flags and do not identify a selected controller.

NRF_SURVEY replaces the whole previous snapshot. Header: `mode u8` (0 survey, 1 locked, 2 other nRF mode), `recentEvidence u8` (0/1, recent valid controller traffic), `selectedIndex u8` (zero-based in this snapshot only, 255 when not locked), `count u8` (0..8). Each of the `count` rows is 16 bytes: XN297 address `[4]` in display order, ordered hop cycle `[4]` rotated to start with the lowest channel, `ageMs u32` since last observation, `samples u32` attributed to that link. The eight key bytes describe a radio stream, not a physical controller or Wi-Fi MAC. A recording may start mid-lock: use the snapshot, not a past host command, to restore the table.

U2 emits a snapshot every 250 ms and on selection or table changes. Survey spends 20 ms per channel (0–125). A remote packet is any 16-byte payload with a valid inner checksum whose b0 is not `00` (bind) or `a0` (drone); b0 is the bound drone's ID (`e2`, `0d`, …). Each one is a hop edge (channel heard on → b1) and is collected per address + remote ID (b14–15) for 15 s; edges spanning four channels fix the cycle and confirm a row. After an edge of a not-yet-confirmed link, U2 follows its next hop (45 ms per step, 300 ms in all). Contradicting edges under one ID clear it, and for 15 s only four heard edges confirm it. Drone replies are ignored. `samples` counts survey packets of a confirmed link, then individually attributed remote packets while locked. `recentEvidence` covers the last 5 s and can be true with zero rows. When all slots are occupied, a new signature replaces the oldest only if it has not been heard for at least 60 s.

Lock pauses survey, including updates to other rows. U2 remembers the remote ID (b14–15) that confirmed the row and attributes every packet with that ID on an edge of the selected cycle, shared edge or not; other remotes' packets neither count nor steer it. After a hit it follows the next hop; after a 20 ms miss it waits on the cycle channel with the best hit rate per millisecond listened (halved every 10 s), so a remote that is barely heard on some channels (remote #1 on 54/61) still updates several times a second. If a second remote ID confirmed the same key, the row is ambiguous and the old rule applies: four consecutive matching edges, never a shared edge. Neither `a0` telemetry nor empty ACKs can identify the selected controller. At a selected age of 1 s the app shows loss; the selection remains pinned for reacquisition. Two physical remotes with identical keys cannot be separated.

SCAN (14 + n bytes): mac[6] @0, ch u8 @6 (the channel with the best RSSI in U3's last hop cycle), rssi i8 @7, idleMs u16 @8 (since U3 last heard it, capped at 65535), vid u16 @10 (video packets since the last report), flags u8 @12 (bit0 new, bit1 idle), ssidLen u8 @13 (0–32), then the SSID ASCII from a beacon whose BSSID is this MAC (empty if none seen), then tsfS u32 (scanner 1.1+: that beacon's timestamp in seconds, 0 if none; parsers accept its absence). When a beacon has been heard, ch is the channel the beacon itself names (DS Parameter Set), which is exact. **Idle (bit1):** the entry comes from beacons alone, i.e. a drone that is switched on but not streaming `@@` video. Only beacons whose SSID starts `WE FONE FPV` create idle entries (this is the one place the scanner uses the SSID); they expire 45 s after the last beacon. U2 relays idle reports but never auto-selects from them.

HELLO_REPLY caps: bit0 nRF chip ok, bit1 scanner present (U2 decoded a valid U3 frame within the last 3 s), bit2 controller survey and selection available. Controller discovery is an additive extension of protocol 2; U3 does not change.

CMD_ACK result: 0 ok, 1 refused (state forbids it), 2 bad arguments.

## Host → device
All host → device messages configure the receiver; none cause a radio transmission. Each is answered with CMD_ACK carrying the command's type and seq. Message ids 0x30 (was CTRL_STATE) and 0x84–0x8B are reserved (0x84 was JOIN; SELECT_SOURCE deliberately uses a new id) and unused in this receive-only version.

| id | name | payload |
|---|---|---|
| 0x80 | HELLO | (none) → HELLO_REPLY, then CMD_ACK |
| 0x81 | SET_CHANNEL | ch u8 (1..13 lock manually, 0 = automatic scan) |
| 0x82 | SNAPS | on u8 (video forwarding on/off) |
| 0x83 | CLEAR_LABELS | (none), forget the SSID/MAC "known" labels |
| 0x89 | NRF_MODE | mode u8 (0 off, 1 follow hops, 2 fixed list), then channel bytes (fixed: list, dwell 20 ms; follow: optional start list) |
| 0x8C | SELECT_SOURCE | mac[6], ch u8 (0 = unknown: wait for a SCAN report of that MAC). Pins U2 onto that drone: only its video, SOURCE and WIFI_PKTs (any address = mac) are forwarded, and U2 never switches on its own. All-zero mac clears it (the next confirmed source is auto-selected). BADARG if shorter than 7 bytes |
| 0x8D | SELECT_CONTROLLER | Exactly the 8 key bytes of a reported link, or no payload to unlock and resume survey. An unknown key is refused; the receiver never selects a row by index. Does not change Wi-Fi selection. |
| 0x8A | SELFTEST | cnt u8 (1..64): the firmware emits a synthetic video frame (ctr 200, byte k of the blob = (k*31+7) & 0xFF) for host bring-up. No radio is used |
