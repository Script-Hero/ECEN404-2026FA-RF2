# WE FONE FPV drone: reverse-engineering knowledge base

Everything learned so far, as of 2026-09-22 (end of the first session: video, protocol, flight GUI, first flights). Each fact is marked **[verified]** (observed on the real drone or in a capture) or **[from code]** (read in the decompiled app but not yet tested against the drone).

## 1. Goal

Talk to the user's cheap "WE FONE FPV" toy drone straight from a Linux laptop, without the phone app. Done so far: live video. Next up: decoding telemetry and flight control.

## 2. Hardware and network

| Item | Value | Status |
|---|---|---|
| Wi-Fi SSID | `WE FONE FPV-7ad129` (open, no password) | verified |
| Drone BSSID | `78:53:d9:7a:d1:29` (SSID suffix = last 3 MAC bytes) | verified |
| Channel | **Not fixed.** Ch 10 (2457 MHz) in the 09-17 monitor capture (the phone's frames to the drone). Ch 2 (2417 MHz) in all 26 laptop associations on 09-22 (`journalctl`, wpa_supplicant `freq=2417`). Ch 2 again on 09-24. Probably picked at boot, so scan before you sniff | verified |
| Drone IP | `172.16.10.1` (the Wi-Fi gateway; the app reads the gateway, not a fixed IP) | verified |
| Wi-Fi PHY | **802.11n HT20, 1 stream, MCS 7 (65 Mbit/s, long GI)** in both directions. The beacon has HT capabilities + HT operation IEs. Beacon interval 1000 TU (~1 s, unusually slow). Short preamble/slot, WMM on, no MFP. Measured 09-24 with `iw station dump` during `drone_view.py` at −40 dBm | verified |
| Laptop IP on the drone network | `172.16.10.2` (DHCP) | verified |
| User's phone | Android, randomized MACs seen: `6e:c4:2e:53:57:c2`, `56:7c:6e:41:56:18` | verified |

Board-ID reply (to command `0x0F`): `aa ff 03 01 01 0a 0a 01 19 01 01 00 35` **[verified]**

This is parsed by `DeviceInfoManager.initNewDeviceType` / `PlayInfo.setPlayInfo` **[from code]**:

| Byte | Field | Value |
|---|---|---|
| 0–1 | magic `aa ff` = new-style board | |
| 2 | chipMaker | 3 |
| 3 | chipType | 1 (chipMaker 3 + chipType 1 → **JPEG stream**) |
| 4 | bandId | 1 (< 200, so wifiRate = 0) |
| 5 | resolutionId | 0x0a |
| 7 | transport | 1 = **UDP** (2 = TCP, 3 = RTSP) |
| 8 | frameRate | 0x19 = 25 (nominal) |
| 9 | subCameraType | 1 |
| 11–12 | deviceId | 0x0035 = 53 |

## 3. Protocol

All commands go by UDP to **drone:8080**. Replies come back to the sending socket. The app also listens on local UDP **8081** for notices. (Source: `BaseApplication`, `WifiCommandHelper`, `connect/wifi/*`.)

### Commands

| Bytes | Meaning | Status |
|---|---|---|
| `0F` | get board type | verified (reply above) |
| `28` | get firmware version | verified: reply `V4.4.5` (ASCII). Our first probe only saw the `ff 53 54 08` ack, see below |
| `09` + our IPv4 (4 bytes) | keep-alive, every 1 s | verified (sent, no ill effect) |
| `08` + our IPv4 | **start/keep UDP video**, every 1 s | verified: drone streams to our :8888 |
| `27` | request I-frame | from code |
| `2C` | get video orientation | sent: only the `ff 53 54 08` ack came back, no `mir…`/`ok…` reply |
| `ff 53 54 00 01` / `ff 53 54 00 02` | SD-card info / format SD | info sent: only the ack came back (probably no SD slot). **Never send format** |
| `ff 53 54 57 01` | get Wi-Fi name | sent: only the ack came back |
| `ff 53 54 33 16` | get camera index | verified: reply `ff 53 54 33 16 00` = main camera |
| `B` (ASCII) | get Wi-Fi/"follow" code | verified: reply `drone0\n` (the app parses `dro…` as `DroneEnum`) |
| `G` / `D<cc>` (ASCII) | get/set country code | `G` sent: only the ack came back. Never send `D` |
| `12…` / `13…` | start/stop onboard recording (date-encoded, see `WifiCommandHelper`) | from code |
| Commands starting `ff 35 19` | sent to port **8088** instead of 8080 | from code |
| `0B 01` / `0B 00` | switch to camera 1 / 0 (SDK `FunctionHelper.switchCamera`, used for subCameraType `UDP_SINGLE` = ours). **Never called by this app**, and `ff 53 54 33 16` says camera 0, so a second camera is unlikely | from code, harmless to probe |
| `26` + 7 × int32 LE | `udpSendTime`: year, month, date, day, hours, minutes, seconds | from code |

IPv4 byte order in `08`/`09`: normal dotted order (`172,16,10,2`). Android's little-endian int is converted with `ObjectUtils.intToByte`.

Other transports the SDK supports but **this drone doesn't use**: TCP video on drone:8888 (keep-alive `01 02 03 04 05 06 07 08 09 28 28`), RTSP `rtsp://<drone>:554/livestream/12`. Port 554 was verified closed, and TCP 8888 returned nothing.

### Video packet format (UDP → laptop:8888) [verified]

```
off len  field
0   2    "@@" (40 40)
2   1    frame counter (increments per frame)
3   1    0x00
4   1    number of packets in this frame
5   1    packet index, 0-based
6   2    total packet length incl. header+trailer, little-endian (max 1400)
8   ...  payload
-2  2    "##" (23 23) trailer, NOT part of the payload
```

- Concatenate payloads for index 0..n-1. Packet 0 begins with a **44-byte info block**, then the JPEG. Extract from the first `ff d8 ff` to the last `ff d9`.
- Info block fields (all 44 bytes, little-endian) **[verified]** against the capture and session 023408:

  | Off | Len | Field |
  |---|---|---|
  | 0–3 | 4 | `00 00 01 a1`, constant |
  | 6 | 1 | varies per frame, unknown |
  | 10 | 1 | per-frame counter (+1 per frame, independent of the `@@` counter) |
  | 16–19 | 4 | **JPEG length in bytes** (matched exactly on all frames checked) |
  | 24–27 | 4 | `68 01 80 02` constant (u16 360, 640: maybe a sensor mode, not the 1184×656 output) |
  | 32–35 | 4 | **timestamp in µs** (span matched wall time: 22.053 s vs 22.036 s). **It restarts at ≈ 2860 s at power-on [verified 2026-11-17 on `captures/session_20260922_025114`]:** the first frames after the two manual power-ons read 2861.37 s and 2868.79 s. So time since power-on ≈ timestamp − 2860 s (u32, wraps every 71.6 min). The console app shows this as "switched on for". One recording (`console_2026-10-01T13-33-07.dcap`, 2403 s) only fits if the drone had been on > 1 h; check with one power cycle |
  | 36–39 | 4 | `ab 61 05 00`, constant |
  | 40–41 | 2 | varies (mostly 0), unknown |
  | 42–43 | 2 | `ff d9`, constant. This is the "stray `ff d9`" |
- **How the app reads this block [from code, `libvison_main.so` `_BLBDATA_81_GetOneFrame`, the JPEG path]:** it's a vison/Fullhan frame header. The parser scans for start code `00 00 01` plus a type byte in `a0`–`a5` (not `a3`), then reads **byte 3 = frame type** (`a1` = I-frame; every MJPEG frame is one), **byte 10 = frame number** (the app checks it for gaps), **bytes 16–19 = payload length**, and caches bytes 36–43 for video types. Nothing reads byte 6, bytes 40–41 or the timestamp at 32, so they don't matter to a client.
- Result: baseline JPEG, **1184×656**, yuvj420p, ~55–60 KB/frame, ~5.3 Mbit/s.
- **Frame rate [verified]:** the camera timestamps are 72.7 ms apart, i.e. **~13.75 fps** from the camera. Session 023408 received 13.4–13.6 fps with almost no drops. The "25" in the board ID is nominal only. The ~12 fps in the first capture came from lost frames.
- The first decode attempt was corrupted because the `##` trailer was left in. Stripping it gave 0 decoder errors.

### Notices on laptop:8081

Besides `0x66`, the SDK (`DataNoticeManager`) handles these, none seen in our captures so far **[from code]**: ASCII `phot…` (remote photo button), `rec…` / `sto…` (remote record start/stop, probably from the physical remote's buttons), `ff 53 54 00 01 XX` SD-card status (00 no card, 01/02 needs format, 03 + free/total, 04 reinsert), and "target data" frames with byte 4 = `a0` detection / `a1` tracking / `a2` depth (on-board AI boards only).

The drone repeatedly sent `66 29 00 00 00 00 00 00 00 29` (10 bytes) **[verified]**.

How the app handles it **[from code]**: `MyApplication.onUdpReceiveData` accepts any 10-byte packet starting `0x66` as flight-controller data. `DataUtils.flyControl` forwards `{pkt[1], pkt[2]}` as event `NOTIFY_TYPE_UPDATE_FLY_INFO_PLANE_V`, and `ControlActivity.data()` decodes **only pkt[2]**:

| pkt[2] bit | Meaning in the app |
|---|---|
| 0 | photo button pressed (drone/remote side) → take photo |
| 1 | video button pressed → toggle recording (edge-triggered) |
| 2–3 | speed level: `bit3 bit2` = `01` → 1, `10` → 2, `11` → 3 |
| 4 | `isFly` (drone is airborne) |

- pkt[1] (`0x29` = 41 in our sample) is **ignored by the app**. The constant name ("PLANE_V") hints at voltage; 4.1 V would be plausible for a 1S LiPo, but that is unconfirmed. A battery-drain log would settle it.
- The last byte equalled the XOR of bytes 1..8 in our sample. The app never checks it (`DataUtils.liHuangCheck` exists but isn't called here).
- Our sample's pkt[2] = 0: on the ground, no buttons, speed bits 00.
- **[verified]** Session 023408: 1104 packets in 223 s (~5/s) from drone port 63922. **Every packet was identical** (`66 29 00 …`), including while we sent speed levels 0/1/2. So the drone doesn't echo the commanded speed. Byte 1 stayed at 41 for 3.7 min, so this run gives no evidence that it's a voltage.
- **[verified]** Session 025114 (15 min, same battery): byte 1 stayed 41 until t = 897 s, then became **40** and stayed there. A slow one-step drop fits a battery voltage in 0.1 V units (4.1 → 4.0 V), but that's still unconfirmed. A drain-to-empty run, or a check against a multimeter, would settle it.

### `ff 53 54 08 XX` ack/status on the command socket [verified, value meaning unknown]

Session `captures/session_20260922_023408` showed the following:
- The drone sends `ff 53 54 08 XX` back to the **source port of our command socket** once for **every packet we send to :8080** (2 per second for the heartbeats, ~22 per second while control packets are running at 20 Hz). There's also one extra packet around the half-second mark. So it works as a per-packet ack that carries a value.
- `XX` ranged 57–106 over both sessions. It wanders by ±10 on a scale of tens of seconds and often reads ~84 just after power-on.
  - **Not obviously link quality:** walking the drone away (025114, t = 401–431 s) gave 73–83, no clear dip. The ack rate stayed at exactly 22/s, so no packets were lost.
  - **No consistent pattern before shutdown:** run 1 rose to 93–95 just before, but run 2 didn't (74–79). That weakens the heat theory.
  - The value is still unknown. It may be worth correlating with the info-block fields or JPEG size (scene brightness?).
- No Java code handles sub-type `08` (the app's handlers cover `00`, `33 16` and `57`), so the app ignores it.
- The app polls `28`, `B`, `G` and `2C` every 500 ms up to 10 times after board detection, and sends the time every 300 ms (`udpSendTime`) **[from code]**.

## 4. Flight control [packet format from code; takeoff/land/stop verified props-off]

`ControlActivity` starts `SendHSControlThread` because `MyApplication.isHuiYuan` is hard-coded `true`. Every **50 ms** it sends a 20-byte packet via `writeUDPCmd`, which goes to drone:8080:

```
[0]  0x66 (102)       header
[1]  0x14 (20)        length
[2]  roll  (right stick X)            speed-scaled + left/right trim
[3]  pitch (right stick Y, 255 - y)   speed-scaled + up/down trim (32 - pos)
[4]  throttle (left stick Y, 255 - y) NOT speed-scaled, no trim
[5]  yaw   (left stick X)             speed-scaled + rotate trim
[6]  bit0 takeoff/land TOGGLE, bit1 emergency stop, bit2 gyro calibrate,
     bit3 unused in this build (rollValue has no setter),
     bits6-7 = speedValue+1  (0x40 = slow, 0x80 = mid, 0xC0 = fast)
[7]  bit0 headless mode, bit1 always set (| 0x02)
[8..17] 0
[18] XOR of bytes 2..17
[19] 0x99
```

Details **[from code]**:
- **Stick range 0..255, centre 128.** Both on-screen sticks (`TelloRockerView`, maxValue 255) spring back to centre on release, so **resting throttle is 128, not 0** (altitude-hold style). Values 113..143 snap to 128 (`getRockerValue`).
- **Speed scaling** (`speedLimit`): deflection from 128 is multiplied by 0.5 / 0.8 / 0.9 for speed 0 / 1 / 2 on roll, pitch and yaw. The app starts at speed 0 (0x40).
- **Trim**: position 16 = centre (no offset); each step = ±2. Up/down trim uses `32 - pos`, which is also 16 at centre.
- **Neutral packet** (speed 0, no trim, no flags): `66 14 80 80 80 80 40 02 00…00 <xor> 99`, with xor = `80^80^80^80^40^02` = `0x42`.
- **Momentary flags:** takeoff button, land button, the stop button and calibrate all set their bit, then clear it after a delay:
  - takeoff/land: bit0 = 1 for **1500 ms**. Takeoff and land are the **same bit**; the drone toggles.
  - stop: bit1 = 1 for **1500 ms**.
  - gyro calibrate (`rev_btn`): bit2 = 1 for ~1000 ms.
- The "flip" button (`flip_btn`) is **camera image mirroring** (`FunctionHelper.switchRev` → UDP `02` = mirrored, `01` = normal). It isn't an aerial flip.
- The alternative `SendControlThread` (11 bytes, `ff 04 …`, additive checksum, 20 ms, sticks 0..127) exists but isn't used with this build.

**[verified] Session 023408 (props off):** 2401 neutral packets were sent over 120 s at 20 Hz across speed levels 0, 1 and 2. The drone answered each one with an `ff 53 54 08` ack. The motors stayed off, and video and 0x66 notices kept running normally. That is the first confirmation that the drone accepts our packets on :8080. It isn't yet proof that it *acts* on them.

**[verified] Motor test, session `captures/motor_20260922_031458` (props off, `tools/drone_motor_test.py`):** the user saw the motors start and stop.

| Action (byte 6) | Motors | `0x66` byte 2 bit4 (`isFly`) changed |
|---|---|---|
| bit0 held 1.5 s (`…41 02…43 99`) from rest | **started** | 0 → 1, 1.41–1.58 s after the first flagged packet, i.e. at the end of the pulse (±0.13 s) |
| bit0 held 1.5 s while running | **stopped** (normal land) | 1 → 0, same timing |
| bit1 held 1.5 s (`…42 02…40 99`) while running | **stopped** (emergency) | 1 → 0 after **0.44 s**, well before the pulse ended |

- Takeoff and land really are the **same toggle bit**, and `isFly` shows the drone's current state, so a client can track it instead of guessing.
- Takeoff/land only registers after bit0 has been held ~1.4 s (or on release). Emergency stop acts within the ~0.2 s status-packet period. Worth asking the user whether the motors started at the key press or ~1.5 s later, to tell whether this is the drone's delay or just late reporting.
- **Takeoff from the laptop works with no extra handshake:** just the heartbeats plus the 20 Hz control stream.
- `0x66` byte 1 went 41 → 40 at 8.7 s, ~2 s after the motors spun up, and didn't recover within the 90 s run. That's consistent with a battery voltage sagging under load.

**[verified] Stick test, session `captures/motor_20260922_032209` (props off):** after takeoff, all 8 stick moves (bytes 2–5 at 64/192, throttle 56/200, each for 3 s) **audibly changed the motor sound**. So the drone acts on the stick bytes. `isFly` stayed 1 throughout, and throttle down (56) for 3 s did **not** land it. **The axis mapping and directions are NOT verified:** without props you can't see which motors speed up. They're still [from code].

**[verified] First real flight, session `captures/flight_20260922_035553` (`drone_fly.py`, outdoors, speed 1):**
- Takeoff via bit0 worked (FLYING at 6.7 s). The drone flew for ~42 s under keyboard control and hit a tree at ~48 s. `isFly` correctly went to 0 on impact.
- The link was perfect throughout: ~22 acks/s, no ack gap >0.3 s, ~13.5 fps video.
- **The drone drifted with centred sticks.** The log proves every packet between key presses was exactly neutral (`80 80 80 80`, byte 6 `40`, no trim), and the last input ended 1.4 s before the crash. So the drift came from the drone itself. Likely causes: (a) these toys have no position hold, only altitude hold, so any breeze moves them; (b) the gyro/accelerometer was never levelled (the app has a calibrate button, byte 6 bit2, that we never send); (c) no trim (the app has per-axis trims, ±2 per step).
- `0x66` byte 1 went 40 → 36 during the flight. A voltage sag under hover load (4.0 → 3.6 V) is more evidence that it's the battery voltage.
- **Direction check (partial):** the user reports that pressing the key opposite to the drift slowed the drift. So the stick directions are probably right, but each axis hasn't been checked on its own.
- After the crash, two takeoff pulses didn't bring back FLYING (the drone was probably on its side or damaged), and a stop was sent afterwards.

**[verified] Multi-flight session `captures/flight_20260922_040531` (12.9 min, 4 flights, calibrate + trim used):**
- **The drone sends no attitude, altitude or position data.** All 3,585 `0x66` packets had bytes 3–8 = 0. Byte 2 only ever took 0x00 or 0x10 (`isFly`), and never reflected speed changes. The only telemetry is byte 1 plus `isFly`, and the XX ack value.
- **Byte 1 is almost certainly battery voltage ×10.** It sags steadily while flying (37 → 33 over ~2.5 min, and 37 → 30 in the last flight), stays flat while landed, and read 39 after the 36 s gap. **The user confirmed no battery swap**, so a sagged cell recovered ~0.6 V at rest. Readings under load are therefore well below resting voltage. The last flight ended with **LANDED at 747 s with no land command, at b1 = 30**, which looks like a low-voltage auto-land at ~3.0 V.
- **A normal land takes ~7 s:** land pulse → LANDED after 7.5 s and 6.7 s. That's a controlled descent. `isFly` flips when the motors stop. Takeoff → FLYING takes ~1.5 s.
- **The auto-off didn't happen:** the drone stayed on 12.9 min with ~110 s landed periods. So flying (or at least one takeoff) stops the ~5 min ground auto-off.
- **Link loss in flight:** acks and status stopped for **36.4 s** (492.9 → 529.3 s) while flying, with send timeouts and then `Network is unreachable`. When the link came back, the drone reported LANDED with b1 = 39. The user thinks it **probably crashed** during the gap (not remembered). The Wi-Fi AP disappearing (`Network is unreachable` at 527 s) fits the drone losing power in a crash. What the drone does on a pure link loss is still unknown.
- XX averaged 69.8 while flying vs 77.5 landed (n ≈ 16k). That's a weak difference and XX is still unexplained.
- The focus-loss failsafe triggered twice (373 s, 509 s) as designed.

**Auto power-off [verified]:** the drone switches itself off (lights out, Wi-Fi gone) after roughly **5 minutes on the ground**, **whether or not control packets are being sent**:

| Session | Control packets at the time | Off at (script time) | On-time we can measure |
|---|---|---|---|
| 023408 | none for 61 s | 223 s | ≥223 s (plus time on before the script started) |
| 025114 | continuous 20 Hz neutral | 257 s | ≥257 s (plus time on before the script started) |
| 025114 | continuous 20 Hz neutral | 626 s | **291 s** from the first packet after the manual power-on (335 s) |
| 025114 | continuous | not off at 912 s (end) | 159 s, too short to test |

The measured 291 s plus boot time is ≈ 5 min. So neutral control packets don't count as activity. The timer is probably "not flown". Whether a takeoff resets it is untested. After a manual power-on, the script's video and acks resumed within ~1 s of Wi-Fi coming back, with no re-handshake needed.

**Safety:** test with propellers removed first. Keep the emergency stop (byte 6 bit1, held ≥1.5 s) ready. Because takeoff/land is a toggle, a test script must track state and never pulse bit0 blindly.

### Second app "WF FPV" 2.5 (`com.lwcx.wffpv2`): independent view of the same flight protocol [from code]

Source: `apk/WF+FPV_2.5_APKPure.xapk`. It's a different vendor stack from the v2 app: Lewei's SDK (`com.lewei.*`, "velcase" branding), with the packet logic in native `liblewei_uartprotol.so` (arm64, **still has DWARF debug info**, so field and struct names are real). The app always runs `LW93MainActivity` with `ControlPara.Uart_Protocol.Protocol_HY`. "HY" is the same HuiYuan flight controller that v2 selects with `isHuiYuan`. Builder: `GetHYNUartCTLData`. Parser: `ParseHYNInfoData`. Checked in the ARM64 disassembly as well as Ghidra's output. Decompiled excerpts are in `decompiled/wf_fpv_v1/`.

**Transport is different: this app can't talk to our drone as-is.** Its flight socket (`openUdpSocket` in `liblewei-3.2.2.so`) is hard-coded to **192.168.0.1**, a Lewei camera/Wi-Fi module, sometimes wrapped in a `63 63 0a …` ("cc\n") header. None of our vison commands (`0F`, `08`/`09`, the `@@` video, port 8080) appear there. `172.16.10.1` only shows up in `liblewei63.so` (Fullhan FHDEV camera path), which the main flow never calls. So the same brand shipped at least two Wi-Fi camera boards on top of the same HY flight controller. The v1 app's ratings are probably from owners of the Lewei-camera version.

**Control packet: what v1 puts in each byte, compared with v2 (what we send):**

| Byte/bit | v1 (Lewei, `Protocol_HY`) | v2 (vison) / our `dronelink.py` | Verdict |
|---|---|---|---|
| 0–1 | `66 14` | same | agree |
| 2 / 3 / 4 / 5 | aileron (roll) / elevator (pitch) / throttle / rudder (yaw). Sticks are 1000–2000 µs, converted `(v·255 − 255000)/1000`, and exactly 1500 → `0x80` | same order, 0–255, 128 centre | **agree: independent confirmation of the axis order** |
| 6 bit0 | `autoTakeoff OR autoLanding`. Both slide-to-confirm dialogs (takeoff *and* land) set `autoTakeoff` | takeoff/land toggle | agree (it's one toggle bit) |
| 6 bit1 | `stop` | emergency stop | agree |
| 6 bit2 | `accCalibrate` | gyro calibrate | agree |
| 6 bit3 | **`roll` = 3D flip.** Arm with the flip button, then the next stick push >400 µs from centre sets bit3 for ≤500 ms and pins that stick byte: pitch byte 3 = `0xFF` forward / `0x01` back, roll byte 2 = `0x01` left / `0xFF` right | "unused" (no setter in v2) | **new: flip command** |
| 6 bit4 | `droneLed` (LED on/off) | 0 | new, untested |
| 6 bit5 | `snap` (photo trigger) | 0 | new, untested |
| 6 bit6 | `circleSendFlag` (GPS circle, never set in this app) | **speed bit (0x40)** | **conflict** |
| 6 bit7 | `PointSendFlag` (GPS waypoints, never set in this app) | **speed bit (0x80)** | **conflict** |
| 7 bit0 | `headless` | headless | agree |
| 7 bit1 | `altHold`. **Never set in v1** (no Java setter), so it's 0 | **always 1** (`\| 0x02`) | **conflict** |
| 7 bit2 | vision-follow mode active | 0 | n/a |
| 7 bit3 | **always 1** (`\| 0x800`, unnamed) | 0 | **conflict** |
| 7 bit5 / bit6 | gimbal tilt down / up (`ptz_v` < or > 1500) | 0 | n/a (no gimbal) |
| 8–17 | always 0 (buffer zeroed; nothing writes there) | 0 | **agree: true padding** |
| 18 | XOR of bytes 2 … len−3 (= 2–17) | same | agree |
| 19 | `0x99` | same | agree |

- **Neutral packet in v1:** `66 14 80 80 80 80 00 08 00…00 08 99`. Ours is `… 40 02 … 42 99`.
- **Speed in v1 is purely app-side:** it isn't sent at all. Roll and pitch deflection are scaled ×0.4 / ×0.7 / ×1.0 for speed 0/1/2 (constants at `0x124e80` and `0x124e70`). Yaw and throttle aren't scaled. v2 scales roll, pitch *and yaw* by 0.5/0.8/0.9 *and* sends bits 6–7.
- **Momentary flags:** v1 clears takeoff/land/stop/calibrate/flip **1000 ms** after the press (`saveCommandTime`). v2 uses 1500 ms. That fits our measurement that takeoff/land registers ~1.4–1.6 s after the start of a 1.5 s pulse, i.e. on **release** (falling edge). With v1's pulse it would happen at ~1.0 s. Worth a props-off test with a 1.0 s pulse.
- **Trim** (UI only): ±24 steps of 2 µs ≈ 0.5 byte per step (max ≈ ±12 bytes), added before speed scaling. v2 uses ±16 steps of 2 bytes.

**Telemetry parser (v1)** accepts `0x66 … 0x99` frames of **≥12 bytes**. Our drone sends **10-byte** `66 b1 b2 00… xor` frames with no `0x99`, so v1 would reject them. The vison camera evidently re-frames the flight controller's data.
- 12-byte frame: `BatVal = byte 1`, raw. That's the same slot as our battery byte.
- Longer frame: **byte 3 = battery V×10**, turned into a percentage by cell count (<7.5 V → ×100/42, 7.5–9.1 V → ×100/84, ≥9.1 V → ×100/126, i.e. 4.2 / 8.4 / 12.6 V = 100 %). This is independent support for **"battery byte = volts × 10"**. Byte 2: bit1 headless, bit3 accelerometer calibration (0 → `AccCalib = 2`), **bit4 unlocked/armed**, bit5 taking off (overrides bit4), bit7 over-current. Byte 4: bit1 remote photo button, bit2 remote record button.
- **Conflict on byte 2 bits 0–3:** v2 reads bit0 photo, bit1 video, bits2–3 speed. v1 reads bit1 headless, bit3 accel calibration. Bit4 = flying/armed in both. Our logs never showed byte 2 reflect the commanded speed, which is weak evidence against v2's reading. A headless toggle (does bit1 go to 1?) would settle it.

### Physical remote controller radio: sniffed and decoded (2026-09-28) [verified]

Captured with an nRF24L01+ on the ESP32 (`firmware/nrf24_sniffer`, `tools/nrf_sniff.py`, decoder `tools/nrf_decode.py`). Evidence: `captures/nrf_scan_20260928_021618_remote_poweron`, `nrf_rx_20260928_021935_ch54_r1`, `nrf_rx_*_hopmap`, `nrf_rx_*_ch65`, `nrf_rx_*_controls`, `nrf_rx_*_drone_off_on`, `nrf_rx_*_sticks_retry_bind` (bind + clean stick run), `nrf_rx_*_buttons`, `nrf_rx_*_buttons_guided`. Button map redone one control at a time on 2026-09-29: `nrf_rx_20260929_040815_runA_landed_guided`, `nrf_rx_20260929_041223_runA2_landed_guided` (landed, ch 65 only) `nrf_rx_20260929_041444_runB_propsoff_guided` (takeoff state, props off, 4 channels; reception stopped at 102 s, see below), then `nrf_rx_20260929_042742_runC_record_estop_guided` and `nrf_rx_20260929_043017_runC2_circle_estop_guided` (record, Circle Fly in takeoff state, emergency stop and reset; 4 channels).

**Product: WE FONE WF22 [from the paper manual in the box, scan in `docs/drone_manual.pdf`].** The FCC ID printed on the remote (2BCZRWEFONE1T) belongs to the WF31 filing, and the WF31's own manual describes a different drone (2S battery, GPS, 5 GHz video). So the FCC report may not describe our transmitter; see the FCC section below. WF22 specs from the manual:
- Drone: 185 g, 1503 motors, 15 min flight time, 380 × 380 × 105 mm. Battery 3.7 V 1S LiPo, 1500 mAh (fits `0x66` byte 1 = V×10 and the ~3.0 V auto-land).
- Camera Wi-Fi: **2417 MHz = Wi-Fi channel 2** (we saw ch 10 once on 09-17). 1920×1080 @ 15 fps recorded, motorised tilt −90°…0°.
- Remote: **2452–2474 MHz** (the hop channels 54–65 fit; the bind channel 40 = 2440 MHz doesn't, so this is probably only the hopping band), 3 × AAA, 100 m range.
- Stabilisation: altitude hold only, no GPS/optical flow (explains the drift). Takeoff hovers at ~5 ft.
- Controls (manual + checked on 09-29): speed button (left shoulder) short = speed 1/2/3 (1/2/3 beeps, Low is the default), long = High Speed Rotation; 360° button (right shoulder) short = arm a flip (then push the right stick in the direction to flip), long = Circle Fly (exit by pushing the right stick); lower-left round button = gyro calibration; lower-right round button = takeoff/land; **both held together = emergency stop** (afterwards push the left stick down to reset); back wheel = camera tilt; back buttons = photo (short) / record (long) on one, headless on the other. The manual's back view is drawn so the photo and headless labels look swapped; go by behaviour. No trim control exists.
- Motor unlock/lock gesture: left stick to lower-left + right stick to lower-right at the same time. Mode 1: hold the speed button while turning the remote on (the remote remaps the sticks, so the packet layout doesn't change).
- Pairing: drone on, then remote on; the drone's lights go from blinking to solid. No stick gesture.

**How to capture (what worked):**
- Flash `firmware/nrf24_sniffer`. `python3 tools/nrf_sniff.py scan` finds carriers (RPD > −64 dBm, so keep the remote within ~30 cm).
- `rx --chans 65` sits on one hop channel and gets ~70 remote packets/s.
- `rx --chans 54,61,63,65 --dwell 20` samples all four (~12 remote packets/s, enough for sticks). Add `40` to catch bind.
- Button pulses last only ~0.2–0.45 s. Hold a button ~1 s if you can, or use the single-channel capture.
- For mapping, do one control per step and note the time (the guided run's answer timestamps made this unambiguous).
- The drone auto-powers-off after ~5 min landed, and that interrupted one button test.
- Stop a capture with Ctrl-C (SIGINT). The logs are flushed on exit.

**Wiring (ESP32 → nRF24L01+):** SCK 18, MISO 19, MOSI 23, CSN 22, CE on GPIO 5 and/or 17 (the notes disagree, so the firmware drives both). IRQ isn't used. The chip reads back as a genuine "+" part (RF_SETUP resets to 0x0F, and the RPD register works).

**Radio layer**
- **XN297 (or a clone), enhanced mode, scrambled, 1 Mbps**, CRC-16. Received with the nRF24 set to the XN297 preamble `71 0F 55` as a 3-byte address with CRC off; see the XN297Dump method in DIY-Multiprotocol. Nothing was heard at 2 Mbps. 5425 of 5435 raw captures pass the XN297 CRC.
- **Address `CC DD EE DD` (4 bytes), used by both remote and drone, including for bind on ch 40.** The bind payload doesn't carry a new address, so it looks like a fixed default rather than a per-unit ID. **[verified 2026-11-23]** Both remotes we have use it (see "Two remotes" below), so the address can't tell links apart.
- **Bind:** after power-on the remote sits on **ch 40 (2440 MHz)** and repeats a bind packet (`nrf_rx_20260928_023710_sticks_retry_bind`): `00 28 00 08 36 3d 41 3f 00 00 40 00 a5 00 a4 ad`. That's type `00`; b1 = 40, the current channel; b3 = `08` (as in `e2` packets); **b4–7 = the hop list 54, 61, 65, 63, in hop order**; b12 = `a5` (bind marker?); b13 = the same checksum. The drone acks on ch 40 (15.8 s), and 0.2 s later both are hopping. So **the remote hands the drone its hop list at bind time**. **[verified 2026-11-23]** The list belongs to the remote: each of two remotes sent the same list over two power-ons, and remote #1 kept it when bound to a different drone. Remote #2's bind packet: `00 28 00 04 36 39 3e 44 00 00 40 00 a5 fe 64 fa` (hops 54, 57, 62, 68; `nrf_rx_20261123_035008_bind_remote2_2cycles`). b14–15 = the remote's ID (below).
- **Bound: hops over 4 channels, 54 → 61 → 65 → 63** (2454/2461/2465/2463 MHz). Each remote packet announces the next channel (byte 1). About 14 ms passes between visits to one channel, i.e. roughly one packet every 3.6 ms overall. Retransmits show up at +1.57 ms.
- **Drone → remote:** ~0.6 ms after a remote packet, the drone sends either an empty packet or a 16-byte `a0` payload (telemetry). **[verified]** that both come from the drone (they stop when it's off). **[inferred]** that they are XN297 enhanced-mode auto-acks, with `a0` as the ack payload (it fits the 0.6 ms turnaround, same address, the pid field), not separately scheduled transmissions. With the drone switched off, only the remote's `e2` packets remain (no `a0` and no acks), and the remote keeps hopping the same 4 channels. It doesn't fall back to ch 40, and it relinked instantly when the drone came back on.

**Remote → drone payload (16 bytes, type `e2`)**

| Byte | Meaning |
|---|---|
| 0 | `e2` with drone #1, `0d` with drone #2: **the bound drone's ID**, not a fixed type. It matches the drone's `a0` b9 (`e2 71` vs `0d 71` at b9–10). [verified 2026-11-23: remote #1 sent `e2` bound to drone #1 and `0d` bound to drone #2] |
| 1 | next hop channel (54/61/65/63), which is also in the checksum |
| 2 | `71`, constant (ID?) |
| 3 | **checksum high bits**: b3 = 4 × (sum >> 8), where sum = b1 + b4 + … + b12. Normally the sum is 0x2xx, so b3 = `08`; it becomes `0c` when the sum passes 0x300 (e.g. next hop 65 + a `80`/`c0` button bit, or throttle 255) and `04` below 0x200 (throttle 1 with next hop 54) [verified: all 21,383 `e2` packets in the 09-28/09-29 captures fit, 0 mismatches]. This explains the old "b3 = `0c` while the flip bit was set" |
| 4 | **throttle**, left stick vertical: centre 128, up 255, down 1 (the stick self-centres; alt-hold) |
| 5 | **yaw**, left stick horizontal: left low, right high |
| 6 | **pitch**, right stick vertical: up/forward high, down low |
| 7 | **roll**, right stick horizontal: left low, right high |
| 8 | `00` at rest. **bit6 (`40`) = headless**, *latched*: set for as long as headless is on (17 s in run A, 04:11:19→04:11:36; the remote beeps the whole time) [verified 09-29] |
| 9 | `00` at rest. **bit6 (`40`) = photo**, a ~0.4 s pulse per short press; one beep, the drone's lights flash briefly [verified 09-29, two presses]. (The single `40` on 09-28 during the knob test was probably an accidental press.) **bit7 (`80`) = record** start/stop (long press of the photo button), a ~0.4–0.5 s pulse per long press; two beeps and a light pulse on the drone [verified 09-29, 04:28:55 and 04:29:00] |
| 10 | `40` at rest. **bit7 = gyro calibration** (`c0`, a 0.15–0.25 s pulse); the drone's `a0` b6 drops 04→00 for ~2.4 s while it calibrates, then back to 04; one beep + a few seconds of flashing [verified 09-29, two presses 5 s apart]. **Correction:** 09-28 called this "flip"; it isn't |
| 11 | **bit0 = flip armed** (360° button short press). Only sent in takeoff state (landed: one quiet beep, nothing sent [verified twice]). *Latched*: stays set while armed (the remote beeps) until the button is pressed again or the right stick fires the flip, e.g. set 04:15:35.7, pitch → 255 at 37.4, cleared at 37.6 [verified 09-29]. The 09-28 "held ~5.5 s, then clears by itself" was probably the same thing. **bit7 (`80`) = High Speed Rotation** (speed button long press), ~0.5 s pulse, sent landed too [verified 09-29]; props off, the motors did nothing in takeoff state |
| 12 | **bits0–1 = speed level** 0/1/2 = speed 1/2/3 [verified: 3 presses give 01→02→00]. At 0 yaw/pitch/roll span 128 ± 64 (65–193); at 1 they span ±96 (96–224). Throttle is 1–255 either way. **bits2–3 (`0c`) = one-key takeoff/land**, a ~0.2 s pulse [verified: landed → drone b6 05→06 and the motors spin; in takeoff state → drone b6 back to 04]. **bit6 (`40`) / bit5 (`20`) = camera tilt wheel** down / up, set while the wheel is being turned (0.1–3 s) [verified 09-29: the camera tilted down then up; the first direction gave mostly `40`]. It is **not** a trim wheel; the remote has no trim. **bit7 (`80`) = Circle Fly** (360° button long press), ~0.5 s pulse, sent landed and in takeoff state [verified 09-29; props off, the motors did nothing]. **bit4 (`10`) = emergency stop**: holding calibrate + takeoff together sends this bit (~0.9 s), *not* b10 bit7 + b12 `0c`; the drone's b6 went 06 → 04 at once; loud beep and rapid flashing for ~1 s [verified 09-29, 04:32:05]. The manual's reset afterwards (left stick down) sends only throttle = 1, no flag; the drone was already back at 04 and its lights stayed solid |
| 13 | checksum low byte = (b1 + b4 + … + b12) & 0xFF (high bits in b3) |
| 14–15 | **the remote's ID**: `a4 ad` = remote #1, `64 fa` = remote #2. Same in its bind packet, unchanged across drones, and echoed in b14–15 of the drone's `a0` [verified 2026-11-23] |

Stick mapping confirmed twice, once in a clean one-move-at-a-time run (`nrf_rx_20260928_023710_sticks_retry_bind`, 22–61 s). A few transient values outside the range were seen during fast stick moves (`3c`, `35`, `03`, `0c`).

The **NULL** switch changed no byte in three runs (the WF22 manual gives it no function). The mirrored second knob hasn't been tested (it's stuck).

Every control on the remote is now mapped. A long press of the headless button sends nothing. **Sniffer dropout:** in run B the sniffer received **nothing at all from 102 s (04:16:26) on**, not even noise, and a 10 s check on ch 40/54/61/63/65 right after (`nrf_rx_20260929_041850_check_after_runB`) was also empty. Eight minutes later it received normally again (`nrf_rx_20260929_042725_check_before_runC`) with the remote and drone still paired. The cause is unknown (a hung ESP32/nRF, or the remote briefly stopped transmitting). Evidence: `nrf_rx_20260928_024811_buttons_guided` (one-at-a-time, with answer timestamps) and `nrf_rx_20260928_024135_buttons` (the whole sequence twice).

**Drone → remote payload (16 bytes, type `a0`)**: usually `a0 17 00 00 00 00 04 00 1f e2 71 00 00 8d a4 ad`. Same checksum rule (b3 stays `00`). b9 = the drone's ID (`e2` drone #1, `0d` drone #2, which its remote copies into b0), b14–15 = its remote's ID.

**Two remotes, two drones (2026-11-23)** [verified, `captures/README_20261123_remote_discovery.md`]. Remote #1 = the original, remote #2 = the new one; drone #1 = the original (`WE FONE FPV-7ad129`), drone #2 = the new one (BSSID `f8:5d:59:74:d5:29`, video on Wi-Fi ch 2 from 172.16.10.1 to the phone at 172.16.10.2, same as drone #1 [verified, `console_2026-11-30T14-31-12.dcap` in the app's captures dir]; its SSID wasn't captured).

| | hop list | remote ID (b14–15) | b0 bound to drone #1 / #2 |
|---|---|---|---|
| remote #1 | 54 → 61 → 65 → 63 | `a4 ad` | `e2` / `0d` |
| remote #2 | 54 → 57 → 62 → 68 | `64 fa` | not seen / `0d` |

- Both use address `CCDDEEDD` and bind on ch 40. Sharing ch 54 may be chance (two samples).
- **Remote #1 is weak on its low channels**, independent of distance, batteries or the other remote: parked on one channel the breadboard decoded its packets on 65 at ~25/s, 63 ~10/s, 61 ~2/s, 54 **0**, while its drone's replies came through ~5/s on all four. Nothing on 52/53/55/56/60/62 either, so it isn't an offset. The 09-29 run B shows the same (54→61: 20 edges vs 65→63: 518). Fresh batteries helped (54→61 heard once in 60 s).
- Remote #2 kept repeating its bind packet (~290/s) for as long as it was unbound; remote #1 sent a ~5 s burst and then little. Unexplained.
- **A drone holds one link.** Drone #2, switched off and on while remote #1 kept hopping, relinked to remote #1 at once, so remote #2 couldn't bind. Then drone #2 left remote #1's hop cycle and answered remote #2's bind packets on ch 40 with `a0` carrying **remote #1's** ID; remote #2 never completed the bind and both remotes beeped (`console_survey_20261123_042913_beeping_state.txt`).
- b1: `1f` for the first second or so after drone power-on, then `17`.
- **b6 = flight state:** `00` starting up (and for ~2.4 s during a gyro calibration), `04` landed/ready, `05` spinning up after the takeoff pulse, `06` in takeoff/flight mode. Props off, the motors stopped on their own after takeoff, but b6 stayed `06` for minutes until the next takeoff/land pulse.
- **b11 = one-shot event flags:** `20` at takeoff, `80` at landing.
- b12: `01` in one 09-28 session, `00` otherwise. On 09-29 it went 00 → 01 0.6 s after the first record press (04:28:56) and stayed 01 through the second record press until the takeoff at 04:29:30. Maybe a recording/SD flag; unconfirmed.
- b3 is always `00` (the drone doesn't use the high checksum bits the remote puts there).
- Bytes 8–10 `1f e2 71` were all `00` in one packet.
- No battery value identified yet.

**Presentation:** `presentations/technical/drone_remote_radio.pptx` (47 slides in six parts, same style as the other two decks; rebuilt 2026-09-29 for the team) covers everything above: the WF22 and every control on its remote (front/back drawings), the listener and how to run a capture, radio basics, the carrier scan, the XN297 trick, a step-by-step decode of one real frame (descramble, 10-bit control field, bit stitching/reversal, CRC), bind/hop and timing, the byte layout, the 10-bit checksum, a captured packet for every command, a byte-lookup table, the drone's replies, the 09-29 session timeline, the corrections, a Wi-Fi-vs-radio comparison, what transmitting would take, and a glossary. Generator: `docs/deck_src/build_remote_deck.js`, with chart data in `docs/deck_src/remote_charts.json` (extracted from the captures named in the file header).

#### FCC report details (checked against the sniff where noted)

Source: FCC ID **2BCZRWEFONE1T** (printed on our remote), AGC test report AGC15705240565FR01 (Jun 2024, applicant Xiamen HolyOcean Trading; local copy was `~/controller_antenna_test.pdf`). The test model is WF31, and the report says WF10–WF79 are identical apart from the name. The report doesn't say whether the tested unit is the remote or the drone's receiver. It only covers the §15.249 2.4 GHz link, not the drone's Wi-Fi.

| Item | Value |
|---|---|
| Rule part | FCC §15.249 (simple low-power link, not §15.247 spread spectrum) |
| Band used | 2408–2472 MHz, **65 channels, 1 MHz apart** (nRF24-style channel = MHz − 2400, i.e. ch 8–72) |
| Modulation | GFSK, ~0 dBm conducted |
| 20 dB bandwidth | 1.38–1.76 MHz, which fits **1 Mbps** (maybe 2 Mbps) nRF24/XN297-class radios |
| Burst timing (fixed-channel test mode) | ~616 µs on air, repeating every ~4.4 ms (14 % duty cycle) |
| Hardware version | SM-227-BKT-V1 |

This profile (GFSK, 1 MHz grid, §15.249) is typical of XN297 / XN297L / nRF24L01 / BK242x toy-remote chips. **The chip itself isn't confirmed.** The photos are in separate exhibits (AP01 test setup, AP02 EUT / internal photos), not in the test report. The drone's Wi-Fi camera board is a separate radio from this link.

- **Maker [from code]:** v2's `MyApplication` points its support desk at `holystone.zendesk.com`, and the FCC applicant is Xiamen HolyOcean. So this is a **Holy Stone** product, and the flight controller is HuiYuan ("HY", see the v1 app section).
- **Neither app says anything about the radio link.** They only talk to the Wi-Fi camera. v1's `rockerSignal`/`rockerLink`/`rockerLowBat` fields belong to other flight-controller families' parsers, not HY.
- **The sniff confirms the FCC profile:** 1 MHz grid, GFSK 1 Mbps, all channels inside 2408–2472 MHz.
- **No public decoder yet:** DIY-Multiprotocol-TX-Module's `Protocols_Details.md` (checked 2026-09-23) lists no Holy Stone or WE FONE protocol, so this remote probably hasn't been reverse-engineered. Its `XN297Dump` / `XN297Ldump` modes are the tool to use.
- The FCC exhibit pages (fccid.io, fcc.report, apps.fcc.gov) all return 403 to scripts. Open them in a browser to read the RF chip marking in the internal photos.
- **The WF31 isn't our drone.** The WF31 manual (2S 7.6 V battery, GPS/compass/optical flow, 5.15–5.25 GHz video, 2 speeds) doesn't match the WF22 (see the top of this section), even though the report calls WF10–WF79 identical. So the band and modulation profile above fit our sniff, but the burst timing and the SM-227-BKT-V1 hardware version may belong to the WF31's transmitter.
- **Buttons:** all mapped on 09-29 (table above).

## 5. Open questions / next steps

1. **Next flight, indoors or with no wind:** press C on a flat floor, take off, hover low and trim out any drift. Then check each axis on its own. Is the remaining drift wind, or leftover trim?
2. ~~Does takeoff reset the ~5 min auto-off timer?~~ Answered: after flying, the drone stayed on for 12.9 min, including ~110 s landed (session 040531). The exact rule after landing is unknown.
3. **Battery = `0x66` byte 1 / 10 V** is very likely (sag under load, auto-land at 30). Could be confirmed with a multimeter. What does the drone do on link loss? (Test at low height by switching off the laptop Wi-Fi mid-hover.)
4. Takeoff latency: does the drone act at the start of the 1.5 s pulse or at its end? The v1 app uses a 1.0 s pulse, which fits acting on release. Props-off test: pulse bit0 for 1.0 s and check `isFly` flips at ~1.0 s.
5. `ff 53 54 08 XX` value meaning, and info block offsets 6/40–41. Low priority.
6. **Physical remote:** ~~sniff it~~ Done 2026-09-28: XN297 enhanced/scrambled at 1 Mbps, address `CCDDEEDD`, hops 54→61→65→63, and the sticks are decoded (§4). Open: (a) ~~map the buttons~~ done 09-29 (§4): ~~isolate flip~~ (b10 bit7 was gyro calibration; the flip arm is b11 bit0), ~~which axis the knob trims~~ (it's camera tilt; there's no trim). ~~record, emergency stop, b3 = `0c`~~ (b9 bit7, b12 bit4, checksum high bits). Still open: why the sniffer went silent at 102 s in run B; (b) ~~capture the bind packets~~ Done: the bind packet on ch 40 carries the hop list (§4). Is the list fixed per remote or random per bind? Is the address always `CCDDEEDD`? (c) `a0` telemetry: flight state (b6) and takeoff/land events (b11) are known; battery isn't found yet (log b1–b12 over a long flight as the battery drains); (d) the stick range at speed 3 (b12 = 2)? ±64/±96 are known for speed 1/2; (e) could the ESP32 + nRF24 **send** remote packets and fly the drone without Wi-Fi? Props off first.
   **Controller discovery [verified per remote 2026-11-23, branch `console-controller-discovery`]:** U2's survey groups remote packets by address + remote ID (b14–15); each packet is one hop edge (heard-on channel → b1), and edges spanning four channels fix the cycle, so missed packets only slow it down. Rows stay keyed by address + cycle. The breadboard (`esp32dev`) found remote #2 alone in 8.7 s and remote #1 alone in 6 s, each with the right cycle. Drone `a0` replies are not used (the ch 40 episode above put ch 40 into a cycle). **Lock** attributes each packet by remote ID instead of waiting for four consecutive edges, and after a miss waits on the cycle channel with the best hit rate; host simulation with remote #1's measured per-channel catch rates (54 0 %, 61 ~3 %, 65 ~22 %, 63 ~12 %) gives a worst gap of 0.74 s over 20 × 30 s (the app shows lost at 1 s), vs. no attributed packet at all with the old rule [from code + simulation]. **Both remotes at once [verified 2026-11-30, devkit, `console_2026-11-30T14-47-24.dcap` in the app's captures dir]:** with both pairs on, the survey listed remote #2 (54/57/62/68) and remote #1 (54/61/65/63, first row 2.7 s after the app connected). Locking each in turn attributed only the selected remote's packets (#2: 482, worst gap 0.36 s; #1: 185, worst gap 0.37 s), with none attributed from the other one. Powering them off one by one aged out the rows. Still open: resume after a lost lock. **nRF re-config [from code 2026-11-30]:** a jostled jumper power-cycled the module mid-run. It came back in its power-on defaults, still answering SPI but no longer receiving, until an ESP32 reset. `nrf.cpp` now reads CONFIG once a second, re-applies the RX setup if it isn't 0x03, and logs it. Verified 2026-11-30 by pulling the module's 3V3 jumper for ~4 s (`console_2026-11-30T14-54-23.dcap`): valid packets resumed 0.1 s after the "ok again" log, with no ESP32 reset. While unpowered, MISO reads 0, so FIFO_STATUS looked "not empty" and ~1500 all-zero packets/s were forwarded. The FIFO read now requires `(FIFO_STATUS & 0x11) == 0x10` (TX_EMPTY is always set while receiving), and reception was rechecked afterwards (60 valid packets in 40 s).
7. **v1 vs v2 conflicts (see the WF FPV 2.5 section in §4), props off first:** (a) send byte 6 bits 6–7 = 0 (v1 style). Does the stick authority change? (b) byte 7 = `0x08` (v1) vs `0x02` (v2). Any difference in throttle/altitude-hold behaviour? (c) Toggle headless and watch `0x66` byte 2 bit1. (d) Flip (byte 6 bit3 plus a pinned stick byte for ≤0.5 s): **props on, outdoors, at height only.** (e) LED bit (byte 6 bit4).
8. ~~Video PHY rate~~ Answered 09-24: 802.11n HT20 MCS 7, A-MPDU, channel 2 (§2, §9). ~~Can a passive receiver get the video?~~ Yes, an ESP32 did it, byte-identical (§9 option B). Open: how does capture % fall with range while flying (run `esp32_sniff.py --no-client` during a flight)? Would an ESP32-S3 (native USB) give ~10 fps? Does the Intel card's monitor mode work while the drone streams? ~~Does payload-only detection lock on without SSID/MAC?~~ Yes, in 0.8 s (§9). ~~Does the video stop when heartbeats stop?~~ Yes, ~3 s after the last one (§9). Open: what causes the ESP32's 5–20 s dropouts while the drone keeps streaming (§9)? Check the drone's frames with a monitor-mode card (greenfield/STBC flags).

9. **Console PCB (`hardware/console_pcb/KiCad_Capstone.kicad_pcb`), bench-tested 2026-10-08 [verified]** with `tools/pcb_rx_test.py` against `firmware/drone_emulator`: 15/15 Wi-Fi + link tests pass (`captures/pcb_rx_test_20261008_093847`). Lock in 0.6–2.3 s, relock after a channel change 5.9–6.9 s (incl. the 5 s loss timeout), 20/20 frames byte-identical to the capture (decoded 1184×656 JPEGs) at 1.33 fps over serial, first-attempt 802.11 capture 88–95 % at −39 dBm, flat from 88 to 621 pkt/s and with snapshots on or off (the devkit caught 93.8 % from the real drone, `esp32sniff_20260928_013942`), so loss is the ESP32 receiver's normal level, not serial load. The board itself: USB-C VBUS isn't connected to anything, there's no 3.3 V regulator (power via J2/J3 pin 4 from an external ≥1 A supply), the on-board FT232RL is unpowered and its TXD/RXD aren't routed (use an external FTDI on J2: pin 2 = U2 TXD0, pin 3 = RXD0), flashing is manual (hold SW1 = IO0, power-cycle), and the WROOM-32UE needs a U.FL antenna. **nRF still open:** J1's pin pairs are swapped against a standard nRF24L01 module (pin 1 = 3V3, pin 2 = GND, then IO22/IO17/IO23/IO18/IO21/IO19), which matches the firmware pins only with the module mounted mirrored (upside down). Check pin 2 = GND with a meter first, then run the nRF tests. **Serial at 3 Mbaud [verified 2026-10-29]:** with the external FT232R on J2, the link runs at 3 Mbaud (`LINK_BAUD` in `firmware/drone_console/src/link.h`; the CP2102 devkit can't, keep 921600 there). SELFTEST video pushed 224.5 KB/s for 10 s (vs ~89 KB/s at 921600), 1 CRC error in 1779 frames; the console app connects and decodes. **The FTDI's GND must be wired to the PCB's GND** (and the 3.3 V supply's ground): without it, receive mostly worked but the app saw a break on open, esptool couldn't sync (`Invalid head of packet`), and power-cycling the board knocked the USB dock off the bus. **Two-ESP32 scan + lock [from code 2026-11-05, not yet run on hardware]:** the PCB file connects U2 and U3 only through IO32↔IO32 and IO33↔IO33 (no SPI between them). U3 has its own J3 header (TXD0/RXD0) and SW2 boot button, and nothing else on U3 is connected. `drone_console` now builds `pcb_scan` for U3 (hops 1–13 at 120 ms, reports every `@@` source as `SCAN` over IO33 at 1 Mbaud) and `pcb_lock` for U2 (relays `SCAN`, pins one MAC via `SELECT_SOURCE`, filters video/WIFI_PKT to it, waits on its channel when lost and follows U3's report if it reappears elsewhere). Protocol 2: `docs/console_protocol.md`. **U3 bring-up [verified 2026-11-05]:** U3 (MAC 28:05:a5:05:27:30; U2 is 28:05:a5:06:f6:34) flashes via J3/SW2 and runs. `firmware/pcb_link_test` sent 1000 frames/s (64-byte payload, COBS/CRC) from U3 to U2 on IO33 at 1 Mbaud with U3's Wi-Fi in promiscuous mode. Over 62 s U2 counted 61 000 frames with 0 gaps, 0 CRC, 0 COBS and 0 payload errors, and no brownout or reset on either chip (`captures/pcb_link_test_20261105_101941.txt`). The first U2 build read `Serial2` a byte at a time inside `while (available())` and never left the loop at that rate: read in blocks with a time cap. Open: the bench results of `tools/pcb_rx_test.py --only scan,select`, and the field test with the real drone + emulator (`docs/console_trip.md`).

10. **Console audit, 2026-11-17 (firmware 1.2 / scanner 1.1 / app; built and host-tested, NOT yet run on hardware).** Measured on the PCB recording `~/.config/Drone Radio Console/captures/console_2026-10-29T14-53-20.dcap` (18.8 s, real drone, RSSI −23…−45 dBm) **[verified]**: the drone sends 13.75 frames/s, the ESP32 radio heard 2.7 complete frames/s (51 `fdone` in 19 s), and only 1.3 complete + 1.1 partial per second reached the app. Causes and what was changed:
   - *Single staging buffer:* every video packet that arrived during a send (median 236 ms) was dropped, then the firmware waited a median 215 ms for another frame. Now `stage.h` collects the next frame during the send (two frames in a 96-slot pool, 134 KB in six chunks) and only releases a partial when nothing complete turned up 120 ms after the sender went idle. Expected: complete fps up to what the radio hears. **Watch `heap` in STATS** (was ~119 KB; expect ~60 KB). If Wi-Fi misbehaves, set `STAGE_CHUNKS` to 5 in `wifi.cpp`.
   - **On hardware (2026-11-19) the 6-chunk pool broke Wi-Fi completely [verified]:** after the 134 KB pool only 23.5 KB was free, `esp_wifi_init` (16 static RX buffers) returned 257 (`ESP_ERR_NO_MEM`), the default-config retry failed too, and every later call returned 0x3001 (`ESP_ERR_WIFI_NOT_INIT`). U2 counted 0 frames on all channels while U3 heard the drone at −41 dBm; the only sign was the level-1 log “larger RX buffers refused”, easy to miss. Firmware 1.2.1 uses `STAGE_CHUNKS 4` (89.6 KB, same as pre-audit): Wi-Fi init/start return 0 with 16 RX buffers, ~45 KB free after start, ~600 video packets/s and complete 41/41-part frames (~56 KB) reach the app. The two-frame staging now has 64 slots, fewer than two 41-packet frames; complete-fps gain from staging is not yet measured. Open: the fallback `esp_wifi_init` and `esp_wifi_start` results are still unchecked.
   - *About 4 % of video packets are lost on the air even at −30 dBm* (20 % of 43-packet frames whole), so signal strength is not the limit at demo range. Cause unknown. Firmware 1.2 adds the evidence: STATS `fcsFail` counts bad-FCS frames from the drone (arrived corrupt vs never heard), `retry` counts the drone's resends to its own client, and 16 static RX buffers are tried in case the default 10 overflow on A-MPDU bursts (hypothesis). Switches: `SNIFF_COUNT_FCSFAIL`, `SNIFF_RX_BUFS` in `wifi.cpp`. Compare `air %` in the status bar with each on and off.
   - *Serial runs at ~190 KB/s inside a frame vs 294 KB/s line rate* (SELFTEST: 224.5). Not explained from the code. Firmware 1.2 logs `tx diag: line idle a/b mid-frame checks, loop max N ms, pool full N` every 5 s while video is sent: a high idle share means the pacing leaves the UART empty; a low one means the UART itself is slower than the model assumes.
   - *Capture % under-read:* only video packets fed the sequence tracker, so the drone's status/ack packets (same QoS TID counter) looked like lost video. Now frames on the video's TID count.
   - *App:* the partial-frame patcher (`mcu.ts`) was never wired in; 44 % of delivered frames were partial and shown raw. Now the whole MCU rows are pasted over the last picture. Phone-app sticks (`66 14`) drive the gauges; the pilot's device (MAC, IP, RSSI vs the drone's, DNS lookups) and time since power-on are shown.
   - *Scanner:* U3 now lists a drone that is on but not streaming (beacon only, by SSID prefix; `SCAN` flag bit1), uses the channel named in the beacon, and reports the beacon timestamp (time since the AP started).
   - Open: flash and run `tools/pcb_rx_test.py` against the emulator; read `fcsFail`, the `tx diag` line and `heap` with the real drone.

11. **Both remotes and both drones detected (2026-12-02) [verified on the bench; no capture with both drones saved yet]:** the console finds both remotes over nRF (item 6, on the devkit: each listed with its own hop cycle and remote ID, and a lock credits only the selected remote's packets) and both drones over Wi-Fi **on the console PCB** (U3 scanning, U2 locking; drone #1 `78:53:d9:7a:d1:29`, drone #2 `f8:5d:59:74:d5:29`, see "Two remotes, two drones" in §4). Picking a drone in the app's source table works: U2 locks onto the one clicked. Open: resume after a lost controller lock; save a recording with both drones in the source table to `captures/`.

## 6. Dead ends (don't repeat)

- **Laptop Intel AX (iwlwifi, Alder Lake CNVi) in monitor mode:** only captured 1/5.5/6 Mbps legacy frames, and no video appeared in `captures/wifi_monitor/*.pcapng`. **The drone sent no frames at all in these captures** (0 frames with source `78:53:d9:7a:d1:29`, not even beacons or ACKs; every null frame the phone sent it was retried). So the missing HT data says nothing about the drone's PHY or about the Intel card's HT capture. The drone was off or not listening, not "sending HT we couldn't see".
- **PCAPdroid (VPN mode) on the phone:** the app binds its sockets to the Wi-Fi network (`NetworkManager.requestNetwork` with TRANSPORT_WIFI), so its traffic bypasses the VPN, and the VPN broke video. The capture contains only Instagram, Facebook and Google traffic.
- **Waydroid:** needed libhoudini (installed via `~/waydroid_script`; the image is VANILLA, x86_64 + ARM translation now). The app installs (`adb install-multiple` of the xapk splits) and launches, but then **exits on Google Play licensing** (`LicenseClient: Could not bind with the licensing service`). Fixing it would need a GAPPS image, device certification and a Play Store install. Not worth it: direct UDP from Python works.
- **Aurora Store:** `AppNotSupported` (the device profile was x86 and the image has no Play services).
- ~~**ESP32 as sniffer:** discussed and not pursued (serial bandwidth too low for full video).~~ Reversed 09-24: it works, at ~1.7 fps over the CP2102 serial link (§9 option B).

## 7. Files in this workspace

| Path | What |
|---|---|
| `tools/drone_probe.py` | Board-type/version query + 15 s dump of UDP/TCP streams. Writes `drone_*_stream.bin` to cwd. |
| `tools/drone_view.py` | Live viewer: keep-alive + reassembly → `ffplay`. `--save x.mjpeg` records. **[verified]** 2026-09-22: ran live, 1270 frames displayed cleanly. |
| `tools/drone_session.py` | Unattended logging session → `captures/session_<time>/` (notices, replies, info blocks, fps, summary). `--control` (props off) adds neutral control packets at 20 Hz across speed levels 0–2. Verified live 2026-09-22 (session 023408). |
| `tools/drone_motor_test.py` | Interactive props-off test: neutral packets at 20 Hz. `t` = takeoff/land toggle (bit0 1.5 s), space = emergency stop (bit1 1.5 s, also centres the sticks and cancels moves), `1`–`8` = one stick move for 3 s (throttle ±, yaw ±, pitch ±, roll ±), `a` = all 8 in sequence, `q` = quit (stop first). Logs to `captures/motor_<time>/`. Takeoff, land and stop verified live 2026-09-22. Stick moves only tested against a fake drone. |
| `tools/drone_fly.py` | **Flight controller GUI** (pygame): live video, HUD (link, fps, acks, battery?, FLYING/LANDED, auto-off timer), keyboard sticks (W/S throttle, A/D yaw, arrows pitch/roll), T takeoff/land, Space stop, 1-3 speed, H headless, R record, **C calibrate** (bit2 for 1 s, landed only), **trim** I/K pitch, J/L roll, U/O yaw (±2 per step, max ±16 steps, added after speed scaling, saved to `.drone_trim.json`), 0 reset trim. Logs to `captures/flight_<time>/`. Tested against `fake_drone.py` only. |
| `tools/dronelink.py` | Drone I/O library used by `drone_fly.py`: packet builder (with the app's speed scaling), heartbeats, 20 Hz control, video reassembly, status/ack parsing. |
| `firmware/drone_console/` | **Receive-only console firmware** combining the Wi-Fi and nRF sniffers over one binary serial protocol (`docs/console_protocol.md`). Wi-Fi promiscuous video lock + overheard-UDP forwarding (`wifi.cpp`, `sniff.h`), nRF24 receive/hop-follow task with on-chip XN297 decode (`nrf.cpp`, `xn297.h`), priority queue (`txq.h`), COBS/CRC framing (`proto.h`). **No transmit path** (WIFI_MODE_NULL + promiscuous, nRF PRIM_RX only). Pure-C modules have gcc host tests (`test/run.sh`) against golden vectors from real captures. **Built for esp32dev (flash 51.8 %) and host-tested 2026-09-30; not yet flashed/verified on hardware.** Envs since 2026-11-05: `esp32dev` (devkit / single chip), `pcb_lock` (PCB U2) and `pcb_scan` (PCB U3, `main_scan.cpp`); `scan.h` and `select.h` hold the scanner table and selection logic, host-tested. Host side: `console/` (Electron, in progress) or `tools/console_proto.py monitor`. `pio run -t upload` |
| `firmware/drone_emulator/` | **Bench emulator of the drone + remote (TRANSMITS; devkit only)** for testing a receiver with the drone at home. Soft AP `WE FONE FPV-emu<mac>` (open, beacon 1000 TU) replaying 4 real captured frames (`tools/emu_frames.py` → `src/frames.h`) as broadcast `@@` UDP at 802.11n MCS7 LGI HT20 like the drone, plus `0x66` status (5/s), `ff 53 54 08 XX` acks and ToDS phone `08`/`09` heartbeats; nRF24 sends XN297 `e2` (hopping 54/61/65/63, controls settable), `a0` + empty acks, and the ch 40 bind packet, with an encoder (`src/xn297_tx.h`) that reproduces all 148 valid captured frames bit for bit (`test/run.sh`). Serial line commands at 115200 (see `src/main.cpp`). **Boots in demo mode** (video with `retry 1`, status UDP, nRF remote+drone), because opening/closing the CP2102 port resets the ESP32 and loses any settings; `demo off` stops it. ESP-IDF limits found: unicast to an absent station caps it at ~3 fps (retries), and `esp_wifi_80211_tx` refuses both own sequence numbers (`en_sys_seq=false`) and the retry bit once the AP is up, so `retry N` sends plain copies |
| `tools/pcb_rx_test.py` | **Live receive test of the console PCB against the emulator** (22 tests: link, self-test, Wi-Fi lock/source/byte-exact video/reception/UDP forwarding/partial frames/snaps/manual channel/loss+rescan/channel follow, nRF bind/hop/telemetry/all controls/link loss/coexistence). nRF tests skip while the PCB reports no nRF chip. `--quick`, `--only`, `--clear-labels` (the PCB keeps no SSID label until power-cycled). Results in `captures/pcb_rx_test_<time>/` |
| `console/` | **Cross-platform receive-only console app** (Electron + React + TypeScript). Decodes and displays what `firmware/drone_console` forwards: live video, observed drone/pilot state, and hex+decoded Wi-Fi and nRF packet panes. TS decoders are ports of `dronelink.py`/`nrf_decode.py`/`jpegpatch.py`, checked against the golden vectors (25 vitest cases incl. an end-to-end `.dcap` replay). Web Serial auto-selects the ESP32 by USB id; never transmits. `npm test` / `npm start` / `npm run make`. **Built + tested 2026-09-30; the live GUI needs a display and a flashed board (untested on hardware).** See `console/README.md`, `docs/console_trip.md` |
| `tools/console_proto.py` | Python reference codec for the console serial protocol + a `monitor` bring-up CLI. Tests: `tools/test_console_proto.py` |
| `tools/gen_console_vectors.py` | Runs the existing decoders over real captures to emit golden vectors (`console/test/vectors/*.json`, `firmware/drone_console/test/vectors.h`) that keep the firmware and app faithful |
| `tools/captures_to_dcap.py` | Turns existing captures (nRF, flight, video snapshots) into a `.dcap` the console can replay offline; also builds the tiny test fixture |
| `firmware/nrf24_sniffer/` | PlatformIO firmware (classic ESP32 + nRF24L01+, own register driver, no RF24 library). Serial commands at 921600 baud: `i` register dump + chip check, `s` RPD carrier scan (hit counts per channel), `r` receive with any rate, address width (incl. the 2-byte trick), address, channel list/hop dwell, payload length and CRC; prints `P <us> <ch> <hex>`. `pio run -t upload` |
| `tools/nrf_sniff.py` | Host side of the nRF24 sniffer: `scan` (carrier map) and `rx` (capture, decoded live), writing `captures/nrf_<mode>_<time>/`. `decode <packets.txt>` summarises a capture |
| `tools/nrf_decode.py` | XN297 standard/enhanced decoder with scrambling (CRC search, tables from DIY-Multiprotocol XN297_EMU), nRF24 ESB CRC search, and `describe()` for the bind/remote/drone payloads (sticks, speed, button flags, drone flight state). Tests: `tools/test_nrf_decode.py` (real captured frames) |
| `firmware/esp32_sniffer/` | PlatformIO firmware for a classic ESP32 (CP2102 board): passive promiscuous sniffer. **v2 (2026-09-28) detects by payload only:** it hops channels (200 ms dwell), locks where it hears valid `@@…##` packets from any transmitter in any direction (any UDP port), and tracks each sender MAC as a "source" (confirmed once a whole frame is heard; up to 4). The SSID prefix and the drone MAC are only labels (`known=1`, cleared with `k0`). v1 found the channel from the drone's beacon and only accepted frames from its MAC. Prints per-second capture stats (MCS, RSSI, 802.11 seq capture %, video packets, frames completed) and sends whole reassembled frames over serial at 921600 baud. `pio run -t upload`. Parser `src/sniff.h` has a gcc host test in `test/`. Verified on the drone 2026-09-24 (35/35 byte-identical JPEGs, see §9 option B) |
| `tools/esp32_sniff.py` | Host side of the ESP32 sniffer. Optionally acts as the normal client (heartbeats) and keeps the directly received JPEGs as ground truth; logs the ESP32 stats (`stats.csv`) and per-source stats (`sources.csv`), saves sniffed JPEGs and checks each is byte-identical to a directly received frame. **`--stream`** = live view for demos (payload-only detection, until Ctrl-C; lets `drone_fly.py` stay the client if it is open). `--forget-known` clears the SSID/MAC labels, `--client-gap A:B` pauses heartbeats, `--selftest` checks the board without the drone. Refuses to share :8888 with another client and warns if the laptop isn't on the drone's subnet. Logs to `captures/esp32sniff_<time>/` |
| `tools/esp32_detect_trip.sh` | One offline trip for firmware v2: self-test, then sniffing with labels cleared (must still find the drone by its video, byte-checked), labels on, and a heartbeat pause to test video loss → rescan → relock. Writes `captures/esp32detect_<time>.txt` |
| `tools/jpegpatch.py` | Partial-frame patcher: counts decodable MCUs in a truncated baseline JPEG (Huffman walk, stdlib), pastes them onto the previous picture (ffmpeg decode/encode). Used by `esp32_sniff.py`. Could also stop `dronelink.FrameAssembler` dropping frames |
| `tools/fake_drone.py` | Local drone simulator (127.0.0.1) for offline work. Flags forbidden or malformed packets as VIOLATIONs. |
| `tools/test_*.py` | `.venv/bin/python -m unittest discover -s tools -p "test_*.py"` (binds ports 8081/8888). |
| `captures/drone_stream/drone_udp_stream.bin` | Raw concatenated UDP video packets (15 s), the source of §3 |
| `captures/wifi_monitor/` | Monitor-mode pcaps + text/CSV exports (not useful for video, see §6) |
| `captures/phone/PCAPdroid_*.pcap` | Phone VPN capture (no drone traffic) |
| `videos/sniffed_drone_video.mp4`, `media/drone_frame.jpg` | Decoded video from the capture |
| `apk/WF+FPV_2.5_APKPure.xapk` | Older, higher-rated "WF FPV" app (`com.lwcx.wffpv2`, Lewei SDK, 192.168.0.1 camera). Same HY flight protocol, different Wi-Fi board. See §4 |
| `decompiled/wf_fpv_v1/` | Ghidra output + ARM64 disassembly of the HY builder/parser from its `liblewei_uartprotol.so`, plus the DWARF bitfield layout |
| `apk/wf_fpv_v2/WF_FPV_V2_1.1.7_APKPure.xapk` | App bundle (`com.vison.macrochip.wffpvv2`). Signer SHA-256 `abe82805…9e052` (CN=macroship, Shenzhen), with a Google Play source stamp |
| `apk/wf_fpv_v2/native/libvison_main.so` | Native stream/depacketizer lib (arm64, stripped). Frame-header parser checked (see video info block); the rest is ffmpeg/libyuv decode and on-board tracking helpers. |
| `decompiled/jadx_sources/` | jadx 1.5.6 output (`--no-res`). Key dirs: `com/vison/baselibrary/{base,connect,helper}`, `com/vison/macrochip/hsfly/{activity,thread,app}` |

To re-decompile: download jadx from `github.com/skylot/jadx/releases`, unzip the xapk, then `jadx -d out --no-res com.vison.macrochip.wffpvv2.apk`. The Android SDK is at `~/Android/Sdk` (adb, apksigner).

## 8. Environment notes

- Pop!_OS, kernel 7.1, fish shell, Wi-Fi interface `wlp0s20f3` (monitor: `wlp0s20f3mon`). ffmpeg/ffplay/capinfos installed. No tshark, no scapy.
- Joining the drone Wi-Fi drops internet access on the laptop.

## 9. Getting the video without joining the drone (Pi / SDR plan; ESP32 sniffer built and verified)

Why bother: the laptop loses internet while it's joined to the drone, and a Pi could sit closer to the drone or run unattended. These notes look at what an SDR can and can't do here, and at simpler Pi setups that get the same result. Only the video format (§3) is **[verified]**. The rest is general radio/hardware knowledge, not yet checked against this drone.

### What the video looks like on the air

- It's ordinary 802.11 Wi-Fi: the drone's AP on a 20 MHz 2.4 GHz channel (**the channel changes**: 10 on 09-17, 2 on 09-22, see §2), carrying unicast UDP to `<client>:8888`, ~5.3 Mbit/s, 1400-byte packets, ~43 packets per JPEG frame, ~13.75 frames/s (≈ 590 packets/s).
- **The network is open, with no WPA.** So anything that can demodulate the 802.11 data frames gets plaintext IP/UDP. No key or handshake capture is needed. Our `@@ … ##` reassembler (`dronelink.py`) works unchanged once the UDP payloads have been pulled out.
- **Someone still has to request the stream.** The drone only sends video after a client sends `08`/`09` with its IP plus the heartbeats (§3). A purely passive receiver sees nothing unless the phone, the laptop or the Pi itself is connected and asking.
- **[verified] The video is 802.11n HT20, single stream, MCS 7** (64-QAM, rate 5/6, 65 Mbit/s, long guard interval). `iw station dump` on 09-24 at −40 dBm showed `rx bitrate: 65.0 MBit/s MCS 7`, and the beacon carries HT capabilities/operation. 52.7 MB came in over 76 s, ≈ 5.5 Mbit/s, which matches the video rate in §3. The drone's rate control will probably drop to a lower MCS as range or signal gets worse. That hasn't been measured.
- Consequences:
  - The sniffer or decoder **must handle HT**. Legacy-only receivers (gr-ieee802-11) can't decode the video frames.
  - MCS 7 is the hardest HT20 rate to demodulate, at roughly 25 dB+ SNR. Close range makes it easy: −40 dBm is plenty.
  - At 65 Mbit/s a 1400-byte packet is only ~0.2 ms on air, so the video occupies < 10 % of the channel.

### Option A: Pi as a normal Wi-Fi client plus relay (no SDR) [recommended]

- The Pi joins `WE FONE FPV-7ad129` with its built-in Wi-Fi (or a USB adapter with a better antenna) and runs `dronelink.py` as the client, doing heartbeats, the video request and control.
- It forwards the reassembled JPEGs (or the raw UDP) and the telemetry to the laptop over **Ethernet**, or over a second Wi-Fi interface on the normal network. The laptop keeps its internet, and the flight GUI talks to the Pi instead of `172.16.10.1`.
- 5.3 Mbit/s is trivial for any Pi 3B+/4/5. The extra latency is one LAN hop, a few ms.
- This is also the only option that can **fly** the drone, because the other two just listen.

### Option B: Pi plus a monitor-mode Wi-Fi adapter (passive sniffing, still no SDR)

- A USB adapter whose driver does real monitor mode, including HT frames, set to the drone's current channel, HT20. Well-known choices are AR9271 (`ath9k_htc`), MT7612U (`mt76`) and RTL8812AU (out-of-tree driver). The Pi 3B+/4 built-in chip can also do monitor mode with the **nexmon** firmware patch.
- Capture with `tcpdump -i mon0 -w x.pcap` (or live), then filter data frames from BSSID `78:53:d9:7a:d1:29` → strip radiotap + 802.11 header + LLC/SNAP → IPv4 → UDP dst port 8888 → existing reassembler.
- **Retries:** a sniffer sees the drone's 802.11 retransmissions as well. Drop duplicates by the 802.11 sequence number (Retry bit set). A frame the sniffer misses on every try means one lost UDP packet, i.e. one dropped JPEG frame. Sit the sniffer close to the drone.
- Useful for watching the **phone app's** video session without touching it, but it still needs a client requesting the stream (see above).
- **[verified] ESP32 passive capture works.** Run `captures/esp32sniff_20260924_090703`, 21 s, done with `firmware/esp32_sniffer` + `tools/esp32_sniff.py`. The ESP32 sat next to the laptop, and the laptop was the client:
  - **35/35 sniffed JPEGs were byte-identical** to the frames the laptop received directly. So a passive, never-associated receiver gets the video, with no key or handshake needed.
  - The ESP32 locked to ch 2 within 1.5 s (from data frames) and heard ~600 drone frames/s at −50 dBm. 10,437 were HT MCS 7, 3 were MCS 6, and 5 were non-HT (beacons). Every data frame was **A-MPDU aggregated**, long GI, BCC (no LDPC), 20 MHz. The ESP32 delivers the aggregated subframes individually, so aggregation is no problem.
  - 802.11 sequence capture was 99.4 %, with ~10 % of frames being retries. 0 bad or truncated video packets.
  - **The radio can rebuild ~75 % of frames** (217 completed vs 286 received directly, ≈ 10 fps). This matches 0.994^43 ≈ 77 %: one missed packet out of ~43 loses the whole JPEG.
  - **The serial link is the bottleneck:** 1.7 fps delivered. The board's CP2102 (original, not -N) moves ~89 KB/s at 921600 baud and fails at 1 M/1.5 M/2 M/3 M baud (self-test 0/5).
  - Faster options: an ESP32-S3 with native USB (~1 MB/s CDC) should carry the ~10 fps the radio rebuilds. Or the ESP32 could keep just the frames it needs.
  - Beacons: 18 in 21 s, which fits the 1000 TU interval.
- **How passive discovery works, packet by packet (firmware v2) [verified 2026-09-28]:**
  0. *Precondition:* a client on the drone's network sends `08 <its IPv4>` and `09 <its IPv4>` to drone:8080 once a second. The drone streams only while these arrive and stops ~3 s after the last one.
  1. *Channel search:* promiscuous mode, management + data frames, HT20. Dwell 200 ms per channel, 1→13. At ~600 video frames/s, one dwell on the right channel is enough; lock took 0.7–0.8 s in every drone run. Stay locked while video keeps arriving; rescan after 5 s without it.
  2. *802.11 header:* Frame Control type = 2 (data). Skip Protected (bit 6 of FC byte 1: payload encrypted) and null subtypes (subtype bit 2). Header is 24 bytes, +6 for 4-address (ToDS+FromDS), +2 for QoS (subtype bit 3), +4 if QoS and the Order bit (+HT Control) is set. Transmitter = addr2 (bytes 10–15), whatever the direction. Sequence number = bytes 22–23 >> 4.
  3. *LLC/SNAP:* the next 8 bytes must be `aa aa 03 00 00 00 08 00` (IPv4).
  4. *IPv4:* version 4, protocol 17 (UDP), header length IHL×4. Any addresses.
  5. *UDP:* any port (the drone uses dst 8888 for video, 8081 for status). The payload goes to the video check.
  6. *`@@` check:* bytes 0–1 = `40 40`; total length (bytes 6–7, LE) ≥ 10 and ≤ UDP payload length, with `23 23` (`##`) as its last two bytes; packet count (byte 4) 1–64; index (byte 5) < count; payload ≤ 1390 bytes. Passing all of this by chance is vanishingly unlikely; the 90 s bench run over busy home channels found 0 false sources.
  7. *Source:* the first passing packet creates a source keyed by addr2 (up to 4, least recently heard evicted). Frames from that MAC are counted from then on, including its beacons.
  8. *Confirmation:* a source is confirmed when every index 0..count−1 of one frame counter (byte 2) has been heard. Only confirmed sources feed snapshots. In practice this took 1–12 s depending on reception.
  9. *Frame out:* packets are collected by index, reordering and 802.11 retries are harmless. A complete frame (or, after 250 ms without one, the gap-free prefix 0..k−1) goes to the laptop over serial as `J src=<mac> ctr= cnt= got= … len= sum=` plus the raw payloads. The laptop strips the 44-byte info block (starts `00 00 01 a1`, byte 10 = frame no.) and cuts from `ff d8 ff` to the last `ff d9`.
  10. *Labels:* only after detection: `known=1` if addr2 equals a BSSID whose beacon SSID starts `WE FONE FPV` (or the built-in `78:53:d9:7a:d1:29`).
- **Payload-only detection (firmware v2, 2026-09-28):** a transmitter counts as a video source if it sends an unencrypted IPv4/UDP packet whose payload passes the `@@` checks (`@@`, length field landing exactly on `##`, 1 ≤ count ≤ 64, index < count). It is confirmed once every packet of one frame counter has been heard. No SSID, MAC or port is assumed. Limits: open networks only (encrypted payloads can't be checked), someone must be requesting the stream, only this `@@` format, and only 2.4 GHz HT20. **[verified] No false positives on the bench:** 90 s hopping all 13 channels at home, no drone, labels cleared: 0 sources, never locked (`captures/esp32sniff_20260928_010349`). **[verified] On the drone (2026-09-28, `captures/esp32detect_20260928_011858.txt`):**
  - With the SSID/MAC labels cleared, the ESP32 locked ch 2 **from video alone in 0.7–0.8 s** in every run (4 runs), learned `78:53:d9:7a:d1:29` as an "unknown device", and confirmed it within 1–12 s (a whole frame heard). With labels on, the same source showed `known=1`.
  - Ground truth still holds: 52 sniffed JPEGs byte-identical, 161 partial prefixes matching exactly, 0 corrupt, 0 bad `@@` packets. Two earlier manual runs (`esp32sniff_20260928_011524`, `011555`) show 6 `corrupt`: both came right after the direct feed dropped to 0 fps (another client took :8888), so each sniffed frame was compared with a direct frame ~18.6 s older that had the same wrapped 1-byte frame number. A check artifact, not corruption; `lookup` now only compares with direct frames < 5 s old.
  - Reception was worse than on 09-24: RSSI −58…−77 dBm (vs −40…−50) and only ~14 % of frames completed (vs 75 %). ESP32 placement probably differed. (The 82–88 % "seq capture" these runs printed is unreliable: the v2 tracker fed every data frame into one sequence counter, and one stray jump made later frames count as duplicates. Fixed 09-28: video frames only, resync when > 64 behind.)
  - **Unexplained dropouts** in 2 of the 7 drone runs that had a direct client for comparison (`esp32sniff_20260928_012041` at 34.7 s and 63.7 s, `esp32sniff_20260928_013056` at 46–55 s): the ESP32 goes from ~500–600 video pkts/s to ~0–10 for 5–20 s while the drone keeps streaming 14 fps to the laptop. The drone's beacons still come through. In 013056 the few frames heard carry the same sequence space with ~650 numbers/s skipped, and look identical to good frames (MCS 7, A-MPDU, −57 dBm, steady). So the ESP32 misses ~98 % of the same stream rather than hearing a different one. Never seen on 09-24. Cause unknown. Candidates: the drone sometimes sends in a mode the ESP32 can't demodulate (e.g. HT-greenfield preamble or STBC; the ESP32 only reports frames it decodes, so this needs a monitor-mode card with radiotap flags to check), or ESP32 RX buffer exhaustion on some A-MPDU pattern. Relock after a real loss worked (ch 2 relocked 0.4 s after the stream resumed).
- **The drone stops streaming ~3 s after the last heartbeat [verified 2026-09-28, `esp32sniff_20260928_013056`]:** with heartbeats (`08`/`09`) paused at 25 s, direct video continued to 28 s and was 0 by 28.9 s. It resumed within ~1 s of the first heartbeat at 45 s (no re-handshake). The ESP32 reported "video lost" 5 s after the stream stopped, hopped, and relocked ch 2 at 45.4 s.
- **`--stream` live view [verified 2026-09-28, `esp32sniff_20260928_013942`]:** with `drone_fly.py` holding :8888, the script left it as the client, cleared the labels and showed the sniffed feed; 126 snapshots in ~2 min. It locked at 21.7 s because no video was on the air before that (0 drone frames on each pass over ch 2 at 3.4/11.4/19.4 s, most likely `drone_fly` re-establishing its heartbeats after the laptop rejoined the drone at 01:39:30). A 6 s gap at ~111 s can't be classified (no direct feed to compare).
- **Presentation:** `presentations/technical/drone_discovery_protocol.pptx` walks through this discovery chain byte by byte (same style as `presentations/technical/drone_status_update.pptx`); its generator is `docs/deck_src/build_discovery_deck.js` (pptxgenjs, see the file header).
- **Two clients on one laptop don't both get video [verified 2026-09-28]:** `dronelink._udp_listener` binds :8888 with SO_REUSEADDR, so a second program (e.g. `esp32_sniff.py` while `drone_fly.py` is open) binds too, and Linux hands each unicast datagram to only the newest socket. `drone_fly`'s feed froze during each sniff run and resumed between them. `esp32_sniff.py` and `esp32_detect_trip.sh` now refuse to start a client when :8888 is taken (use `--no-client`).
- **JPEG structure and partial frames [verified on snapshots]:** baseline, 1184×656, 4:2:0 (16×16 MCUs, 74×41 = 3034), Huffman, **no restart markers (no DRI/RST)**. So a missing packet desyncs the entropy stream and nothing after the first gap decodes. Zero-filling the gap doesn't help (checked with ffmpeg). Everything *before* the gap decodes exactly: a truncated decode is byte-identical to the full decode in the complete MCU rows. Each 1390-byte packet is roughly one MCU row (41 rows, ~43 packets).
  - **Partial-frame patching [verified on the drone 2026-09-28]:** if no complete frame arrives within 250 ms, the firmware sends the leading run of packets 0..k-1 of an incomplete frame. Across all 09-28 runs, 290 of 321 partial prefixes could be checked against a direct frame and all 290 matched byte for byte (0 `prefix_mismatch`). 74 (23 %) hit `patch_error` (nothing decodable, usually a very short prefix).
  - `tools/jpegpatch.py` walks the Huffman data to count the complete MCUs in that prefix. It lands exactly on the last bit of full frames. It then pastes those MCUs onto the last good picture.
  - With a direct client, each prefix is checked byte for byte against the start of the same frame (`prefix_match`).
- **Host must never stop reading the serial port [verified 2026-09-24]:** the CP2102 link has no flow control. If the script stalls (e.g. a blocking write of a >64 KB frame into the ffplay pipe), the kernel buffer overflows and bytes vanish. Symptom: alternating `serial transfer error`s, with the JPEG data showing up as `esp32 raw` text lines. Reproduced with the self-test: direct reads + a 2.5 s stall per frame gave 1/5 intact. `esp32_sniff.py` now reads on its own thread (`SerialPump`) and feeds ffplay through a drop-old queue, which gave 5/5 intact with the same stall. Detailed scenes make ~77 KB frames (56 packets), so the self-test now uses 56-packet frames.
- The Intel AX card might work already. The §6 capture didn't really test it, because the drone wasn't transmitting. Retry it while the drone is streaming before buying an adapter.

### Option C: Pi plus an SDR (what the question asked)

What the SDR has to do: take 20 MHz of spectrum at the drone's channel centre (2417 MHz for ch 2, 2457 MHz for ch 10), demodulate **HT20 OFDM at MCS 7**, decode the FEC and output MAC frames. After that it's the same pipeline as option B.

| SDR | Can it do this? |
|---|---|
| RTL-SDR (R820T/R828D) | **No.** The tuner tops out around 1.7 GHz and it only samples ~2.4 MS/s. 2.4 GHz Wi-Fi is out of reach. |
| HackRF One | **Yes, the cheapest one that works.** 1 MHz–6 GHz, **max 20 MS/s at 8 bits**, which is exactly one 20 MHz channel with no oversampling margin. That's enough for HT20 single-stream (56 subcarriers, ~17.8 MHz). MCS 7 is 64-QAM, and with 8-bit samples and no oversampling it needs a clean, strong signal, so keep the HackRF within a few metres and set the gain so it doesn't clip. |
| PlutoSDR / LimeSDR Mini | The RF front end covers it (12-bit, ≥ 20 MHz bandwidth), but USB 2 throughput limits the sustained rate. Check that 20 MS/s runs without drops before relying on it. |
| bladeRF 2.0 micro / USRP B200/B210 | **Yes, comfortably.** 12-bit, ≥ 56 MHz bandwidth, USB 3. This is what the open-source 802.11 receivers are usually tested on. |
| Zynq SDR board running **openwifi** (e.g. ADRV9361-Z7035, antsdr E310) | **Yes, and live.** The whole 802.11a/g/n PHY runs in the FPGA and shows up in Linux as a normal Wi-Fi interface with monitor mode. That makes it option B on SDR hardware, but it replaces the Pi rather than plugging into it. |

**Why a Pi can't decode this live:**
- Raw IQ at 20 MS/s × 2 × 8-bit = **40 MB/s** (80 MB/s at 12-bit). A Pi 4/5 can move that over USB, but software OFDM decoding (sync, channel estimation, Viterbi) at 20 MS/s in real time is a struggle on a desktop x86 CPU. On a Pi's ARM cores it won't keep up.
- So the realistic Pi + SDR workflow is **record now, decode later**: the Pi dumps IQ to a USB 3 SSD (an SD card is too slow, and 40 MB/s is ~2.4 GB per minute). The laptop then decodes offline to a pcap and extracts video as in option B. That's fine for evidence gathering, but it isn't FPV.

**Decoder software (offline, on the laptop):**
- **gr-ieee802-11** (Bastian Bloessl, GNU Radio): **won't work for the video.** It's 802.11a/g/p only, and the video is HT MCS 7. It could only decode the drone's legacy-rate frames (beacons, some management).
- **HT-capable options:** gr-ieee80211 (Zelin Yun, a/g/n/ac receiver; check that it supports HT20 SISO from a 20 MS/s file), MATLAB WLAN Toolbox (reads HT/non-HT waveforms from recorded IQ), or openwifi's receiver running on its own hardware.

**Rough capture recipe (HackRF, untested):**
```
iw dev wlan0 scan | grep -A5 7a:d1:29        # find the channel first (Pi built-in Wi-Fi)
hackrf_transfer -r drone.iq -f 2417000000 -s 20000000 -b 20000000 -l 24 -g 20 -a 0
# 8-bit interleaved I/Q. Tune -l/-g so the burst peaks stay well short of clipping.
# Convert to complex float for GNU Radio, run the decoder's file-source flowgraph → pcap → UDP:8888 → reassembler.
```

### Minimum hardware per option

| Option | Minimum kit | Notes |
|---|---|---|
| A: client + relay | **One Pi Zero 2 W** (2.4 GHz 802.11n built in) + a micro-USB data cable to the laptop | USB gadget mode (`g_ether`) gives the laptop a network link over the cable, and the cable powers the Pi, so there's no Ethernet or separate supply. The Pi talks to the drone on Wi-Fi and the laptop keeps its own Wi-Fi for internet. Any Pi 3B+/4/5 works the same, with Ethernet instead. |
| B: passive sniff | Pi Zero 2 W / 3B+ / 4 + nothing else (built-in chip with **nexmon** monitor mode), or + one monitor-mode USB adapter if nexmon is unreliable | Try the laptop's Intel card first (see above). It may make B free. |
| C: SDR | **Pi 4 (4 GB) or Pi 5** + **HackRF One** + a **2.4 GHz antenna with an SMA-male plug** + **USB 3 SSD** (≥ 100 MB/s sustained writes) + official PSU (Pi 4: 3 A, Pi 5: 5 A/27 W, since the HackRF draws ~0.5 A from USB) | The HackRF's usual ANT500 telescopic antenna is only rated to ~1 GHz. Most Wi-Fi antennas are **RP-SMA**, which doesn't mate with the HackRF's SMA jack, so get an SMA one or an adapter. The Pi's built-in Wi-Fi finds the channel. Decoding happens on the laptop. A Pi 3 or Zero can't sustain 40 MB/s to disk, and neither can an SD card. |

Now that HT MCS 7 is confirmed: no extra hardware is needed for it, but the decoder in option C must be HT-capable, and a monitor-mode adapter in option B must capture HT frames.

### Verdict

- **For live video on the Pi:** use option A (client + relay), or B if it has to be passive. Both need hardware that costs tens of dollars and reuse `dronelink.py`.
- **An SDR is only worth it** for looking at the physical layer (rates, timing, what the drone does on link loss at the RF level), or if the adapter route fails for some reason. HackRF + offline decode is the cheapest way in. openwifi is the only way to get SDR-based *live* decoding.
- **A better use of a HackRF on this project is the physical remote** (§4, open question 6): a GFSK link ~1.5 MHz wide at 2408–2472 MHz sits well inside what HackRF handles, and `inspectrum` / URH can recover the bits from a recording. An nRF24L01+ / XN297Dump setup is still cheaper for decoding it.
