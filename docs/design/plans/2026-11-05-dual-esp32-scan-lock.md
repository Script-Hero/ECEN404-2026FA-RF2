# Dual-ESP32 Scan + Lock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** U3 scans channels 1–13 for every drone streaming `@@` video and reports them to U2 over the IO33 trace. U2 locks onto the one drone the user picks in the app's source table, and only that drone's Wi-Fi data reaches the app.

**Architecture:** Two new pure-C headers carry the logic and are host-tested with gcc: `scan.h` (U3's drone table) and `select.h` (U2's selected-MAC state machine). U3 runs a new small firmware entry point (`main_scan.cpp`, env `pcb_scan`) that frames `SCAN` messages with the existing `proto.h` COBS/CRC framing over `Serial2` at 1 Mbaud. U2 (`drone_console`, env `pcb_lock`) reads those frames, relays them to the laptop unchanged, feeds them to `select.h`, and filters video and `WIFI_PKT` by the selected MAC. The app merges `SCAN` and `SOURCE` into one source table and sends `SELECT_SOURCE` on a click.

**Tech Stack:** PlatformIO + Arduino-ESP32 (esp32dev), gcc host tests, Python 3 stdlib (`tools/console_proto.py`, `tools/pcb_rx_test.py`), Electron + React + TS + zustand + vitest (`console/`).

**Spec:** `docs/design/specs/2026-11-05-dual-esp32-scan-lock-design.md`

## Global Constraints

- **Receive only on both chips:** `WIFI_MODE_NULL` + promiscuous, nRF `PRIM_RX`. No STA, no sockets, no `esp_wifi_80211_tx`. The `pcb_scan` image builds no nRF code at all.
- **Inter-chip link:** IO33 = U3 TX → U2 RX. IO32 = U2 TX → U3 RX, left unused in this plan. `Serial2`, 8N1, **1 000 000 baud**, frames built with `proto_frame()` / parsed with `proto_feed()` from `firmware/drone_console/src/proto.h`.
- **New ids:** `SCAN = 0x05` (device → host), `SELECT_SOURCE = 0x8C` (host → device). 0x84–0x8B stay reserved.
- **`HELLO_REPLY.proto` = 2.** `caps` bit1 = a valid U3 frame arrived within the last 3 s.
- **`LOST_MS` stays 5000** (U2 marks the selected drone lost after 5 s without its video).
- **App timings:** a non-selected row turns `lost` after 3 s with no `SCAN` and is removed after 120 s. The selected row is never removed automatically.
- **If U3 is absent, behaviour must match today's** (devkit `esp32dev` env unchanged, `caps` bit1 clear).
- **Wire layouts:** keep `docs/console_protocol.md`, `tools/console_proto.py`, `console/src/core/protocol/messages.ts` and the golden vectors (`tools/gen_console_vectors.py` → `console/test/vectors/`, `firmware/drone_console/test/vectors.h`) in sync in the same commit.
- Don't modify `captures/`. Mark new facts in `docs/KNOWLEDGE.md` as **[verified]** / **[from code]**.

## Wire formats (decided here, used by Tasks 2–7)

- **`SCAN` payload** (12 + n bytes): `mac[6]` @0, `ch u8` @6, `rssi i8` @7, `idleMs u16` @8 (capped at 65535), `vid u16` @10 (video packets since the last report), `flags u8` @12 (bit0 new), `ssidLen u8` @13 (0–32), then `ssid` ASCII. Python struct: `"<6sBbHHBB"` + ssid. Parsed: `{t:"scan", mac, ch, rssi, idleMs, vid, flags, ssid}`.
- **`SELECT_SOURCE` payload** (7 bytes): `mac[6]`, `ch u8` (0 = unknown). All-zero MAC = clear the selection. Acks: `OK`, or `BADARG` if fewer than 7 bytes.
- **`SOURCE.flags`** gains bit4 = selected and bit5 = lost. U2 always emits a `SOURCE` for the selected MAC once a second, even when it's lost or absent from its source table. In that case the counts are 0, `ch` = the selected channel and `idleMs` is capped at 65535.
- **`STATS.lock`** gains **4 = selected source lost**.

## Review Focus

1. **Two drones on the same channel:** only the selected MAC's frames are assembled. Pinned by `test_select.c: wifi_filter_by_any_address` + `video_other_mac_rejected`, and `session.test.ts: "drops video ends from a non-selected src"`.
2. **A drone reappears on a different channel after a power-cycle:** U2 retunes only while lost, and only when U3 reports that MAC. Pinned by `test_select.c: scan_retunes_only_when_lost`.
3. **Adjacent-channel leakage:** U3 hears a ch-6 drone weakly on ch 4–8. It must report the channel with the best RSSI in the last hop cycle, not the last channel heard. Pinned by `test_scan.c: channel_is_best_rssi_of_cycle`.
4. **Garbage or partial bytes on IO33** (U3 rebooting, floating line when U3 is unflashed): U2 must drop them without crashing and must not set `caps` bit1. Pinned by `test_proto.c: garbage_then_valid_frame` (Task 2). `caps` bit1 needs a frame that passed the CRC.
5. **App reconnects while a drone is selected:** U2 keeps its selection, and the first `SOURCE` with bit4 restores the highlighted row and the selected MAC in the app, without a click. Pinned by `session.test.ts: "learns the selection from SOURCE bit4"`.

---

### Task 1: IO33 link bring-up (hardware, needs the user)

**Files:**
- Create: `firmware/pcb_link_test/platformio.ini` (envs `u3_tx`, `u2_rx`, both `board = esp32dev`, `framework = arduino`, `build_flags = -Wall -I../drone_console/src`)
- Create: `firmware/pcb_link_test/src/main.cpp` (`#ifdef ROLE_U3_TX` / `ROLE_U2_RX`)

- [ ] **Step 1: Implement both roles in `main.cpp`**
  - `u3_tx`: `Serial.begin(115200)` and print `pcb_link_test u3_tx`. Start Wi-Fi promiscuous on ch 6 (to load the 3.3 V rail the way the scanner will). `Serial2.begin(1000000, SERIAL_8N1, /*rx=*/32, /*tx=*/33)`. Every 1 ms, send `proto_frame(0x7F, seq++, payload = u32 counter + 60 bytes of (counter*7+i)&0xFF)`.
  - `u2_rx`: `Serial.begin(115200)`. `Serial2.setRxBufferSize(8192)` then `Serial2.begin(1000000, SERIAL_8N1, /*rx=*/33, /*tx=*/32)`. Feed bytes to `proto_feed()`. Once a second, print `rx frames=N gaps=G crc=C cobs=K bad_payload=B rate=R/s`, where a gap is a counter jump and `bad_payload` is a content mismatch.
- [ ] **Step 2: Build both envs**
  Run: `cd firmware/pcb_link_test && pio run -e u3_tx && pio run -e u2_rx`
  Expected: both `SUCCESS`.
- [ ] **Step 3: User flashes U3.** FTDI on J3, hold SW2, power-cycle, then `pio run -e u3_tx -t upload --upload-port <FTDI>`. `pio device monitor -b 115200` prints `pcb_link_test u3_tx`.
- [ ] **Step 4: User flashes U2.** FTDI moved to J2, hold SW1, power-cycle, `pio run -e u2_rx -t upload`. Power-cycle without SW1 and monitor at 115200.
  Expected over 60 s: `rate≈1000/s`, `gaps=0 crc=0 cobs=0 bad_payload=0`, and no `Brownout detector was triggered` on either chip. If there are brownouts, stop and report: the supply needs fixing first.
- [ ] **Step 5: Record and commit.** Save the monitor output as `captures/pcb_link_test_<YYYYMMDD_HHMMSS>.txt`. Add a **[verified]** line to KNOWLEDGE §5 item 9 (U3 boots, IO33 at 1 Mbaud, error counts).
```bash
git add firmware/pcb_link_test captures/pcb_link_test_*.txt docs/KNOWLEDGE.md
git commit -m "pcb_link_test: verify U3 -> U2 UART on IO33 at 1 Mbaud"
```

### Task 2: Protocol additions (all four codecs + vectors + docs)

**Files:**
- Modify: `firmware/drone_console/src/proto.h` (enum), `tools/console_proto.py`, `tools/gen_console_vectors.py`, `console/src/core/protocol/messages.ts`, `docs/console_protocol.md`
- Regenerate: `console/test/vectors/*.json`, `firmware/drone_console/test/vectors.h`
- Test: `tools/test_console_proto.py`, `console/test/protocol.test.ts`, `firmware/drone_console/test/test_proto.c`

**Interfaces:**
- Produces: C `PROTO_SCAN = 0x05`, `PROTO_SELECT_SOURCE = 0x8C`. Python `cp.SCAN`, `cp.SELECT_SOURCE`, `cp.pack_scan(mac, ch, rssi, idleMs, vid, flags, ssid="") -> bytes`, `cp.pack_select(mac, ch) -> bytes`, `parse(SCAN, p) -> {"t":"scan", ...}`. TS `MSG.SCAN`, `MSG.SELECT_SOURCE`, `type Scan = { t:"scan"; mac:string; ch:number; rssi:number; idleMs:number; vid:number; flags:number; ssid:string }` in the `Message` union, `encodeSelect(mac: string, ch: number): Uint8Array`.

- [ ] **Step 1: Write failing tests**
  - `test_console_proto.py`: `test_scan_round_trip`: `parse(SCAN, pack_scan(mac="02:aa:bb:cc:dd:ee", ch=11, rssi=-61, idleMs=70000, vid=310, flags=1, ssid="WE FONE FPV-emu"))` equals `{"t":"scan","mac":"02:aa:bb:cc:dd:ee","ch":11,"rssi":-61,"idleMs":65535,"vid":310,"flags":1,"ssid":"WE FONE FPV-emu"}` (pack caps idleMs). `test_select_payload`: `pack_select("78:53:d9:7a:d1:29", 2).hex() == "7853d97ad12902"`.
  - `test_proto.c`: `garbage_then_valid_frame`: feed 500 bytes of `0xA5`, then `0x00`, then a framed `PROTO_SCAN`. Assert exactly one message, of type `0x05`, and `cobs_errors + crc_errors >= 1`.
  - `protocol.test.ts`: the existing golden-vector loop covers the new entries once Step 3 adds them. Add `it("encodes SELECT_SOURCE")`: `hex(encodeSelect("78:53:d9:7a:d1:29", 2)) === "7853d97ad12902"`.
- [ ] **Step 2: Run them and confirm they fail**
  Run: `.venv/bin/python -m unittest tools.test_console_proto -v; firmware/drone_console/test/run.sh; (cd console && npx vitest run test/protocol.test.ts)`
  Expected: the new Python and TS tests fail with undefined names/attributes. `test_proto.c` fails to compile because `PROTO_SCAN` is undeclared.
- [ ] **Step 3: Implement.** Add the ids to all three codecs. Add one `SCAN` entry and one `SOURCE` entry with `flags=0b110010` (selected + lost) to `messages()` in `gen_console_vectors.py`, then run `python3 tools/gen_console_vectors.py`. Document in `console_protocol.md`: `SCAN`, `SELECT_SOURCE`, the `SOURCE` bits 4/5, `lock` 4, `caps` bit1, proto 2, and the U3→U2 link (IO33, 1 Mbaud, same framing).
- [ ] **Step 4: Run all three suites**
  Run: same as Step 2, then `(cd console && npx tsc --noEmit)`.
  Expected: everything passes, and tsc is clean.
- [ ] **Step 5: Commit**
```bash
git add firmware/drone_console/src/proto.h firmware/drone_console/test tools/console_proto.py tools/test_console_proto.py tools/gen_console_vectors.py console/src/core/protocol/messages.ts console/test docs/console_protocol.md
git commit -m "Console protocol 2: SCAN (0x05), SELECT_SOURCE (0x8C), SOURCE selected/lost bits"
```

### Task 3: `scan.h`, U3's drone table (pure C)

**Files:**
- Create: `firmware/drone_console/src/scan.h`
- Test: `firmware/drone_console/test/test_scan.c`

**Interfaces:**
- Consumes: `PROTO_SCAN` layout (Task 2).
- Produces:
```c
#define SCAN_MAX 8
#define SCAN_EXPIRE_MS 8000
typedef struct { int used, is_new; uint8_t mac[6]; int ch, rssi; uint32_t last_ms; uint16_t vid;
                 int cyc_ch, cyc_rssi; char ssid[33]; } scan_ent_t;
void scan_init(scan_ent_t *t);
scan_ent_t *scan_video(scan_ent_t *t, const uint8_t mac[6], int ch, int rssi, uint32_t now); // add/update; full table -> evict least recently heard
void scan_beacon(scan_ent_t *t, const uint8_t bssid[6], const char *ssid, int n); // label only existing entries
void scan_cycle_end(scan_ent_t *t);       // commit cyc_ch/cyc_rssi -> ch/rssi for entries heard this cycle
void scan_expire(scan_ent_t *t, uint32_t now);  // free entries idle > SCAN_EXPIRE_MS
int  scan_pack(scan_ent_t *e, uint32_t now, uint8_t *out); // SCAN payload; clears is_new and vid; returns length
```

- [ ] **Step 1: Write `test_scan.c`** with these cases (style of `test_sniff.c`, plain `assert`):
  - `new_entry_reports_first_channel`: after `scan_video(mac A, ch 3, -50, t=0)`, `scan_pack` gives `ch=3`, `flags=1`, `vid=1`. A second pack gives `flags=0`, `vid=0`.
  - `channel_is_best_rssi_of_cycle`: A is heard on ch 4 at −80, on ch 6 at −45 and on ch 8 at −78. After `scan_cycle_end`, `ch=6`, `rssi=-45`. In the next cycle A is heard only on ch 9 at −40, and after `scan_cycle_end`, `ch=9`.
  - `entry_not_heard_in_cycle_keeps_channel`: `scan_cycle_end` with no hits leaves `ch` unchanged.
  - `expires_after_8s`: heard at t=0, still present at `scan_expire(7999)`, gone at `scan_expire(8001)`.
  - `beacon_labels_only_known`: a beacon from unknown B creates nothing. A beacon from A with `"WE FONE FPV-7ad129"` makes the pack carry `ssidLen=18` and that text.
  - `full_table_evicts_oldest`: nine MACs at t=0..8, so the t=0 one is gone and the others remain.
  - `idle_ms_capped`: `scan_pack` at `now = last_ms + 70000` writes `idleMs = 65535`.
- [ ] **Step 2: Run it and confirm it fails**
  Run: `firmware/drone_console/test/run.sh`
  Expected: `test_scan.c` fails to compile because `scan.h` doesn't exist.
- [ ] **Step 3: Implement `scan.h`** to the signatures above (no ESP-IDF, `memcpy` for the little-endian fields, as in `proto.h`).
- [ ] **Step 4: Run it**
  Run: `firmware/drone_console/test/run.sh`
  Expected: `all firmware host tests passed`.
- [ ] **Step 5: Commit**
```bash
git add firmware/drone_console/src/scan.h firmware/drone_console/test/test_scan.c
git commit -m "scan.h: scanner drone table (best-RSSI channel per hop cycle, expiry, SCAN packing)"
```

### Task 4: `select.h`, U2's selected-MAC state machine (pure C)

**Files:**
- Create: `firmware/drone_console/src/select.h`
- Test: `firmware/drone_console/test/test_select.c`

**Interfaces:**
- Produces:
```c
#define SEL_LOST_MS 5000
typedef struct { int has, lost; uint8_t mac[6]; int ch; uint32_t last_ms; } sel_t;
void sel_init(sel_t *s);
void sel_set(sel_t *s, const uint8_t mac[6], int ch, uint32_t now); // all-zero mac -> clear (has=0); else has=1, lost=0, last_ms=now
int  sel_video(sel_t *s, const uint8_t ta[6], int confirmed, int cur_ch, uint32_t now);
     // 1 = this '@@' packet's source is the selection (keep it). With has==0 and confirmed,
     // auto-selects ta. With a match: last_ms=now, ch=cur_ch, lost=0.
int  sel_wifi_ok(const sel_t *s, const uint8_t *a1, const uint8_t *a2, const uint8_t *a3); // has==0 -> 1; else 1 if any address equals mac (null pointers skipped)
int  sel_tick(sel_t *s, uint32_t now);  // sets lost after SEL_LOST_MS without video; returns 1 on the transition
int  sel_scan(sel_t *s, const uint8_t mac[6], int ch, int cur_ch, int manual, uint32_t now);
     // returns the channel to tune to, or 0. has==0 && !manual -> auto-select mac, return ch.
     // match && lost && !manual && ch != cur_ch -> return ch. Otherwise 0.
```

- [ ] **Step 1: Write `test_select.c`:**
  - `auto_selects_first_confirmed`: an unconfirmed A gives 0 and `has=0`. A confirmed A gives 1, `has=1` and `mac=A`. A confirmed B afterwards gives 0, and the selection stays A.
  - `video_other_mac_rejected`: with A selected, `sel_video(B, …)` is 0 and A's `last_ms` doesn't change.
  - `wifi_filter_by_any_address`: with A selected, a frame with a1=A passes, a3=A passes, and (phone, B, B) is dropped. With nothing selected, everything passes.
  - `lost_after_5s_and_resumes`: A heard at t=0. `sel_tick(5000)` gives 0, `sel_tick(5001)` gives 1 and `lost=1`, and a second tick gives 0. `sel_video(A, t=9000)` clears `lost`.
  - `no_auto_switch_while_lost`: A is lost, and confirmed video from B gives 0 with `mac` still A. `sel_scan(B, ch 11)` gives 0.
  - `scan_retunes_only_when_lost`: A selected, live on ch 2, and `sel_scan(A, ch 9, cur 2)` gives 0. Once lost, it gives 9. With `manual=1` it gives 0.
  - `scan_auto_selects_when_empty`: `has=0`, `sel_scan(A, ch 7, cur 1, manual 0)` gives 7 and `mac=A`.
  - `clear_with_zero_mac`: `sel_set(zero)` gives `has=0`, and the next confirmed source is auto-selected.
- [ ] **Step 2: Run it and confirm it fails**
  Run: `firmware/drone_console/test/run.sh`
  Expected: compile failure, `select.h` is missing.
- [ ] **Step 3: Implement `select.h`** to the contract above.
- [ ] **Step 4: Run it**
  Run: `firmware/drone_console/test/run.sh`
  Expected: `all firmware host tests passed`.
- [ ] **Step 5: Commit**
```bash
git add firmware/drone_console/src/select.h firmware/drone_console/test/test_select.c
git commit -m "select.h: pinned-MAC selection (auto-first, lost after 5 s, retune on scan report only when lost)"
```

### Task 5: U3 scanner firmware (`pcb_scan`)

**Files:**
- Create: `firmware/drone_console/src/main_scan.cpp`
- Modify: `firmware/drone_console/platformio.ini`. Add `[env:pcb_scan]` (`build_flags = -Wall -DROLE_SCAN`, `build_src_filter = -<*> +<main_scan.cpp>`) and `[env:pcb_lock]` (`build_flags = -Wall -DSCAN_UPLINK`). The default `esp32dev` env stays as it is, and the other envs exclude `main_scan.cpp` with `build_src_filter = +<*> -<main_scan.cpp>`.

**Interfaces:**
- Consumes: `scan.h` (Task 3), `sniff_parse` / `sniff_video` from `sniff.h`, `proto_frame`, `PROTO_SCAN`, and `PROTO_LOG` for a once-at-boot hello.
- Produces: `SCAN` frames on IO33 at 1 Mbaud: one per live entry each second, plus one straight away when an entry is new. One `PROTO_LOG` "scan up: drone_console-scan 1.0.0" at boot. U2 relays it, so the app log shows that U3 is alive.

- [ ] **Step 1: Implement `main_scan.cpp`**
  - Wi-Fi bring-up copied from `wifi::begin` (`WIFI_MODE_NULL`, MGMT|DATA filter, promiscuous).
  - Hop 1→13 with **120 ms dwell** (a 1.56 s cycle). Call `scan_cycle_end` after ch 13.
  - The rx callback, inside a `portMUX` critical section: a data frame whose UDP payload passes `sniff_video` calls `scan_video(ta, cur_ch, rssi, now)`. A beacon calls `scan_beacon(bssid, ssid)`.
  - `loop()` packs and writes outside the critical section. Copy the table under the mux first.
  - `Serial.begin(115200)` and print `drone_console-scan 1.0.0` plus one line per second with the table size. This is for debugging over J3 only.
- [ ] **Step 2: Build and run host tests**
  Run: `cd firmware/drone_console && pio run -e pcb_scan && pio run -e esp32dev && test/run.sh`
  Expected: both builds `SUCCESS`, `all firmware host tests passed`.
- [ ] **Step 3: Check receive-only.** The scan image must not link any transmit or nRF symbols:
  Run: `xtensa-esp32-elf-nm .pio/build/pcb_scan/firmware.elf | grep -E 'esp_wifi_80211_tx|esp_wifi_connect|lwip_socket|nrf' ; echo exit=$?` (the `nm` from `~/.platformio/packages/toolchain-xtensa-esp32/bin/`)
  Expected: no matches, `exit=1`.
- [ ] **Step 4: Commit**
```bash
git add firmware/drone_console/src/main_scan.cpp firmware/drone_console/platformio.ini
git commit -m "drone_console: pcb_scan role for U3 (hop 1-13, SCAN reports to U2 on IO33)"
```

### Task 6: U2 lock firmware (`pcb_lock`): uplink, selection, filtering

**Files:**
- Modify: `firmware/drone_console/src/wifi.cpp`, `wifi.h`, `main.cpp`

**Interfaces:**
- Consumes: `select.h` (Task 4), `PROTO_SCAN` / `PROTO_SELECT_SOURCE` (Task 2).
- Produces (in `wifi.h`): `void wifi::select(const uint8_t mac[6], int ch)` and `void wifi::on_scan(const uint8_t mac[6], int ch)`. Both are loop context and take the mux.

- [ ] **Step 1: `wifi.cpp` changes.** One `static sel_t sel`, guarded by the existing `mux`.
  - In `rx_cb`, decide video with `sel_video(&sel, p.ta, s->confirmed, cur_ch, now)`. `snap_ok` additionally requires that result, and `seen_video` / `last_vid_ms` update only for the selected MAC (when nothing is selected, keep today's behaviour).
  - Forward a `WIFI_PKT` only if `sel_wifi_ok(&sel, p.ra, p.ta, p.a3)`.
  - In `wifi::loop`, call `sel_tick`. When it returns 1, log `"selected source lost"`. While `sel.lost`, don't run the "video lost, rescanning" hop. Stay on `sel.ch`, unless `scan_alive()` is false for 10 s, in which case hop with today's 200 ms step and let `sel_video` catch the MAC.
  - `STATS.lock = 4` while `sel.has && sel.lost` (manual still reports 2).
  - In `wifi::second`, set `SOURCE.flags` bit4 for the selected MAC and bit5 if lost. If the selected MAC isn't in `srcs` or is past `SRC_REPORT_MS`, emit a synthetic `SOURCE` for it (counts 0, `ch = sel.ch`, `idleMs = min(65535, now - sel.last_ms)`).
  - `wifi::select` calls `sel_set` and, unless manual, tunes to `ch` (with `ch == 0`, wait for `on_scan`). `wifi::on_scan` calls `sel_scan` and tunes to the result if it isn't 0.
- [ ] **Step 2: `main.cpp` changes** (`#ifdef SCAN_UPLINK`):
  - `Serial2.setRxBufferSize(4096); Serial2.begin(1000000, SERIAL_8N1, 33, 32);` in `setup()`, with a second `proto_deframer_t`.
  - In `loop()`, drain `Serial2`. For each frame, update `last_scan_ms`. Relay `PROTO_SCAN` (via `hlink.send(PROTO_SCAN, m.pl, m.pn)`) and call `wifi::on_scan(m.pl, m.pl[6])`. Relay `PROTO_LOG` unchanged.
  - Define `bool scan_alive()` in `main.cpp` (`millis() - last_scan_ms < 3000`; always `false` without `SCAN_UPLINK`) and declare it in `wifi.h`. `wifi.cpp` and `send_hello()` (`caps` bit1) both use it.
  - Handle `PROTO_SELECT_SOURCE`: if `pn < 7`, ack `BADARG`. Otherwise `wifi::select(pl, pl[6])` and ack `OK`. This is active in every env, including `esp32dev`.
  - Set `p[0] = 2` (proto) and `FW_VERSION "drone_console 1.1.0 (rx-only)"`.
- [ ] **Step 3: Build all envs and run host tests**
  Run: `cd firmware/drone_console && pio run -e esp32dev && pio run -e pcb_lock && pio run -e pcb_scan && test/run.sh`
  Expected: three `SUCCESS`, `all firmware host tests passed`.
- [ ] **Step 4: Repeat the receive-only `nm` check from Task 5 Step 3 on `pcb_lock`** (here only the TX/socket pattern, since nRF is expected).
  Expected: no `esp_wifi_80211_tx|esp_wifi_connect|lwip_socket`.
- [ ] **Step 5: Commit**
```bash
git add firmware/drone_console/src firmware/drone_console/platformio.ini
git commit -m "drone_console 1.1: pinned-MAC selection, SELECT_SOURCE, relay U3 SCAN reports (pcb_lock)"
```

### Task 7: App session: merged source rows, selection and lost state

**Files:**
- Modify: `console/src/core/session/session.ts`
- Test: `console/test/session.test.ts`

**Interfaces:**
- Consumes: the `Scan` type and `SOURCE` flag bits (Task 2).
- Produces:
```ts
export interface SourceRow { mac: string; ssid: string; ch: number; rssi: number; vid: number;
  known: boolean; selected: boolean; status: "live" | "lost"; lostSinceMs: number | null; }
Session.rows(): SourceRow[]          // selected first, then by mac
Session.selectedMac: string | null   // from the newest SOURCE with bit4
Session.scanner: boolean             // hello caps bit1
Session.switchingTo: string | null   // set by Session.expectSwitch(mac), cleared by the first VIDEO_END from that mac
Session.expectSwitch(mac: string): void
```

- [ ] **Step 1: Write failing tests** in `session.test.ts` (build frames with `frame()`, as the existing tests do. Use a fake clock via `vi.useFakeTimers()`, since `now()` uses `Date.now()`):
  - `"merges SCAN and SOURCE rows by mac"`: SCAN A (ch 2) + SCAN B (ch 11) + SOURCE A (bit4) gives 2 rows, A first with `selected`, B `live`.
  - `"learns the selection from SOURCE bit4"`: a fresh session fed only SOURCE A bit4 gives `selectedMac === "A"`.
  - `"marks a non-selected row lost after 3 s and drops it after 120 s"`.
  - `"selected row is lost from bit5 and never removed"`: SOURCE A bit4|bit5, 200 s later, the row is still present and `lost`.
  - `"clears Wi-Fi state when the selection changes"`: a status packet sets battery, then SOURCE B bit4 arrives. `drone.battery === null`, `drone.isFly === null`, the `wifi` ring is empty and `video === null`. nRF fields (`sticks`) stay as they were.
  - `"drops video ends from a non-selected src"`: with A selected, a VIDEO_END with `src` B doesn't change `video`.
  - `"switchingTo clears on first frame from that mac"`.
- [ ] **Step 2: Run them and confirm they fail**
  Run: `cd console && npx vitest run test/session.test.ts`
  Expected: the new tests fail (`rows is not a function`, etc.).
- [ ] **Step 3: Implement in `session.ts`.** Keep a `scans` map of `{msg, atMs}`. `rows()` computes status from the constants in Global Constraints. A change of `selectedMac` resets `drone.isFly`, `drone.battery`, the `wifi` ring and `video`. `reset()` clears the new fields.
- [ ] **Step 4: Run the full app suite**
  Run: `cd console && npx vitest run && npx tsc --noEmit`
  Expected: all pass, and tsc is clean.
- [ ] **Step 5: Commit**
```bash
git add console/src/core/session/session.ts console/test/session.test.ts
git commit -m "Console session: merged SCAN/SOURCE rows, selected/lost state, per-drone Wi-Fi reset"
```

### Task 8: App UI: clickable source table, lost overlay, nRF label

**Files:**
- Modify: `console/src/renderer/store.ts`, `console/src/renderer/components/VideoPane.tsx`, `console/src/renderer/components/DroneStatePane.tsx`, `console/src/renderer/theme.css`

**Interfaces:**
- Consumes: `Session.rows()`, `selectedMac`, `switchingTo`, `expectSwitch` (Task 7), and `encodeSelect` (Task 2).
- Produces: store `rows: SourceRow[]`, `selectedMac`, `switchingTo`, `selectSource(mac: string, ch: number): void` (sends `SELECT_SOURCE` via `sendConfig` and calls `session.expectSwitch`).

- [ ] **Step 1: Store.** Replace `sources` with `rows`, `selectedMac` and `switchingTo` in the snapshot copy. Add `selectSource`.
- [ ] **Step 2: Source table** (`VideoPane.tsx`):
  - Columns: source (MAC, with SSID beneath in muted text when known, ★ when `known`), ch, rssi, pkts, status (`live` / `lost · Ns`, where N comes from `lostSinceMs`).
  - The selected row gets class `sel` (highlighted with the existing theme tokens). Clicking a non-selected row calls `selectSource(mac, ch)`, and rows show `cursor: pointer`.
  - Video box: if `switchingTo`, show `switching to <mac>…` in place of the image. Else, if the selected row is `lost`, keep the last image and overlay `signal lost`.
- [ ] **Step 3: Drone-state pane.** Group flight state, sticks, speed and buttons under the label `remote (nRF, not linked to the selected drone)`. When the selected row is lost, show battery/flying with the existing `muted` class and the suffix `(stale)`.
- [ ] **Step 4: Check it in the running app.** Replay a recording if no hardware is attached. With the PCB + emulator (Task 9 setup), clicking a row sends the command, and the status bar/log shows the ack.
  Run: `cd console && npx vitest run && npx tsc --noEmit && npm start`
  Expected: tests and tsc pass. In the app, the table shows the new columns, the selected row is highlighted, and the overlays appear (screenshot into `captures/console_scan_ui_<date>.png`).
- [ ] **Step 5: Commit**
```bash
git add console/src/renderer
git commit -m "Console app: click a source row to lock onto that drone; lost/switching overlays"
```

### Task 9: Bench tests against the emulator + field-test logger + docs

**Files:**
- Modify: `tools/pcb_rx_test.py` (new `t_scan_*` / `t_select_*` tests appended to `Suite.TESTS`)
- Create: `tools/two_drone_log.py` (self-contained logger for the offline field test)
- Modify: `docs/KNOWLEDGE.md` (§5 item 9 + the open questions), `CLAUDE.md` (Current state), `docs/console_trip.md` (U3 flashing + the two-drone procedure)

**Interfaces:**
- Consumes: `cp.SCAN`, `cp.pack_select` (Task 2). The emulator commands `ch N`, `demo on|off`, `video on|off` (`firmware/drone_emulator/src/main.cpp`).

- [ ] **Step 1: Add tests** (each skips with a message when `caps & 2 == 0`):
  - `t_scan_present`: emulator on ch 11, so within 4 s a SCAN with `mac == emu_mac`, `ch == 11` and `flags` bit0 arrives on first sight.
  - `t_scan_channel_follow`: emulator `ch 3`, so SCAN `ch == 3` within 6 s.
  - `t_select_lost_resume`: lock on the emulator, then `video off` (keeping status on). Within 7 s `STATS.lock == 4` and the emu SOURCE has bit5. `video on` brings back `lock == 1` and video frames within 6 s, without any command.
  - `t_select_follow_channel`: lost on ch 6, emulator `ch 9` + video on, so `STATS.ch == 9` and video resumes within 8 s.
  - `t_select_other_mac`: `SELECT_SOURCE 02:00:00:00:00:99 ch 6`, so for 6 s there are no VIDEO_END frames and no WIFI_PKT with the emu MAC, and `lock == 4` after 5 s. Then select `emu_mac` again and video returns.
  - `t_select_clear`: an all-zero `SELECT_SOURCE` makes the emulator auto-selected again (SOURCE bit4) within 6 s.
  - `t_scanner_absent` (run with `--no-scanner`, after the user holds U3 in reset with SW2+EN or unplugs IO33): `caps & 2 == 0`, and `t_wifi_lock` still passes.
- [ ] **Step 2: Run on the bench** (PCB with `pcb_lock` on U2 and `pcb_scan` on U3, FTDI on J2, devkit running `drone_emulator`):
  Run: `.venv/bin/python tools/pcb_rx_test.py --only scan,select`
  Expected: all new tests pass, with results in `captures/pcb_rx_test_<time>/`. Then run the full suite, and the 15 existing Wi-Fi/link tests still pass.
- [ ] **Step 3: `two_drone_log.py`.** Stdlib + pyserial only, so it works offline in the field (the laptop is on the drone's Wi-Fi, with no internet). It opens the PCB port at 3 Mbaud and logs every SCAN/SOURCE/STATS/LOG as JSON lines plus a VIDEO_END count per src, into `captures/two_drone_<time>/`. Keys `s` / `<n>` send `SELECT_SOURCE` for row n of the current scan list. On exit it prints a summary: MACs seen, channel, the time-to-switch per selection, and lost/resume events.
- [ ] **Step 4: Docs.** `console_trip.md`: flash order (U3 via J3/SW2, then U2 via J2/SW1) and the field procedure (real drone with `drone_fly.py` heartbeats + emulator on another channel, then the same channel; the spec's tests 1–4). KNOWLEDGE: the bench results **[verified]**, with field results left as an open question until they're run. CLAUDE.md: one Current-state bullet.
- [ ] **Step 5: Commit**
```bash
git add tools/pcb_rx_test.py tools/two_drone_log.py docs/KNOWLEDGE.md docs/console_trip.md CLAUDE.md captures/pcb_rx_test_*
git commit -m "Bench tests for scan + select, two-drone field logger, docs"
```
