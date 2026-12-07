// Builds presentations/technical/drone_discovery_protocol.pptx in the style of presentations/technical/drone_status_update.pptx.
// Needs Node with: npm install pptxgenjs react react-dom react-icons sharp
// (e.g. in a scratch dir: npm init -y && npm install ..., then NODE_PATH=<dir>/node_modules node docs/deck_src/build_discovery_deck.js)
// Chart data: heartbeat_pause_013056.json = per-second t / ESP32 video pkts / direct fps
// from captures/esp32sniff_20260928_013056 (stats.csv, direct.csv).
const pptxgen = require("pptxgenjs");
const React = require("react");
const RDS = require("react-dom/server");
const sharp = require("sharp");
const md = require("react-icons/md");
const fa = require("react-icons/fa");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "presentations/technical/drone_discovery_protocol.pptx");
const SNAPS = path.join(ROOT, "captures/esp32sniff_20260928_013056/snapshots");
const hb = JSON.parse(fs.readFileSync(path.join(__dirname, "heartbeat_pause_013056.json")));

const C = {
  bgDark: "121826", cardDark: "1E2638", text: "1B2230", muted: "5F6B7D", border: "D5DBE4",
  light: "F1F4F8", pale: "E3E7EE", grey: "8792A4", orange: "F2A33A", blue: "4C7EEA",
  teal: "22A699", red: "E0524A", purple: "9B5DE0", dText: "E8ECF3", dMuted: "9AA5B8", faint: "A7B0BE",
  white: "FFFFFF",
};
const SERIF = "Cambria", SANS = "Calibri", MONO = "Courier New";

async function icon(Comp, color, size = 256) {
  const svg = RDS.renderToStaticMarkup(React.createElement(Comp, { color: "#" + color, size }));
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}

const pres = new pptxgen();
pres.layout = "LAYOUT_16x9"; // 10 x 5.625
pres.title = "How the ESP32 discovers the drone";
const S = pres.shapes;

function txt(s, text, o) {
  s.addText(text, Object.assign({ fontFace: SANS, fontSize: 12, color: C.text, margin: 0, isTextBox: true, valign: "top" }, o));
}
function title(s, t, sub, dark) {
  txt(s, t, { x: 0.5, y: 0.3, w: 9, h: 0.6, fontFace: SERIF, fontSize: 28, bold: true, color: dark ? C.dText : C.text, valign: "middle" });
  if (sub) txt(s, sub, { x: 0.5, y: 0.88, w: 9, h: 0.35, fontSize: 13, color: dark ? C.dMuted : C.muted, valign: "middle" });
}
function chip(s, x, y, w, h, t, fill, o = {}) {
  s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: fill }, line: { color: fill }, rectRadius: 0.06 });
  txt(s, t, { x, y, w, h, fontFace: MONO, fontSize: o.fs || 11, bold: true, color: o.tc || C.white, align: "center", valign: "middle" });
  if (o.label) txt(s, o.label, { x: x - 0.06, y: y + h + 0.04, w: w + 0.12, h: 0.3, fontSize: o.lfs || 9.5, color: C.muted, align: "center" });
}
// items: [{t, w, c, l, tc}] -> returns end x
function chipRow(s, x, y, h, items, o = {}) {
  const gap = o.gap ?? 0.06;
  for (const it of items) {
    chip(s, x, y, it.w, h, it.t, it.c, { label: it.l, tc: it.tc, fs: it.fs || o.fs, lfs: o.lfs });
    x += it.w + gap;
  }
  return x;
}
function numBullet(s, x, y, n, head, body, o = {}) {
  s.addShape(S.OVAL, { x, y, w: 0.4, h: 0.4, fill: { color: o.dark ? C.cardDark : C.text }, line: { color: o.dark ? C.cardDark : C.text } });
  txt(s, String(n), { x, y, w: 0.4, h: 0.4, fontSize: 13, bold: true, color: C.orange, align: "center", valign: "middle" });
  const w = o.w || 3.8;
  if (head) {
    txt(s, head, { x: x + 0.55, y: y - 0.02, w, h: 0.26, fontSize: o.hs || 12.5, bold: true, color: o.dark ? C.dText : C.text });
    txt(s, body, { x: x + 0.55, y: y + 0.24, w, h: o.bh || 0.45, fontSize: o.bs || 10.5, color: o.dark ? C.dMuted : C.muted });
  } else {
    txt(s, body, { x: x + 0.55, y: y - 0.02, w, h: o.bh || 0.5, fontSize: o.bs || 12, color: C.text });
  }
}
function card(s, x, y, w, h, fill = C.white, line = C.border) {
  s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: fill }, line: { color: line, width: 0.75 }, rectRadius: 0.08 });
}
function arrow(s, x, y, w, color, left, dash) {
  s.addShape(S.LINE, { x, y, w, h: 0, flipH: !!left, line: { color, width: 2, endArrowType: "triangle", dashType: dash || "solid" } });
}

(async () => {
  const I = {
    drone: await icon(fa.FaHelicopter, C.white), laptop: await icon(md.MdLaptopChromebook, C.white),
    chip: await icon(md.MdMemory, C.white), check: await icon(md.MdCheckCircle, C.teal),
    lock: await icon(md.MdLock, C.white), ask: await icon(md.MdRecordVoiceOver, C.white),
    code: await icon(md.MdCode, C.white), wifi: await icon(md.MdWifi, C.white),
    warn: await icon(md.MdWarning, C.white), usb: await icon(md.MdUsb, C.white),
    search: await icon(md.MdSearch, C.white), pin: await icon(md.MdGpsFixed, C.white), loop: await icon(md.MdLoop, C.white),
  };

  // 1 ── Title ───────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.bgDark };
    txt(s, "PASSIVE DISCOVERY, PACKET BY PACKET", { x: 0.6, y: 0.9, w: 8, h: 0.35, fontSize: 13, bold: true, color: C.orange, charSpacing: 4, valign: "middle" });
    txt(s, "How an ESP32 finds the drone from its video packets alone", { x: 0.6, y: 1.3, w: 8.8, h: 1.4, fontFace: SERIF, fontSize: 36, bold: true, color: C.dText, valign: "middle" });
    txt(s, "No SSID, no MAC address, no port number. The ESP32 never joins the network or transmits: it recognises the shape of the drone's video in the air.",
      { x: 0.6, y: 2.75, w: 8.6, h: 0.6, fontSize: 15, color: C.dMuted });
    chipRow(s, 0.6, 3.75, 0.54, [
      { t: "40 40", w: 0.8, c: C.grey }, { t: "00", w: 0.54, c: C.teal }, { t: "00", w: 0.54, c: C.cardDark, tc: C.faint },
      { t: "2C", w: 0.54, c: C.blue }, { t: "00", w: 0.54, c: C.blue }, { t: "78 05", w: 0.8, c: C.purple },
      { t: "00 00 01 A1", w: 1.45, c: C.orange }, { t: "…", w: 0.54, c: C.cardDark, tc: C.faint }, { t: "23 23", w: 0.8, c: C.grey },
    ], { gap: 0.08, fs: 12 });
    txt(s, "A real video packet from the drone: \"@@\", frame 0, packet 0 of 44, 1400 bytes, then the frame header and \"##\"",
      { x: 0.6, y: 4.36, w: 8.8, h: 0.3, fontSize: 10.5, italic: true, color: C.dMuted });
    txt(s, "28 September 2026", { x: 0.6, y: 4.9, w: 4, h: 0.3, fontSize: 12, color: C.dMuted });
    s.addNotes("This deck explains, byte by byte, how our ESP32 sniffer finds the WE FONE drone without being told its name or address. The chips show the start of a real packet captured from the drone.");
  }

  // 2 ── The setup ───────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Who is talking, and who is listening", "The drone and its client talk normally. The ESP32 overhears the radio frames and never sends one.");
    const boxY = 1.45, boxH = 2.0;
    card(s, 0.5, boxY, 2.0, boxH, C.bgDark, C.bgDark);
    s.addImage({ data: I.drone, x: 1.15, y: boxY + 0.2, w: 0.7, h: 0.7 });
    txt(s, "Drone", { x: 0.5, y: boxY + 0.95, w: 2.0, h: 0.3, fontSize: 14, bold: true, color: C.white, align: "center" });
    txt(s, "Wi-Fi access point\n172.16.10.1\nopen network, 2.4 GHz", { x: 0.5, y: boxY + 1.27, w: 2.0, h: 0.65, fontSize: 10, color: C.faint, align: "center" });
    card(s, 7.5, boxY, 2.0, boxH, C.bgDark, C.bgDark);
    s.addImage({ data: I.laptop, x: 8.15, y: boxY + 0.2, w: 0.7, h: 0.7 });
    txt(s, "Client", { x: 7.5, y: boxY + 0.95, w: 2.0, h: 0.3, fontSize: 14, bold: true, color: C.white, align: "center" });
    txt(s, "phone app, drone_fly.py\nor esp32_sniff.py\n172.16.10.2", { x: 7.5, y: boxY + 1.27, w: 2.0, h: 0.65, fontSize: 10, color: C.faint, align: "center" });
    txt(s, "← heartbeats 08 / 09 to drone:8080, once a second", { x: 2.6, y: 1.62, w: 4.8, h: 0.3, fontSize: 10.5, bold: true, color: C.teal, align: "center" });
    arrow(s, 2.6, 1.95, 4.8, C.teal, true);
    txt(s, "video → client:8888, ~590 UDP packets/s", { x: 2.6, y: 2.25, w: 4.8, h: 0.3, fontSize: 10.5, bold: true, color: C.orange, align: "center" });
    arrow(s, 2.6, 2.58, 4.8, C.orange, false);
    // ESP32 overhearing
    s.addShape(S.LINE, { x: 5.0, y: 2.62, w: 0, h: 1.05, line: { color: C.grey, width: 1.5, dashType: "dash", endArrowType: "triangle" } });
    txt(s, "overhears every frame on the channel", { x: 5.12, y: 2.95, w: 2.3, h: 0.3, fontSize: 9.5, italic: true, color: C.muted });
    card(s, 3.6, 3.72, 2.8, 1.05, C.light, C.border);
    s.addShape(S.OVAL, { x: 3.78, y: 3.95, w: 0.55, h: 0.55, fill: { color: C.purple }, line: { color: C.purple } });
    s.addImage({ data: I.chip, x: 3.87, y: 4.04, w: 0.37, h: 0.37 });
    txt(s, "ESP32 sniffer", { x: 4.45, y: 3.85, w: 1.9, h: 0.28, fontSize: 12.5, bold: true });
    txt(s, "promiscuous mode, never transmits\nUSB serial → laptop viewer", { x: 4.45, y: 4.13, w: 1.95, h: 0.55, fontSize: 9.5, color: C.muted });
    txt(s, "What it is not told", { x: 0.5, y: 3.72, w: 2.9, h: 0.3, fontSize: 12.5, bold: true });
    txt(s, [
      { text: "the SSID \"WE FONE FPV-…\"", options: { bullet: true, breakLine: true } },
      { text: "the drone's MAC address", options: { bullet: true, breakLine: true } },
      { text: "the channel or the UDP port", options: { bullet: true } },
    ], { x: 0.5, y: 4.02, w: 2.9, h: 0.8, fontSize: 10.5, color: C.muted, paraSpaceAfter: 2 });
    txt(s, "What it learns", { x: 6.7, y: 3.72, w: 2.8, h: 0.3, fontSize: 12.5, bold: true });
    txt(s, [
      { text: "the channel the video is on", options: { bullet: true, breakLine: true } },
      { text: "which MAC is sending it", options: { bullet: true, breakLine: true } },
      { text: "whole JPEG frames", options: { bullet: true } },
    ], { x: 6.7, y: 4.02, w: 2.8, h: 0.8, fontSize: 10.5, color: C.muted, paraSpaceAfter: 2 });
    txt(s, "Everything below happens inside the ESP32's receive callback, once per radio frame, ~600–1,900 times a second.",
      { x: 0.5, y: 5.0, w: 9, h: 0.3, fontSize: 11, italic: true, color: C.text });
    s.addNotes("The drone only talks to a client. The ESP32 sits nearby in promiscuous mode and sees the same radio frames. It is given no identity for the drone; it works out the channel and the sender from the video itself.");
  }

  // 3 ── Step 0: heartbeats ──────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 0: someone has to ask for video", "No heartbeats, no video, nothing to discover. Measured 28 Sep by pausing them.");
    txt(s, "Start / keep video", { x: 0.5, y: 1.4, w: 3, h: 0.25, fontSize: 11, bold: true });
    chipRow(s, 0.5, 1.68, 0.46, [{ t: "08", w: 0.55, c: C.orange, l: "command" }, { t: "AC 10 0A 02", w: 1.7, c: C.teal, l: "client IPv4 172.16.10.2" }]);
    txt(s, "Keep-alive", { x: 2.95, y: 1.4, w: 1.6, h: 0.25, fontSize: 11, bold: true });
    chipRow(s, 2.95, 1.68, 0.46, [{ t: "09", w: 0.55, c: C.blue, l: "command" }]);
    txt(s, "Both go to drone UDP :8080 once a second", { x: 0.5, y: 2.5, w: 4.2, h: 0.28, fontSize: 10.5, italic: true, color: C.muted });
    numBullet(s, 0.5, 2.95, 1, "Video flows while heartbeats arrive", "JPEG frames to client:8888, ~14 frames/s.", { w: 3.7 });
    numBullet(s, 0.5, 3.6, 2, "Stops ~3 s after the last one", "Paused at 25 s: video still at 28 s, gone by 28.9 s.", { w: 3.7 });
    numBullet(s, 0.5, 4.25, 3, "Restarts within ~1 s, no handshake", "The ESP32 said \"video lost\" 5 s after it stopped, hopped, and relocked 0.4 s after it resumed.", { w: 3.7, bh: 0.55 });
    const cats = hb.t.map(String);
    const common = {
      catAxisLabelColor: C.grey, valAxisLabelColor: C.grey, catAxisLabelFontSize: 8, valAxisLabelFontSize: 8,
      valGridLine: { color: C.pale, size: 0.5 }, catGridLine: { style: "none" }, showLegend: false,
      lineDataSymbol: "none", lineSize: 2, showTitle: true, titleFontSize: 10, titleColor: C.text, titleFontFace: SANS,
      catAxisLabelFrequency: 6, catAxisLineColor: C.border, valAxisLineShow: false,
    };
    s.addChart(pres.charts.LINE, [{ name: "direct", labels: cats, values: hb.fps }],
      Object.assign({ x: 4.85, y: 1.35, w: 4.65, h: 1.55, chartColors: [C.orange], title: "Client: video frames/s received from the drone" }, common));
    s.addChart(pres.charts.LINE, [{ name: "esp32", labels: cats, values: hb.vid }],
      Object.assign({ x: 4.85, y: 2.95, w: 4.65, h: 1.55, chartColors: [C.purple], title: "ESP32: video packets/s overheard" }, common));
    // heartbeat timeline (own axis, 0-60 s)
    const tx = 5.35, tw = 4.05, ty = 4.68;
    s.addShape(S.RECTANGLE, { x: tx, y: ty, w: tw, h: 0.14, fill: { color: C.teal }, line: { color: C.teal } });
    s.addShape(S.RECTANGLE, { x: tx + tw * 25 / 60, y: ty, w: tw * 20 / 60, h: 0.14, fill: { color: C.red }, line: { color: C.red } });
    txt(s, "heartbeats", { x: 4.62, y: ty - 0.04, w: 0.7, h: 0.22, fontSize: 8, color: C.muted, align: "right" });
    txt(s, "0 s", { x: tx - 0.1, y: ty + 0.16, w: 0.3, h: 0.2, fontSize: 8, color: C.muted });
    txt(s, "25 s: paused", { x: tx + tw * 25 / 60 - 0.3, y: ty + 0.16, w: 0.8, h: 0.2, fontSize: 8, color: C.red });
    txt(s, "45 s: resumed", { x: tx + tw * 45 / 60 - 0.3, y: ty + 0.16, w: 0.8, h: 0.2, fontSize: 8, color: C.teal });
    txt(s, "60 s", { x: tx + tw - 0.2, y: ty + 0.16, w: 0.3, h: 0.2, fontSize: 8, color: C.muted });
    txt(s, "46–55 s: the ESP32 missed most packets while the drone kept streaming. That dropout is still unexplained (see Limits).",
      { x: 0.5, y: 5.08, w: 9, h: 0.3, fontSize: 10, italic: true, color: C.muted });
    s.addNotes("Run esp32sniff_20260928_013056. The script stopped sending 08/09 from 25 to 45 s. The client's direct video went to zero about 3 s later and came back within a second of the first new heartbeat. Consequence for discovery: with no client asking, there is nothing on the air to find.");
  }

  // 4 ── Pipeline overview ───────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "The discovery pipeline", "Each radio frame goes through these checks in order. Failing any one drops the frame.");
    const steps = [
      ["Hop channels", "200 ms per channel, 1 → 13. Lock on the first valid video packet."],
      ["802.11 data", "Type 2, not encrypted, not null. Any direction."],
      ["LLC/SNAP", "aa aa 03 00 00 00 08 00 means an IPv4 packet follows."],
      ["IPv4 → UDP", "Protocol 17. Any address, any port."],
      ["\"@@\" signature", "Markers, length, count and index all consistent."],
      ["Source", "Keyed by the transmitter MAC (addr2). Up to 4."],
      ["Confirm", "Every packet of one frame heard from that source."],
      ["Reassemble", "Join payloads by index; send the frame over serial."],
      ["Label", "Optional, afterwards: is it the WE FONE drone?"],
    ];
    const bw = 1.66, bh = 1.45, gap = 0.17;
    steps.forEach(([h, b], i) => {
      const row = i < 5 ? 0 : 1, col = i < 5 ? i : i - 5;
      const x = 0.5 + col * (bw + gap), y = row ? 3.2 : 1.45;
      card(s, x, y, bw, bh, i === 8 ? C.white : C.light, i === 8 ? C.border : C.light);
      s.addShape(S.OVAL, { x: x + 0.14, y: y + 0.14, w: 0.36, h: 0.36, fill: { color: C.text }, line: { color: C.text } });
      txt(s, String(i + 1), { x: x + 0.14, y: y + 0.14, w: 0.36, h: 0.36, fontSize: 12, bold: true, color: C.orange, align: "center", valign: "middle" });
      txt(s, h, { x: x + 0.14, y: y + 0.58, w: bw - 0.24, h: 0.28, fontSize: 11.5, bold: true });
      txt(s, b, { x: x + 0.14, y: y + 0.86, w: bw - 0.24, h: 0.55, fontSize: 9.5, color: C.muted });
    });
    const x = 0.5 + 4 * (bw + gap), y = 3.2;
    card(s, x, y, bw, bh, C.bgDark, C.bgDark);
    txt(s, "JPEG on the laptop", { x: x + 0.14, y: y + 0.18, w: bw - 0.24, h: 0.5, fontSize: 12, bold: true, color: C.white });
    txt(s, "byte-identical to what the client received", { x: x + 0.14, y: y + 0.72, w: bw - 0.24, h: 0.6, fontSize: 9.5, color: C.faint });
    txt(s, "Steps 1–8 never look at the SSID, the MAC or the port. Step 9 only names what was already found.",
      { x: 0.5, y: 4.95, w: 9, h: 0.3, fontSize: 11, italic: true });
    s.addNotes("Overview. The next slides go through each step at the byte level. Code: firmware/esp32_sniffer/src/sniff.h (sniff_parse, sniff_video, sniff_src_*) and main.cpp (rx_cb, loop).");
  }

  // 5 ── Step 1: channel search ──────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 1: finding the channel", "The drone picks its channel at boot (10 on 17 Sep, 2 since), so the ESP32 has to search.");
    for (let ch = 1; ch <= 13; ch++) {
      const x = 0.5 + (ch - 1) * 0.695;
      chip(s, x, 1.45, 0.6, 0.5, String(ch), ch === 2 ? C.orange : C.pale, { tc: ch === 2 ? C.white : C.muted, fs: 12, label: String(2407 + 5 * ch), lfs: 8.5 });
    }
    txt(s, "channel / centre frequency in MHz, 2.4 GHz band, 20 MHz wide", { x: 0.5, y: 2.3, w: 9, h: 0.25, fontSize: 9.5, italic: true, color: C.muted });
    const cards = [
      [I.search, C.blue, "Hop", "200 ms on each channel, 1 → 13 → 1. A full sweep takes 2.6 s. The video runs at ~600 frames/s, so one dwell on the right channel hears ~100 of them."],
      [I.pin, C.orange, "Lock", "The first frame that passes the \"@@\" check (step 5) locks the current channel. Beacons, SSIDs and MACs are not used."],
      [I.loop, C.teal, "Rescan", "Stay while video keeps arriving. After 5 s with none, start hopping again (the drone may have rebooted onto another channel)."],
    ];
    cards.forEach(([ic, col, h, b], i) => {
      const x = 0.5 + i * 3.05;
      card(s, x, 2.75, 2.85, 1.6, C.light, C.light);
      s.addShape(S.OVAL, { x: x + 0.2, y: 2.95, w: 0.5, h: 0.5, fill: { color: col }, line: { color: col } });
      s.addImage({ data: ic, x: x + 0.29, y: 3.04, w: 0.32, h: 0.32 });
      txt(s, h, { x: x + 0.82, y: 2.95, w: 1.9, h: 0.5, fontSize: 13, bold: true, valign: "middle" });
      txt(s, b, { x: x + 0.2, y: 3.52, w: 2.5, h: 0.8, fontSize: 9.5, color: C.muted });
    });
    txt(s, "0.7–0.8 s", { x: 0.5, y: 4.5, w: 2.2, h: 0.55, fontSize: 30, bold: true, color: C.orange, valign: "middle" });
    txt(s, "to lock in all 7 runs where the drone was already streaming. Partly luck: channel 2 is the second one visited. The worst case is one sweep, ~2.6 s. The old beacon method had to wait for a beacon, which this drone sends only once a second.",
      { x: 2.75, y: 4.5, w: 6.75, h: 0.75, fontSize: 10.5, color: C.muted, valign: "middle" });
    s.addNotes("HOP_MS = 200 and LOST_MS = 5000 in main.cpp. Channel 2 was the drone's channel for every session since 22 Sep; the 17 Sep monitor capture saw channel 10.");
  }

  // 6 ── Step 2: 802.11 MAC header ───────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 2: the 802.11 header", "A video frame from the drone to its client, as the ESP32 receives it (QoS data, sent by the access point)");
    chipRow(s, 0.5, 1.4, 0.46, [
      { t: "88 02", w: 0.78, c: C.orange, l: "frame control" },
      { t: "DD DD", w: 0.78, c: C.pale, tc: C.muted, l: "duration" },
      { t: "6 bytes", w: 1.2, c: C.grey, l: "addr1: receiver" },
      { t: "78 53 d9 7a d1 29", w: 2.05, c: C.blue, l: "addr2: transmitter", fs: 10 },
      { t: "6 bytes", w: 1.2, c: C.grey, l: "addr3" },
      { t: "SS S0", w: 0.78, c: C.teal, l: "sequence" },
      { t: "00 00", w: 0.78, c: C.purple, l: "QoS" },
      { t: "body…", w: 0.73, c: C.pale, tc: C.muted },
    ]);
    txt(s, "Frame control, bit by bit (bit 7 on the left)", { x: 0.5, y: 2.35, w: 4.7, h: 0.28, fontSize: 11.5, bold: true });
    const b0 = ["1", "0", "0", "0", "1", "0", "0", "0"], b1 = ["0", "0", "0", "0", "0", "0", "1", "0"];
    const n1 = ["Order", "Prot.", "More", "PwrM", "Retry", "Frag", "FromDS", "ToDS"];
    const used1 = [1, 1, 0, 0, 1, 0, 1, 1];
    txt(s, "0x88", { x: 0.5, y: 2.72, w: 0.55, h: 0.36, fontFace: MONO, fontSize: 11, bold: true, valign: "middle" });
    b0.forEach((b, i) => chip(s, 1.1 + i * 0.5, 2.72, 0.45, 0.36, b, i < 4 ? C.orange : i < 6 ? C.blue : C.pale, { tc: i < 6 ? C.white : C.muted }));
    txt(s, "subtype 1000 = QoS data", { x: 1.1, y: 3.1, w: 1.95, h: 0.22, fontSize: 8.5, color: C.orange, align: "center" });
    txt(s, "type 10 = data", { x: 3.1, y: 3.1, w: 0.95, h: 0.22, fontSize: 8.5, color: C.blue, align: "center" });
    txt(s, "version", { x: 4.1, y: 3.1, w: 0.95, h: 0.22, fontSize: 8.5, color: C.muted, align: "center" });
    txt(s, "0x02", { x: 0.5, y: 3.42, w: 0.55, h: 0.36, fontFace: MONO, fontSize: 11, bold: true, valign: "middle" });
    b1.forEach((b, i) => chip(s, 1.1 + i * 0.5, 3.42, 0.45, 0.36, b, used1[i] ? C.teal : C.pale, { tc: used1[i] ? C.white : C.muted, label: n1[i], lfs: 7.5 }));
    txt(s, [
      { text: "Protected = 1: body is encrypted, skip (can't be checked)", options: { bullet: true, breakLine: true } },
      { text: "Subtype bit 2 = 1: null frame, no body, skip", options: { bullet: true, breakLine: true } },
      { text: "Retry: counted, duplicates are harmless later", options: { bullet: true } },
    ], { x: 0.5, y: 4.2, w: 4.7, h: 0.8, fontSize: 9.5, color: C.muted, paraSpaceAfter: 2 });
    // DS table
    const rows = [
      [{ text: "ToDS", options: { bold: true } }, { text: "FromDS", options: { bold: true } }, { text: "Meaning", options: { bold: true } }, { text: "Header", options: { bold: true } }],
      ["0", "0", "direct / ad-hoc", "24 B"],
      ["1", "0", "client → access point", "24 B"],
      [{ text: "0", options: { color: C.orange, bold: true } }, { text: "1", options: { color: C.orange, bold: true } }, { text: "AP → client (video)", options: { color: C.orange, bold: true } }, { text: "24 B", options: { color: C.orange, bold: true } }],
      ["1", "1", "mesh / WDS (adds addr4)", "30 B"],
    ];
    s.addTable(rows, { x: 5.55, y: 2.4, w: 3.95, colW: [0.55, 0.7, 2.05, 0.65], fontFace: SANS, fontSize: 9.5, color: C.text,
      border: { type: "solid", pt: 0.5, color: C.border }, fill: { color: C.white }, rowH: 0.3, margin: 0.04 });
    txt(s, "+2 bytes for QoS data, +4 more if QoS and Order = 1 (HT Control). Whatever the direction, addr2 is the transmitter: that MAC becomes the source key. The sequence number is bytes 22–23 shifted right by 4.",
      { x: 5.55, y: 4.1, w: 3.95, h: 1.0, fontSize: 9.5, color: C.muted });
    s.addNotes("sniff_parse() in sniff.h. The 88 02 value follows from what the ESP32 reported: every video frame was HT, A-MPDU aggregated (so QoS data) and sent by the AP (FromDS). Addresses other than addr2 are not used.");
  }

  // 7 ── Steps 3-4: LLC/SNAP, IPv4, UDP ──────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Steps 3–4: LLC/SNAP, IPv4 and UDP", "Coloured bytes are checked. Pale bytes are read past but not checked.");
    const lab = (y, t, sub) => {
      txt(s, t, { x: 0.5, y, w: 1.6, h: 0.28, fontSize: 12, bold: true });
      txt(s, sub, { x: 0.5, y: y + 0.27, w: 1.6, h: 0.25, fontSize: 9.5, color: C.muted });
    };
    lab(1.45, "LLC/SNAP", "8 bytes");
    chipRow(s, 2.2, 1.45, 0.46, [
      { t: "AA AA 03", w: 1.15, c: C.blue, l: "LLC" }, { t: "00 00 00", w: 1.15, c: C.blue, l: "SNAP OUI" },
      { t: "08 00", w: 0.8, c: C.orange, l: "IPv4 follows" },
    ]);
    lab(2.4, "IPv4 header", "20 bytes");
    const p = { c: C.pale, tc: C.muted };
    chipRow(s, 2.2, 2.4, 0.46, [
      { t: "45", w: 0.42, c: C.orange, l: "v4, 20 B" }, Object.assign({ t: "00", w: 0.4, l: "DSCP" }, p),
      { t: "05 94", w: 0.66, c: C.orange, l: "length 1428" }, Object.assign({ t: "ID ID", w: 0.66, l: "ID" }, p),
      Object.assign({ t: "FL FL", w: 0.66, l: "flags" }, p), Object.assign({ t: "TT", w: 0.42, l: "TTL" }, p),
      { t: "11", w: 0.42, c: C.orange, l: "UDP" }, Object.assign({ t: "CS CS", w: 0.66, l: "checksum" }, p),
      Object.assign({ t: "AC 10 0A 01", w: 1.1, l: "from .10.1", fs: 10 }, p), Object.assign({ t: "AC 10 0A 02", w: 1.1, l: "to .10.2", fs: 10 }, p),
    ], { gap: 0.05, lfs: 8.5 });
    lab(3.35, "UDP header", "8 bytes");
    chipRow(s, 2.2, 3.35, 0.46, [
      Object.assign({ t: "SP SP", w: 0.8, l: "source port" }, p), Object.assign({ t: "22 B8", w: 0.8, l: "dest port 8888" }, p),
      { t: "05 80", w: 0.8, c: C.orange, l: "length 1408" }, Object.assign({ t: "CS CS", w: 0.8, l: "checksum" }, p),
      { t: "40 40 …", w: 1.3, c: C.teal, l: "payload → step 5" },
    ]);
    card(s, 0.5, 4.25, 9, 0.95, C.light, C.light);
    txt(s, [
      { text: "The lengths decide how much payload to check. ", options: { bold: true } },
      { text: "If the IPv4 total length runs past the received bytes the frame is marked truncated, and the \"@@\" check then rejects it. " },
      { text: "Addresses and ports are not part of detection, ", options: { bold: true } },
      { text: "so the same drone on another subnet or port would still be found. Port 8888 / 8081 is only used afterwards to split the statistics into video and status." },
    ], { x: 0.7, y: 4.33, w: 8.6, h: 0.8, fontSize: 10.5, color: C.text, valign: "middle" });
    s.addNotes("The lengths shown are for a full 1400-byte video packet: UDP 1400 + 8 = 1408, IPv4 1408 + 20 = 1428. v1 of the firmware only accepted frames from the known MAC with UDP port 8888; v2 drops both.");
  }

  // 8 ── Step 5: the @@ signature ─────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 5: the \"@@\" signature", "The one check that decides whether a UDP payload is drone video. Real header of packet 0 of a frame:");
    chipRow(s, 0.5, 1.45, 0.48, [
      { t: "40 40", w: 0.74, c: C.grey, l: "\"@@\"" }, { t: "00", w: 0.5, c: C.teal, l: "frame ctr" },
      { t: "00", w: 0.44, c: C.pale, tc: C.muted }, { t: "2C", w: 0.5, c: C.blue, l: "count 44" },
      { t: "00", w: 0.5, c: C.blue, l: "index 0" }, { t: "78 05", w: 0.74, c: C.purple, l: "length 1400" },
      { t: "payload, 1390 bytes…", w: 2.3, c: C.orange, fs: 10 }, { t: "23 23", w: 0.74, c: C.grey, l: "\"##\"" },
    ]);
    const rules = [
      ["Bytes 0–1 are 40 40", "Plain ASCII \"@@\"."],
      ["Length (bytes 6–7) fits", "At least 10, and no longer than the UDP payload."],
      ["Bytes length−2, length−1 are 23 23", "\"##\" exactly where the packet's own length says it ends."],
      ["Count (byte 4) is 1–64", "A frame is ~43–56 packets."],
      ["Index (byte 5) < count", "And the payload is at most 1390 bytes."],
    ];
    rules.forEach(([h, b], i) => {
      const y = 2.5 + i * 0.52;
      s.addImage({ data: I.check, x: 0.5, y: y + 0.02, w: 0.3, h: 0.3 });
      txt(s, h, { x: 0.92, y, w: 3.4, h: 0.26, fontSize: 11.5, bold: true });
      txt(s, b, { x: 0.92, y: y + 0.25, w: 4.6, h: 0.24, fontSize: 9.5, color: C.muted });
    });
    card(s, 5.85, 2.5, 3.65, 2.55, C.bgDark, C.bgDark);
    txt(s, "≈ 1 in 4 billion", { x: 6.05, y: 2.62, w: 3.3, h: 0.55, fontSize: 24, bold: true, color: C.orange, valign: "middle" });
    txt(s, "chance that a random payload has \"@@\" at the start and \"##\" exactly where its own length field points (2⁻³²), before the count and index checks.",
      { x: 6.05, y: 3.2, w: 3.3, h: 0.85, fontSize: 10.5, color: C.dText });
    txt(s, "Bench test, no drone: 90 s hopping all 13 channels near home Wi-Fi found 0 sources and never locked.",
      { x: 6.05, y: 4.1, w: 3.3, h: 0.8, fontSize: 10, color: C.faint });
    s.addNotes("sniff_video() in sniff.h. Bytes 2 = frame counter (wraps at 256), 3 = always 00, 4 = packets in this frame, 5 = this packet's index, 6-7 = total packet length including the 8-byte header and 2-byte trailer. The bench run is captures/esp32sniff_20260928_010349. Honest caveat: nearby networks were WPA, so few payloads were actually inspected.");
  }

  // 9 ── Steps 6-7: sources and confirmation ─────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Steps 6–7: sources and confirmation", "A source is a transmitter that sent a valid \"@@\" packet. It is confirmed once one whole frame is heard.");
    card(s, 0.5, 1.45, 4.1, 2.45, C.bgDark, C.bgDark);
    txt(s, "Source record (one per MAC, up to 4)", { x: 0.7, y: 1.58, w: 3.8, h: 0.28, fontSize: 11.5, bold: true, color: C.white });
    const recs = [
      ["mac", "78:53:d9:7a:d1:29"], ["channel", "2"], ["confirmed", "yes"], ["last heard", "12 ms ago"],
      ["frame", "ctr, count, have-bitmap"], ["per second", "frames, video, seq gaps, RSSI"],
    ];
    recs.forEach(([k, v], i) => {
      txt(s, k, { x: 0.7, y: 1.98 + i * 0.3, w: 1.2, h: 0.28, fontFace: MONO, fontSize: 10, color: C.faint });
      txt(s, v, { x: 1.95, y: 1.98 + i * 0.3, w: 2.55, h: 0.28, fontFace: MONO, fontSize: 10, color: i === 0 ? C.orange : C.dText });
    });
    txt(s, [
      { text: "Created by the first valid packet from a new addr2.", options: { bullet: true, breakLine: true } },
      { text: "Full table: the least recently heard source is replaced.", options: { bullet: true, breakLine: true } },
      { text: "Once it exists, all its frames count, beacons included.", options: { bullet: true } },
    ], { x: 0.5, y: 4.05, w: 4.1, h: 0.9, fontSize: 10, color: C.muted, paraSpaceAfter: 3 });
    // bitmaps
    const grid = (x, y, missing) => {
      for (let i = 0; i < 44; i++) {
        const cx = x + (i % 11) * 0.3, cy = y + Math.floor(i / 11) * 0.3;
        const col = missing.includes(i) ? C.red : C.teal;
        s.addShape(S.ROUNDED_RECTANGLE, { x: cx, y: cy, w: 0.25, h: 0.25, fill: { color: col }, line: { color: col }, rectRadius: 0.03 });
      }
    };
    txt(s, "Frame 0x41: 42 of 44 packets heard", { x: 5.05, y: 1.45, w: 4.4, h: 0.26, fontSize: 11.5, bold: true });
    grid(5.05, 1.78, [17, 30]);
    txt(s, "Counter moves on to 0x42 → frame abandoned, not confirmed", { x: 5.05, y: 3.0, w: 4.4, h: 0.24, fontSize: 9.5, color: C.red });
    txt(s, "Frame 0x42: all 44 heard (any order, retries ignored)", { x: 5.05, y: 3.35, w: 4.4, h: 0.26, fontSize: 11.5, bold: true });
    grid(5.05, 3.68, []);
    txt(s, "→ source confirmed. Only confirmed sources send frames to the laptop.", { x: 5.05, y: 4.9, w: 4.45, h: 0.24, fontSize: 9.5, color: C.teal });
    s.addNotes("sniff_src_add/find/video and sniff_track in sniff.h. The have-bitmap is a 64-bit mask: bit i set when index i is heard. Confirmation took 1.7 to 12.4 s on the drone, depending on reception: one missed packet out of ~44 loses the frame.");
  }

  // 10 ── Step 8: packets to JPEG ────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 8: from packets to a JPEG", "The ESP32 sends each frame over USB serial; the laptop turns it into a picture.");
    card(s, 0.5, 1.4, 9, 0.72, C.bgDark, C.bgDark);
    txt(s, [
      { text: "J ", options: { color: C.orange, bold: true } },
      { text: "src=78:53:d9:7a:d1:29 ctr=NN cnt=44 got=44 have=00000fffffffffff len=LLLLL sum=SSSSSSS", options: { color: C.dText, breakLine: true } },
      { text: "then exactly len raw bytes: the payloads of packets 0 … got−1, in index order", options: { color: C.faint, fontFace: SANS, italic: true } },
    ], { x: 0.7, y: 1.46, w: 8.6, h: 0.6, fontFace: MONO, fontSize: 10.5, valign: "middle" });
    txt(s, "Start of the joined payload: a 44-byte frame header, then the JPEG", { x: 0.5, y: 2.3, w: 6, h: 0.26, fontSize: 11.5, bold: true });
    const dots = { t: "…", w: 0.3, c: C.pale, tc: C.muted };
    chipRow(s, 0.5, 2.62, 0.44, [
      { t: "00 00 01 A1", w: 1.12, c: C.teal, l: "start code", fs: 10 }, dots,
      { t: "4D", w: 0.44, c: C.orange, l: "frame 77" }, dots,
      { t: "75 EB 00 00", w: 1.12, c: C.blue, l: "JPEG 60,277 B", fs: 10 }, dots,
      { t: "FF D9", w: 0.66, c: C.grey, l: "stray end" }, { t: "FF D8 FF …", w: 1.12, c: C.purple, l: "JPEG starts", fs: 10 },
    ], { gap: 0.05, lfs: 8.5 });
    numBullet(s, 0.5, 3.4, 1, null, "Check the byte count and byte sum from the J line; a mismatch is a serial error, not a bad frame", { w: 5.1, bs: 11 });
    numBullet(s, 0.5, 3.95, 2, null, "Skip the header (byte 10 = frame number) and cut from the first FF D8 FF to the last FF D9", { w: 5.1, bs: 11 });
    numBullet(s, 0.5, 4.5, 3, null, "With a client on the laptop, compare with the frame it received directly", { w: 5.1, bs: 11 });
    s.addImage({ path: path.join(SNAPS, "snap_0001_fn228_match.jpg"), x: 6.55, y: 2.3, w: 2.95, h: 2.95 * 656 / 1184 });
    txt(s, "A sniffed frame (1184×656), byte-identical to the one the client received", { x: 6.55, y: 3.97, w: 2.95, h: 0.4, fontSize: 9.5, italic: true, color: C.muted });
    card(s, 6.55, 4.42, 2.95, 0.78, C.light, C.light);
    txt(s, "92 / 92", { x: 6.7, y: 4.47, w: 1.3, h: 0.68, fontSize: 22, bold: true, color: C.orange, valign: "middle" });
    txt(s, "complete frames identical in the 4 runs on slide 13", { x: 7.95, y: 4.47, w: 1.45, h: 0.68, fontSize: 9.5, color: C.muted, valign: "middle" });
    s.addNotes("The header bytes are from captures/drone_stream: frame number 0x4D = 77 at byte 10, JPEG length 75 EB 00 00 = 60,277 at bytes 16-19. The header ends in FF D9, which is why the cut uses the last FF D9, not the first. Serial runs at 921600 baud, about 89 KB/s, which limits delivery to ~1.7 frames/s.");
  }

  // 11 ── Partial frames ─────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "When a packet is missing: partial frames", "Most frames lose at least one packet over the air. The front of the frame is still usable.");
    numBullet(s, 0.5, 1.5, 1, "Nothing after a gap decodes", "The JPEGs have no restart markers, so one missing packet breaks the rest of the picture.", { w: 3.75 });
    numBullet(s, 0.5, 2.35, 2, "Send the gap-free front", "After 250 ms with no complete frame, the ESP32 sends packets 0 … k−1 of an incomplete one (got = k < cnt).", { w: 3.75, bh: 0.55 });
    numBullet(s, 0.5, 3.3, 3, "Paste it onto the last picture", "The laptop counts the complete 16×16 blocks in that prefix and draws them over the previous frame.", { w: 3.75, bh: 0.55 });
    const iw = 2.35, ih = iw * 656 / 1184;
    s.addImage({ path: path.join(SNAPS, "snap_0044_fn200_part15of46_raw.jpg"), x: 4.95, y: 1.5, w: iw, h: ih });
    txt(s, "What arrived: packets 0–14 of 46", { x: 4.95, y: 1.5 + ih + 0.05, w: iw, h: 0.25, fontSize: 9.5, italic: true, color: C.muted });
    s.addImage({ path: path.join(SNAPS, "snap_0044_fn200_part15of46_prefix_match.jpg"), x: 7.15, y: 1.5, w: iw, h: ih });
    txt(s, "Shown: pasted onto the previous picture", { x: 7.15, y: 1.5 + ih + 0.05, w: iw, h: 0.25, fontSize: 9.5, italic: true, color: C.muted });
    card(s, 4.95, 3.2, 4.55, 1.3, C.bgDark, C.bgDark);
    txt(s, "290 / 290", { x: 5.15, y: 3.3, w: 2.0, h: 0.6, fontSize: 24, bold: true, color: C.orange, valign: "middle" });
    txt(s, "partial prefixes that could be checked matched the direct frame byte for byte (28 Sep). 23 % of prefixes were too short to show anything.",
      { x: 5.15, y: 3.88, w: 4.2, h: 0.6, fontSize: 10, color: C.dText });
    txt(s, "Frames are ~43–56 packets, so even 99 % packet capture completes only ~55–75 % of frames. Partial frames fill the gaps in the live view.",
      { x: 0.5, y: 4.75, w: 9, h: 0.45, fontSize: 10.5, italic: true });
    s.addNotes("sniff_snap_feed in sniff.h (PARTIAL_AFTER_MS = 250) and tools/jpegpatch.py, which walks the Huffman data to count complete MCUs. The grey area in the left image is where the missing packets would have been.");
  }

  // 12 ── Labels come last ───────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 9: labels come last", "Only after a source is found does the ESP32 ask whether it is the WE FONE drone.");
    txt(s, "SSID element in the drone's beacon", { x: 0.5, y: 1.4, w: 6, h: 0.26, fontSize: 11.5, bold: true });
    chipRow(s, 0.5, 1.72, 0.44, [
      { t: "00", w: 0.44, c: C.grey, l: "SSID" }, { t: "12", w: 0.44, c: C.blue, l: "18 bytes" },
      { t: "57 45 20 46 4F 4E 45 20 46 50 56", w: 3.85, c: C.orange, l: "\"WE FONE FPV\" (the prefix checked)", fs: 10 },
      { t: "2D 37 61 64 31 32 39", w: 2.5, c: C.pale, tc: C.muted, l: "\"-7ad129\" (last 3 MAC bytes)", fs: 10 },
    ]);
    txt(s, "If a beacon's SSID starts with \"WE FONE FPV\", its BSSID becomes the known drone MAC (the built-in 78:53:d9:7a:d1:29 is the fallback). A source with that MAC is reported as known=1. The \"k0\" command clears both, to prove they're not needed.",
      { x: 0.5, y: 2.6, w: 9, h: 0.55, fontSize: 10.5, color: C.muted });
    const col = (x, head, dark, lines) => {
      card(s, x, 3.3, 4.35, 1.85, dark ? C.bgDark : C.light, dark ? C.bgDark : C.light);
      txt(s, head, { x: x + 0.2, y: 3.42, w: 4, h: 0.3, fontSize: 13, bold: true, color: dark ? C.white : C.text });
      lines.forEach(([k, v], i) => {
        txt(s, k, { x: x + 0.2, y: 3.82 + i * 0.32, w: 1.5, h: 0.3, fontSize: 10.5, color: dark ? C.faint : C.muted });
        txt(s, v, { x: x + 1.7, y: 3.82 + i * 0.32, w: 2.5, h: 0.3, fontSize: 10.5, bold: true, color: dark ? C.dText : C.text, fontFace: i === 1 ? MONO : SANS });
      });
    };
    col(0.5, "Labels cleared (run A)", true, [["locked", "0.8 s, channel 2"], ["source", "78:53:d9:7a:d1:29"], ["reported as", "unknown device, known=0"], ["frames", "42 identical, 60 partial ✓"]]);
    col(5.15, "Labels on (run B)", false, [["locked", "0.8 s, channel 2"], ["source", "78:53:d9:7a:d1:29"], ["reported as", "known drone, known=1"], ["frames", "7 identical, 44 partial ✓"]]);
    s.addNotes("Hex check: 57 45 20 46 4F 4E 45 20 46 50 56 = 'WE FONE FPV', 2D 37 61 64 31 32 39 = '-7ad129'. Same lock time and same source either way; the label changes only the name in the report. Run B had fewer complete frames because reception was weaker in that run, not because of the labels.");
  }

  // 13 ── Results ────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Results on the drone, 28 September", "Laptop and ESP32 side by side, drone on the ground streaming");
    const stats = [["0.7–0.8 s", "to lock, in all 7 runs with video already on the air"], ["92 / 92", "complete frames byte-identical (runs below)"], ["290 / 290", "checkable partial prefixes identical (all runs)"], ["0", "false sources on the bench"]];
    stats.forEach(([n, l], i) => {
      const x = 0.5 + i * 2.3;
      card(s, x, 1.4, 2.1, 1.1, C.light, C.light);
      txt(s, n, { x: x + 0.15, y: 1.47, w: 1.9, h: 0.55, fontSize: 24, bold: true, color: C.orange, valign: "middle" });
      txt(s, l, { x: x + 0.15, y: 2.0, w: 1.85, h: 0.45, fontSize: 9.5, color: C.muted });
    });
    const H = (t) => ({ text: t, options: { bold: true, color: C.white, fill: { color: C.bgDark } } });
    const rows = [
      [H("Run"), H("Labels"), H("Client"), H("Locked"), H("Confirmed"), H("Identical"), H("Partial ✓")],
      ["A", "cleared", "laptop", "0.8 s", "1.7 s", "42", "60"],
      ["B", "on", "laptop", "0.8 s", "5.7 s", "7", "44"],
      ["C *", "cleared", "laptop + drone_fly", "0.7 s", "12.4 s", "3", "57"],
      ["Heartbeat pause", "cleared", "laptop, paused 25–45 s", "0.7 s", "2.0 s", "40", "11"],
      ["Bench", "cleared", "no drone", "never", "–", "–", "–"],
    ];
    s.addTable(rows, { x: 0.5, y: 2.75, w: 9, colW: [1.45, 0.9, 2.15, 0.9, 1.1, 1.2, 1.3], fontFace: SANS, fontSize: 10.5, color: C.text,
      border: { type: "solid", pt: 0.5, color: C.border }, rowH: 0.3, margin: 0.05 });
    txt(s, "* drone_fly.py was also open, so its heartbeats kept the video going through the pause, and this run had two 5–20 s reception dropouts. Runs A–C: captures/esp32detect_20260928_011858.txt.",
      { x: 0.5, y: 4.72, w: 9, h: 0.5, fontSize: 9.5, italic: true, color: C.muted });
    s.addNotes("'Confirmed' is the time to hear one complete frame. It depends on reception: RSSI was -58 to -77 dBm on 28 Sep versus -40 to -50 on 24 Sep. Earlier manual runs showed 6 'corrupt' verdicts; those were a flaw in the ground-truth check (frame numbers wrap every 18.6 s and the direct feed had stalled), since fixed.");
  }

  // 14 ── Limits ─────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.light };
    title(s, "What this can't do", "Limits of payload-only discovery, and what we haven't explained yet");
    const L = [
      [I.lock, C.red, "Open networks only", "With WPA the payload is encrypted, so there is nothing for the \"@@\" check to read."],
      [I.ask, C.orange, "Someone must ask", "No heartbeats, no video, nothing to find. The drone stops 3 s after the last one."],
      [I.code, C.blue, "One packet format", "Only this \"@@ … ##\" stream. The brand's other camera board and RTP/H.264 drones need their own signature."],
      [I.wifi, C.teal, "2.4 GHz, 20 MHz only", "The ESP32 can't hear 5 GHz or 40 MHz channels."],
      [I.warn, C.red, "Unexplained dropouts", "In 2 of 7 runs the ESP32 missed ~98 % of the stream for 5–20 s while the drone kept sending."],
      [I.usb, C.purple, "Serial bottleneck", "~89 KB/s over the CP2102 gives ~1.7 frames/s on screen, although the radio side rebuilds far more."],
    ];
    L.forEach(([ic, col, h, b], i) => {
      const x = 0.5 + (i % 3) * 3.05, y = 1.45 + Math.floor(i / 3) * 1.85;
      card(s, x, y, 2.85, 1.7, C.white, C.white);
      s.addShape(S.OVAL, { x: x + 0.2, y: y + 0.2, w: 0.5, h: 0.5, fill: { color: col }, line: { color: col } });
      s.addImage({ data: ic, x: x + 0.29, y: y + 0.29, w: 0.32, h: 0.32 });
      txt(s, h, { x: x + 0.82, y: y + 0.2, w: 1.95, h: 0.5, fontSize: 12, bold: true, valign: "middle" });
      txt(s, b, { x: x + 0.2, y: y + 0.8, w: 2.5, h: 0.85, fontSize: 10, color: C.muted });
    });
    s.addNotes("The dropouts: the few frames heard carry the same sequence numbers with ~650/s skipped and look identical to good frames (MCS 7, A-MPDU, -57 dBm). A hypothesis is that the drone sometimes uses a mode the ESP32 can't demodulate, such as a greenfield preamble or STBC. Not verified.");
  }

  // 15 ── Next steps ─────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.bgDark };
    title(s, "Next steps", "In priority order", true);
    const N = [
      ["Explain the dropouts", "Capture the drone with a monitor-mode Wi-Fi card next to the ESP32 and look for greenfield or STBC frames."],
      ["Faster link to the laptop", "An ESP32-S3 with native USB (~1 MB/s) should carry the ~10 frames/s the radio already rebuilds."],
      ["Range in flight", "Run the sniffer during a flight to see how capture falls with distance."],
      ["More signatures", "Add the brand's other camera board and common RTP/H.264 video, each as its own check."],
      ["Two drones at once", "The source table already tracks 4 transmitters; test it with a second drone."],
    ];
    N.forEach(([h, b], i) => {
      const y = 1.45 + i * 0.75;
      s.addShape(S.ROUNDED_RECTANGLE, { x: 0.5, y, w: 0.5, h: 0.5, fill: { color: i ? C.cardDark : C.orange }, line: { color: i ? C.cardDark : C.orange }, rectRadius: 0.06 });
      txt(s, String(i + 1), { x: 0.5, y, w: 0.5, h: 0.5, fontFace: MONO, fontSize: 15, bold: true, color: C.white, align: "center", valign: "middle" });
      txt(s, h, { x: 1.2, y: y - 0.02, w: 7.5, h: 0.3, fontSize: 14, bold: true, color: C.dText });
      txt(s, b, { x: 1.2, y: y + 0.27, w: 8.2, h: 0.3, fontSize: 11, color: C.dMuted });
    });
    s.addNotes("Code: firmware/esp32_sniffer (v2), tools/esp32_sniff.py --stream for the live view. Details and raw numbers: docs/KNOWLEDGE.md section 9.");
  }

  await pres.writeFile({ fileName: OUT });
  console.log("wrote", OUT);
})();
