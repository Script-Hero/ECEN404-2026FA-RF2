# Dual-ESP32 scan + lock: design spec (2026-11-05)

Status: draft, awaiting review.

## Why

The console PCB (`hardware/console_pcb/KiCad_Capstone.kicad_pcb`) carries two ESP32-WROOM-32UE modules, U2 and U3. Today only U2 runs `firmware/drone_console`. It hops channels until it hears `@@` video, then stays on that one channel. If a second drone is streaming on another channel, the console never sees it, and if two drones share a channel their video and packets get mixed together.

The goal: **one ESP32 keeps scanning for every streaming drone in range. The other locks onto the drone the user picks in the app**, so with two drones nearby both show up and the user chooses which one the video and telemetry come from.

## Goals

- U3 scans all 2.4 GHz channels (1–13) all the time and reports every MAC that is streaming `@@` video, with its channel.
- U2 locks onto one selected drone (by MAC) and forwards only that drone's video and Wi-Fi packets, as today.
- The app's existing **source table** (under the video, `console/src/renderer/components/VideoPane.tsx`) lists every detected drone. Clicking a row switches U2 to that drone.
- The first drone detected after connecting is selected automatically. After that, only a click changes the selection.
- If the selected drone stops streaming, the app shows that it's lost. It **doesn't switch to another drone automatically**. When the same drone (same MAC) streams again, video and telemetry resume by themselves, even if it comes back on a different channel.

## Non-goals

- **nRF stays as it is.** U2's nRF24 keeps following the remote's hops exactly as today. It isn't tied to the selected drone and doesn't switch when the user clicks. (Every remote seems to use the address `CCDDEEDD`, and nothing in the nRF packets links a remote to a Wi-Fi drone. KNOWLEDGE §4.)
- Detecting drones that are powered on but not streaming (beacon only). **A drone counts as detected only when it's streaming `@@` video.** Beacons may still be used to add an SSID label to a source that's already detected.
- 5 GHz and other drone models.
- Showing two video streams at once.

## Anti-goals (failures even if the feature "works")

- **Any transmit path on either chip.** Both stay receive-only: `WIFI_MODE_NULL` + promiscuous, nRF `PRIM_RX`, and no STA, no sockets, no `esp_wifi_80211_tx`. The emulator is the only thing that transmits.
- Mixing data from two drones in the panes (video from A with status from B).
- Switching drones without the user asking (apart from the one automatic first pick).
- Breaking the single-chip setup. If U3 is absent, unflashed or silent, U2 and the app behave exactly as today.

## Hardware facts (from the PCB file)

| | U2 (lock) | U3 (scan) |
|---|---|---|
| UART0 (flash/console) | J2 pin 2 TXD0, pin 3 RXD0 → external FTDI → laptop, 3 Mbaud | J3 pin 2 TXD0, pin 3 RXD0 (flash and debug only) |
| Boot button / EN | SW1 on IO0, R1/C3 on EN | SW2 on IO0, R4/C8 on EN |
| Other | nRF24 socket J1 (SPI: CSN 22, CE 17, SCK 18, MOSI 23, MISO 19, IRQ 21) | nothing else connected |

The only link between the two chips is **two routed traces: U2 IO32 ↔ U3 IO32 and U2 IO33 ↔ U3 IO33** (shared 3.3 V and GND). Neither is a strapping pin, and there are no pull-ups and no flow control.

**Inter-chip link (decided):** UART on these two traces, one direction per trace:
- **IO33: U3 TX → U2 RX** (scan reports)
- **IO32: U2 TX → U3 RX** (optional, see below)

Both sides use `Serial2` remapped through the GPIO matrix, 8N1. UART0 stays on J2/J3.

## Behaviour

### U3: scanner (new firmware role)
- Promiscuous receive with the same parser as today (`firmware/esp32_sniffer/src/sniff.h`: `sniff_parse` + `sniff_video`). It hops channels 1→13 in a loop and never locks.
- It keeps a table of drones keyed by transmitter MAC (the `@@` packet's TA). Each entry records the channel it was last heard on, its average RSSI, its video packet count, when it was last heard, and an SSID label if a matching beacon (BSSID = that MAC) was seen.
- About once a second, plus straight away when a new MAC first shows up, it sends one report per live entry to U2.
- An entry expires on U3 after it has gone unheard for longer than a few full hop cycles.

### U2: lock (changes to `firmware/drone_console`)
- **Pinned MAC.** U2 holds a `selected` MAC (empty at boot).
  - When empty, it searches and locks as today. The first `@@` source it confirms becomes `selected`. When U3 is present, U2 can instead jump straight to the channel of the first drone U3 reports.
  - When set, U2 keeps only the selected MAC: video snapshots, `SOURCE` entries for other MACs, and `WIFI_PKT`s whose addr1/addr2/addr3 don't include the selected MAC are all dropped on the chip. This also saves serial bandwidth.
- **Lost:** if the selected MAC is unheard for `LOST_MS` (5 s today), U2 reports it as lost and stays on its channel, still filtering for that MAC. It doesn't take another drone.
- **Comes back:** if U3 reports the selected MAC on a different channel, U2 retunes there. The drone picks its channel at boot (KNOWLEDGE §1: ch 10 one day, ch 2 another), so a power-cycled drone may well come back elsewhere. Without U3, a lost U2 may step through channels slowly, looking only for the selected MAC.
- **Relays U3's reports** to the laptop as a new message (below), passing the data through unchanged.
- **Manual channel** (`SET_CHANNEL` 1..13) still works as an override, as today.

### App (`console/`)
- **The source table merges two feeds:** U3's scan reports (every drone in range) and U2's `SOURCE` (detailed stats for the locked drone). One row per MAC.
- **Row contents:** MAC (plus SSID label if known, ★ for the known drone as today), channel, RSSI, packet count, status: `live`, or `lost · 12 s` (time since last heard). The selected row is highlighted.
- **Clicking a row** sends `SELECT_SOURCE` (below). The video pane clears to "switching to <mac>…" until the first frame from the new drone arrives. The Wi-Fi pane and the Wi-Fi fields of the drone-state pane (battery, flying) reset, so nothing from the old drone carries over.
- **When the selected drone is lost:** the row shows `lost`, the video pane keeps the last frame with a "signal lost" overlay, and the battery/flying state is marked stale. When the drone resumes, the overlay goes away and everything updates as normal.
- Lost rows that aren't selected are removed after 2 minutes. The selected row is never removed automatically.
- The nRF pane is unchanged.
- **nRF fields in the drone-state pane** (flight state from `a0`; sticks, speed and buttons from `e2`) are grouped under a "remote (nRF, not linked to the selected drone)" label. They don't reset or go stale on a switch, because nRF isn't per-drone (see Non-goals). That way "no mixing" applies to the Wi-Fi data, which can be tied to a drone. *(Builder-check call, not discussed with the user.)*

## Protocol changes (`docs/console_protocol.md`)

Bump `proto` in `HELLO_REPLY`. New `caps` bit: **bit1 = scanner present** (U2 has received a valid U3 frame within the last few seconds).

New ESP32 → host message:
- **`0x05 SCAN`**: one per drone U3 can see: `mac[6]`, `ch u8`, `rssi i8`, `idleMs u16` (since U3 last heard it), `vid u16` (video packets in the last report period), `flags u8` (bit0 new), `ssidLen u8` + SSID ASCII (0–32). U2 forwards it as-is.

New host → ESP32 command:
- **`0x8C SELECT_SOURCE`**: `mac[6]`, `ch u8` (0 = unknown, use U3's latest report). It sets U2's selected MAC, retunes and acks with `CMD_ACK`. An all-zero MAC clears the selection and returns to "first drone found" search.

(0x84–0x8B stay reserved: 0x84 was the old `JOIN` transmit command, and reusing it would let an old host tool's SSID bytes be read as a MAC. *Builder-check call.*)

`STATS.lock` gains a value for "selected source lost" (or a new STATS byte that does the same job; builder's call). `SOURCE` keeps its layout.

**U3 → U2 framing:** use the same COBS + CRC framing as the laptop link (`proto.h` / `link.h`), so corrupted frames get dropped. Suggested baud rate: 1 Mbaud, since the reports are a few hundred bytes a second. The IO32 direction (U2 → U3) isn't needed for the feature. Use it only if it pays for itself, for example to ask U3 for its firmware version or to tell U3 the selected MAC so it can hop faster past that channel. Keep the scanner working with that wire unused.

## Firmware structure

- **One codebase, two PlatformIO envs** in `firmware/drone_console/platformio.ini`: `pcb_lock` (U2) and `pcb_scan` (U3), selected by a build flag. Both reuse `sniff.h` and the framing code. The scan env doesn't build the nRF, video staging or UART0 laptop link. The existing `esp32dev` devkit env keeps working on its own (no scanner).
- **Flashing with one FTDI (user's setup):** both modules are soldered, and there's only one external FTDI. Flash one chip at a time: FTDI on J3 to flash U3 (hold SW2, power-cycle), then move it to J2 to flash U2 (hold SW1). In normal use the FTDI stays on J2. U3 needs only power and the IO33 trace, not a serial connection to the laptop. Because U3 has no laptop connection, everything it reports has to reach the app through U2 (`SCAN` messages, `caps` bit1). U3 should also send a startup line with its firmware version on UART0, for checking it during bring-up.
- **Bring-up first:** U3 has never been powered or flashed. The plan's first step is a quick check that U3 boots, takes a flash through J3, and that bytes sent on IO33 reach U2 (a loopback counter test). Feature work comes after that. The external 3.3 V supply (≥1 A) now feeds two radios, so watch for brownout resets on Wi-Fi start.
- gcc host tests: extend the existing `test/` pattern for the scanner table (add, update, expire, channel change) and for U2's selected-MAC filter (accept/drop, including WIFI_PKT address matching).

## Testing plan

The project has only one real drone. The second drone is **`firmware/drone_emulator` on a breadboarded devkit + nRF24**, which already transmits real captured `@@` video and status packets as an AP with its own MAC (`ch N` sets its Wi-Fi channel).

1. **Two channels:** the real drone streaming (phone app or `tools/drone_fly.py` sending heartbeats) on its channel, and the emulator on a different one (e.g. `ch 11`). Both rows appear within one scan cycle, the first is auto-selected, clicking the other switches video within a couple of seconds, and clicking back returns.
2. **Same channel:** emulator `ch` = the drone's channel. Only the selected MAC's video shows up, with no mixed frames.
3. **Lost / resume:** turn off the emulator's video while it's selected (`demo off`), and the row shows lost with the overlay up. Turn it back on and it resumes without a click. Repeat with the emulator moved to another channel while lost, and U2 follows it.
4. **No automatic switching:** while the selected drone is lost and the other is live, the selection stays put.
5. **U3 absent** (unflashed, held in reset, or IO33 disconnected): U2 + app behave as today, and `caps` bit1 is clear.
6. **Receive-only check:** neither PCB image links any TX API (the same check as for today's firmware).

Extend `tools/pcb_rx_test.py` with these where they can be automated against the emulator.

## Left to the builder

- Scanner dwell per channel and hop order. Today U2 uses 200 ms. The drone sends 88–621 video pkt/s, so short dwells may be enough. A full cycle should stay under ~3 s so new drones show up quickly.
- U3's expiry time and report rate.
- Exact `SCAN` field widths and the `STATS` change, provided `docs/console_protocol.md` and the TS decoder + golden vectors stay in sync.
- Row styling details within the existing theme.
- Whether U2 keeps its own hop-search fallback when U3 is present.
