# Team RF2 showcase video, idea 3: slides only

**Target: 9:40 as written, under 9:50 exported** (hard limit 10:00). The whole video is one slideshow, `showcase_slides.pptx`, recorded slide by slide by the person who did the work. There's no film day, no talking heads, no B-roll and no live demo. Idea 2's three demos are now **scenario slides** built from real console recordings and bench logs, played back in our own app and captured as screenshots.

**Who presents what.** Every slide is presented by the person whose work it shows, in the first person, and nobody presents a teammate's work. Shared slides (title, how it works, results) have one short line from each person about their own part. Joe (team lead) also opens with the problem and closes with the conclusions.

| Person | Own slides | Shared slides | Speaking |
|---|---|---|---|
| Luisa | 3 (mechanical design), 6–7 (antenna, range estimate) | 1, 4, 18 | ≈ 1:36 |
| Luke | 8 (splitter), 9 (receiver board), 10 (RF validation) | 1, 4, 18 | ≈ 1:47 |
| Neil | 5 (Scenario 1), 13–15 (Wi-Fi, detection, remote), 16–17 (Scenarios 2–3) | 1, 4, 18 | ≈ 3:36 |
| Joe | 2 (problem), 11–12 (power design, validation), 19–20 (conclusions, close) | 1, 4, 18 | ≈ 2:24 |

The order follows the ECEN 404 final-presentation template: title → summary → integrated system → each member's design and validation in signal order (antenna → splitter and board → power → firmware and software, with the scenarios after the material they depend on) → integrated results → conclusions → close.

If the exported video runs past 9:50, cut in this order: the field-flight sentence of §5, the speed-setting clause of §14, then the bring-up issues sentence of §7.

**How it gets made.** Each person records their own deck in `teammember_slides/` and the editor cuts the four exports together using `teammember_slides/ASSEMBLY.md`. Spoken lines are in quote blocks, timed at 150 words a minute. Read each one aloud with a stopwatch before recording; if it runs long, cut words, not pauses.

---

## Timeline

| Time | Len | Slide | Segment | Speaker |
|---|---|---|---|---|
| 0:00–0:10 | 10 s | 1 | Names | Team RF2 (all four) |
| 0:10–0:45 | 35 s | 2 | Problem and solution | Joe |
| 0:45–1:12 | 27 s | 3 | The finished system: mechanical design | Luisa |
| 1:12–2:00 | 48 s | 4 | How it works | Team RF2 (Joe, Luisa, Luke, Neil) |
| 2:00–2:35 | 34 s | 5 | Scenario 1: detection with no setup | Neil |
| 2:35–3:33 | 58 s | 6–7 | Antenna design, validation and range estimate | Luisa |
| 3:33–4:06 | 33 s | 8 | Wilkinson splitter | Luke |
| 4:06–4:40 | 34 s | 9 | Receiver board and bring-up | Luke |
| 4:40–5:05 | 25 s | 10 | RF validation | Luke |
| 5:05–5:40 | 35 s | 11 | Power design | Joe |
| 5:40–6:07 | 27 s | 12 | Power validation | Joe |
| 6:07–6:41 | 34 s | 13 | Decoding the drone's Wi-Fi | Neil |
| 6:41–7:09 | 28 s | 14 | Finding drones passively | Neil |
| 7:09–7:45 | 36 s | 15 | Decoding the remote's radio | Neil |
| 7:45–8:10 | 24 s | 16 | Scenario 2: the pilot's sticks | Neil |
| 8:10–8:42 | 32 s | 17 | Scenario 3: more than one drone | Neil |
| 8:42–9:18 | 36 s | 18 | Integrated results | Team RF2 (Luisa, Luke, Neil, Joe) |
| 9:18–9:36 | 18 s | 19 | Conclusions | Joe |
| 9:36–9:40 | 4 s | 20 | Close | Joe |

Lengths are the spoken words at 150 words a minute plus about 0.8 s per slide for the pause and the slide change; each slide's notes header repeats its own length.

---

## 0 · Names · Luisa, Luke, Neil, Joe, slide 1

**Slide 1.** Title: Team RF2, passive drone detector, the four members with their subsystems, the sponsor, and the detector set up outdoors. Each person records only their own line; the four clips play back to back.

> **Luisa:** I'm Luisa Garza Valdes.
>
> **Luke:** I'm Luke Bollenbacher.
>
> **Neil:** I'm Neil Aylor.
>
> **Joe:** And I'm Joseph Stefanski. We're Team RF2, and this is our passive drone detector.

## 1 · Problem and solution · Joe, slide 2

**Slide 2.** A bar chart of drone sightings near U.S. airports reported to the FAA, per quarter (5,357 from Oct 2023 to Sep 2026). Beside it: Gatwick 2018, the 2.4 GHz band, why low-cost (the $1,000–4,000 commercial horn), and the three things the detector does.

> The FAA receives more than a hundred reports a month of drones near U.S. airports, and in 2018 drone sightings closed London's Gatwick Airport for thirty-three hours. Our sponsor, the IEEE Microwave Theory and Techniques chapter at Texas A&M, asked us for a low-cost 2.4-gigahertz horn antenna, instead of a commercial one costing one to four thousand dollars. Once it worked, we gave it a job: a detector that finds a drone, shows what its camera sees and what its pilot is doing, and never transmits.

## 2 · The finished system: mechanical design · Luisa, slide 3

**Slide 3.** The detector set up outdoors with its parts labelled, the system rendering, the enclosure design, and the horn during assembly.

> I built the detector's mechanical side, shown here set up outdoors. The horn is laser-cut acrylic lined with aluminum, with a 3D-printed flange. It sits on a tripod mount that pans a full circle, with an adjustable tilter to aim it. I also designed the enclosure that holds the receiver boards and the battery, so the whole detector packs up and runs in the field.

## 3 · How it works · Joe, Luisa, Luke, Neil, slide 4

**Slide 4.** System diagram: the Wi-Fi link into the horn, splitter and the two ESP32s (U3 scans, U2 locks); the remote's link into the nRF24 on its own antenna; the console; and the power path for wall and battery operation. Four voices, each on their own block, in signal order after Joe's opening.

> **Joe:** The drone has two radio links: video and status over Wi-Fi, and stick commands from the remote on a radio that hops between four channels. We listen to both, on hardware my power system runs from the wall or a 12-volt battery.
>
> **Luisa:** The Wi-Fi comes in through my horn, aimed from its tripod.
>
> **Luke:** My splitter divides it between the two ESP32s on my receiver board, and the nRF24, on its own antenna, hears the remote.
>
> **Neil:** In my firmware, one ESP32 sweeps all thirteen channels and reports every drone, the other locks onto the one the operator picks, and the nRF24 follows the remote's hops. It all reaches my desktop app over USB, and nothing in the system can transmit.

## 4 · Scenario 1: detection with no setup · Neil, slide 5

**Slide 5.** Four zoomed crops of one console recording (2026-11-30): (1) the status bar and empty source table while sweeping, (2) the same after locking on channel 2, (3) the drone's camera, (4) the decoded Wi-Fi packets: battery, flight state, and the pilot's phone asking for video.

> Our first end-to-end scenario is detection with nothing configured: no network name and no address, only the video format this drone family uses. This is a recording from November 30th, played back in our app. The source table starts empty while the receiver sweeps. When the pilot opens the drone's video on a phone, the detector locks on channel 2 at about minus 45 dBm and the camera appears, followed by the decoded traffic: battery, flight state, and the pilot's phone asking for video.

## 5 · Antenna · Luisa, slides 6–7

**Slide 6.** The finished horn and tripod, side profiles of the ECEN 403 horn and the detector horn drawn to scale (22.0 → 15.3 in), the −30.5 % / −40.8 % / −79 % cards, and a strip with the three design steps: MATLAB → Ansys, copper tape → aluminum, the $22 flange coating.

**Slide 7.** The simulated gain pattern, cards for 18.75 dBi (simulated) and 17.61 dB return loss (measured on this horn), and the link budget behind the range estimate.

> I designed the antenna: a pyramidal horn fed through a WR-340 waveguide adapter. I optimized its dimensions in MATLAB and verified them in Ansys. Our first lining, copper tape, simulated with a severe impedance mismatch, so I switched to aluminum; coating the 3D-printed flange cost twenty-two dollars. For the detector, I redesigned the horn to be 30 percent shorter and about 79 percent lighter. It simulates at 18.75 dBi against a 15 dBi requirement, and on the network analyzer it measured a 17.6 dB return loss: less than 2 percent of the power is reflected. We haven't measured the detection range yet, so I budgeted it: with this gain, an ESP32 should hear the drone from about 400 meters to a kilometer, nearly five times its stock antenna. In the field, it kept the drone as we flew it high overhead.

## 6 · Wilkinson splitter · Luke, slide 8

**Slide 8.** Splitter design cards, the layout, the EM current density, the simulated S-parameters, and the isolation-resistor design-space map (100 Ω, −23 dB worst case at 2.4 GHz).

> I designed the two boards between the horn and the software. One horn has to feed two receivers, so the first is a Wilkinson power splitter: two 70.7-ohm quarter-wave arms and a 100-ohm isolation resistor, on Rogers RO4350B, far cheaper than RO5880. At 2.4 gigahertz the traces themselves act as circuit elements, so I co-simulated the layout in Keysight ADS Momentum, then swept the isolation resistor: 100 ohms keeps the worst of output match and isolation near minus 23 dB.

## 7 · Receiver board and bring-up · Luke, slide 9

**Slide 9.** The KiCad render and the assembled board with U2, U3 and J1 labelled, the bring-up checks, and each issue found at bring-up with its fix.

> The second is the receiver board, which I designed in KiCad: two ESP32 modules with external-antenna connectors, U3 to scan and U2 to lock, plus a socket for the nRF24. At bring-up there were no shorts, and both ESP32s booted and flashed three times out of three. Bring-up also turned up a few layout issues, and each got a fix: an external 3.3-volt supply and USB adapter, the nRF24 mounted mirrored, and a UART between the chips over the one trace they share.

## 8 · RF validation · Luke, slide 10

**Slide 10.** The enclosure, the simulated S-parameters, the VNA isolation trace with the −9.66 dB marker called out, and the simulated / measured / needed isolation table.

> On the network analyzer, the splitter's outputs measured 9.66 dB of isolation. That's below the 27 dB we simulated, because we measured before the ground tabs were soldered, and below our original 20 dB spec, but two radios that only receive need about 9. In the integrated test, the drone's Wi-Fi video came through the horn and splitter to the board.

## 9 · Power design · Joe, slide 11

**Slide 11.** The power chain, the charger and buck board designs, and the two design changes (flyback → off-the-shelf transformer; the first buck board → twin TI converters with a 5 V headroom rail).

> I designed the power system so the detector runs anywhere. A charger board turns 120-volt wall power into 12 volts, either charging a 12-volt, 10-amp-hour battery or running the system directly. I first planned a flyback converter, but its custom transformer was out of scope, so I used an off-the-shelf transformer. My first buck converter never started on its board, so I designed a new one with two TI converters: 3.3 volts for the radios and a 5-volt rail kept as headroom for more radios.

## 10 · Power validation · Joe, slide 12

**Slide 12.** The electronic-load readings (3.2616 V and 5.1266 V at 1.000 A), the damaged converter after the battery short, the 12 h vs 48 h runtime chart, and cards for overcharge cutoff and the enclosure layout.

> I validated each rail at a full amp on an electronic load: 3.26 and 5.13 volts. The charger cuts off when the battery is full. During assembly, a battery short damaged the board; I replaced the parts and retested. Then the complete detector ran on battery alone for about 48 hours, four times our requirement, and I laid out the boards and wiring inside the enclosure.

## 11 · Decoding the drone's Wi-Fi · Neil, slide 13

**Slide 13.** The 20-byte flight packet with every byte labelled, the video packet layout (@@ … ##) leading to a frame from the drone's camera, and the control / video / status links between phone and drone.

> Our drone had no public documentation, so I decompiled the phone app, captured its traffic, and changed one input at a time until every field was mapped. Video arrives as numbered fragments, about 43 per frame, that rebuild into 1184-by-656 JPEG images. Flight control is a 20-byte packet, sent twenty times a second with an XOR checksum. To prove the map, I flew the drone from a laptop with a separate tool I wrote. That tool isn't part of the detector, which never transmits.

## 12 · Finding drones passively · Neil, slide 14

**Slide 14.** The three detection steps (filter, recognize, lock + confirm) with the real framing bytes (@@ = 40 40, ## = 23 23), the live-test photo, and cards for the 1-in-4-billion chance and 0 false detections.

> Scenario 1 never joined the drone's network. My firmware keeps unencrypted Wi-Fi data frames that carry UDP, then checks the drone's video framing: an at-sign marker, a length field that must land exactly on a hash-mark trailer, and a valid fragment number. Random data passes that test about once in four billion tries, and in 90 seconds sweeping all thirteen channels with no drone, there were zero false detections.

## 13 · Decoding the remote's radio · Neil, slide 15

**Slide 15.** The hop ring (ch 40 pairing → 54 → 61 → 65 → 63, every 3.6 ms), a remote packet with every byte labelled, the decode steps, and the checksum rule.

> The remote was harder. It uses an XN297 chip that scrambles every packet, so a standard nRF24 receiver hears only noise. I set the nRF24 to treat the XN297's preamble as an address, captured raw bits, descrambled them in software, then moved that decoder onto the ESP32. The remote pairs on channel 40, hands the drone a list of four channels, and hops every 3.6 milliseconds. I mapped all four sticks and every button and worked out its undocumented checksum; we found no public decoder for this protocol.

## 14 · Scenario 2: the pilot's sticks · Neil, slide 16

**Slide 16.** A chart of the four stick values decoded from a real capture, each stick moved on its own, and two console screens of the same capture with the stick display following the packets.

> The second scenario is reading the pilot's commands straight from the remote's radio. In this capture each stick was moved alone, both ways: throttle, then yaw, pitch and roll, which stop at plus or minus 64 on the lowest speed setting. Every point on the chart is one decoded packet, and the console's stick display follows the same packets.

## 15 · Scenario 3: more than one drone · Neil, slide 17

**Slide 17.** The scan → click → lock flow across U3 and U2, U3's scan report from a PCB bench run listing two drones at once, the controller table from a recording with two real remotes, and cards for loss, recovery on the same channel, and the inter-chip link.

> The third scenario is more than one drone. On Luke's board, my firmware has U3 sweep all thirteen channels and list every drone it hears, while U2 stays on the one the operator clicks; each drone is tracked by its transmitter address. Here U3 lists our drone on channel 2 and my emulator on channel 6 at once. We owned one drone then, so the emulator was the second, and the detector switched only when the operator chose.

## 16 · Integrated results · Luisa, Luke, Neil, Joe, slide 18

**Slide 18.** One table of every requirement, grouped by the subsystem that delivers it (11 measured, all pass; antenna gain passes in simulation; range not yet measured). Each person speaks to their own rows.

> **Luisa:** For the antenna, the simulated gain beats its requirement, and range is the one item we still have to measure.
>
> **Luke:** On my side, the splitter's isolation, the board's bring-up and Wi-Fi reception through the horn and splitter all passed.
>
> **Neil:** Every detection requirement passed: the drone is identified in under a second, and frames match byte for byte. My emulator replays real drone traffic, so the board runs fifteen tests automatically.
>
> **Joe:** And for power, both rails held at full load, and the system ran four times longer than required.

## 17 · Conclusions · Joe, slide 19

**Slide 19.** What changed from the ECEN 403 concept and why (each change was presented by its owner), the status, the limits, and what's next.

> Our design changed in the five places listed here, each covered by the teammate who made it. Every subsystem is integrated in one enclosure, and every requirement we measured passed. Next are measuring the detection range, more drone protocols, and networking several detectors together.

## 18 · Close · Joe, slide 20

**Slide 20.** "Thank You", the team, the project and the sponsor, and the same outdoor photo as slide 1.

> Thank you for watching. We're Team RF2.

---

## Recording checklist

1. Each person opens their deck in `teammember_slides/` and reads its script once against the slides.
2. Quiet room, headset or phone-earbud microphone, the same mic for every speaker if possible. Mute notifications.
3. Record with **Record → From Beginning**. Start speaking about half a second after each slide appears, and wait half a second before advancing.
4. Export (File → Export → Create a Video, 1080p, recorded timings and narrations) and send the file to the editor.
5. The editor follows `teammember_slides/ASSEMBLY.md` and checks the total is under **9:50**.
6. If the detection range gets measured before recording, put the number in slide 18's range row (mark it PASS only if it meets ≥ 100 m, and change the badge to 12 / 12), and replace the last two sentences of §5 with it.

## Where the visuals come from

Every console screen is our own app (`console/`) replaying a `.dcap` recording, captured at 1600 × 900 and cropped. Copies of the replays are in `replays/`; open one with **Open replay…** to see it move.

| Slide | Visual | Source |
|---|---|---|
| 1, 3, 20 | Detector outdoors (enclosure closed / open) | `extra_pictures/IMG_4713.HEIC`, `IMG_4712.HEIC` (2026-11-23) |
| 2 | FAA drone sightings per quarter | FAA "Drone Sightings Near Airports" spreadsheets, Oct 2023 – Sep 2026, row counts in `slide_img/faa_sightings.csv` |
| 3 | Horn during assembly; system rendering; enclosure CAD | `extra_pictures/IMG_4711.HEIC` (2026-11-23); Status Update 4 slide 4; Status Update 5 slide 16 |
| 5 | Searching → locked → camera → decoded packets | `console_2026-11-30T14-31-12.dcap` at 78.5 s, 83 s, 107 s (indoors) |
| 6 | Horn profiles to scale | Size table, Status Update 3 slide 22 (22.0 → 15.3 in long, 15.6 → 11.7 in wide; WR-340 throat 3.4 in) |
| 7 | Gain pattern | Luisa's Ansys simulation (ECEN 403 demo deck, slide 15) |
| 8 | Splitter layout, EM current density, S-parameters, resistor design-space map | Luke's ADS Momentum work, Status Update 4 slides 10–13 |
| 9 | Board render and assembled board | Status Update 3 slide 15 |
| 12 | Electronic-load readings; damaged converter | Status Update 4 slide 7; Status Update 3 slide 12 |
| 16 | Stick chart and stick display | `captures/nrf_rx_20260928_023710_sticks_retry_bind` (chart: every valid remote packet from 28.7 s to 69.7 s; screens: the same capture through `tools/captures_to_dcap.py --nrf`) |
| 17 | U3's two-drone scan report | `captures/pcb_rx_test_20261105_104137/events.log`, SCAN messages at 0.306 s |
| 17 | Two remotes, one selected | `console_2026-11-30T14-47-24.dcap` at 20 s |

## Where the numbers come from

Every number in the script is from the team's own records or a cited source. Check before quoting a new one.

| Claim | Source |
|---|---|
| FAA: more than 100 reports a month; 5,357 from Oct 2023 to Sep 2026 | [FAA, Drone Sightings Near Airports](https://www.faa.gov/uas/resources/public_records/uas_sightings_report): page text and the 12 quarterly spreadsheets |
| Gatwick closed for 33 hours, ~1,000 flights, ~140,000 passengers | [The Guardian, 2020-12-01](https://www.theguardian.com/uk-news/2020/dec/01/the-mystery-of-the-gatwick-drone); [BBC, 2018-12-22](https://www.bbc.com/news/uk-england-46657505) |
| 0.56–0.8 s detection, 5.9–6.9 s relock, 15/15 bench tests, 72 byte-identical frames | `captures/pcb_rx_test_20261008_*`; `docs/KNOWLEDGE.md` §9 |
| Lost after 4.9 s, relock 0.3–0.4 s after the video returns (same channel) | `captures/pcb_rx_test_*` (`RF2_KNOWLEDGE_BASE.md` M-SW-13) |
| U3 listed the drone (ch 2) and the emulator (ch 6) at once | `captures/pcb_rx_test_20261105_104137/events.log` |
| Multi-drone switching: one real drone + the emulator, switches only on selection | Manual test after 2026-11-05 (`RF2_KNOWLEDGE_BASE.md` §4.4.2, Scenario 3) |
| U3 → U2 link: 1 Mbaud, 61,000 frames in 62 s, 0 errors | `captures/pcb_link_test_20261105_101941.txt` |
| Two remotes as two rows (hop cycles 54-57-62-68 and 54-61-65-63) | `console_2026-11-30T14-47-24.dcap` |
| Channel 2, about −45 dBm, battery 3.7–3.8 V, pilot's phone at 172.16.10.2 | `console_2026-11-30T14-31-12.dcap` (what the screens show) |
| Range estimate ≈ 0.4–1.2 km, ≈ 4.7× the stock antenna | Free-space link budget, computed in `build_slides.py`: drone EIRP +15 dBm (assumed: +13 dBm at MCS 7 plus a 2 dBi antenna; the WF22's camera board has no public RF data), horn 18.75 dBi (simulated), splitter 3.3 dB (simulated) + adapter/coax 1 dB (assumed), ESP32 HT20 MCS 7 sensitivity −72 dBm ([datasheet](https://documentation.espressif.com/esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf)), channel 2. The low end keeps a 10 dB fade margin |
| "Kept the drone as we flew it high overhead" | Team field test; distance not measured |
| 85.6–96.1 % capture, 0.21 s median to screen | Live console recordings, 2026-11-11 (`RF2_KNOWLEDGE_BASE.md` §9.0) |
| 0 false detections in 90 s; "once in four billion" | `KNOWLEDGE.md` §9; the four billion is 2³² (two 2-byte markers at a computed offset), a calculation |
| Checksum rule (21,383 / 21,383 packets), 3.6 ms hops, ±64 at speed 1 | `KNOWLEDGE.md` §4 |
| 1184×656, 43 fragments, 20-byte packet at 20 Hz | `KNOWLEDGE.md` §3–4 |
| 3.262 V / 5.127 V at 1 A (−1.15 % / +2.54 %), ≈48 h | Joe's power validation (404 final deck) |
| Resistor sweep: 100 Ω keeps the worst of S22/S32 near −23 dB at 2.4 GHz | Luke's design-space map, Status Update 4 |
| Bring-up: no shorts (≥ 1 kΩ), both ESP32s boot and flash 3/3; fixes (external 3.3 V and FTDI, mirrored nRF24, UART on IO33) | Status Updates 4–5; `docs/KNOWLEDGE.md` §5 item 9 |
| Isolation spec 20 dB originally, re-based to ≥ 9 dB after measurement | Status Updates 4–5 (`RF2_KNOWLEDGE_BASE.md` §4.2, §9) |
| 3.2616 V / 5.1266 V at 1.000 A on the electronic load; overcharge cutoff PASS; battery short repaired | Status Update 4 slide 7; ECEN 403 demo; Status Update 3 |
| Endurance: complete detector on battery until ≈ 10 V, ≈ 48 h; enclosure layout by Joe | Status Update 5 |
| 9.66 dB isolation, measured before the ground tabs were soldered; 27.3 dB simulated | Luke's VNA (Status Update 5) and ADS Momentum (Status Update 4) |
| The drone's Wi-Fi received through horn + splitter | Integration test, Status Update 5 (the nRF24 has its own antenna) |
| 18.75 dBi (simulated); 17.61 dB return loss (measured on this horn); 30.5 % / 40.8 % / 79 % | Luisa's ECEN 403 demo and 404 final deck; team-confirmed 2026-11-30 |

## Claims we don't make

- **That the scenario slides are live.** Say "a recording, played back in our app" (§4) or "in this capture" (§14). Never "live" or "right now".
- **A measured range.** The 0.4–1.2 km is a link-budget estimate with an assumed drone transmit power. Say "estimate" or "budgeted", and never mark it PASS.
- **That the detector controls a drone.** It never transmits. The laptop flight tool (§11) is separate. The nRF24 has never transmitted to a real drone; only the bench emulator transmits.
- **That two real drones were switched between.** The multi-drone test used one real drone and the emulator. The two remotes on slide 17 are real; say only that they're listed separately.
- **That the remote's link comes through the horn.** The nRF24 uses its own antenna; only the Wi-Fi goes through horn and splitter.
- **That it detects any drone.** It recognizes this drone family's video format on open 2.4 GHz networks, and only while a pilot is streaming video.
- **That a remote belongs to a particular Wi-Fi drone on screen.** Each remote packet carries its bound drone's radio ID (`e2` or `0d`), but that ID isn't matched to the drone's Wi-Fi address.
- **That the antenna's gain was measured.** 18.75 dBi is simulated.
- **The splitter's measured through loss.** The S21 reading (−0.39 dB) is implausible for a 3 dB splitter and probably a setup error; only isolation is quoted.
