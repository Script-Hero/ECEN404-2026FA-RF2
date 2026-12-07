// Builds presentations/technical/drone_decoding_detail.pptx: an 11-slide walkthrough of how the WE FONE WF22's
// Wi-Fi protocol and the remote's XN297 link were decoded. Same look as demo_slides_neil.pptx (deck_style.js).
// Run: (scratch dir) npm install pptxgenjs image-size; NODE_PATH=<dir>/node_modules node docs/deck_src/build_decoding_detail_deck.js
// Facts come from docs/KNOWLEDGE.md; the battery chart is computed from captures/flight_20260922_040531/status.csv;
// the remote walkthrough numbers are the ones in build_remote_deck.js (one real capture run through tools/nrf_decode.py).
const fs = require("fs");
const path = require("path");
const pptxgen = require("pptxgenjs");
const { C, MONO, W, makeDeck } = require("./deck_style");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "presentations/technical/drone_decoding_detail.pptx");
const FRAME = path.join(ROOT, "captures/esp32sniff_20260924_090703/snapshots/snap_0001_fn236_match.jpg");
const STATUS = path.join(ROOT, "captures/flight_20260922_040531/status.csv");

const D = makeDeck(pptxgen, { author: "Neil Aylor", title: "Decoding the WE FONE WF22" });
const { pres, S, txt, slide, card, chip, chipRow, bytes, tag, arrow, foot, takeaway, image, table } = D;
const hx = (s) => s.trim().split(/\s+/).map((b) => b.toUpperCase());
const notes = (s, say, evidence) => s.addNotes(`SAY\n${say}\n\nEVIDENCE / NOTES\n${evidence}`);
function numbered(s, x, y, n, head, body, o = {}) {
  s.addShape(S.OVAL, { x, y, w: 0.42, h: 0.42, fill: { color: o.c || C.text }, line: { color: o.c || C.text } });
  txt(s, String(n), { x, y, w: 0.42, h: 0.42, fontSize: 15, bold: true, color: C.white, align: "center", valign: "middle" });
  txt(s, head, { x: x + 0.56, y: y - 0.02, w: o.w || 5, h: 0.3, fontSize: o.hs || 15, bold: true });
  txt(s, body, { x: x + 0.56, y: y + 0.28, w: o.w || 5, h: o.bh || 0.5, fontSize: o.bs || 12.5, color: C.muted });
}
function darkBox(s, x, y, w, h, head, sub) {
  card(s, x, y, w, h, C.dark);
  txt(s, head, { x, y: y + 0.12, w, h: h / 2 - 0.05, fontSize: 20, bold: true, color: C.white, align: "center", valign: "bottom" });
  txt(s, sub, { x, y: y + h / 2 + 0.08, w, h: h / 2 - 0.2, fontFace: MONO, fontSize: 12, color: C.faint, align: "center" });
}
function stat(s, x, y, w, h, big, body, colour) {
  card(s, x, y, w, h, C.light);
  txt(s, big, { x: x + 0.2, y: y + 0.15, w: w - 0.4, h: 0.6, fontSize: 30, bold: true, color: colour });
  txt(s, body, { x: x + 0.2, y: y + 0.8, w: w - 0.4, h: h - 0.9, fontSize: 12.5, color: C.muted });
}

// 1 ── Title: the two links ───────────────────────────────────────────────────
{
  const s = slide("Decoding the WE FONE WF22's Two Radio Links",
    "Neil Aylor · How every field of the drone's Wi-Fi protocol and its remote's 2.4 GHz link was worked out");
  darkBox(s, 0.55, 1.85, 2.7, 1.5, "Phone / laptop", "172.16.10.2");
  darkBox(s, 5.32, 1.85, 2.7, 1.5, "Drone", "172.16.10.1");
  darkBox(s, 10.08, 1.85, 2.7, 1.5, "Remote", "XN297 radio");
  arrow(s, 3.35, 2.45, 1.87, C.orange);
  arrow(s, 3.35, 2.8, 1.87, C.teal, { left: true });
  txt(s, "Wi-Fi 802.11n, ch 2\nUDP :8080 / :8888 / :8081", { x: 3.3, y: 1.6, w: 2.0, h: 0.6, fontSize: 12, color: C.text, align: "center", bold: true });
  txt(s, "commands in · video, status, acks out", { x: 3.3, y: 2.92, w: 2.0, h: 0.5, fontSize: 11, color: C.muted, align: "center" });
  arrow(s, 8.12, 2.45, 1.86, C.pink, { left: true });
  arrow(s, 8.12, 2.8, 1.86, C.blue);
  txt(s, "GFSK 1 Mbps, hopping\n2454–2465 MHz", { x: 8.05, y: 1.6, w: 2.0, h: 0.6, fontSize: 12, color: C.text, align: "center", bold: true });
  txt(s, "sticks + buttons in · flight state out", { x: 8.05, y: 2.92, w: 2.0, h: 0.5, fontSize: 11, color: C.muted, align: "center" });
  const st = [
    ["4 streams", "decoded on Wi-Fi: commands, acks, video fragments and status packets", C.orange],
    ["15,306", "flight packets sent from the laptop in one 12.9-minute, 4-flight session", C.teal],
    ["99.3 %", "of 41,760 raw nRF24 captures decode to a valid XN297 frame", C.blue],
    ["21,383", "of 21,383 captured remote packets fit the decoded 10-bit checksum", C.pink],
  ];
  st.forEach(([b, t, c], i) => stat(s, 0.55 + i * 3.1, 4.0, 2.93, 1.75, b, t, c));
  takeaway(s, "Starting point: a consumer toy drone, its phone app and its remote, and no protocol documentation.", 6.15);
  foot(s, "Sources: docs/KNOWLEDGE.md §2–4; captures/flight_20260922_040531/events.log; nrf_rx_2026092* captures decoded with tools/nrf_decode.py.");
  notes(s,
    "The drone has two separate radio links. The phone app talks to the drone's camera board over open Wi-Fi, and the physical remote talks to the flight controller over a proprietary 2.4 GHz link. Neither is documented. This deck walks through how I decoded both, field by field, and what evidence backs each field.",
    "15,306 control packets: last line of events.log of flight_20260922_040531. 99.3% of 41,760 and 21,383/21,383 are the counts used in presentations/technical/drone_remote_radio.pptx (all 09-28/09-29 captures).");
}

// 2 ── Method ───────────────────────────────────────────────────────────────────
{
  const s = slide("Method: Read the App, Capture, Change One Thing, Verify",
    "Each field is tagged by how it is known: [from code] = read in the app, [verified] = seen on the drone");
  const steps = [
    [C.purple, "Read the vendor app", "Decompiled the Android app (jadx) and its native video library: ports, packet builders, checksums, timers."],
    [C.blue, "Capture both directions", "Laptop on the drone's open Wi-Fi logs every UDP packet. An ESP32 + nRF24L01+ listens to the remote."],
    [C.orange, "Change one input at a time", "Props off, one flag or stick per step, every step time-stamped. Remote: one button per guided step."],
    [C.teal, "Confirm on the drone", "Motors start and stop, flight state flips, checksum fits every packet, sniffed JPEGs match the direct feed."],
  ];
  steps.forEach(([c, h, b], i) => {
    const x = 0.55 + i * 3.1;
    card(s, x, 1.6, 2.93, 1.95, C.light);
    s.addShape(S.OVAL, { x: x + 0.2, y: 1.78, w: 0.46, h: 0.46, fill: { color: c }, line: { color: c } });
    txt(s, String(i + 1), { x: x + 0.2, y: 1.78, w: 0.46, h: 0.46, fontSize: 16, bold: true, color: C.white, align: "center", valign: "middle" });
    txt(s, h, { x: x + 0.78, y: 1.78, w: 2.05, h: 0.46, fontSize: 15, bold: true, valign: "middle" });
    txt(s, b, { x: x + 0.2, y: 2.4, w: 2.55, h: 1.3, fontSize: 12.5, color: C.muted });
    if (i < 3) arrow(s, x + 2.95, 2.67, 0.13, C.grey);
  });
  // Timeline
  const tl = [["Sep 17", "first Wi-Fi capture"], ["Sep 22", "video, protocol, first flights"], ["Sep 24", "ESP32 passive sniffer"],
    ["Sep 28", "remote link decoded"], ["Sep 29", "every button mapped"], ["Nov 23", "two remotes, two drones"]];
  s.addShape(S.LINE, { x: 1.4, y: 4.25, w: 10.5, h: 0, line: { color: C.border, width: 2 } });
  tl.forEach(([d, t], i) => {
    const x = 1.4 + i * 2.1;
    s.addShape(S.OVAL, { x: x - 0.09, y: 4.16, w: 0.18, h: 0.18, fill: { color: C.text }, line: { color: C.text } });
    txt(s, d, { x: x - 0.8, y: 3.86, w: 1.6, h: 0.26, fontSize: 12, bold: true, align: "center" });
    txt(s, t, { x: x - 1.0, y: 4.4, w: 2.0, h: 0.3, fontSize: 11.5, color: C.muted, align: "center" });
  });
  // Dead ends
  txt(s, "What didn't work, and what replaced it", { x: 0.55, y: 4.9, w: 8, h: 0.3, fontSize: 15, bold: true });
  const dead = [
    ["Laptop Wi-Fi in monitor mode", "only legacy frames, no video", "talk to the drone directly from Python"],
    ["Phone capture app (VPN mode)", "the app's sockets bypass the VPN", "replay the app's packets from the laptop"],
    ["App in an Android emulator", "exits on Play Store licensing", "read the decompiled code instead"],
    ["nRF24 in its normal mode", "nothing heard at 2 Mbps", "XN297 preamble trick at 1 Mbps (slide 8)"],
  ];
  table(s, [["Tried", "Result", "Replaced by"], ...dead], 0.55, 5.25, [3.9, 3.9, 4.43], { fs: 12, rowH: 0.3 });
  foot(s, "Sources: docs/KNOWLEDGE.md §6 (dead ends) and §7; decompiled/jadx_sources (com/vison/...); presentations/technical/drone_remote_radio.pptx part 5.");
  notes(s,
    "The method was the same for both links. First read what the app does, then capture real traffic, then change one thing at a time with the propellers off and see what changes on the drone. A field only counts as decoded when the drone's behaviour or a full capture confirms it. The table is the honest part: four approaches that failed, and what replaced each one.",
    "Monitor-mode capture: the drone sent no frames at all in those captures (KNOWLEDGE §6), so it proved nothing either way. PCAPdroid: app binds sockets to the Wi-Fi network. Waydroid: exits on LicenseClient. nRF24: 2 Mbps gave nothing; XN297Dump method (DIY-Multiprotocol) at 1 Mbps worked.");
}

// 3 ── Wi-Fi link map ──────────────────────────────────────────────────────────
{
  const s = slide("The Wi-Fi Link: Four UDP Streams on an Open Network",
    "No password, no login, no encryption: anything that joins the network can fly the drone");
  darkBox(s, 0.55, 1.6, 2.4, 2.9, "Laptop / phone", "172.16.10.2\n(DHCP)");
  darkBox(s, 10.38, 1.6, 2.4, 2.9, "Drone", "172.16.10.1\n(gateway)");
  const lanes = [
    [C.orange, false, "Heartbeats 08 / 09 (1 Hz each) · queries · 20-byte flight packet (20 Hz)", "→ :8080"],
    [C.grey, true, "Ack ff 53 54 08 XX for every packet (~22 per second while flying)", "→ src port"],
    [C.teal, true, "Video fragments, ≤ 1400 B each · 13.75 frames/s · ~5.3 Mbit/s", "→ :8888"],
    [C.blue, true, "Status packet 66 …, 10 bytes · ~5 per second", "→ :8081"],
  ];
  lanes.forEach(([c, left, label, port], i) => {
    const y = 2.0 + i * 0.68;
    txt(s, label, { x: 3.15, y: y - 0.33, w: 5.9, h: 0.3, fontSize: 13, color: C.text, valign: "bottom" });
    tag(s, 9.05, y - 0.33, 1.2, port, c, { fs: 11 });
    arrow(s, 3.1, y + 0.05, 7.18, c, { left, width: 3 });
  });
  table(s, [
    ["Property", "Value", "How known"],
    ["SSID", "WE FONE FPV-7ad129 (suffix = last 3 bytes of the MAC)", "verified"],
    ["Radio", "802.11n HT20, 1 stream, MCS 7 (65 Mbit/s); beacon every ~1 s", "verified (iw)"],
    ["Channel", "2 (2417 MHz) in every laptop session; 10 once, so scan first", "verified"],
    ["Keep-alive", "video stops ~3 s after the last 08 heartbeat", "verified"],
    ["Auto power-off", "~5 min on the ground unless it has flown, even with packets flowing", "verified"],
  ], 0.55, 4.75, [1.9, 6.5, 1.8], { fs: 12, rowH: 0.33 });
  card(s, 11.0, 4.75, 1.78, 1.98, C.orangeBg);
  txt(s, "No handshake", { x: 11.12, y: 4.85, w: 1.56, h: 0.3, fontSize: 14, bold: true, color: C.orange });
  txt(s, "Takeoff from the laptop needs only the heartbeats plus the 20 Hz flight stream.", { x: 11.12, y: 5.2, w: 1.56, h: 1.45, fontSize: 11.5, color: C.text });
  foot(s, "Sources: docs/KNOWLEDGE.md §2–3; BaseApplication / WifiCommandHelper in the decompiled app; captures/session_20260922_023408 and _025114.");
  notes(s,
    "Everything on Wi-Fi is plain UDP. The laptop sends to port 8080: two heartbeats a second and, while flying, a 20-byte flight packet every 50 milliseconds. The drone sends back three things: an acknowledgement for every packet, the video on port 8888, and a small status packet on 8081. The network is open, and there is no handshake: those packets alone are enough to take off.",
    "Ack rate: 2/s with heartbeats only, ~22/s with control running (20 + 2). 5.3 Mbit/s from ~55-60 KB JPEGs at 13.75 fps. Channel is not fixed: ch 10 in the 09-17 monitor capture, ch 2 in all 26 laptop associations on 09-22. Auto-off: 291 s measured after a manual power-on (025114), not reset by neutral control packets.");
}

// 4 ── Heartbeats, queries, ack ────────────────────────────────────────────────
{
  const s = slide("Heartbeats and Queries: What the Drone Answers",
    "Everything the app can send to :8080 besides the flight packet, and the reply each one gets");
  const v = { o: { bold: true, color: C.teal } }, fc = { o: { italic: true, color: C.muted } };
  const m = (t) => ({ text: t, mono: true });
  table(s, [
    ["Send (hex)", "Purpose", "Reply", "Status"],
    [m("08 + our IPv4"), "Start / keep video, every 1 s", "video to :8888", { text: "verified", ...v }],
    [m("09 + our IPv4"), "Keep-alive, every 1 s", "ack only", { text: "verified", ...v }],
    [m("0F"), "Board type", m("aa ff 03 01 01 0a 0a 01 19 01 01 00 35"), { text: "verified", ...v }],
    [m("28"), "Firmware version", m("\"V4.4.5\" (ASCII)"), { text: "verified", ...v }],
    [m("42 ('B')"), "Wi-Fi / follow code", m("\"drone0\\n\""), { text: "verified", ...v }],
    [m("ff 53 54 33 16"), "Camera index", m("ff 53 54 33 16 00"), { text: "verified", ...v }],
    [m("27"), "Request an I-frame", "—", { text: "from code", ...fc }],
    [m("26 + 7 × int32"), "Set date and time (app: every 300 ms)", "—", { text: "from code", ...fc }],
    [m("2C · ff 53 54 57 01 · 47"), "Orientation · Wi-Fi name · country", "ack only", { text: "verified", ...v }],
    [m("ff 53 54 00 02 · 44 cc"), { text: "Format SD card · set country code", o: { color: C.red, bold: true } }, "never sent", { text: "avoid", o: { bold: true, color: C.red } }],
  ], 0.55, 1.6, [2.6, 2.75, 3.15, 0.95], { fs: 12, rowH: 0.37 });
  // Ack card
  card(s, 10.2, 1.6, 2.58, 2.2, C.light);
  txt(s, "ACK", { x: 10.35, y: 1.68, w: 2.3, h: 0.3, fontSize: 15, bold: true, color: C.grey });
  chipRow(s, 10.35, 2.05, 0.4, [{ t: "ff", c: C.grey, w: 0.4 }, { t: "53", c: C.grey, w: 0.4 }, { t: "54", c: C.grey, w: 0.4 }, { t: "08", c: C.grey, w: 0.4 }, { t: "XX", c: C.text, w: 0.42 }], { gap: 0.04, fs: 12 });
  txt(s, "One per packet received, to its source port. XX = 57–106, meaning unknown: no dip when walking away, no rise before shutdown.",
    { x: 10.35, y: 2.55, w: 2.3, h: 1.2, fontSize: 11, color: C.muted });
  // Board ID card
  card(s, 10.2, 3.95, 2.58, 2.95, C.tealBg);
  txt(s, "Board-ID reply", { x: 10.35, y: 4.03, w: 2.3, h: 0.3, fontSize: 15, bold: true, color: C.teal });
  const bid = [["03 01", "chip 3, type 1 = JPEG stream"], ["01", "byte 7: transport UDP"], ["19", "byte 8: 25 fps nominal (real: 13.75)"], ["00 35", "device ID 53"]];
  bid.forEach(([b, t], i) => {
    tag(s, 10.35, 4.42 + i * 0.6, 0.72, b, C.teal, { fs: 11 });
    txt(s, t, { x: 11.15, y: 4.38 + i * 0.6, w: 1.55, h: 0.55, fontSize: 11, color: C.text });
  });
  txt(s, "Two heartbeats a second keep the video alive; every other query is optional.", { x: 0.55, y: 6.4, w: 9.45, h: 0.45, fontSize: 15, bold: true, valign: "middle" });
  foot(s, "Sources: docs/KNOWLEDGE.md §2 (board ID, parsed by DeviceInfoManager.initNewDeviceType) and §3 (commands, ack); captures/session_20260922_023408 and _025114.");
  notes(s,
    "Besides the flight packet, the app can send short commands to port 8080. Two matter: 08 with our IP address starts and keeps the video coming, and 09 is a keep-alive; both go once a second. The others ask for the board type, firmware version and similar, and I tested each one. The two in red, formatting the SD card and setting the country code, I never sent. Every packet the drone receives is acknowledged with ff 53 54 08 and one more byte whose meaning I have not found.",
    "08/09 carry the IPv4 in normal dotted order (172,16,10,2). XX: 57-106 over two sessions; averaged 69.8 flying vs 77.5 landed (n~16k), weak difference. No Java handler exists for sub-type 08, so the app ignores it. Commands starting ff 35 19 go to port 8088 (from code, not used).");
}

// 5 ── Flight packet ───────────────────────────────────────────────────────────
{
  const s = slide("The 20-Byte Flight Packet (Laptop → Drone, Every 50 ms)",
    "Neutral packet shown: sticks centred, slow speed, no flags. Values in hex, offsets in decimal.");
  const pkt = hx("66 14 80 80 80 80 40 02 00 00 00 00 00 00 00 00 00 00 42 99");
  const col = [C.grey, C.grey, C.teal, C.blue, C.orange, C.purple, C.red, C.pink, ...Array(10).fill(C.light), C.dark, C.grey];
  bytes(s, 0.55, 1.6, pkt, col, { cw: 0.55, h: 0.46, gap: 0.064 });
  // Card A: sticks
  card(s, 0.55, 2.5, 3.95, 2.6, C.light);
  txt(s, "Bytes 2–5 · sticks", { x: 0.75, y: 2.6, w: 3.6, h: 0.3, fontSize: 15, bold: true });
  [["2", "ROLL", "right stick X", C.teal], ["3", "PITCH", "right stick Y", C.blue], ["4", "THROTTLE", "left stick Y", C.orange], ["5", "YAW", "left stick X", C.purple]]
    .forEach(([n, a, b, c], i) => {
      const x = 0.75 + (i % 2) * 1.85, y = 3.0 + Math.floor(i / 2) * 0.6;
      txt(s, `${n}  ${a}`, { x, y, w: 1.8, h: 0.28, fontSize: 13.5, bold: true, color: c });
      txt(s, b, { x, y: y + 0.27, w: 1.8, h: 0.25, fontSize: 11.5, color: C.muted });
    });
  txt(s, "0–255, centre 0x80; 113–143 snap to centre\nSpeed scales roll/pitch/yaw ×0.5 / 0.8 / 0.9\nThrottle never scaled; trim ±2 per step",
    { x: 0.75, y: 4.2, w: 3.65, h: 0.85, fontSize: 11.5, color: C.text });
  // Card B: flags
  card(s, 4.65, 2.5, 4.3, 2.6, C.light);
  txt(s, "Byte 6 flags  +  byte 7 mode", { x: 4.85, y: 2.6, w: 4, h: 0.3, fontSize: 15, bold: true });
  [["b0", "Takeoff / land", "one toggle bit, held 1.5 s"], ["b1", "Emergency stop", "held 1.5 s"], ["b2", "Gyro calibrate", "held ~1 s"],
    ["b7–6", "Speed", "01/10/11 = slow/mid/fast"], ["7.b0", "Headless", "byte 7: 02 → 03"]]
    .forEach(([b, h, d], i) => {
      const y = 3.0 + i * 0.41;
      tag(s, 4.85, y, 0.62, b, i === 4 ? C.pink : C.red, { fs: 10.5, h: 0.27 });
      txt(s, h, { x: 5.6, y, w: 1.55, h: 0.27, fontSize: 12.5, bold: true, valign: "middle" });
      txt(s, d, { x: 7.1, y, w: 1.85, h: 0.27, fontSize: 10.5, color: C.muted, valign: "middle" });
    });
  // Card C: checksum
  card(s, 9.1, 2.5, 3.68, 2.6, C.light);
  txt(s, "Bytes 8–19 · padding + check", { x: 9.3, y: 2.6, w: 3.4, h: 0.3, fontSize: 15, bold: true });
  txt(s, [
    { text: "8–17  always 00", options: { breakLine: true } },
    { text: "18    XOR of bytes 2…17", options: { breakLine: true } },
    { text: "      80⊕80⊕80⊕80⊕40⊕02 = 42", options: { color: C.muted, breakLine: true } },
    { text: "19    99, end marker", options: { breakLine: true } },
  ], { x: 9.3, y: 3.0, w: 3.4, h: 1.3, fontFace: MONO, fontSize: 12 });
  txt(s, "A second vendor app (different camera board, same flight controller) builds the same layout.", { x: 9.3, y: 4.3, w: 3.35, h: 0.75, fontSize: 11, color: C.muted });
  // Verification table
  const m = (t) => ({ text: t, mono: true });
  table(s, [
    ["Props-off test", "What was sent", "What the drone did"],
    ["Takeoff from rest", m("byte 6 = 41 for 1.5 s (… 41 02 … 43 99)"), "motors started; flying bit set 1.41–1.58 s later"],
    ["Land while running", m("same bit again"), "motors stopped; a real landing descends for ~7 s"],
    ["Emergency stop", m("byte 6 = 42 for 1.5 s (… 42 02 … 40 99)"), "motors stopped 0.44 s after the first flagged packet"],
    ["Sticks", m("bytes 2–5 to 40 / C0 (throttle 38 / C8)"), "8 of 8 moves audibly changed the motors"],
  ], 0.55, 5.28, [2.0, 5.0, 5.23], { fs: 11.5, rowH: 0.3 });
  foot(s, "Sources: docs/KNOWLEDGE.md §4; SendHSControlThread in the decompiled app; tools/dronelink.py build_control; captures/motor_20260922_031458 and _032209.");
  notes(s,
    "This is the packet that flies the drone. Bytes 2 to 5 are the four stick axes, centred at 128. Byte 6 holds momentary flags: takeoff and land are the same toggle bit, held for a second and a half, and there are bits for emergency stop and gyro calibration; the top two bits are the speed. Byte 18 is an XOR checksum and byte 19 is a fixed end marker. The table is how I verified it with the propellers off: takeoff, land, emergency stop and all eight stick moves did what the code said.",
    "Stick values in the table are hex (64/192 and 56/200 decimal). Axis mapping and directions: stick test proves the drone acts on bytes 2-5; the outdoor flights showed opposite key slows the drift, but each axis was not isolated on its own. Bit3 of byte 6 is a 3D flip in the second app (Lewei, Protocol_HY), unused in ours. Takeoff registers at the end of the 1.5 s pulse (falling edge).");
}

// 6 ── Status packet + battery chart ───────────────────────────────────────────
{
  const s = slide("The Status Packet (Drone → Laptop :8081, ~5 per Second)",
    "Ten bytes. Only two carry information: the battery voltage and whether the drone is flying.");
  bytes(s, 0.55, 1.6, hx("66 27 00 00 00 00 00 00 00 27"), [C.grey, C.orange, C.blue, C.light, C.light, C.light, C.light, C.light, C.light, C.dark], { cw: 0.58, h: 0.46, gap: 0.06 });
  const f = [[C.orange, "b1", "Battery volts × 10", "0x27 = 39 → 3.9 V"], [C.blue, "b2", "bit 4 = flying", "0x10 while airborne"],
    [C.pale, "b3–8", "Always 00", "3,585 of 3,585 packets"], [C.dark, "b9", "XOR of b1…b8", "the app never checks it"]];
  f.forEach(([c, b, h, d], i) => {
    const x = 7.15 + (i % 2) * 2.85, y = 1.5 + Math.floor(i / 2) * 0.55;
    tag(s, x, y + 0.03, 0.62, b, c, { fs: 10.5, tc: c === C.pale ? C.muted : C.white });
    txt(s, h, { x: x + 0.72, y, w: 2.1, h: 0.25, fontSize: 12.5, bold: true });
    txt(s, d, { x: x + 0.72, y: y + 0.24, w: 2.1, h: 0.25, fontSize: 10.5, color: C.muted });
  });
  // Chart from the multi-flight session
  const rows = fs.readFileSync(STATUS, "utf8").trim().split("\n").slice(1).map((l) => l.split(","));
  const BIN = 10, bins = new Map();
  for (const r of rows) {
    const k = Math.floor(parseFloat(r[0]) / BIN);
    if (!bins.has(k)) bins.set(k, { v: [], fly: 0 });
    bins.get(k).v.push(parseInt(r[2], 10));
    bins.get(k).fly = Math.max(bins.get(k).fly, parseInt(r[4], 10));
  }
  const last = Math.max(...bins.keys());
  const labels = [], volts = [], flying = [];
  for (let k = 0; k <= last; k++) {
    labels.push(String(k * BIN));
    const b = bins.get(k);
    if (!b) { volts.push(null); flying.push(null); continue; }
    const v = b.v.sort((a, c) => a - c)[Math.floor(b.v.length / 2)] / 10;
    volts.push(v); flying.push(b.fly ? 4.0 : null);
  }
  card(s, 0.55, 2.55, 8.6, 4.35, C.white, C.border);
  txt(s, "Battery byte over one 12.9-minute session with four flights", { x: 0.75, y: 2.62, w: 8.2, h: 0.3, fontSize: 14, bold: true });
  s.addChart([
    { type: pres.charts.BAR, data: [{ name: "Flying (status bit 4)", labels, values: flying }], options: { chartColors: ["DCE6FB"], barGapWidthPct: 0 } },
    { type: pres.charts.LINE, data: [{ name: "Battery (V), 10 s median", labels, values: volts }], options: { chartColors: [C.orange], lineSize: 3, lineDataSymbol: "none" } },
  ], {
    x: 0.7, y: 2.95, w: 8.3, h: 3.9,
    valAxisMinVal: 2.8, valAxisMaxVal: 4.0, valAxisMajorUnit: 0.2, valAxisLabelFormatCode: "0.0", valAxisTitle: "volts", showValAxisTitle: true,
    valAxisLabelFontSize: 11, catAxisLabelFontSize: 10, catAxisLabelFrequency: 6, catAxisTitle: "seconds since link start", showCatAxisTitle: true,
    showLegend: true, legendPos: "t", legendFontSize: 11, valGridLine: { color: "E6E9EF", size: 0.5 }, catGridLine: { style: "none" },
    displayBlanksAs: "gap",
  });
  const ev = [
    [C.orange, "Sags under load", "3.7 → 3.3 V during a 2.5-minute flight, flat while landed"],
    [C.blue, "Recovers at rest", "read 3.9 V again after the 36 s link gap; no battery swap"],
    [C.red, "Auto-lands at ~3.0 V", "LANDED at 747 s with no land command, byte 1 = 30"],
    [C.teal, "Fits the hardware", "1S LiPo, 3.7 V (manual); the other vendor app also reads V × 10"],
  ];
  ev.forEach(([c, h, d], i) => {
    const y = 2.55 + i * 1.1;
    card(s, 9.35, y, 3.43, 0.98, C.light);
    s.addShape(S.RECTANGLE, { x: 9.35, y: y + 0.12, w: 0.07, h: 0.74, fill: { color: c }, line: { color: c } });
    txt(s, h, { x: 9.55, y: y + 0.1, w: 3.1, h: 0.3, fontSize: 13.5, bold: true });
    txt(s, d, { x: 9.55, y: y + 0.4, w: 3.1, h: 0.55, fontSize: 11, color: C.muted });
  });
  foot(s, "Chart: every status packet in captures/flight_20260922_040531/status.csv (median per 10 s; gap = link lost 493–529 s). Byte 1 = volts is inferred, not checked with a multimeter.");
  notes(s,
    "The drone reports very little. Of ten bytes, byte 1 is the battery voltage times ten and bit 4 of byte 2 says whether it is flying. Bytes 3 to 8 were zero in every one of 3,585 packets, so there is no attitude, altitude or position data. The chart is a real session with four flights: the voltage drops under load, recovers at rest, and the drone landed itself when it reached 3.0 volts.",
    "Shaded bars = 10 s bins where the flying bit was set. The 36.4 s gap (492.9-529.3 s) is a link loss in flight, probably a crash. The first app (v2) reads b2 bits 0-3 as photo/video/speed; the second app (v1) reads bit1 headless, bit3 accel calibration; our logs never showed speed in b2. Voltage scale is strongly supported but not multimeter-calibrated: say 'almost certainly'.");
}

// 7 ── Video ─────────────────────────────────────────────────────────────────────
{
  const s = slide("Video: Numbered UDP Fragments That Rebuild Into JPEGs",
    "A ~55–60 KB frame arrives as about 40–45 packets of ≤ 1400 bytes, each with an 8-byte header and a 2-byte trailer");
  chipRow(s, 0.55, 1.65, 0.5, [
    { t: "40 40", c: C.grey, w: 0.95, l: "\"@@\"" }, { t: "NN", c: C.teal, w: 0.6, l: "frame #" }, { t: "00", c: C.pale, tc: C.muted, w: 0.55, l: "0" },
    { t: "CC", c: C.blue, w: 0.6, l: "count" }, { t: "II", c: C.blue, w: 0.6, l: "index" }, { t: "LL LL", c: C.purple, w: 0.95, l: "length (LE)" },
    { t: "payload", c: C.orange, w: 2.0, l: "≤ 1390 B" }, { t: "23 23", c: C.red, w: 0.95, l: "\"##\" trailer" },
  ], { gap: 0.06, fs: 14, lfs: 11 });
  txt(s, "How a frame is rebuilt", { x: 0.55, y: 2.6, w: 6, h: 0.3, fontSize: 15, bold: true });
  numbered(s, 0.55, 3.0, 1, "Group by frame #, order by index", "Wait until all CC pieces of the frame are in (0 … CC−1).", { w: 6.6, bh: 0.3 });
  numbered(s, 0.55, 3.62, 2, "Cut each piece to its length, drop the ## trailer", "Leaving the trailer in corrupted every image; removing it gave 0 decoder errors.", { w: 6.6, bh: 0.3, c: C.red });
  numbered(s, 0.55, 4.24, 3, "Concatenate; skip the 44-byte info block", "Piece 0 starts with a camera header (table below), then the JPEG.", { w: 6.6, bh: 0.3 });
  numbered(s, 0.55, 4.86, 4, "JPEG = first FF D8 FF … last FF D9", "Plain baseline JPEG: any image decoder opens it.", { w: 6.6, bh: 0.3, c: C.teal });
  const m = (t) => ({ text: t, mono: true });
  table(s, [
    ["Info block bytes", "Meaning"],
    [m("0–3  00 00 01 a1"), "start code + frame type (a1 = key frame)"],
    [m("10"), "frame counter (the app checks it for gaps)"],
    [m("16–19"), "JPEG length, little-endian: matched every frame"],
    [m("32–35"), "timestamp, µs: time since power-on ≈ value − 2860 s"],
  ], 0.55, 5.5, [2.4, 5.2], { fs: 11.5, rowH: 0.27 });
  image(s, FRAME, 8.45, 1.55, 4.33, 2.75, "A rebuilt frame, 1184 × 656 (ESP32 sniff, 24 Sep)");
  const r = [["1184 × 656", "baseline JPEG, ~55–60 KB per frame"], ["13.75 fps", "camera timestamps 72.7 ms apart (board ID claims 25)"], ["~5.3 Mbit/s", "on the air, 802.11n MCS 7"], ["35 / 35", "ESP32-sniffed frames identical to the direct feed"]];
  r.forEach(([b, t], i) => {
    const y = 4.5 + i * 0.6;
    txt(s, b, { x: 8.45, y, w: 1.55, h: 0.5, fontSize: 15, bold: true, color: C.teal, valign: "middle" });
    txt(s, t, { x: 10.05, y, w: 2.73, h: 0.5, fontSize: 11.5, color: C.muted, valign: "middle" });
  });
  foot(s, "Sources: docs/KNOWLEDGE.md §3 (video format, info block checked against libvison_main.so _BLBDATA_81_GetOneFrame); captures/esp32sniff_20260924_090703.");
  notes(s,
    "Video arrives as numbered fragments. Each packet says which frame it belongs to, how many pieces the frame has, and which piece it is. Put the pieces in order, strip a two-byte trailer from each, and the result is an ordinary JPEG after a 44-byte camera header. My first attempt left the trailer in and every image was corrupted; stripping it fixed that. The camera runs at about 13.75 frames per second, and frames captured passively by the ESP32 were identical to the direct feed.",
    "Header offsets: 0-1 '@@', 2 frame counter, 3 00, 4 count, 5 index (0-based), 6-7 total length incl. header+trailer, LE, max 1400. Info-block bytes 6 and 40-41 vary, unknown, and nothing in the app reads them. The 2860 s power-on offset was checked on session_20260922_025114. 35/35: final deck's figure for the ESP32 sniffer (KNOWLEDGE §9).");
}

// 8 ── Remote: hearing XN297 ────────────────────────────────────────────────────
{
  const s = slide("Remote Link, Step 1: Hearing an XN297 With an nRF24",
    "The remote's chip is not a standard nRF24, but an off-the-shelf nRF24L01+ module can receive it if set up the right way");
  const segs = [["preamble", "71 0F 55", 24, C.grey], ["address", "CC DD EE DD", 32, C.orange], ["ctrl", "10 b", 10, C.purple], ["payload: 16 bytes (remote e2 / drone a0)", "", 128, C.blue], ["CRC", "16 b", 16, C.dark]];
  const total = segs.reduce((a, x) => a + x[2], 0), X0 = 0.55, BW = W - 1.1;
  let x = X0;
  for (const [n, v, b, c] of segs) {
    const w = BW * b / total;
    s.addShape(S.ROUNDED_RECTANGLE, { x, y: 1.6, w: w - 0.04, h: 0.55, fill: { color: c }, line: { color: c }, rectRadius: 0.05 });
    txt(s, v || n, { x, y: 1.6, w: w - 0.04, h: 0.55, fontFace: v ? MONO : undefined, fontSize: b < 20 ? 10.5 : 13, bold: true, color: C.white, align: "center", valign: "middle" });
    if (v) txt(s, `${n} · ${b} bits`, { x: x - 0.2, y: 2.2, w: w + 0.36, h: 0.26, fontSize: 11, color: C.muted, align: "center" });
    x += w;
  }
  s.addShape(S.LINE, { x: X0 + BW * 24 / total, y: 2.55, w: BW * (total - 24) / total, h: 0, line: { color: C.blue, width: 1.5, dashType: "dash" } });
  txt(s, "everything after the preamble is scrambled (XOR with a fixed table) and sent least-significant bit first", { x: 2.5, y: 2.6, w: 9.5, h: 0.26, fontSize: 11.5, italic: true, color: C.blue, align: "center" });
  const st = [
    [C.grey, "A", "Preamble as address", "nRF24 address = 71 0F 55 (3 bytes), its CRC off, 32-byte payload, 1 Mbps. It now hands over every XN297 frame raw.", "2 Mbps: nothing heard"],
    [C.orange, "B", "Descramble", "XOR each byte with the fixed whitening table: 3E ⊕ E3 = DD. The first 4 bytes give the address, reversed.", "DD EE DD CC → CC DD EE DD"],
    [C.purple, "C", "Re-align, reverse bits", "The 10-bit control field (length 16, packet ID, no-ack) shifts every byte by 2 bits. Take 8 bits, reverse them.", "11 | FF → 47 → E2"],
    [C.dark, "D", "Prove it with the CRC", "CRC-16/CCITT from B5D2 over 170 bits, XOR a constant for that length, compare with the next 16 bits.", "D09F ⊕ 3C7D = ECE2 ✓"],
  ];
  st.forEach(([c, n, h, b, ex], i) => {
    const xx = 0.55 + i * 3.1;
    card(s, xx, 3.05, 2.93, 2.7, C.light);
    s.addShape(S.OVAL, { x: xx + 0.18, y: 3.2, w: 0.44, h: 0.44, fill: { color: c }, line: { color: c } });
    txt(s, n, { x: xx + 0.18, y: 3.2, w: 0.44, h: 0.44, fontSize: 15, bold: true, color: C.white, align: "center", valign: "middle" });
    txt(s, h, { x: xx + 0.72, y: 3.2, w: 2.1, h: 0.44, fontSize: 14.5, bold: true, valign: "middle" });
    txt(s, b, { x: xx + 0.18, y: 3.78, w: 2.6, h: 1.35, fontSize: 12, color: C.muted });
    card(s, xx + 0.18, 5.15, 2.57, 0.42, C.white, C.border);
    txt(s, ex, { x: xx + 0.18, y: 5.15, w: 2.57, h: 0.42, fontFace: MONO, fontSize: 11.5, bold: true, color: c === C.dark ? C.text : c, align: "center", valign: "middle" });
  });
  takeaway(s, "99.3 % of 41,760 raw captures across 17 runs pass the CRC. Scrambled is not encrypted: there is no key.", 6.05);
  foot(s, "Method: XN297Dump in DIY-Multiprotocol (whitening table and CRC constants from XN297_EMU). Code: tools/nrf_decode.py xn297(). Example: one real hover packet, captures/nrf_rx_*_controls.");
  notes(s,
    "The remote uses an XN297-style chip. An nRF24 only accepts packets whose address it knows, but every XN297 frame starts with the same three-byte preamble, so I set that as the nRF24's address and turned its CRC check off. It then hands over the raw bits. Decoding takes four steps on the laptop: undo the scrambling with a fixed table, read a 10-bit control field that shifts everything by two bits, reverse the bit order of each byte, and check the CRC. The worked values at the bottom of each card are from one real packet.",
    "The CRC is computed by the chip over unscrambled data; because XOR is linear, scrambling shifts it by a fixed amount per length, which the per-length table corrects. 296 of 41,760 never match (noise or truncated). Remote #1 and #2 and both drones share address CC DD EE DD.");
}

// 9 ── Remote: bind + hop ──────────────────────────────────────────────────────
{
  const s = slide("Remote Link, Step 2: Bind, Then Hop Over Four Channels",
    "After power-on the remote repeats a bind packet on channel 40; it carries the hop list the pair will use");
  txt(s, "Bind packet (type 00), captured from a cold start", { x: 0.55, y: 1.5, w: 8, h: 0.3, fontSize: 14, bold: true });
  const bind = hx("00 28 00 08 36 3d 41 3f 00 00 40 00 a5 00 a4 ad");
  const bc = [C.grey, C.pink, C.light, C.dark, C.pink, C.pink, C.pink, C.pink, C.light, C.light, C.light, C.light, C.orange, C.dark, C.teal, C.teal];
  bytes(s, 0.55, 1.88, bind, bc, { cw: 0.55, h: 0.46, gap: 0.064 });
  const lab = [[1, 1, "ch 40", C.pink], [4, 4, "hop list 54 61 65 63", C.pink], [12, 1, "bind?", C.orange], [14, 2, "remote ID", C.teal]];
  lab.forEach(([a, n, t, c]) => txt(s, t, { x: 0.55 + a * 0.614 - 0.2, y: 2.62, w: n * 0.614 + 0.4, h: 0.26, fontSize: 11.5, bold: true, color: c, align: "center" }));
  // hop chain
  card(s, 10.55, 1.5, 2.23, 1.4, C.pinkBg);
  txt(s, "Hex 36 3D 41 3F\n= channels 54, 61, 65, 63\n= 2454, 2461, 2465, 2463 MHz", { x: 10.65, y: 1.58, w: 2.05, h: 1.25, fontSize: 11.5, color: C.text });
  const hop = [["40", "bind · 2440 MHz", C.dark], ["54", "2454 MHz", C.pink], ["61", "2461 MHz", C.pink], ["65", "2465 MHz", C.pink], ["63", "2463 MHz", C.pink]];
  hop.forEach(([c, f, col], i) => {
    const x = 0.55 + i * 1.75;
    card(s, x, 3.1, 1.45, 0.95, col);
    txt(s, c, { x, y: 3.13, w: 1.45, h: 0.5, fontSize: 22, bold: true, color: C.white, align: "center", valign: "middle" });
    txt(s, f, { x, y: 3.6, w: 1.45, h: 0.35, fontSize: 11, color: C.white, align: "center" });
    if (i < 4) arrow(s, x + 1.48, 3.57, 0.24, C.pink);
  });
  txt(s, "↻ repeats; every remote packet names the next channel in byte 1", { x: 0.55, y: 4.1, w: 8.4, h: 0.28, fontSize: 11.5, color: C.muted, align: "center" });
  // timing
  card(s, 0.55, 4.55, 6.3, 2.35, C.light);
  txt(s, "Timing on the air", { x: 0.75, y: 4.63, w: 5, h: 0.3, fontSize: 15, bold: true });
  [["~3.6 ms", "between remote packets (one hop cycle ≈ 14 ms)"], ["~0.6 ms", "later the drone answers: empty ack or a 16-byte a0 reply"],
    ["+1.57 ms", "retransmit when no ack comes back"], ["drone off", "remote keeps hopping the same 4 channels; relinks at once"]]
    .forEach(([a, b], i) => {
      const y = 5.02 + i * 0.45;
      txt(s, a, { x: 0.75, y, w: 1.35, h: 0.4, fontFace: MONO, fontSize: 13, bold: true, color: C.pink, valign: "middle" });
      txt(s, b, { x: 2.15, y, w: 4.6, h: 0.4, fontSize: 12.5, valign: "middle" });
    });
  // two remotes
  card(s, 7.05, 4.55, 5.73, 2.35, C.tealBg);
  txt(s, "Two remotes: what tells them apart", { x: 7.25, y: 4.63, w: 5.3, h: 0.3, fontSize: 15, bold: true, color: C.teal });
  table(s, [["", "Hop list", "Remote ID (b14–15)"], ["Remote #1", "54 → 61 → 65 → 63", { text: "a4 ad", mono: true }], ["Remote #2", "54 → 57 → 62 → 68", { text: "64 fa", mono: true }]],
    7.25, 5.0, [1.3, 2.1, 1.93], { fs: 12, rowH: 0.32, head: C.teal });
  txt(s, "Both use address CC DD EE DD and bind on channel 40, so the address can't tell links apart. Each remote keeps its own hop list across power-ons and drones.",
    { x: 7.25, y: 6.05, w: 5.35, h: 0.8, fontSize: 11, color: C.text });
  foot(s, "Sources: docs/KNOWLEDGE.md §4 (physical remote); captures/nrf_rx_20260928_023710_sticks_retry_bind, nrf_rx_*_drone_off_on; captures/README_20261123_remote_discovery.md.");
  notes(s,
    "When the remote powers on it sits on channel 40 and repeats a bind packet. Bytes 4 to 7 of that packet are the hop list. Once the drone acknowledges, both start hopping over those four channels, and every remote packet names the channel it will use next. A packet goes out every 3.6 milliseconds and the drone answers about 0.6 milliseconds later. With a second remote I confirmed the hop list and the last two bytes belong to the remote, not the drone, while the radio address is the same for everyone.",
    "b12 = a5 in the bind packet is a guess ('bind marker?'). Retransmits at +1.57 ms. The a0 reply riding on the ack is inferred (fits the 0.6 ms turnaround, same address, pid field). Remote #1 is weak on its low channels (54: 0 decoded when parked), independent of distance.");
}

// 10 ── Remote packet ────────────────────────────────────────────────────────────
{
  const s = slide("Remote → Drone Packet: Every Control in 16 Bytes",
    "Resting packet at speed 2 shown. Each control was mapped by pressing it alone in a time-stamped guided run.");
  const hov = hx("e2 3f 71 08 80 80 80 80 00 00 40 00 01 80 a4 ad");
  const hc = [C.grey, C.pink, C.pale, C.dark, C.orange, C.purple, C.blue, C.teal, C.red, C.red, C.red, C.red, C.red, C.dark, C.teal, C.teal];
  bytes(s, 0.55, 1.6, hov, hc, { cw: 0.66, h: 0.48, gap: 0.1 });
  const lab = [[0, 1, "drone ID"], [1, 1, "next ch"], [2, 1, "const"], [3, 1, "sum hi"], [4, 4, "sticks"], [8, 5, "buttons"], [13, 1, "sum lo"], [14, 2, "remote ID"]];
  lab.forEach(([a, n, t]) => txt(s, t, { x: 0.55 + a * 0.76 - 0.05, y: 2.36, w: n * 0.76, h: 0.25, fontSize: 11.5, bold: true, color: C.text, align: "center" }));
  // sticks
  card(s, 0.55, 2.8, 3.3, 3.55, C.light);
  txt(s, "Bytes 4–7 · sticks", { x: 0.75, y: 2.9, w: 3, h: 0.3, fontSize: 15, bold: true });
  [["4", "THROTTLE", "left Y", C.orange], ["5", "YAW", "left X", C.purple], ["6", "PITCH", "right Y", C.blue], ["7", "ROLL", "right X", C.teal]]
    .forEach(([n, a, b, c], i) => {
      const y = 3.3 + i * 0.45;
      txt(s, `${n}  ${a}`, { x: 0.75, y, w: 1.8, h: 0.4, fontSize: 13.5, bold: true, color: c, valign: "middle" });
      txt(s, b, { x: 2.55, y, w: 1.2, h: 0.4, fontSize: 12, color: C.muted, valign: "middle" });
    });
  txt(s, "1–255, centre 128\nspeed 1: 128 ± 64 · speed 2: ± 96\nthrottle 1–255 at every speed", { x: 0.75, y: 5.2, w: 3, h: 1.0, fontSize: 12, color: C.text });
  // buttons
  card(s, 4.0, 2.8, 5.2, 3.55, C.light);
  txt(s, "Bytes 8–12 · every button (byte.bit)", { x: 4.2, y: 2.9, w: 4.9, h: 0.3, fontSize: 15, bold: true });
  const btn = [["8.6", "Headless (latched)"], ["9.6", "Photo"], ["9.7", "Record"], ["10.7", "Gyro calibrate"], ["11.0", "Flip armed (latched)"], ["11.7", "High-speed spin"],
    ["12.0–1", "Speed 1 / 2 / 3"], ["12.2–3", "Takeoff / land"], ["12.4", "Emergency stop"], ["12.5–6", "Camera tilt up / down"], ["12.7", "Circle Fly"]];
  btn.forEach(([b, t], i) => {
    const x = 4.2 + (i < 6 ? 0 : 2.5), y = 3.3 + (i % 6) * 0.48;
    tag(s, x, y + 0.04, 0.75, b, C.red, { fs: 10.5, h: 0.3 });
    txt(s, t, { x: x + 0.83, y, w: 1.75, h: 0.38, fontSize: 12, valign: "middle" });
  });
  // checksum
  card(s, 9.35, 2.8, 3.43, 3.55, C.dark);
  txt(s, "10-bit checksum", { x: 9.55, y: 2.9, w: 3.1, h: 0.3, fontSize: 15, bold: true, color: C.white });
  txt(s, [
    { text: "sum = b1 + b4 + … + b12", options: { color: C.orange, breakLine: true } },
    { text: "b13 = sum & FF", options: { color: C.orange, breakLine: true } },
    { text: "b3  = 4 × (sum >> 8)", options: { color: C.orange, breakLine: true } },
    { text: " ", options: { breakLine: true } },
    { text: "3F + 4×80 + 40 + 01", options: { color: C.faint, breakLine: true } },
    { text: "= 280", options: { color: C.faint, breakLine: true } },
    { text: "b13 = 80 ✓   b3 = 08 ✓", options: { color: C.white, bold: true } },
  ], { x: 9.55, y: 3.3, w: 3.1, h: 2.0, fontFace: MONO, fontSize: 12.5 });
  txt(s, "Fits 21,383 of 21,383 captured remote packets. Explains why b3 'changed with the flip button' in the first pass.", { x: 9.55, y: 5.35, w: 3.1, h: 0.95, fontSize: 11, color: C.faint });
  takeaway(s, "Byte 0 is the bound drone's ID (e2 = drone #1, 0d = drone #2), not a packet type: it changes when the remote re-pairs.", 6.5, { fs: 14 });
  foot(s, "Sources: docs/KNOWLEDGE.md §4 remote payload table; guided runs nrf_rx_20260929_04*; tools/nrf_decode.py checksum() and tools/test_nrf_decode.py.");
  notes(s,
    "This is what the physical remote sends a few hundred times a second. Bytes 4 to 7 are the sticks, bytes 8 to 12 hold every button as a single bit, and the checksum is a ten-bit sum split across two bytes: the low byte at the end and the high bits in byte 3. I found that rule because byte 3 seemed to change with a button; it was really the sum overflowing. It fits every one of the 21,383 remote packets we captured.",
    "Button map redone one control at a time on 09-29 (runs A, A2, B, C, C2). Latched bits (headless, flip armed) stay set while active; others are 0.2-0.5 s pulses regardless of how long the button is held. Emergency stop = both round buttons held together (12.4). Flip/Circle Fly/High Speed Rotation signals are mapped but the manoeuvres were not flight-tested (props off). b2 = 71 constant in all captures.");
}

// 11 ── Drone reply + open questions ───────────────────────────────────────────
{
  const s = slide("Drone → Remote Reply, and What Is Still Unknown",
    "The drone answers on the same link with a 16-byte a0 packet: flight state, one-shot events and both IDs");
  const a0 = hx("a0 17 00 00 00 00 04 00 1f e2 71 00 00 8d a4 ad");
  const ac = [C.grey, C.light, C.light, C.light, C.light, C.light, C.blue, C.light, C.light, C.purple, C.light, C.red, C.orange, C.dark, C.teal, C.teal];
  bytes(s, 0.55, 1.6, a0, ac, { cw: 0.66, h: 0.48, gap: 0.1 });
  [[6, 1, "state", C.blue], [9, 1, "drone ID", C.purple], [11, 1, "events", C.red], [12, 1, "b12?", C.orange], [13, 1, "sum lo", C.text], [14, 2, "its remote's ID", C.teal]]
    .forEach(([a, n, t, c]) => txt(s, t, { x: 0.55 + a * 0.76 - 0.15, y: 2.36, w: n * 0.76 + 0.2, h: 0.25, fontSize: 11.5, bold: true, color: c, align: "center" }));
  card(s, 0.55, 2.85, 3.8, 3.45, C.blueBg);
  txt(s, "Byte 6 · flight state", { x: 0.75, y: 2.95, w: 3.4, h: 0.3, fontSize: 15, bold: true, color: C.blue });
  [["00", "booting / calibrating gyro"], ["04", "landed, ready"], ["05", "spinning up after takeoff"], ["06", "takeoff / flight mode"]].forEach(([b, t], i) => {
    tag(s, 0.75, 3.4 + i * 0.5, 0.55, b, C.blue, { h: 0.32, fs: 12 });
    txt(s, t, { x: 1.42, y: 3.38 + i * 0.5, w: 2.8, h: 0.36, fontSize: 12.5, valign: "middle" });
  });
  txt(s, "Byte 11 · events", { x: 0.75, y: 5.4, w: 3.4, h: 0.3, fontSize: 13.5, bold: true, color: C.red });
  tag(s, 0.75, 5.78, 0.55, "20", C.red, { h: 0.32, fs: 12 }); txt(s, "takeoff", { x: 1.42, y: 5.76, w: 1, h: 0.36, fontSize: 12.5, valign: "middle" });
  tag(s, 2.3, 5.78, 0.55, "80", C.red, { h: 0.32, fs: 12 }); txt(s, "landing", { x: 2.97, y: 5.76, w: 1, h: 0.36, fontSize: 12.5, valign: "middle" });
  card(s, 4.5, 2.85, 3.6, 3.45, C.light);
  txt(s, "Checks that tie it together", { x: 4.7, y: 2.95, w: 3.3, h: 0.3, fontSize: 15, bold: true });
  txt(s, [
    { text: "Same checksum rule: 17 + 04 + 1f + e2 + 71 = 18D → b13 = 8D ✓ (b3 stays 00)", options: { breakLine: true, bullet: true } },
    { text: "b9 = drone ID, which its remote copies into its own byte 0", options: { breakLine: true, bullet: true } },
    { text: "b14–15 echo the remote's ID", options: { breakLine: true, bullet: true } },
    { text: "Drone switched off: a0 and acks stop, the remote keeps sending", options: { bullet: true } },
  ], { x: 4.7, y: 3.35, w: 3.25, h: 2.85, fontSize: 12, color: C.text, paraSpaceAfter: 6 });
  card(s, 8.25, 2.85, 4.53, 3.45, C.orangeBg);
  txt(s, "Still open", { x: 8.45, y: 2.95, w: 4.1, h: 0.3, fontSize: 15, bold: true, color: C.orange });
  txt(s, [
    { text: "Wi-Fi ack byte XX (57–106): not link quality, not heat", options: { breakLine: true, bullet: true } },
    { text: "No battery value found in the a0 reply", options: { breakLine: true, bullet: true } },
    { text: "a0 byte 12 went 00 → 01 after a record press: SD flag?", options: { breakLine: true, bullet: true } },
    { text: "Status byte 2 bits 0–3: the two vendor apps disagree", options: { breakLine: true, bullet: true } },
    { text: "Sending our own remote packets: not attempted (the console only listens)", options: { bullet: true } },
  ], { x: 8.45, y: 3.35, w: 4.2, h: 2.85, fontSize: 12, color: C.text, paraSpaceAfter: 6 });
  takeaway(s, "Both links are decoded well enough to fly from a laptop over Wi-Fi and to read every pilot input over the air.", 6.5);
  foot(s, "Sources: docs/KNOWLEDGE.md §4 (drone a0 payload, two remotes/two drones) and §5 (open questions).");
  notes(s,
    "The drone answers each remote packet with a short reply. Byte 6 is its flight state, byte 11 flags takeoff and landing as one-shot events, and the IDs at bytes 9 and 14 to 15 link the reply to its drone and remote. It uses the same checksum. The orange box is what I have not solved: the meaning of the Wi-Fi acknowledgement value, a battery value on the remote link, and one byte that may be a recording flag. Transmitting on the remote link is possible in principle but was not attempted.",
    "a0 b1: 1f for ~1 s after drone power-on, then 17. b6 stayed 06 for minutes props-off after the motors stopped on their own, so 06 means takeoff mode, not physically airborne. Status byte 2 conflict: v2 app reads bit0 photo/bit1 video/bits2-3 speed, v1 reads bit1 headless/bit3 accel calibration.");
}

pres.writeFile({ fileName: OUT }).then((f) => console.log("wrote", f));
