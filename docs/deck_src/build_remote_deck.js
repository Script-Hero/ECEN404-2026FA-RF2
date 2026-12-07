// Builds presentations/technical/drone_remote_radio.pptx in the style of presentations/technical/drone_status_update.pptx
// and presentations/technical/drone_discovery_protocol.pptx (same palette, fonts and helpers as build_discovery_deck.js).
// Needs Node with: npm install pptxgenjs react react-dom react-icons sharp
// (e.g. in a scratch dir: npm init -y && npm install ..., then NODE_PATH=<dir>/node_modules node docs/deck_src/build_remote_deck.js)
// Chart data: remote_charts.json, extracted from captures/nrf_scan_20260928_021618_remote_poweron (scan),
// captures/nrf_rx_*_drone_off_on (offon) and captures/nrf_rx_*_sticks_retry_bind (sticks, 18-64 s).
// Every example packet on the slides is a payload decoded from captures/nrf_rx_2026092*; the walkthrough
// numbers come from the raw capture REMOTE_RAW below, run through tools/nrf_decode.py.
const pptxgen = require("pptxgenjs");
const React = require("react");
const RDS = require("react-dom/server");
const sharp = require("sharp");
const md = require("react-icons/md");
const fa = require("react-icons/fa");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "presentations/technical/drone_remote_radio.pptx");
const D = JSON.parse(fs.readFileSync(path.join(__dirname, "remote_charts.json")));

const C = {
  bgDark: "121826", cardDark: "1E2638", text: "1B2230", muted: "5F6B7D", border: "D5DBE4",
  light: "F1F4F8", pale: "E3E7EE", grey: "8792A4", orange: "F2A33A", blue: "4C7EEA",
  teal: "22A699", red: "E0524A", purple: "9B5DE0", dText: "E8ECF3", dMuted: "9AA5B8", faint: "A7B0BE",
  white: "FFFFFF", green: "3FA34D",
};
const SERIF = "Cambria", SANS = "Calibri", MONO = "Courier New";
// One colour per field of the remote packet, used on every slide.
const F = { type: C.grey, ch: C.teal, id: C.pale, hi: C.text, thr: C.orange, yaw: C.blue, pitch: C.purple, roll: C.teal, btn: C.red, sum: C.text };

async function icon(Comp, color, size = 256) {
  const svg = RDS.renderToStaticMarkup(React.createElement(Comp, { color: "#" + color, size }));
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}

const pres = new pptxgen();
pres.layout = "LAYOUT_16x9"; // 10 x 5.625
pres.title = "Decoding the physical remote's 2.4 GHz link";
const S = pres.shapes;

function txt(s, text, o) {
  s.addText(text, Object.assign({ fontFace: SANS, fontSize: 12, color: C.text, margin: 0, isTextBox: true, valign: "top" }, o));
}
function title(s, t, sub, dark) {
  txt(s, t, { x: 0.5, y: 0.3, w: 9, h: 0.6, fontFace: SERIF, fontSize: 28, bold: true, color: dark ? C.dText : C.text, valign: "middle" });
  if (sub) txt(s, sub, { x: 0.5, y: 0.88, w: 9, h: 0.35, fontSize: 13, color: dark ? C.dMuted : C.muted, valign: "middle" });
}
function chip(s, x, y, w, h, t, fill, o = {}) {
  s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: fill }, line: { color: o.line || fill }, rectRadius: 0.06 });
  txt(s, t, { x, y, w, h, fontFace: MONO, fontSize: o.fs || 11, bold: true, color: o.tc || C.white, align: "center", valign: "middle" });
  if (o.label) txt(s, o.label, { x: x - 0.06, y: y + h + 0.04, w: w + 0.12, h: 0.3, fontSize: o.lfs || 9.5, color: C.muted, align: "center" });
}
function chipRow(s, x, y, h, items, o = {}) {
  const gap = o.gap ?? 0.06;
  for (const it of items) {
    chip(s, x, y, it.w, h, it.t, it.c, { label: it.l, tc: it.tc, fs: it.fs || o.fs, lfs: o.lfs, line: it.line });
    x += it.w + gap;
  }
  return x;
}
function numBullet(s, x, y, n, head, body, o = {}) {
  s.addShape(S.OVAL, { x, y, w: 0.4, h: 0.4, fill: { color: o.dark ? C.cardDark : C.text }, line: { color: o.dark ? C.cardDark : C.text } });
  txt(s, String(n), { x, y, w: 0.4, h: 0.4, fontSize: 13, bold: true, color: C.orange, align: "center", valign: "middle" });
  const w = o.w || 3.8;
  txt(s, head, { x: x + 0.55, y: y - 0.02, w, h: 0.26, fontSize: o.hs || 12.5, bold: true, color: o.dark ? C.dText : C.text });
  txt(s, body, { x: x + 0.55, y: y + 0.24, w, h: o.bh || 0.45, fontSize: o.bs || 10.5, color: o.dark ? C.dMuted : C.muted });
}
function card(s, x, y, w, h, fill = C.white, line = C.border) {
  s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: fill }, line: { color: line, width: 0.75 }, rectRadius: 0.08 });
}
function arrow(s, x, y, w, color, left, dash) {
  s.addShape(S.LINE, { x, y, w, h: 0, flipH: !!left, line: { color, width: 2, endArrowType: "triangle", dashType: dash || "solid" } });
}
function darrow(s, x, y, h, color) {
  s.addShape(S.LINE, { x, y, w: 0, h, line: { color, width: 2, endArrowType: "triangle" } });
}
function iconDot(s, x, y, d, fill, img) {
  s.addShape(S.OVAL, { x, y, w: d, h: d, fill: { color: fill }, line: { color: fill } });
  s.addImage({ data: img, x: x + d * 0.18, y: y + d * 0.18, w: d * 0.64, h: d * 0.64 });
}
function foot(s, t) {
  txt(s, t, { x: 0.5, y: 5.12, w: 9, h: 0.3, fontSize: 9.5, italic: true, color: C.muted });
}
function sectionSlide(n, head, sub, img) {
  const s = pres.addSlide(); s.background = { color: C.bgDark };
  txt(s, "PART " + n, { x: 0.6, y: 1.55, w: 4, h: 0.35, fontSize: 13, bold: true, color: C.orange, charSpacing: 4, valign: "middle" });
  txt(s, head, { x: 0.6, y: 1.95, w: 7.2, h: 1.0, fontFace: SERIF, fontSize: 36, bold: true, color: C.dText, valign: "middle" });
  txt(s, sub, { x: 0.6, y: 3.0, w: 6.8, h: 0.9, fontSize: 15, color: C.dMuted });
  iconDot(s, 8.0, 1.9, 1.2, C.cardDark, img);
  return s;
}
// Hex string -> chips coloured by the remote-packet field map (or all grey for other packet types).
const hexs = (h) => h.match(/../g).map((b) => b.toUpperCase());
function remoteColours(i) {
  return [F.type, F.ch, F.id, F.hi, F.thr, F.yaw, F.pitch, F.roll, F.btn, F.btn, F.btn, F.btn, F.btn, F.sum, F.id, F.id][i];
}
const onPale = (c) => c === C.pale || c === C.light;
function tag(s, x, y, w, t, fill) {
  s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h: 0.22, fill: { color: fill }, line: { color: fill }, rectRadius: 0.05 });
  txt(s, t, { x, y, w, h: 0.22, fontSize: 8, bold: true, color: C.white, align: "center", valign: "middle" });
}
// Column numbers 0-15 above a packet table.
function byteHeader(s, x0, y, cw) {
  for (let i = 0; i < 16; i++) txt(s, String(i), { x: x0 + i * cw, y, w: cw - 0.04, h: 0.2, fontSize: 8, color: C.grey, align: "center" });
}
// One captured remote packet. Bytes that differ from the resting packet at the same speed are
// coloured by field; byte 3 is dark when it isn't the usual 08; byte 13 (checksum) is always dark.
function pktRow(s, y, name, note, hex, o = {}) {
  const x0 = o.x0 ?? 2.75, cw = o.cw ?? 0.42, h = o.h ?? 0.32;
  const b = hexs(hex);
  const rest = ["E2", b[1], "71", "08", "80", "80", "80", "80", "00", "00", "40", "00",
    ((parseInt(b[12], 16) & 3).toString(16).padStart(2, "0")).toUpperCase()];
  txt(s, name, { x: 0.5, y: y - 0.04, w: x0 - 0.6, h: 0.24, fontSize: 10.5, bold: true });
  if (note) txt(s, note, { x: 0.5, y: y + 0.18, w: x0 - 0.6, h: 0.3, fontSize: 8.5, color: C.muted });
  b.forEach((v, i) => {
    let fill = C.light, tc = C.muted, line = C.border;
    if (i === 13 || (i === 3 && v !== "08")) { fill = C.text; tc = C.white; line = undefined; }
    else if (i !== 1 && i < 13 && v !== rest[i]) { fill = remoteColours(i); tc = C.white; line = undefined; }
    chip(s, x0 + i * cw, y, cw - 0.04, h, v, fill, { tc, fs: 9, line });
  });
}
function droneRow(s, y, name, note, hex, hl, o = {}) {
  const x0 = o.x0 ?? 2.75, cw = o.cw ?? 0.42, h = o.h ?? 0.32;
  txt(s, name, { x: 0.5, y: y - 0.04, w: x0 - 0.6, h: 0.24, fontSize: 10.5, bold: true });
  if (note) txt(s, note, { x: 0.5, y: y + 0.18, w: x0 - 0.6, h: 0.3, fontSize: 8.5, color: C.muted });
  hexs(hex).forEach((v, i) => {
    const on = hl[i];
    const fill = i === 13 ? C.text : on || C.light;
    chip(s, x0 + i * cw, y, cw - 0.04, h, v, fill, { tc: fill === C.light ? C.muted : C.white, fs: 9, line: fill === C.light ? C.border : undefined });
  });
}
// A logic trace: segments [[t0, t1], ...] (0..1) are high.
function wave(s, x, y, w, h, highs, color, marks = []) {
  let t = 0;
  const line = (x1, y1, ww, hh) => s.addShape(S.LINE, { x: x1, y: y1, w: ww, h: hh, line: { color, width: 2.25 } });
  for (const [a, b] of highs) {
    if (a > t) line(x + t * w, y + h, (a - t) * w, 0);
    line(x + a * w, y, 0, h);
    line(x + a * w, y, (b - a) * w, 0);
    line(x + b * w, y, 0, h);
    t = b;
  }
  if (t < 1) line(x + t * w, y + h, (1 - t) * w, 0);
  for (const [at, label, c] of marks) {
    s.addShape(S.LINE, { x: x + at * w, y: y - 0.12, w: 0, h: h + 0.24, line: { color: c || C.grey, width: 1, dashType: "dash" } });
    txt(s, label, { x: x + at * w - 0.6, y: y + h + 0.12, w: 1.2, h: 0.2, fontSize: 8, color: c || C.muted, align: "center" });
  }
}

(async () => {
  const I = {
    remote: await icon(md.MdSettingsRemote, C.white), drone: await icon(fa.FaHelicopter, C.white),
    chip: await icon(md.MdMemory, C.white), laptop: await icon(md.MdLaptopChromebook, C.white),
    radar: await icon(md.MdRadar, C.white), lock: await icon(md.MdLockOpen, C.white),
    shuffle: await icon(md.MdShuffle, C.white), check: await icon(md.MdCheckCircle, C.teal),
    checkW: await icon(md.MdCheckCircle, C.white),
    warn: await icon(md.MdWarning, C.white), timer: await icon(md.MdTimer, C.white),
    power: await icon(md.MdPowerSettingsNew, C.white), bolt: await icon(md.MdBolt, C.white),
    link: await icon(md.MdLink, C.white), help: await icon(md.MdHelpOutline, C.white),
    book: await icon(md.MdMenuBook, C.white), wave: await icon(md.MdGraphicEq, C.white),
    code: await icon(md.MdCode, C.white), key: await icon(md.MdVpnKey, C.white),
    list: await icon(md.MdListAlt, C.white), send: await icon(md.MdSend, C.white),
    camera: await icon(md.MdPhotoCamera, C.white), swap: await icon(md.MdSwapHoriz, C.white),
    search: await icon(md.MdSearch, C.white), sum: await icon(md.MdFunctions, C.white),
    flip: await icon(md.MdFlip, C.white), stop: await icon(md.MdPanTool, C.white),
    reply: await icon(md.MdReply, C.white), history: await icon(md.MdHistory, C.white),
  };
  const HOVER = "e23f710880808080000040000180a4ad";
  const REMOTE_RAW = "3E5F9626A5AD1A4589AECCC85229EE1F4742979C663B38940FAE9BACFCFE772F"; // decodes to HOVER

  // 1 ── Title ───────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.bgDark };
    txt(s, "THE OTHER RADIO", { x: 0.6, y: 0.9, w: 8, h: 0.35, fontSize: 13, bold: true, color: C.orange, charSpacing: 4, valign: "middle" });
    txt(s, "Decoding the physical remote's 2.4 GHz link", { x: 0.6, y: 1.3, w: 8.8, h: 1.4, fontFace: SERIF, fontSize: 36, bold: true, color: C.dText, valign: "middle" });
    txt(s, "The WE FONE WF22's hand controller doesn't use the drone's Wi-Fi. An ESP32 with an nRF24L01+ overheard it, and every stick, button and reply now has a byte.",
      { x: 0.6, y: 2.75, w: 8.6, h: 0.6, fontSize: 15, color: C.dMuted });
    chipRow(s, 0.6, 3.75, 0.5, hexs(HOVER).map((t, i) => ({ t, w: 0.495, c: onPale(remoteColours(i)) ? C.cardDark : remoteColours(i) === C.text ? C.cardDark : remoteColours(i), tc: [2, 14, 15].includes(i) ? C.faint : C.white, line: i === 13 || i === 3 ? C.dMuted : undefined })), { gap: 0.057, fs: 11 });
    txt(s, "A real packet from the remote, sticks centred: type, next channel, ID, checksum high bits, throttle, yaw, pitch, roll, buttons, checksum, ID",
      { x: 0.6, y: 4.36, w: 8.8, h: 0.45, fontSize: 10.5, italic: true, color: C.dMuted });
    txt(s, "28–29 September 2026 · button map completed 29 Sep", { x: 0.6, y: 4.95, w: 6, h: 0.3, fontSize: 12, color: C.dMuted });
    s.addNotes("This deck covers the drone's second radio: the link between the physical hand controller and the drone. It is separate from the Wi-Fi link we used in the earlier decks. The chips are a real captured packet with the sticks centred. It is written to be read on its own: every step from radio waves to button bits is shown with real captured numbers.");
  }

  // 2 ── Contents ────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "What's in this deck", "Six parts. Each builds on the one before, so it can be read start to finish without the other decks.");
    const parts = [
      [C.blue, I.remote, "1  The hardware", "The WF22 drone, its remote and every control on it. The ESP32 + nRF24 listener."],
      [C.purple, I.search, "2  Finding the signal", "Radio basics, the carrier scan, and the trick that lets an nRF24 hear an XN297 chip."],
      [C.orange, I.key, "3  Decoding a frame", "Descrambling, the control field, bit-reversal and the CRC, one real packet at a time."],
      [C.teal, I.link, "4  The link", "Bind on channel 40, the 4-channel hop, and who sends which packet."],
      [C.red, I.list, "5  Every command", "The byte layout, the 10-bit checksum, and a captured packet for every stick and button."],
      [C.green, I.reply, "6  Replies & next steps", "What the drone sends back, how the map was built, what we got wrong, and transmitting."],
    ];
    parts.forEach(([c, ic, h, b], i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const x = 0.5 + col * 4.6, y = 1.45 + row * 1.2;
      card(s, x, y, 4.4, 1.05, C.light, C.light);
      iconDot(s, x + 0.2, y + 0.22, 0.6, c, ic);
      txt(s, h, { x: x + 1.0, y: y + 0.14, w: 3.25, h: 0.3, fontSize: 13, bold: true });
      txt(s, b, { x: x + 1.0, y: y + 0.44, w: 3.25, h: 0.55, fontSize: 10, color: C.muted });
    });
    foot(s, "Notes: docs/KNOWLEDGE.md §4 · Captures: captures/nrf_* · Tools: tools/nrf_sniff.py, tools/nrf_decode.py · Firmware: firmware/nrf24_sniffer");
    s.addNotes("A map of the deck. Parts 3 and 5 are the core: how a received frame turns into bytes, and what every byte means for every command on the remote.");
  }

  // ═════ PART 1: hardware ═════
  sectionSlide(1, "The hardware", "What we are listening to, and what we are listening with.", I.remote);

  // 3 ── Two radios ──────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Two radios, one drone", "Wi-Fi (video, app control) was covered in the earlier decks. This one is the remote's own link.");
    const boxY = 1.45, boxH = 1.95;
    card(s, 0.5, boxY, 2.0, boxH, C.bgDark, C.bgDark);
    s.addImage({ data: I.remote, x: 1.15, y: boxY + 0.2, w: 0.7, h: 0.7 });
    txt(s, "Remote", { x: 0.5, y: boxY + 0.95, w: 2.0, h: 0.3, fontSize: 14, bold: true, color: C.white, align: "center" });
    txt(s, "2 sticks, 6 buttons,\ntilt wheel, 2 switches", { x: 0.5, y: boxY + 1.27, w: 2.0, h: 0.6, fontSize: 10, color: C.faint, align: "center" });
    card(s, 7.5, boxY, 2.0, boxH, C.bgDark, C.bgDark);
    s.addImage({ data: I.drone, x: 8.15, y: boxY + 0.2, w: 0.7, h: 0.7 });
    txt(s, "WF22 drone", { x: 7.5, y: boxY + 0.95, w: 2.0, h: 0.3, fontSize: 14, bold: true, color: C.white, align: "center" });
    txt(s, "HuiYuan flight controller\n+ Wi-Fi camera board", { x: 7.5, y: boxY + 1.27, w: 2.0, h: 0.6, fontSize: 10, color: C.faint, align: "center" });
    txt(s, "sticks + buttons, 16 bytes, ~280 packets/s →", { x: 2.6, y: 1.6, w: 4.8, h: 0.3, fontSize: 10.5, bold: true, color: C.orange, align: "center" });
    arrow(s, 2.6, 1.93, 4.8, C.orange, false);
    txt(s, "← auto-acks, some carrying 16 bytes of telemetry", { x: 2.6, y: 2.2, w: 4.8, h: 0.3, fontSize: 10.5, bold: true, color: C.teal, align: "center" });
    arrow(s, 2.6, 2.53, 4.8, C.teal, true);
    txt(s, "XN297-style GFSK, 1 Mbps, 2454–2465 MHz", { x: 2.6, y: 2.72, w: 4.8, h: 0.28, fontSize: 9.5, italic: true, color: C.muted, align: "center" });
    s.addShape(S.LINE, { x: 5.0, y: 3.02, w: 0, h: 0.65, line: { color: C.grey, width: 1.5, dashType: "dash", endArrowType: "triangle" } });
    card(s, 3.6, 3.72, 2.8, 1.05, C.light, C.border);
    iconDot(s, 3.78, 3.95, 0.55, C.purple, I.chip);
    txt(s, "ESP32 + nRF24L01+", { x: 4.45, y: 3.85, w: 1.9, h: 0.28, fontSize: 12.5, bold: true });
    txt(s, "listens only, never transmits\nUSB serial → tools/nrf_sniff.py", { x: 4.45, y: 4.13, w: 1.95, h: 0.55, fontSize: 9.5, color: C.muted });
    txt(s, "What we knew going in", { x: 0.5, y: 3.72, w: 2.9, h: 0.3, fontSize: 12.5, bold: true });
    txt(s, [
      { text: "FCC report: 2408–2472 MHz, 1 MHz grid", options: { bullet: true, breakLine: true } },
      { text: "GFSK, ~1.5 MHz wide, 0 dBm", options: { bullet: true, breakLine: true } },
      { text: "chip, address, hops: unknown", options: { bullet: true } },
    ], { x: 0.5, y: 4.02, w: 2.95, h: 0.8, fontSize: 10.5, color: C.muted, paraSpaceAfter: 2 });
    txt(s, "What we know now", { x: 6.7, y: 3.72, w: 2.8, h: 0.3, fontSize: 12.5, bold: true });
    txt(s, [
      { text: "framing, address, bind, hop list", options: { bullet: true, breakLine: true } },
      { text: "every stick and button, bit by bit", options: { bullet: true, breakLine: true } },
      { text: "the drone's flight-state reply", options: { bullet: true } },
    ], { x: 6.7, y: 4.02, w: 2.8, h: 0.8, fontSize: 10.5, color: C.muted, paraSpaceAfter: 2 });
    txt(s, "No public decoder existed: DIY-Multiprotocol lists no Holy Stone / WE FONE protocol. Everything here comes from our own captures.",
      { x: 0.5, y: 5.0, w: 9, h: 0.3, fontSize: 11, italic: true, color: C.text });
    s.addNotes("The drone has two radios. The Wi-Fi board carries video and app control, which we already decoded. The remote talks to the flight controller over a separate 2.4 GHz link. The FCC filing gave us the band and modulation but not the chip or protocol.");
  }

  // 4 ── The WF22 ────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Meet the WE FONE WF22", "Model and specs from the paper manual in the box (scan: docs/drone_manual.pdf)");
    const stats = [["185 g", "weight"], ["1S 3.7 V", "1500 mAh LiPo"], ["15 min", "flight time"], ["2417 MHz", "camera Wi-Fi = channel 2"]];
    stats.forEach(([v, l], i) => {
      const x = 0.5 + i * 2.3;
      card(s, x, 1.4, 2.1, 1.1, C.bgDark, C.bgDark);
      txt(s, v, { x: x + 0.15, y: 1.5, w: 1.8, h: 0.55, fontFace: SERIF, fontSize: 24, bold: true, color: C.orange, valign: "middle" });
      txt(s, l, { x: x + 0.15, y: 2.05, w: 1.8, h: 0.3, fontSize: 10.5, color: C.dMuted });
    });
    const rows = [
      [C.teal, "Remote band 2452–2474 MHz, 3 × AAA", "Our hop channels (2454–2465) sit inside. Bind channel 40 (2440 MHz) doesn't; the manual probably lists only the hopping band."],
      [C.blue, "Altitude hold only", "No GPS, no optical flow. That is why it drifts in wind: nothing holds its position."],
      [C.purple, "Camera: 1080p at 15 fps, motorised tilt −90°…0°", "The remote's back wheel drives the tilt. The live Wi-Fi feed we decoded earlier runs at ~13.75 fps."],
      [C.orange, "FCC ID on the remote: 2BCZRWEFONE1T", "The filing's test model is the WF31, a different drone (2S battery, GPS, 5 GHz video). Its band fits our sniff, the rest may not."],
    ];
    rows.forEach(([c, h, b], i) => {
      const y = 2.8 + i * 0.58;
      s.addShape(S.OVAL, { x: 0.55, y: y + 0.05, w: 0.18, h: 0.18, fill: { color: c }, line: { color: c } });
      txt(s, h, { x: 0.85, y, w: 8.6, h: 0.26, fontSize: 11.5, bold: true });
      txt(s, b, { x: 0.85, y: y + 0.25, w: 8.6, h: 0.3, fontSize: 9.5, color: C.muted });
    });
    s.addNotes("Until 29 September we only had the FCC paperwork, which describes the WF31. The box manual confirmed our drone is a WF22. Its single-cell battery matches the Wi-Fi status byte we read as volts times ten and the auto-land near 3.0 V. Its camera Wi-Fi frequency, 2417 MHz, is exactly channel 2, where we usually find it.");
  }

  // 5 ── The remote, front ───────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "The remote, front and top", "Held normally: sticks facing you, phone holder pointing up. Every control here is mapped to a byte.");
    // body
    s.addShape(S.ROUNDED_RECTANGLE, { x: 3.2, y: 1.75, w: 3.6, h: 2.3, fill: { color: C.light }, line: { color: C.grey, width: 1.5 }, rectRadius: 0.35 });
    s.addShape(S.RECTANGLE, { x: 4.62, y: 1.3, w: 0.76, h: 2.1, fill: { color: C.white }, line: { color: C.grey, width: 1 } });
    txt(s, "phone\nholder", { x: 4.62, y: 1.45, w: 0.76, h: 0.5, fontSize: 8, color: C.muted, align: "center" });
    const parts = [
      // [shape, x, y, w, h, fill]
      [S.ROUNDED_RECTANGLE, 3.62, 1.6, 0.6, 0.16, C.blue], [S.ROUNDED_RECTANGLE, 5.78, 1.6, 0.6, 0.16, C.purple],
      [S.OVAL, 3.52, 2.12, 0.86, 0.86, C.text], [S.OVAL, 5.62, 2.12, 0.86, 0.86, C.text],
      [S.OVAL, 3.78, 3.05, 0.34, 0.16, C.grey], [S.OVAL, 5.88, 3.05, 0.34, 0.16, C.grey],
      [S.OVAL, 3.8, 3.5, 0.3, 0.3, C.teal], [S.OVAL, 5.9, 3.5, 0.3, 0.3, C.orange],
    ];
    for (const [sh, x, y, w, h, c] of parts) s.addShape(sh, { x, y, w, h, fill: { color: c }, line: { color: c }, ...(sh === S.ROUNDED_RECTANGLE ? { rectRadius: 0.05 } : {}) });
    for (const x of [3.8, 5.9]) s.addShape(S.OVAL, { x, y: 2.4, w: 0.3, h: 0.3, fill: { color: C.grey }, line: { color: C.grey } });
    const left = [
      [1.68, "Speed button · left shoulder", "short: speed 1/2/3 · long: High Speed Rotation", 3.62],
      [2.55, "Left stick", "throttle (up/down) · yaw (left/right)", 3.52],
      [3.13, "NULL switch", "sends nothing; no function in the manual", 3.78],
      [3.65, "Gyro calibration · lower left", "short press: calibrate", 3.8],
    ];
    const right = [
      [1.68, "360° button · right shoulder", "short: arm a flip · long: Circle Fly", 6.38],
      [2.55, "Right stick", "pitch (up/down) · roll (left/right)", 6.48],
      [3.13, "Power switch", "on/off; not in any packet", 6.22],
      [3.65, "Takeoff / Land · lower right", "short press: take off or land", 6.2],
    ];
    for (const [y, h, b, ex] of left) {
      txt(s, h, { x: 0.3, y: y - 0.2, w: 2.65, h: 0.22, fontSize: 10.5, bold: true, align: "right" });
      txt(s, b, { x: 0.3, y: y + 0.02, w: 2.65, h: 0.22, fontSize: 8.5, color: C.muted, align: "right" });
      s.addShape(S.LINE, { x: 3.0, y, w: ex - 3.0, h: 0, line: { color: C.grey, width: 1 } });
    }
    for (const [y, h, b, ex] of right) {
      txt(s, h, { x: 7.05, y: y - 0.2, w: 2.65, h: 0.22, fontSize: 10.5, bold: true });
      txt(s, b, { x: 7.05, y: y + 0.02, w: 2.65, h: 0.22, fontSize: 8.5, color: C.muted });
      s.addShape(S.LINE, { x: ex, y, w: 7.0 - ex, h: 0, line: { color: C.grey, width: 1 } });
    }
    card(s, 0.5, 4.3, 9.0, 0.62, C.bgDark, C.bgDark);
    iconDot(s, 0.65, 4.38, 0.46, C.red, I.stop);
    txt(s, [
      { text: "Emergency stop: ", options: { bold: true, color: C.orange } },
      { text: "hold Gyro calibration + Takeoff/Land together (~2 s). Motors stop at once. Reset: push the left stick fully down.", options: { color: C.dText } },
    ], { x: 1.25, y: 4.3, w: 8.1, h: 0.62, fontSize: 11, valign: "middle" });
    foot(s, "Positions from the WF22 manual and checked by hand on 29 Sep. Mode 1 (hold the speed button at power-on) swaps the sticks inside the remote; the packet layout is the same.");
    s.addNotes("This is the layout used for every guided capture. The shoulder buttons each have a short-press and a long-press function. The two small oval switches are power (right) and an unlabelled switch we call NULL (left), which never changed a byte. The emergency stop is a two-button combination.");
  }

  // 6 ── The remote, back ────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "The remote, back side", "Two buttons and a wheel. Tell the buttons apart by their icons, not by the manual's drawing.");
    s.addShape(S.ROUNDED_RECTANGLE, { x: 0.8, y: 1.75, w: 3.4, h: 2.1, fill: { color: C.light }, line: { color: C.grey, width: 1.5 }, rectRadius: 0.35 });
    for (const x of [0.95, 3.7]) s.addShape(S.OVAL, { x, y: 1.6, w: 0.36, h: 0.36, fill: { color: x < 2 ? C.purple : C.pale }, line: { color: C.grey } });
    s.addShape(S.ROUNDED_RECTANGLE, { x: 1.45, y: 2.2, w: 0.26, h: 0.62, fill: { color: C.orange }, line: { color: C.orange }, rectRadius: 0.1 });
    s.addShape(S.ROUNDED_RECTANGLE, { x: 3.29, y: 2.2, w: 0.26, h: 0.62, fill: { color: C.blue }, line: { color: C.blue }, rectRadius: 0.1 });
    s.addShape(S.RECTANGLE, { x: 2.05, y: 2.75, w: 0.9, h: 0.8, fill: { color: C.white }, line: { color: C.grey } });
    txt(s, "battery\ndoor", { x: 2.05, y: 2.9, w: 0.9, h: 0.5, fontSize: 8, color: C.muted, align: "center" });
    const keys = [
      [C.purple, "Tilt wheel", "Turn one way: camera tilts down (byte 12 = 40 while turning). Other way: up (20). The second wheel seems unused (stuck)."],
      [C.orange, "Camera-icon button", "Short press: photo (byte 9 = 40). Long press: record start/stop (byte 9 = 80). Two beeps and a light pulse on the drone."],
      [C.blue, "Headless button", "Short press toggles headless (byte 8 = 40, held the whole time it is on). The remote beeps until you turn it off."],
    ];
    keys.forEach(([c, h, b], i) => {
      const y = 1.45 + i * 1.0;
      s.addShape(S.OVAL, { x: 4.7, y: y + 0.04, w: 0.22, h: 0.22, fill: { color: c }, line: { color: c } });
      txt(s, h, { x: 5.05, y, w: 4.4, h: 0.28, fontSize: 12.5, bold: true });
      txt(s, b, { x: 5.05, y: y + 0.3, w: 4.4, h: 0.6, fontSize: 10, color: C.muted });
    });
    card(s, 0.5, 4.2, 9.0, 0.75, C.light, C.light);
    iconDot(s, 0.65, 4.34, 0.46, C.orange, I.warn);
    txt(s, "The manual's back view is drawn as seen from behind, so its left/right labels are easy to swap. On 29 Sep the button we expected to be headless took photos, and vice versa. The colours here show roles, not sides.",
      { x: 1.25, y: 4.24, w: 8.1, h: 0.68, fontSize: 10.5, valign: "middle" });
    s.addNotes("We identified the back buttons by behaviour: one beep and a flash for photo, continuous beeping for headless. Record is a long press of the photo button, which is why our first attempt at record (a long press on the headless button) sent nothing.");
  }

  // 7 ── Hardware ────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "The listening hardware", "A classic ESP32 dev board and a stock nRF24L01+ module on the SPI bus");
    txt(s, "Wiring", { x: 0.5, y: 1.4, w: 3, h: 0.25, fontSize: 12.5, bold: true });
    const rows = [["SCK", "GPIO 18", C.blue], ["MISO", "GPIO 19", C.blue], ["MOSI", "GPIO 23", C.blue], ["CSN", "GPIO 22", C.purple],
      ["CE", "GPIO 5 and 17", C.orange], ["IRQ", "not used", C.grey], ["VCC / GND", "3.3 V / GND", C.grey]];
    rows.forEach(([a, b, c], i) => {
      const y = 1.72 + i * 0.4;
      chip(s, 0.5, y, 1.05, 0.32, a, c, { fs: 10 });
      txt(s, b, { x: 1.7, y, w: 2.0, h: 0.32, fontSize: 11.5, fontFace: MONO, valign: "middle" });
    });
    txt(s, "The wiring notes disagree on CE, so the firmware drives both pins.", { x: 0.5, y: 4.55, w: 3.6, h: 0.45, fontSize: 10, italic: true, color: C.muted });
    card(s, 4.3, 1.4, 5.2, 2.3, C.bgDark, C.bgDark);
    txt(s, "firmware/nrf24_sniffer · serial 921600 baud", { x: 4.5, y: 1.52, w: 4.8, h: 0.28, fontSize: 10.5, bold: true, color: C.orange });
    txt(s, [
      { text: "i", options: { bold: true, color: C.orange, breakLine: false } }, { text: "   register dump + chip check", options: { color: C.dText, breakLine: true } },
      { text: "s", options: { bold: true, color: C.orange } }, { text: "   <sweeps> <dwell_us> <rate> <lo> <hi>", options: { color: C.dText, breakLine: true } },
      { text: "    carrier scan: RPD bit per channel", options: { color: C.dMuted, breakLine: true } },
      { text: "r", options: { bold: true, color: C.orange } }, { text: "   <rate> <aw> <addr> <chans> <dwell> <plen> <crc>", options: { color: C.dText, breakLine: true } },
      { text: "    receive; any address, width, channel list", options: { color: C.dMuted, breakLine: true } },
      { text: "→", options: { bold: true, color: C.teal } }, { text: "   P <µs> <ch> <32 bytes hex>", options: { color: C.dText } },
    ], { x: 4.5, y: 1.88, w: 4.9, h: 1.7, fontFace: MONO, fontSize: 10, paraSpaceAfter: 3 });
    numBullet(s, 4.3, 3.95, 1, "Own register driver, no RF24 library", "Needed for arbitrary addresses and widths, the preamble trick on the next slides.", { w: 4.4 });
    numBullet(s, 4.3, 4.6, 2, "Genuine nRF24L01+", "RF_SETUP resets to 0x0F and the RPD register works; clones often lack RPD.", { w: 4.4 });
    s.addNotes("SPI on the default VSPI pins. CE was listed as both IO17 and IO5 in our notes, so the firmware toggles both; it works. The host tool tools/nrf_sniff.py sends these commands and logs everything to captures/nrf_*. Typical use: python3 tools/nrf_sniff.py rx --chans 54,61,63,65 --dwell 20 --seconds 120 --label my_test.");
  }

  // 8 ── How to run a capture ────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Running a capture yourself", "The three commands we used, and where the output lands");
    const cmds = [
      ["Find carriers", "python3 tools/nrf_sniff.py scan --seconds 180", "RPD sweep over channels 0–125. Keep the remote within ~30 cm."],
      ["Listen on one hop channel", "python3 tools/nrf_sniff.py --label x rx --chans 65 --seconds 240", "~25–70 remote packets/s. Best for short button pulses."],
      ["Follow the whole hop", "python3 tools/nrf_sniff.py --label x rx --chans 54,61,63,65 --dwell 20", "Samples all four; ~12–25 packets/s. Add 40 to catch a bind."],
      ["Decode a capture", "python3 tools/nrf_decode.py captures/nrf_rx_…/packets.txt", "Counts every distinct payload and prints the decoded fields."],
    ];
    cmds.forEach(([h, c, b], i) => {
      const y = 1.4 + i * 0.82;
      iconDot(s, 0.5, y + 0.05, 0.5, [C.purple, C.orange, C.teal, C.blue][i], [I.radar, I.wave, I.shuffle, I.code][i]);
      txt(s, h, { x: 1.2, y, w: 3, h: 0.26, fontSize: 12, bold: true });
      card(s, 1.2, y + 0.28, 5.4, 0.36, C.bgDark, C.bgDark);
      txt(s, c, { x: 1.3, y: y + 0.28, w: 5.25, h: 0.36, fontFace: MONO, fontSize: 9, color: C.dText, valign: "middle" });
      txt(s, b, { x: 6.8, y: y + 0.1, w: 2.7, h: 0.55, fontSize: 9.5, color: C.muted });
    });
    foot(s, "Each run writes captures/nrf_<mode>_<time>_<label>/: serial.log (time-stamped raw lines), packets.txt, summary.txt. Stop early with Ctrl-C; the logs are kept.");
    s.addNotes("The receiver settings are the XN297 trick explained in part 2: address 55 0F 71 written least-significant byte first, 3-byte address width, CRC off, 32-byte payload, 1 Mbps. Those are the defaults of the rx command, so you only choose channels and duration.");
  }

  // ═════ PART 2: finding the signal ═════
  sectionSlide(2, "Finding the signal", "Where the remote transmits, and how a chip that isn't an XN297 can hear it.", I.search);

  // 9 ── Radio basics ────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Radio basics for the rest of this deck", "Five ideas you need to follow the decoding");
    const items = [
      [C.teal, I.wave, "Channels are 1 MHz apart", "nRF24 channel n = 2400 + n MHz. Channel 40 = 2440 MHz, 65 = 2465 MHz. Wi-Fi channels are 20 MHz wide and overlap many of these."],
      [C.orange, I.bolt, "GFSK at 1 Mbps", "Each bit is a small frequency shift up or down. At 1 Mbps a bit lasts 1 µs, so a 210-bit frame is on air for ~0.2 ms."],
      [C.purple, I.key, "The address is a filter, not a secret", "The receiver drops everything whose first bytes don't match its address. Pick the right bytes and you hear the packets."],
      [C.blue, I.shuffle, "Scrambling (whitening)", "XOR with a fixed sequence so the air never carries long runs of 0s or 1s. Same table every time, so XOR again to undo it."],
      [C.red, I.check, "CRC", "A 16-bit checksum over the frame. If it matches, the frame arrived intact and we know exactly where it ends."],
    ];
    items.forEach(([c, ic, h, b], i) => {
      const y = 1.4 + i * 0.73;
      iconDot(s, 0.5, y, 0.5, c, ic);
      txt(s, h, { x: 1.2, y: y - 0.02, w: 8.3, h: 0.26, fontSize: 12.5, bold: true });
      txt(s, b, { x: 1.2, y: y + 0.24, w: 8.3, h: 0.42, fontSize: 10.5, color: C.muted });
    });
    s.addNotes("If you already know radio, skip this. The key point for the decoding slides: the nRF24 filters by address in hardware, so to hear a foreign protocol you have to guess the first bytes of its frames. The XN297 preamble gives us exactly that.");
  }

  // 10 ── Step 1: carrier scan ───────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 1: where is it transmitting?", "RPD carrier scan, channels 0–84, 1 ms per channel. Remote ~30 cm from the antenna.");
    numBullet(s, 0.5, 1.45, 1, "RPD is a 1-bit power meter", "Set when > −64 dBm is in the 1 MHz channel. Fine up close; blind to far-away Wi-Fi.", { w: 3.15 });
    numBullet(s, 0.5, 2.2, 2, "Remote alone: parked on ch 40", "Hit on ~57 % of sweeps, spilling into 39 and 41. This is the bind channel.", { w: 3.15 });
    numBullet(s, 0.5, 2.95, 3, "Drone on: hopping 53–66", "Lower hit rates because each channel is busy only a quarter of the time.", { w: 3.15 });
    numBullet(s, 0.5, 3.7, 4, "Faint 12–22", "The drone's own Wi-Fi AP on channel 2 (2417 MHz), 20 MHz wide.", { w: 3.15 });
    const cats = D.scan.ch.map(String);
    s.addChart(pres.charts.BAR, [
      { name: "remote alone (0–69 s)", labels: cats, values: D.scan.pre },
      { name: "after the drone paired (70–180 s)", labels: cats, values: D.scan.post },
    ], {
      x: 4.2, y: 1.35, w: 5.3, h: 3.4, barDir: "col", barGrouping: "clustered", barGapWidthPct: 20,
      chartColors: [C.orange, C.purple], showLegend: true, legendPos: "t", legendFontSize: 9, legendColor: C.muted,
      catAxisLabelColor: C.grey, valAxisLabelColor: C.grey, catAxisLabelFontSize: 8, valAxisLabelFontSize: 8,
      catAxisLabelFrequency: 10, valGridLine: { color: C.pale, size: 0.5 }, catGridLine: { style: "none" },
      showTitle: true, title: "% of sweeps with a carrier, per nRF24 channel (MHz − 2400)", titleFontSize: 10, titleColor: C.text, titleFontFace: SANS,
      valAxisMaxVal: 60, catAxisLineColor: C.border, valAxisLineShow: false,
    });
    foot(s, "Scan: captures/nrf_scan_20260928_021618_remote_poweron, 1,188 sweeps. Baseline with the remote off: zero hits on every channel.");
    s.addNotes("Before decoding anything we needed to know where to listen. The carrier scan showed a constant signal on channel 40 while only the remote was on, and a spread of channels in the 50s and 60s once the drone paired. That told us the link hops.");
  }

  // 11 ── Step 2: the XN297 trick ─────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Step 2: hearing packets with the wrong chip", "The remote uses an XN297-style radio. An nRF24 hears it if the XN297 preamble is its address.");
    txt(s, "nRF24 set up as", { x: 0.5, y: 1.4, w: 3, h: 0.25, fontSize: 11, bold: true });
    chipRow(s, 0.5, 1.68, 0.42, [
      { t: "71 0F 55", w: 1.2, c: C.grey, l: "address = XN297 preamble" }, { t: "CRC off", w: 1.0, c: C.blue, l: "we check it ourselves" },
      { t: "32 bytes", w: 1.0, c: C.purple, l: "fixed payload" }, { t: "1 Mbps", w: 0.9, c: C.teal, l: "2 Mbps: nothing" },
    ], { gap: 0.1, fs: 10.5 });
    txt(s, "Why it works", { x: 0.5, y: 2.62, w: 5, h: 0.28, fontSize: 12, bold: true });
    numBullet(s, 0.5, 2.98, 1, "Every XN297 frame starts with 71 0F 55", "A fixed 3-byte preamble, the same on every packet from every XN297 device.", { w: 4.6 });
    numBullet(s, 0.5, 3.63, 2, "The nRF24 treats it as an address match", "With a 3-byte address of 71 0F 55 and CRC checking off, it accepts the frame.", { w: 4.6 });
    numBullet(s, 0.5, 4.28, 3, "It hands over the next 32 bytes raw", "Still scrambled and bit-reversed. Decoding happens on the laptop.", { w: 4.6 });
    card(s, 5.9, 1.4, 3.6, 1.6, C.bgDark, C.bgDark);
    txt(s, "99.3 %", { x: 6.1, y: 1.5, w: 3.2, h: 0.62, fontFace: SERIF, fontSize: 36, bold: true, color: C.orange });
    txt(s, "of 41,760 raw captures across all 17 runs pass the XN297 CRC and decode to a packet.",
      { x: 6.1, y: 2.16, w: 3.25, h: 0.75, fontSize: 10.5, color: C.dMuted });
    card(s, 5.9, 3.2, 3.6, 0.95, C.light, C.light);
    txt(s, "Same idea as DIY-Multiprotocol's XN297Dump: nRF24-based transmitter modules use it to talk to dozens of toy drones.",
      { x: 6.05, y: 3.2, w: 3.3, h: 0.95, fontSize: 10.5, valign: "middle" });
    foot(s, "The nRF24 register holds addresses least-significant byte first, so the firmware is given 55 0F 71.");
    s.addNotes("nRF24 radios only hand over packets whose address matches. XN297 chips send a fixed preamble 71 0F 55 before the address, so we use that as the nRF24 address and receive everything after it raw. The rest of part 3 shows how those raw bytes become a packet.");
  }

  // ═════ PART 3: decoding ═════
  sectionSlide(3, "Decoding a frame", "One real capture, taken apart step by step: descramble, read the control field, rebuild the bytes, check the CRC.", I.key);

  // 12 ── Frame anatomy ──────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Anatomy of one frame on the air", "XN297 \"enhanced\" mode, scrambled. Widths to scale in bits: 210 bits ≈ 0.21 ms at 1 Mbps.");
    const x0 = 0.5, W = 9.0, total = 24 + 32 + 10 + 128 + 16;
    const segs = [
      ["preamble", "71 0F 55", 24, C.grey], ["address", "CC DD EE DD", 32, C.orange], ["control", "10 bits", 10, C.purple],
      ["payload", "16 bytes: remote e2 / drone a0", 128, C.blue], ["CRC-16", "", 16, C.text],
    ];
    let x = x0;
    for (const [n, v, b, c] of segs) {
      const w = W * b / total;
      s.addShape(S.ROUNDED_RECTANGLE, { x, y: 1.5, w: w - 0.04, h: 0.62, fill: { color: c }, line: { color: c }, rectRadius: 0.05 });
      txt(s, v, { x, y: 1.5, w: w - 0.04, h: 0.62, fontFace: MONO, fontSize: b < 20 ? 7.5 : 10.5, bold: true, color: C.white, align: "center", valign: "middle" });
      txt(s, n + "\n" + b + " bits", { x: x - 0.1, y: 2.17, w: w + 0.16, h: 0.42, fontSize: 9.5, color: C.muted, align: "center" });
      x += w;
    }
    s.addShape(S.LINE, { x: x0 + W * 24 / total, y: 2.68, w: W * (total - 24) / total, h: 0, line: { color: C.blue, width: 1.5 } });
    txt(s, "scrambled (XOR with the whitening table)", { x: 2.0, y: 2.7, w: 5.5, h: 0.22, fontSize: 9, italic: true, color: C.blue, align: "center" });
    const cards = [
      [C.purple, I.shuffle, "Control field", "7-bit payload length (16 = data, 0 = empty ack), 2-bit packet ID, 1 no-ack bit. Like Nordic's Enhanced ShockBurst."],
      [C.blue, I.lock, "Scrambled, not encrypted", "Address, control field and payload are XORed with a fixed table. Anyone can undo it; there is no key."],
      [C.text, I.check, "CRC-16/CCITT", "Over the scrambled bits after the preamble, then XORed with a per-length constant. Proves the length and the address."],
    ];
    cards.forEach(([c, ic, h, b], i) => {
      const cx = 0.5 + i * 3.07;
      card(s, cx, 3.05, 2.9, 1.75, C.light, C.light);
      iconDot(s, cx + 0.18, 3.22, 0.5, c, ic);
      txt(s, h, { x: cx + 0.8, y: 3.22, w: 2.0, h: 0.5, fontSize: 12, bold: true, valign: "middle" });
      txt(s, b, { x: cx + 0.18, y: 3.82, w: 2.6, h: 0.9, fontSize: 10, color: C.muted });
    });
    foot(s, "The control field is 10 bits, so the payload starts 2 bits into a byte. That is why every payload byte has to be stitched together (two slides on).");
    s.addNotes("Preamble, 4-byte address, 10-bit control field, 16-byte payload, 16-bit CRC. The control field layout is what our decoder reads; an earlier version of this slide said 9 bits, which didn't match the captured bit positions. The whitening is a fixed sequence, so scrambling gives no security.");
  }

  // 13 ── Decode step A: descramble ──────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Decode step A: undo the scrambling", "The first 12 bytes of one real capture, XORed byte by byte with the XN297 whitening table");
    const raw = hexs(REMOTE_RAW).slice(0, 12);
    const scr = hexs("e3b14bea85bce5660dae8c88").slice(0, 12);
    const un = raw.map((b, i) => (parseInt(b, 16) ^ parseInt(scr[i], 16)).toString(16).padStart(2, "0").toUpperCase());
    const rows = [["received (after 71 0F 55)", raw, C.grey, C.white], ["XOR whitening table", scr, C.pale, C.text], ["= unscrambled", un, C.blue, C.white]];
    const x0 = 2.75, cw = 0.56;
    for (let i = 0; i < 12; i++) txt(s, String(i), { x: x0 + i * cw, y: 1.38, w: cw - 0.06, h: 0.2, fontSize: 8, color: C.grey, align: "center" });
    rows.forEach(([l, v, c, tc], r) => {
      const y = 1.62 + r * 0.5;
      txt(s, l, { x: 0.5, y, w: 2.2, h: 0.38, fontSize: 10.5, color: C.muted, valign: "middle" });
      v.forEach((b, i) => chip(s, x0 + i * cw, y, cw - 0.06, 0.38, b, i < 4 && r === 2 ? C.orange : c, { tc, fs: 10.5 }));
    });
    txt(s, "address, reversed", { x: x0, y: 3.13, w: 4 * cw, h: 0.22, fontSize: 8.5, color: C.orange, align: "center", bold: true });
    txt(s, "control field + payload (next steps)", { x: x0 + 4 * cw, y: 3.13, w: 8 * cw, h: 0.22, fontSize: 8.5, color: C.blue, align: "center", bold: true });
    card(s, 0.5, 3.5, 4.35, 1.4, C.light, C.light);
    txt(s, "The address comes out byte-reversed", { x: 0.65, y: 3.58, w: 4.1, h: 0.26, fontSize: 11.5, bold: true });
    chipRow(s, 0.65, 3.95, 0.36, ["DD", "EE", "DD", "CC"].map((t) => ({ t, w: 0.45, c: C.orange })), { gap: 0.05, fs: 10 });
    arrow(s, 2.6, 4.13, 0.35, C.grey);
    chipRow(s, 3.05, 3.95, 0.36, ["CC", "DD", "EE", "DD"].map((t) => ({ t, w: 0.4, c: C.text })), { gap: 0.04, fs: 10 });
    txt(s, "Same for remote and drone, on every channel, including bind.", { x: 0.65, y: 4.42, w: 4.1, h: 0.4, fontSize: 9.5, color: C.muted });
    card(s, 5.1, 3.5, 4.4, 1.4, C.bgDark, C.bgDark);
    txt(s, [
      { text: "3E xor E3 = DD", options: { breakLine: true } },
      { text: "0011 1110", options: { color: C.dMuted, breakLine: true } },
      { text: "1110 0011  xor", options: { color: C.dMuted, breakLine: true } },
      { text: "1101 1101  = DD", options: { color: C.orange, bold: true } },
    ], { x: 5.3, y: 3.58, w: 4.0, h: 1.25, fontFace: MONO, fontSize: 11, color: C.dText });
    foot(s, "Raw capture from captures/nrf_rx_*_controls. The table is 39 bytes long, copied from DIY-Multiprotocol's XN297_EMU.ino (SCRAMBLE in tools/nrf_decode.py).");
    s.addNotes("XOR is its own inverse, so the same table scrambles on the transmitter and descrambles here. Only the bytes after the preamble are scrambled. The first four unscrambled bytes are the address in reverse byte order, which is how XN297 firmware writes it.");
  }

  // 14 ── Decode step B: control field ───────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Decode step B: read the 10-bit control field", "Right after the address. It says how long the payload is and which packet this is.");
    const bitsStr = "00100000" + "00010001" + "11111111";
    const x0 = 0.6, bw = 0.34;
    for (let i = 0; i < 24; i++) {
      const c = i < 7 ? C.purple : i < 9 ? C.teal : i < 10 ? C.red : C.blue;
      chip(s, x0 + i * (bw + 0.02) + (i >= 8 ? 0.1 : 0) + (i >= 16 ? 0.1 : 0), 1.6, bw, 0.42, bitsStr[i], c, { fs: 11 });
    }
    txt(s, "unscrambled byte 4 = 20", { x: x0, y: 1.35, w: 2.9, h: 0.22, fontSize: 9, color: C.grey, align: "center" });
    txt(s, "byte 5 = 11", { x: x0 + 8 * 0.36 + 0.1, y: 1.35, w: 2.9, h: 0.22, fontSize: 9, color: C.grey, align: "center" });
    txt(s, "byte 6 = FF", { x: x0 + 16 * 0.36 + 0.2, y: 1.35, w: 2.9, h: 0.22, fontSize: 9, color: C.grey, align: "center" });
    const lab = [[0, 7, "length = 0010000 = 16", C.purple], [7, 2, "ID 00", C.teal], [9, 1, "no-ack 0", C.red], [10, 14, "payload starts here →", C.blue]];
    for (const [a, n, t, c] of lab) {
      const xa = x0 + a * 0.36 + (a >= 8 ? 0.1 : 0);
      txt(s, t, { x: xa - 0.1, y: 2.07, w: n * 0.36 + 0.2, h: 0.24, fontSize: 9.5, bold: true, color: c, align: "center" });
    }
    const ex = [
      ["Remote data packet", "0010000 00 0", "length 16, ID 0", C.orange],
      ["Drone reply with payload", "0010000 10 0", "length 16, ID 2", C.teal],
      ["Empty ack from the drone", "0000000 11 0", "length 0, ID 3", C.grey],
    ];
    txt(s, "Three kinds of frame, told apart by this field", { x: 0.5, y: 2.6, w: 6, h: 0.28, fontSize: 12, bold: true });
    ex.forEach(([n, b, d, c], i) => {
      const y = 2.95 + i * 0.52;
      s.addShape(S.OVAL, { x: 0.55, y: y + 0.08, w: 0.2, h: 0.2, fill: { color: c }, line: { color: c } });
      txt(s, n, { x: 0.9, y, w: 2.6, h: 0.36, fontSize: 11, bold: true, valign: "middle" });
      txt(s, b, { x: 3.5, y, w: 1.8, h: 0.36, fontFace: MONO, fontSize: 11, valign: "middle" });
      txt(s, d, { x: 5.3, y, w: 1.6, h: 0.36, fontSize: 10, color: C.muted, valign: "middle" });
    });
    card(s, 7.1, 2.6, 2.4, 2.2, C.bgDark, C.bgDark);
    txt(s, "Packet ID", { x: 7.25, y: 2.7, w: 2.1, h: 0.28, fontSize: 12, bold: true, color: C.orange });
    txt(s, "Counts 0–3 so a receiver can drop a retransmitted copy. The remote resends a packet 1.57 ms later if no ack comes back.",
      { x: 7.25, y: 3.02, w: 2.15, h: 1.7, fontSize: 10, color: C.dMuted });
    foot(s, "Bits of the same capture as the previous slide. The decoder also uses the length to pick the address width: it tries 4 bytes first.");
    s.addNotes("After the four address bytes come 7 bits of length, 2 bits of packet ID and 1 no-ack bit. Because that is 10 bits, the payload begins 2 bits into unscrambled byte 5, not on a byte boundary. The three example rows are real: a remote packet, a drone reply and an empty ack.");
  }

  // 15 ── Decode step C: stitch + bit-reverse ────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Decode step C: rebuild each payload byte", "Take 8 bits starting 2 bits in, then reverse their order. XN297 sends each byte least-significant bit first.");
    const rowsB = [
      ["byte 5 (11)", "00010001", [2, 8]], ["byte 6 (FF)", "11111111", [0, 2]],
    ];
    txt(s, "Payload byte 0", { x: 0.5, y: 1.4, w: 4, h: 0.28, fontSize: 12.5, bold: true });
    const x0 = 2.0;
    rowsB.forEach(([l, bits, [a, b]], r) => {
      const y = 1.78 + r * 0.5;
      txt(s, l, { x: 0.5, y, w: 1.4, h: 0.38, fontSize: 10, color: C.muted, valign: "middle" });
      for (let i = 0; i < 8; i++) chip(s, x0 + i * 0.38, y, 0.34, 0.38, bits[i], i >= a && i < b ? C.blue : C.pale, { tc: i >= a && i < b ? C.white : C.muted, fs: 11 });
    });
    txt(s, "take the last 6 bits of byte 5 and the first 2 of byte 6", { x: 6.4, y: 1.85, w: 3.1, h: 0.7, fontSize: 10.5, color: C.muted });
    const steps = [["stitched", "01000111", "= 47", C.blue], ["reversed", "11100010", "= E2 ✓", C.orange]];
    steps.forEach(([l, bits, v, c], r) => {
      const y = 2.95 + r * 0.5;
      txt(s, l, { x: 0.5, y, w: 1.4, h: 0.38, fontSize: 10, bold: true, valign: "middle" });
      for (let i = 0; i < 8; i++) chip(s, x0 + i * 0.38, y, 0.34, 0.38, bits[i], c, { fs: 11 });
      txt(s, v, { x: x0 + 3.1, y, w: 1.2, h: 0.38, fontFace: MONO, fontSize: 13, bold: true, color: c, valign: "middle" });
    });
    s.addShape(S.LINE, { x: 2.1, y: 3.42, w: 2.9, h: 0, line: { color: C.grey, width: 1, dashType: "dash" } });
    txt(s, "E2 is the remote's packet type: the first payload byte is right.", { x: 6.4, y: 3.0, w: 3.1, h: 0.7, fontSize: 10.5, color: C.muted });
    card(s, 0.5, 4.1, 9.0, 0.85, C.bgDark, C.bgDark);
    txt(s, [
      { text: "payload[k] = bitrev( (un[5+k] << 2 | un[6+k] >> 6) & 0xFF )", options: { color: C.orange, bold: true, breakLine: true } },
      { text: "k = 0 … 15 gives E2 3F 71 08 80 80 80 80 00 00 40 00 01 80 A4 AD, the hover packet on slide 1.", options: { color: C.dText } },
    ], { x: 0.7, y: 4.15, w: 8.6, h: 0.75, fontFace: MONO, fontSize: 10.5, valign: "middle" });
    s.addNotes("This is the fiddliest step. Two things happen: the byte boundaries are shifted by the 10-bit control field, and XN297 transmits each byte LSB first, so after re-aligning we reverse the bit order. The formula is the one in tools/nrf_decode.py (xn297 function, enhanced branch).");
  }

  // 16 ── Decode step D: CRC ─────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Decode step D: prove it with the CRC", "We don't know the length in advance, so we try every end point until the CRC matches");
    const flow = [
      [C.grey, "crc = 0xB5D2", "XN297's starting value"],
      [C.blue, "feed raw bytes 0, 1, 2 …", "the scrambled bytes as received"],
      [C.purple, "at each end point: crc ⊕ table[len]", "one constant per length undoes the scramble's effect"],
      [C.orange, "equal to the next 16 bits?", "yes: length, address and payload all confirmed"],
    ];
    flow.forEach(([c, h, b], i) => {
      const y = 1.4 + i * 0.78;
      card(s, 0.5, y, 4.4, 0.62, C.light, C.light);
      s.addShape(S.OVAL, { x: 0.62, y: y + 0.13, w: 0.36, h: 0.36, fill: { color: c }, line: { color: c } });
      txt(s, String(i + 1), { x: 0.62, y: y + 0.13, w: 0.36, h: 0.36, fontSize: 12, bold: true, color: C.white, align: "center", valign: "middle" });
      txt(s, h, { x: 1.1, y: y + 0.04, w: 3.7, h: 0.28, fontFace: MONO, fontSize: 10.5, bold: true });
      txt(s, b, { x: 1.1, y: y + 0.32, w: 3.7, h: 0.26, fontSize: 9.5, color: C.muted });
      if (i < 3) darrow(s, 0.8, y + 0.62, 0.16, C.grey);
    });
    card(s, 5.2, 1.4, 4.3, 2.1, C.bgDark, C.bgDark);
    txt(s, "Our capture, length 16", { x: 5.4, y: 1.5, w: 3.9, h: 0.28, fontSize: 12, bold: true, color: C.orange });
    txt(s, [
      { text: "CRC over 170 bits   D09F", options: { breakLine: true } },
      { text: "⊕ table for len 16  3C7D", options: { breakLine: true } },
      { text: "= expected          ECE2", options: { color: C.orange, bold: true, breakLine: true } },
      { text: "received bits       ECE2  ✓", options: { color: C.teal, bold: true } },
    ], { x: 5.4, y: 1.85, w: 3.95, h: 1.5, fontFace: MONO, fontSize: 11, color: C.dText });
    txt(s, "170 bits = 32 address + 10 control + 128 payload. The CRC ends 2 bits into a byte, like the payload.",
      { x: 5.2, y: 3.6, w: 4.3, h: 0.6, fontSize: 10, color: C.muted });
    card(s, 5.2, 4.25, 4.3, 0.7, C.light, C.light);
    txt(s, "296 of 41,760 captures (0.7 %) never match: noise or a packet cut short.", { x: 5.35, y: 4.3, w: 4.05, h: 0.6, fontSize: 10, valign: "middle" });
    foot(s, "CRC-16/CCITT, polynomial 0x1021. Start value and per-length tables from DIY-Multiprotocol's XN297 emulator (XOR_SCR_ENH in tools/nrf_decode.py).");
    s.addNotes("The chip computes its CRC over unscrambled data, but we only have scrambled bytes. Because XOR is linear, the scramble shifts the CRC by a fixed amount for each length, which the table corrects. A wrong length almost never matches by chance, so a match tells us where the packet ends.");
  }

  // 17 ── Scrambling isn't encryption ────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Why \"scrambled\" doesn't mean \"secret\"", "Whitening is for the radio, not for security");
    txt(s, "Without whitening: the resting remote packet has long runs", { x: 0.5, y: 1.4, w: 5.5, h: 0.26, fontSize: 11.5, bold: true });
    const plain = "00000001000000010000000100000001000000000000000000000010";
    const scrb = "10111011001100110010000101001000101001111011100001111101";
    const drawBits = (bits, y, c) => { for (let i = 0; i < bits.length; i++) s.addShape(S.RECTANGLE, { x: 0.5 + i * 0.16, y: y + (bits[i] === "1" ? 0 : 0.18), w: 0.15, h: 0.12, fill: { color: bits[i] === "1" ? c : C.pale }, line: { color: bits[i] === "1" ? c : C.pale } }); };
    drawBits(plain, 1.75, C.grey);
    txt(s, "payload bytes 4–10 (80 80 80 80 00 00 40), each sent LSB first: seven 0s then a 1, over and over; then 22 zeros in a row", { x: 0.5, y: 2.1, w: 9, h: 0.24, fontSize: 9.5, color: C.muted });
    txt(s, "On the air after XOR with the table: 1s and 0s are mixed", { x: 0.5, y: 2.5, w: 5.5, h: 0.26, fontSize: 11.5, bold: true });
    drawBits(scrb, 2.85, C.blue);
    txt(s, "the same 56 bits as they were actually received, from the capture on the decoding slides", { x: 0.5, y: 3.2, w: 9, h: 0.24, fontSize: 9.5, color: C.muted });
    const cards = [
      [C.teal, I.wave, "Why radios whiten", "A GFSK receiver tracks the average frequency. Long runs of one value drag that average and cause bit errors."],
      [C.red, I.lock, "Why it's not a lock", "The table is fixed and published. The address is fixed too (CC DD EE DD). There is no key and no pairing secret."],
      [C.orange, I.send, "What that means for us", "Anyone with a $2 nRF24 can read this link, and could in principle send packets the drone accepts."],
    ];
    cards.forEach(([c, ic, h, b], i) => {
      const x = 0.5 + i * 3.07;
      card(s, x, 3.55, 2.9, 1.45, C.light, C.light);
      iconDot(s, x + 0.15, 3.68, 0.45, c, ic);
      txt(s, h, { x: x + 0.7, y: 3.68, w: 2.1, h: 0.45, fontSize: 11.5, bold: true, valign: "middle" });
      txt(s, b, { x: x + 0.15, y: 4.2, w: 2.65, h: 0.78, fontSize: 9.5, color: C.muted });
    });
    s.addNotes("Both rows are real: the top is the unscrambled bits of payload bytes 4 to 10 in the order they go on air, the bottom is the same span as received, before descrambling. The point for the team: scrambling is not a security layer, so transmitting our own packets should be possible.");
  }

  // 18 ── Decoder pipeline ───────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "The whole pipeline in code", "From a line on the serial port to a named button, in tools/nrf_sniff.py and tools/nrf_decode.py");
    const boxes = [
      [C.purple, I.chip, "ESP32", "P 540219 65 3E5F96…", "raw 32 bytes after the preamble"],
      [C.blue, I.shuffle, "xn297()", "XOR, find CRC, stitch, bit-reverse", "returns address + payload"],
      [C.orange, I.check, "checksum()", "b13 low byte, b3 high bits", "rejects rare false CRC matches"],
      [C.teal, I.list, "describe()", "type, sticks, speed, flags", "e2 / a0 / bind / ack"],
    ];
    boxes.forEach(([c, ic, h, l1, l2], i) => {
      const x = 0.5 + i * 2.33;
      card(s, x, 1.45, 2.1, 1.95, C.light, C.light);
      iconDot(s, x + 0.75, 1.6, 0.6, c, ic);
      txt(s, h, { x, y: 2.3, w: 2.1, h: 0.3, fontFace: MONO, fontSize: 12, bold: true, align: "center" });
      txt(s, l1, { x: x + 0.1, y: 2.62, w: 1.9, h: 0.4, fontSize: 9.5, align: "center" });
      txt(s, l2, { x: x + 0.1, y: 3.0, w: 1.9, h: 0.35, fontSize: 9, color: C.muted, align: "center" });
      if (i < 3) arrow(s, x + 2.12, 2.42, 0.19, C.grey);
    });
    card(s, 0.5, 3.65, 9.0, 1.3, C.bgDark, C.bgDark);
    txt(s, [
      { text: "$ python3 tools/nrf_decode.py captures/nrf_rx_20260929_043017_runC2_circle_estop_guided/packets.txt", options: { color: C.dMuted, breakLine: true } },
      { text: "  5  addr=ccddeedd  e23f71088080808000004000108fa4ad  remote next_ch=63 … speed=1 ESTOP … csum=ok", options: { color: C.dText, breakLine: true } },
      { text: "  2  addr=ccddeedd  e23f7108808080800000400080ffa4ad  remote next_ch=63 … speed=1 CIRCLE … csum=ok", options: { color: C.dText, breakLine: true } },
      { text: " …  addr=ccddeedd  a0170000000006001fe27100008fa4ad  drone  state=flying events=00 …", options: { color: C.orange } },
    ], { x: 0.65, y: 3.72, w: 8.7, h: 1.18, fontFace: MONO, fontSize: 8.5, valign: "middle" });
    foot(s, "Unit tests: tools/test_nrf_decode.py (real frames, the b3 rule, every button name). Run: .venv/bin/python -m unittest discover -s tools -p \"test_*.py\"");
    s.addNotes("The same functions run live inside nrf_sniff.py during a capture and offline on saved logs. Output lines here are from the 29 September emergency-stop run, shortened.");
  }

  // ═════ PART 4: the link ═════
  sectionSlide(4, "The link", "How the remote and drone find each other, which channels they use, and who sends what.", I.link);

  // 19 ── Bind and hop ───────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Bind on channel 40, then hop over four", "The remote tells the drone its hop list in the bind packet. Captured 28 Sep from a cold start.");
    txt(s, "Bind packet, repeated on ch 40 until the drone answers", { x: 0.5, y: 1.4, w: 6, h: 0.25, fontSize: 11, bold: true });
    const bind = hexs("00280008363d413f00004000a500a4ad");
    const bc = [C.grey, C.teal, C.pale, C.pale, C.orange, C.orange, C.orange, C.orange, C.pale, C.pale, C.pale, C.pale, C.red, C.text, C.pale, C.pale];
    chipRow(s, 0.5, 1.7, 0.4, bind.map((t, i) => ({ t, w: 0.33, c: bc[i], tc: bc[i] === C.pale ? C.muted : C.white })), { gap: 0.04, fs: 9 });
    const lab = [[0, 2, "type, ch 40"], [4, 4, "hop list 54 61 65 63"], [12, 1, "bind?"], [13, 1, "sum"]];
    for (const [i, n, l] of lab) txt(s, l, { x: 0.5 + i * 0.37 - 0.1, y: 2.14, w: n * 0.37 + 0.2, h: 0.25, fontSize: 8.5, color: C.muted, align: "center" });
    numBullet(s, 0.5, 2.6, 1, "Remote on: bind packets on ch 40", "Every ~0.3 s while nobody answers. No hopping yet.", { w: 4.9 });
    numBullet(s, 0.5, 3.25, 2, "Drone on: it acks on ch 40", "At 15.8 s in the capture. 0.2 s later both are on the hop list.", { w: 4.9 });
    numBullet(s, 0.5, 3.9, 3, "Every packet names the next channel", "Byte 1 of each remote packet, so a listener that catches one packet can follow.", { w: 4.9 });
    numBullet(s, 0.5, 4.55, 4, "Link loss: no re-bind", "Drone off for 25 s, or rebooted: the remote kept hopping and the drone rejoined at once.", { w: 4.9 });
    const cx = 7.75, cy = 3.25, r = 1.05;
    const hops = [[54, 2454], [61, 2461], [65, 2465], [63, 2463]];
    const pos = hops.map((_, i) => [cx + r * Math.cos(-Math.PI / 2 + i * Math.PI / 2), cy + r * Math.sin(-Math.PI / 2 + i * Math.PI / 2)]);
    s.addShape(S.OVAL, { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, fill: { color: C.white }, line: { color: C.border, width: 1.5, dashType: "dash" } });
    txt(s, "hop\norder", { x: cx - 0.5, y: cy - 0.25, w: 1.0, h: 0.5, fontSize: 10, color: C.muted, align: "center", valign: "middle" });
    hops.forEach(([ch, mhz], i) => {
      const [px, py] = pos[i];
      s.addShape(S.OVAL, { x: px - 0.36, y: py - 0.36, w: 0.72, h: 0.72, fill: { color: C.bgDark }, line: { color: C.white, width: 2 } });
      txt(s, String(ch), { x: px - 0.36, y: py - 0.3, w: 0.72, h: 0.36, fontFace: MONO, fontSize: 14, bold: true, color: C.orange, align: "center", valign: "middle" });
      txt(s, String(mhz), { x: px - 0.36, y: py + 0.03, w: 0.72, h: 0.22, fontSize: 7.5, color: C.faint, align: "center", valign: "middle" });
      txt(s, String(i + 1), { x: px + 0.28, y: py - 0.44, w: 0.25, h: 0.25, fontSize: 9, bold: true, color: C.muted });
    });
    txt(s, "~14 ms between visits to one channel", { x: 6.3, y: 4.6, w: 2.9, h: 0.25, fontSize: 9.5, italic: true, color: C.muted, align: "center" });
    s.addNotes("Captures nrf_rx_20260928_023710_sticks_retry_bind and nrf_rx_*_drone_off_on. Bytes 4-7 of the bind packet are exactly the hop order. Whether the list is fixed for this remote or chosen at random each bind is still open: it came out the same on both cold starts. The manual's pairing steps match: drone on, then remote on, lights go from blinking to solid.");
  }

  // 20 ── Timeline of one hop cycle ──────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Inside one hop cycle", "What happens on the air in ~14 ms: four remote packets, each answered by the drone");
    const x0 = 0.6, W = 8.8, T = 14.4; // ms
    s.addShape(S.LINE, { x: x0, y: 3.2, w: W, h: 0, line: { color: C.grey, width: 1 } });
    for (let t = 0; t <= 14; t += 2) {
      s.addShape(S.LINE, { x: x0 + W * t / T, y: 3.15, w: 0, h: 0.1, line: { color: C.grey, width: 1 } });
      txt(s, t + " ms", { x: x0 + W * t / T - 0.3, y: 3.28, w: 0.6, h: 0.2, fontSize: 8, color: C.grey, align: "center" });
    }
    const hops = [54, 61, 65, 63];
    hops.forEach((ch, i) => {
      const t = i * 3.6;
      const x = x0 + W * t / T;
      s.addShape(S.RECTANGLE, { x, y: 2.35, w: W * 0.21 / T + 0.12, h: 0.55, fill: { color: C.orange }, line: { color: C.orange } });
      s.addShape(S.RECTANGLE, { x: x + W * 0.81 / T, y: 2.55, w: W * 0.21 / T + 0.12, h: 0.35, fill: { color: C.teal }, line: { color: C.teal } });
      txt(s, "ch " + ch, { x: x - 0.2, y: 1.95, w: 1.0, h: 0.3, fontFace: MONO, fontSize: 11, bold: true, color: C.text });
      if (i === 0) {
        txt(s, "remote e2", { x: x - 0.1, y: 1.6, w: 1.2, h: 0.25, fontSize: 9, bold: true, color: C.orange });
        s.addShape(S.LINE, { x: x + 0.1, y: 2.95, w: W * 0.6 / T, h: 0, line: { color: C.grey, width: 1, beginArrowType: "triangle", endArrowType: "triangle" } });
        txt(s, "0.6 ms", { x: x - 0.05, y: 3.5, w: 0.8, h: 0.2, fontSize: 8.5, color: C.muted });
        txt(s, "drone reply", { x: x + 0.45, y: 2.95, w: 1.2, h: 0.22, fontSize: 8.5, bold: true, color: C.teal });
      }
    });
    const facts = [
      [C.orange, "Remote: every ~3.6 ms", "Always sent, even with nothing changing: ~280 per second across the four channels."],
      [C.teal, "Drone: ~0.6 ms later", "Either an empty ack or a 16-byte a0 status payload riding on the ack."],
      [C.red, "No answer: resend at 1.57 ms", "Same packet ID, so the drone can drop duplicates. With the drone off, only e2 remains."],
    ];
    facts.forEach(([c, h, b], i) => {
      const x = 0.5 + i * 3.07;
      card(s, x, 3.85, 2.9, 1.15, C.light, C.light);
      s.addShape(S.OVAL, { x: x + 0.15, y: 3.98, w: 0.2, h: 0.2, fill: { color: c }, line: { color: c } });
      txt(s, h, { x: x + 0.45, y: 3.93, w: 2.35, h: 0.3, fontSize: 10.5, bold: true });
      txt(s, b, { x: x + 0.15, y: 4.28, w: 2.65, h: 0.68, fontSize: 9.5, color: C.muted });
    });
    s.addNotes("Schematic timing, drawn from the single-channel capture nrf_rx_*_ch65 (0.6 ms reply delay, 1.57 ms retransmit) and the ~14 ms revisit time per channel. Frame lengths are exaggerated so they are visible.");
  }

  // 21 ── Who sends what ─────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Who sends what: the drone-off test", "Listening on all four hop channels while the drone is switched off for ~25 s and back on");
    const cats = D.offon.t.map((t) => t + "–" + (+t + 5) + " s");
    s.addChart(pres.charts.BAR, [
      { name: "remote e2", labels: cats, values: D.offon.e2 },
      { name: "drone a0", labels: cats, values: D.offon.a0 },
      { name: "empty ack", labels: cats, values: D.offon.ack },
    ], {
      x: 0.4, y: 1.3, w: 5.6, h: 3.55, barDir: "col", barGrouping: "stacked", barGapWidthPct: 35,
      chartColors: [C.orange, C.teal, C.grey], showLegend: true, legendPos: "t", legendFontSize: 9, legendColor: C.muted,
      catAxisLabelColor: C.grey, valAxisLabelColor: C.grey, catAxisLabelFontSize: 7.5, valAxisLabelFontSize: 8, catAxisLabelRotate: -45,
      valGridLine: { color: C.pale, size: 0.5 }, catGridLine: { style: "none" }, catAxisLineColor: C.border, valAxisLineShow: false,
      showTitle: true, title: "Packets captured per 5 s", titleFontSize: 10, titleColor: C.text, titleFontFace: SANS,
    });
    txt(s, "drone off", { x: 2.55, y: 2.62, w: 1.5, h: 0.25, fontSize: 9.5, bold: true, color: C.red, align: "center" });
    const stats = [["0.6 ms", "remote packet → drone reply"], ["1.57 ms", "gap before a retransmit"], ["~3.6 ms", "between remote packets (~280/s)"]];
    stats.forEach(([v, l], i) => {
      const y = 1.4 + i * 0.78;
      txt(s, v, { x: 6.3, y, w: 1.6, h: 0.5, fontFace: SERIF, fontSize: 24, bold: true, color: C.orange, valign: "middle" });
      txt(s, l, { x: 7.95, y, w: 1.6, h: 0.5, fontSize: 10, color: C.muted, valign: "middle" });
    });
    card(s, 6.3, 3.85, 3.2, 1.0, C.light, C.light);
    txt(s, [
      { text: "e2 ", options: { bold: true, fontFace: MONO, color: C.orange } }, { text: "= remote. ", options: { breakLine: false } },
      { text: "a0 ", options: { bold: true, fontFace: MONO, color: C.teal } }, { text: "and empty packets = drone: both vanish when it is off.", options: {} },
    ], { x: 6.45, y: 3.95, w: 2.95, h: 0.8, fontSize: 10.5 });
    foot(s, "Timing from the single-channel capture nrf_rx_*_ch65. Counts are what one nRF24 caught while cycling channels, not the true rate.");
    s.addNotes("Two payload types were interleaved and we didn't know which side sent which. Switching the drone off made the a0 packets and the empty acks disappear while e2 kept going, so e2 is the remote and a0 is the drone's reply. The remote kept hopping the same channels the whole time.");
  }

  // ═════ PART 5: every command ═════
  sectionSlide(5, "Every command", "The remote packet byte by byte, its checksum, and a real captured packet for every stick and button.", I.list);

  // 22 ── Remote packet layout ───────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "The remote packet, byte by byte", "16 bytes, type e2, sent every few milliseconds whether or not anything changes");
    chipRow(s, 0.5, 1.45, 0.46, hexs(HOVER).map((t, i) => ({ t, w: 0.5, c: remoteColours(i), tc: onPale(remoteColours(i)) ? C.muted : C.white, l: String(i) })), { gap: 0.064, fs: 11 , lfs: 8.5 });
    const legend = [
      [F.type, "Type", "byte 0", "e2 = remote, a0 = drone, 00 = bind"],
      [F.ch, "Next channel", "byte 1", "54 → 61 → 65 → 63; part of the checksum"],
      [F.hi, "Checksum high bits", "byte 3", "4 × (sum ÷ 256): usually 08"],
      [F.thr, "Throttle", "byte 4", "left stick vertical, 1–255, centre 128"],
      [F.yaw, "Yaw", "byte 5", "left stick horizontal, left = low"],
      [F.pitch, "Pitch", "byte 6", "right stick vertical, forward = high"],
      [F.roll, "Roll", "byte 7", "right stick horizontal, right = high"],
      [F.btn, "Buttons", "bytes 8–12", "every button, the wheel and the speed level"],
      [F.sum, "Checksum", "byte 13", "(b1 + b4 + … + b12) & 0xFF"],
      [C.pale, "Constant", "bytes 2, 14–15", "71 … a4 ad: probably an ID"],
    ];
    legend.forEach(([c, h, b, d], i) => {
      const col = i < 5 ? 0 : 1, row = i < 5 ? i : i - 5;
      const x = 0.5 + col * 4.6, y = 2.3 + row * 0.53;
      s.addShape(S.ROUNDED_RECTANGLE, { x, y: y + 0.04, w: 0.22, h: 0.22, fill: { color: c }, line: { color: c === C.pale ? C.border : c }, rectRadius: 0.04 });
      txt(s, [{ text: h + "  ", options: { bold: true } }, { text: b, options: { color: C.grey, fontSize: 9 } }], { x: x + 0.35, y, w: 4.0, h: 0.26, fontSize: 11.5 });
      txt(s, d, { x: x + 0.35, y: y + 0.25, w: 4.0, h: 0.26, fontSize: 10, color: C.muted });
    });
    foot(s, "This colour code is used on every packet from here on. In the command tables, a byte is coloured only when it differs from the resting packet.");
    s.addNotes("Bytes 8 and 9 were zero in every early capture, which is why the first version of this deck called them constant. The 29 September guided runs showed they carry headless, photo and record. Byte 3 looked constant too; it is the checksum's high bits (next slide).");
  }

  // 23 ── The checksum ───────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "The checksum is 10 bits, split over two bytes", "sum = b1 + b4 + b5 + … + b12.   b13 = sum & 0xFF.   b3 = 4 × (sum >> 8).");
    const ex = [
      ["Resting, speed 2", "e23f710880808080000040000180a4ad", "3F + 80·4 + 40 + 01 = 0x280", "b13 = 80, b3 = 4 × 2 = 08"],
      ["Record, next hop 65", "e241710c80808080008040000001a4ad", "41 + 80·4 + 80 + 40 = 0x301", "b13 = 01, b3 = 4 × 3 = 0C"],
      ["Full throttle, next hop 65", "e241710cff808080000040000000a4ad", "41 + FF + 80·3 + 40 = 0x300", "b13 = 00, b3 = 0C"],
      ["Throttle down, next hop 54", "e2367104018080800000400000f7a4ad", "36 + 01 + 80·3 + 40 = 0x1F7", "b13 = F7, b3 = 4 × 1 = 04"],
    ];
    byteHeader(s, 2.75, 1.33, 0.42);
    ex.forEach(([n, h, calc, res], i) => {
      const y = 1.58 + i * 0.66;
      pktRow(s, y, n, "", h);
      txt(s, calc, { x: 2.75, y: y + 0.34, w: 3.8, h: 0.22, fontFace: MONO, fontSize: 8.5, color: C.muted });
      txt(s, res, { x: 6.5, y: y + 0.34, w: 3.0, h: 0.22, fontFace: MONO, fontSize: 8.5, bold: true, color: C.text });
    });
    card(s, 0.5, 4.3, 5.9, 0.72, C.bgDark, C.bgDark);
    txt(s, "21,383 of 21,383 remote packets fit both rules. The drone's a0 replies use the same low byte and always leave b3 = 00.",
      { x: 0.65, y: 4.34, w: 5.65, h: 0.64, fontSize: 10.5, color: C.dText, valign: "middle" });
    card(s, 6.6, 4.3, 2.9, 0.72, C.light, C.light);
    txt(s, "Solves the old mystery: b3 = 0C appeared only on some channels.", { x: 6.72, y: 4.34, w: 2.7, h: 0.64, fontSize: 9.5, valign: "middle" });
    s.addNotes("Most of the time the sum is between 0x200 and 0x2FF, so b3 reads 08 and looks constant. It becomes 0C when the next channel is 65 (a big b1) and a high button bit or a full stick pushes the sum past 0x300, and 04 when a stick at its minimum drops it below 0x200. A transmitter must get both parts right.");
  }

  // 24 ── Sticks ─────────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Sticks, one at a time", "Clean run: each stick pushed ~3 s, released, then the next. Values as the drone received them.");
    const cats = D.sticks.t.map((t) => (+t % 5 === 0 ? t : ""));
    s.addChart(pres.charts.LINE, [
      { name: "throttle", labels: cats, values: D.sticks.thr }, { name: "yaw", labels: cats, values: D.sticks.yaw },
      { name: "pitch", labels: cats, values: D.sticks.pitch }, { name: "roll", labels: cats, values: D.sticks.roll },
    ], {
      x: 0.4, y: 1.3, w: 5.9, h: 3.55, chartColors: [F.thr, F.yaw, F.pitch, F.roll], lineSize: 2, lineDataSymbol: "none",
      showLegend: true, legendPos: "t", legendFontSize: 9, legendColor: C.muted,
      catAxisLabelColor: C.grey, valAxisLabelColor: C.grey, catAxisLabelFontSize: 8, valAxisLabelFontSize: 8, catAxisLabelFrequency: 1, catAxisMajorTickMark: "none",
      valAxisMinVal: 0, valAxisMaxVal: 256, valAxisMajorUnit: 64, valGridLine: { color: C.pale, size: 0.5 }, catGridLine: { style: "none" },
      catAxisLineColor: C.border, valAxisLineShow: false,
      showTitle: true, title: "Stick bytes vs time (s): throttle up, down; yaw L, R; pitch up, down; roll L, R", titleFontSize: 9.5, titleColor: C.text, titleFontFace: SANS,
    });
    txt(s, "Range depends on speed", { x: 6.6, y: 1.35, w: 2.9, h: 0.3, fontSize: 12.5, bold: true });
    const rows = [["speed 1", "65–193", "±64", C.teal], ["speed 2", "96–224", "±96", C.blue], ["speed 3", "?", "not measured", C.grey]];
    rows.forEach(([a, b, c, col], i) => {
      const y = 1.75 + i * 0.5;
      chip(s, 6.6, y, 0.85, 0.36, a, col, { fs: 9.5 });
      txt(s, b, { x: 7.6, y, w: 0.9, h: 0.36, fontFace: MONO, fontSize: 11, bold: true, valign: "middle" });
      txt(s, c, { x: 8.5, y, w: 1.0, h: 0.36, fontSize: 10, color: C.muted, valign: "middle" });
    });
    txt(s, "Yaw, pitch and roll only. Throttle is 1–255 at every speed.", { x: 6.6, y: 3.3, w: 2.9, h: 0.45, fontSize: 10, color: C.muted });
    card(s, 6.6, 3.85, 2.9, 1.0, C.light, C.light);
    txt(s, "The phone app scales by 0.5 / 0.8 / 0.9, i.e. ±64 / ±102 / ±115. Speed 1 matches exactly; the remote's speed 2 is a bit gentler.",
      { x: 6.75, y: 3.93, w: 2.65, h: 0.85, fontSize: 9.5, color: C.text });
    foot(s, "Capture nrf_rx_20260928_023710_sticks_retry_bind, 18–64 s. Brief values outside the range (e.g. 12) appear during fast flicks.");
    s.addNotes("All four sticks self-centre to 128, including throttle, because the drone holds altitude. This run was at speed 1, so yaw, pitch and roll top out at 128 plus or minus 64. Earlier at speed 2 they reached 96 and 224.");
  }

  // 25 ── Button bit map ─────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Every button is a bit in bytes 8–12", "Complete map after the 29 Sep guided runs. Grey = never seen set; dark = always 1.");
    const bytes = [
      ["Byte 8", "00", { 6: [C.blue, "head-\nless"] }],
      ["Byte 9", "00", { 7: [C.orange, "rec"], 6: [C.orange, "photo"] }],
      ["Byte 10", "40", { 7: [C.teal, "calib"], 6: [C.text, "1"] }],
      ["Byte 11", "00", { 7: [C.red, "HS rot"], 0: [C.purple, "flip\narm"] }],
      ["Byte 12", "00–02", { 7: [C.purple, "circle"], 6: [C.blue, "tilt ↓"], 5: [C.blue, "tilt ↑"], 4: [C.red, "STOP"], 3: [C.orange, "take-"], 2: [C.orange, "off"], 1: [C.green, "speed"], 0: [C.green, "speed"] }],
    ];
    for (let b = 7; b >= 0; b--) txt(s, "bit " + b, { x: 1.65 + (7 - b) * 0.58, y: 1.33, w: 0.52, h: 0.2, fontSize: 8, color: C.grey, align: "center" });
    bytes.forEach(([n, rest, bits], r) => {
      const y = 1.58 + r * 0.66;
      txt(s, n, { x: 0.5, y, w: 1.1, h: 0.26, fontSize: 11.5, bold: true });
      txt(s, "rest: " + rest, { x: 0.5, y: y + 0.24, w: 1.1, h: 0.22, fontSize: 8.5, color: C.muted });
      for (let b = 7; b >= 0; b--) {
        const x = 1.65 + (7 - b) * 0.58, on = bits[b];
        s.addShape(S.ROUNDED_RECTANGLE, { x, y, w: 0.52, h: 0.52, fill: { color: on ? on[0] : C.light }, line: { color: on ? on[0] : C.border }, rectRadius: 0.05 });
        txt(s, on ? on[1] : "·", { x, y, w: 0.52, h: 0.52, fontSize: on && on[1].length > 5 ? 7 : 8, bold: true, color: on ? C.white : C.faint, align: "center", valign: "middle" });
      }
    });
    const notes = [
      [C.green, "Speed: bits 0–1 = 0 / 1 / 2", "Three presses cycle 01 → 02 → 00."],
      [C.orange, "Takeoff/land sets two bits (0C)", "A single press; the drone decides whether to take off or land."],
      [C.red, "Emergency stop has its own bit", "The remote turns the two-button combo into bit 4. It does not send calibrate + takeoff."],
      [C.text, "Bits combine", "Speed 2 + takeoff = 0D. Photo and a tilt were once seen together (byte 12 = 21)."],
    ];
    notes.forEach(([c, h, b], i) => {
      const y = 1.45 + i * 0.85;
      s.addShape(S.OVAL, { x: 6.55, y: y + 0.05, w: 0.18, h: 0.18, fill: { color: c }, line: { color: c } });
      txt(s, h, { x: 6.85, y, w: 2.65, h: 0.26, fontSize: 11, bold: true });
      txt(s, b, { x: 6.85, y: y + 0.26, w: 2.65, h: 0.5, fontSize: 9.5, color: C.muted });
    });
    foot(s, "Captures nrf_rx_20260929_*_guided (one control per step). Byte 10 bit 6 is 1 in every packet ever captured.");
    s.addNotes("Twelve functions live in five bytes. The emergency stop is the interesting one: holding the calibrate and takeoff buttons together does not send both of their bits; the remote sends a dedicated bit instead.");
  }

  // 26 ── Signal kinds ───────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Four kinds of button signal", "How long a bit stays set depends on the button, not on how long you hold it");
    const kinds = [
      [C.orange, "Pulse", "photo, record, calibrate, takeoff/land, Circle Fly, High Speed Rotation", "0.2–0.5 s, once per press", [[0.3, 0.38]], []],
      [C.red, "Longer pulse", "emergency stop", "~0.9 s, then the drone is already down", [[0.3, 0.48]], []],
      [C.blue, "Latched", "headless", "set on the first press, cleared by the second (17 s here)", [[0.2, 0.8]], [[0.2, "press"], [0.8, "press"]]],
      [C.purple, "Until the stick moves", "flip arm (only while flying)", "cleared by a second press or when the right stick fires the flip", [[0.25, 0.62]], [[0.25, "press"], [0.62, "stick"]]],
      [C.teal, "While turning", "tilt wheel", "set for as long as the wheel moves (0.1–3 s)", [[0.3, 0.45], [0.55, 0.62]], []],
    ];
    kinds.forEach(([c, h, who, b, highs, marks], i) => {
      const y = 1.4 + i * 0.73;
      txt(s, h, { x: 0.5, y: y - 0.02, w: 2.2, h: 0.26, fontSize: 11.5, bold: true, color: c });
      txt(s, who, { x: 0.5, y: y + 0.24, w: 2.3, h: 0.42, fontSize: 8.5, color: C.muted });
      wave(s, 2.95, y + 0.05, 3.3, 0.3, highs, c, marks);
      txt(s, b, { x: 6.55, y, w: 2.95, h: 0.55, fontSize: 9.5, color: C.text, valign: "middle" });
    });
    foot(s, "Shapes drawn from the 29 Sep captures (on/off transition times). The remote shapes these; the drone only sees the bit.");
    s.addNotes("This matters for anyone building a transmitter: to take off you send the 0C bits for a fraction of a second, not while a key is held. Headless is a state the remote keeps. Flip arm is also a state, which the remote clears once the stick moves.");
  }

  // 27 ── Catalogue: flight ──────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Command catalogue 1: flying", "Real captured packets. Coloured = differs from the resting packet at the same speed; dark = checksum.");
    byteHeader(s, 2.75, 1.33, 0.42);
    const rows = [
      ["Resting, speed 1", "sticks centred, nothing pressed", "e23f71088080808000004000007fa4ad"],
      ["Speed 2", "byte 12 = 01", "e23f710880808080000040000180a4ad"],
      ["Speed 3", "byte 12 = 02", "e23f710880808080000040000281a4ad"],
      ["Takeoff / land", "byte 12 bits 2–3 (0C)", "e236710880808080000040000c82a4ad"],
      ["Emergency stop", "byte 12 bit 4 (10)", "e23f71088080808000004000108fa4ad"],
      ["Gyro calibration", "byte 10 bit 7 (40 → C0)", "e23f7108808080800000c00000ffa4ad"],
    ];
    rows.forEach(([n, note, h], i) => pktRow(s, 1.6 + i * 0.58, n, note, h));
    foot(s, "Byte 1 is the next hop channel and changes with where the packet was caught (3F = 63, 36 = 54, 41 = 65). The speed rows are not coloured: speed sets the baseline.");
    s.addNotes("Speed is the resting state of byte 12's low bits, so the other rows compare against the resting packet at the same speed. The drone's reaction confirmed takeoff (state 04 to 05 to 06), the emergency stop (06 straight to 04) and calibration (state 00 for 2.4 s).");
  }

  // 28 ── Catalogue: modes ───────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Command catalogue 2: flight modes", "Headless, flip, Circle Fly and High Speed Rotation");
    byteHeader(s, 2.75, 1.33, 0.42);
    const rows = [
      ["Headless on", "byte 8 bit 6 (40), latched", "e23f7108808080804000400000bfa4ad"],
      ["Flip armed", "byte 11 bit 0 (01), in flight only", "e236710880808080000040010077a4ad"],
      ["Flip fired", "armed + pitch pushed to FF", "e23671088080ff800000400100f6a4ad"],
      ["Circle Fly", "byte 12 bit 7 (80)", "e23f7108808080800000400080ffa4ad"],
      ["High Speed Rotation", "byte 11 bit 7 (80)", "e23f7108808080800000408000ffa4ad"],
    ];
    rows.forEach(([n, note, h], i) => pktRow(s, 1.6 + i * 0.6, n, note, h));
    card(s, 0.5, 4.6, 9.0, 0.45, C.light, C.light);
    txt(s, "Props off, Circle Fly and High Speed Rotation reached the drone but the motors did nothing: they need real flight to show an effect.",
      { x: 0.65, y: 4.6, w: 8.7, h: 0.45, fontSize: 9.5, valign: "middle" });
    s.addNotes("The flip-fired row is the captured packet at 04:15:37 on 29 Sep (run B, 52.86 s): flip still armed and pitch at FF, beyond the normal speed-1 limit of C1. The next packets show pitch at C1 with the flip bit cleared. Circle Fly and High Speed Rotation are sent landed too; flip arm is only sent while the drone is in takeoff state.");
  }

  // 29 ── Catalogue: camera ──────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Command catalogue 3: camera", "Photo, record and the tilt wheel travel over the remote link too, then on to the camera board");
    byteHeader(s, 2.75, 1.33, 0.42);
    const rows = [
      ["Photo", "byte 9 bit 6 (40)", "e23f7108808080800040400000bfa4ad"],
      ["Record start/stop", "byte 9 bit 7 (80); b3 = 0C here", "e241710c80808080008040000001a4ad"],
      ["Tilt down", "byte 12 bit 6 (40)", "e2367108808080800000400040b6a4ad"],
      ["Tilt up", "byte 12 bit 5 (20)", "e236710880808080000040002096a4ad"],
    ];
    rows.forEach(([n, note, h], i) => pktRow(s, 1.6 + i * 0.62, n, note, h));
    card(s, 0.5, 4.2, 9.0, 0.8, C.bgDark, C.bgDark);
    iconDot(s, 0.65, 4.37, 0.46, C.orange, I.camera);
    txt(s, "The flight controller has to pass these on to the Wi-Fi camera board. That fits the phone app's code, which has \"remote photo\" and \"remote record\" notices coming from the drone side.",
      { x: 1.25, y: 4.24, w: 8.1, h: 0.72, fontSize: 10.5, color: C.dText, valign: "middle" });
    s.addNotes("Record is a long press of the photo button. In this example the next hop is 65 and the record bit adds 0x80, so the sum passes 0x300 and byte 3 becomes 0C: a good example of the checksum rule from earlier. After the first record press the drone's reply byte 12 went from 00 to 01, maybe a recording flag.");
  }

  // 30 ── Catalogue: sticks ──────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Command catalogue 4: sticks", "One stick at a time, each at its limit");
    byteHeader(s, 2.75, 1.33, 0.42);
    const rows = [
      ["Throttle up", "byte 4 → FF (speed 1)", "e23f7108ff8080800000400000fea4ad"],
      ["Throttle down", "byte 4 → 01; b3 = 04", "e2367104018080800000400000f7a4ad"],
      ["Yaw left", "byte 5 → 41", "e23f710880418080000040000040a4ad"],
      ["Pitch forward", "byte 6 → C1", "e23f71088080c1800000400000c0a4ad"],
      ["Pitch back", "byte 6 → 41", "e23f710880804180000040000040a4ad"],
      ["Roll right", "byte 7 → C1", "e23f7108808080c10000400000c0a4ad"],
    ];
    rows.forEach(([n, note, h], i) => pktRow(s, 1.6 + i * 0.58, n, note, h));
    foot(s, "All at speed 1: yaw, pitch and roll span 41–C1 (128 ± 64). Throttle always spans 01–FF.");
    s.addNotes("Every row is a verbatim captured payload. Throttle down with the next hop at 54 is one of the rare packets where the sum drops below 0x200, which makes byte 3 read 04.");
  }

  // 31 ── Lookup table ───────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Which bytes tell the commands apart", "Resting values 00 00 40 00 00 in bytes 8–12; each command changes exactly one cell");
    const hdr = (t) => ({ text: t, options: { bold: true, color: C.white, fill: { color: C.bgDark }, align: "center" } });
    const cmds = [
      ["Headless", 0, "40"], ["Photo", 1, "40"], ["Record", 1, "80"], ["Gyro calibration", 2, "C0"],
      ["Flip arm", 3, "01"], ["High Speed Rotation", 3, "80"], ["Speed 2 / 3", 4, "01 / 02"], ["Takeoff / land", 4, "0C"],
      ["Emergency stop", 4, "10"], ["Tilt up / down", 4, "20 / 40"], ["Circle Fly", 4, "80"],
    ];
    const rest = ["00", "00", "40", "00", "00"];
    const rows = [[hdr("Command"), hdr("byte 8"), hdr("byte 9"), hdr("byte 10"), hdr("byte 11"), hdr("byte 12"), hdr("Button")]];
    const btn = ["headless (back)", "camera (back), short", "camera (back), long", "lower left", "360°, short", "speed, long", "speed, short", "lower right", "both lower buttons", "tilt wheel (back)", "360°, long"];
    cmds.forEach(([n, col, v], i) => {
      const row = [{ text: n, options: { bold: true, color: C.text, fill: { color: i % 2 ? C.white : C.light } } }];
      for (let c = 0; c < 5; c++) {
        const on = c === col;
        row.push({ text: on ? v : rest[c], options: { fontFace: MONO, bold: on, align: "center", color: on ? C.white : C.faint, fill: { color: on ? C.red : i % 2 ? C.white : C.light } } });
      }
      row.push({ text: btn[i], options: { color: C.muted, fill: { color: i % 2 ? C.white : C.light } } });
      rows.push(row);
    });
    s.addTable(rows, { x: 0.5, y: 1.35, w: 9.0, colW: [1.9, 0.95, 0.95, 0.95, 0.95, 0.95, 2.35], fontFace: SANS, fontSize: 9.5, border: { type: "solid", color: C.border, pt: 0.5 }, rowH: 0.29, valign: "middle" });
    foot(s, "To identify a packet: compare bytes 8–12 with 00 00 40 00 0s (s = speed). Sticks live in bytes 4–7 and are independent of all of these.");
    s.addNotes("This is the table to keep next to you when reading a capture. Every command is one bit or one bit pair; sticks never share a byte with a button.");
  }

  // ═════ PART 6: replies and next steps ═════
  sectionSlide(6, "Replies & next steps", "What the drone sends back, how the map was built, what we corrected, and how to transmit.", I.reply);

  // 32 ── Drone replies ──────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "What the drone sends back", "The a0 payload rides on the drone's acks. Same low-byte checksum, same a4 ad tail.");
    const a0 = hexs("a0170000000004001fe27100008da4ad");
    const ac = [C.grey, C.blue, C.pale, C.pale, C.pale, C.pale, C.orange, C.pale, C.pale, C.pale, C.pale, C.red, C.purple, C.text, C.pale, C.pale];
    chipRow(s, 0.5, 1.45, 0.46, a0.map((t, i) => ({ t, w: 0.5, c: ac[i], tc: ac[i] === C.pale ? C.muted : C.white, l: String(i) })), { gap: 0.064, fs: 11, lfs: 8.5 });
    const st = [["00", "starting /\ncalibrating", C.grey], ["04", "landed", C.teal], ["05", "spin-up", C.orange], ["06", "flying", C.red]];
    st.forEach(([v, l, c], i) => {
      const x = 0.5 + i * 1.45;
      card(s, x, 2.65, 1.05, 0.95, c, c);
      txt(s, v, { x, y: 2.68, w: 1.05, h: 0.45, fontFace: MONO, fontSize: 20, bold: true, color: C.white, align: "center", valign: "middle" });
      txt(s, l, { x, y: 3.1, w: 1.05, h: 0.45, fontSize: 9, color: C.white, align: "center" });
      if (i < 3) arrow(s, x + 1.1, 3.12, 0.3, C.grey, false);
    });
    txt(s, "byte 6 = flight state", { x: 0.5, y: 2.32, w: 3, h: 0.28, fontSize: 11.5, bold: true, color: C.orange });
    s.addShape(S.LINE, { x: 5.4, y: 3.65, w: 0, h: 0.3, line: { color: C.grey, width: 1.5 } });
    s.addShape(S.LINE, { x: 2.5, y: 3.95, w: 2.9, h: 0, line: { color: C.grey, width: 1.5 } });
    s.addShape(S.LINE, { x: 2.5, y: 3.65, w: 0, h: 0.3, flipV: true, line: { color: C.grey, width: 1.5, endArrowType: "triangle" } });
    txt(s, "land pulse or emergency stop: back to 04", { x: 2.4, y: 3.98, w: 3.1, h: 0.25, fontSize: 9, italic: true, color: C.muted, align: "center" });
    const facts = [
      [C.red, "Byte 11: one-shot events", "20 at takeoff, 80 at landing."],
      [C.blue, "Byte 1", "1f just after drone power-on, then 17."],
      [C.purple, "Byte 12", "00, or 01 after a record press. Recording flag? Unconfirmed."],
      [C.grey, "Not found yet", "Battery. Needs a long log while it drains."],
    ];
    facts.forEach(([c, h, b], i) => {
      const y = 2.42 + i * 0.62;
      s.addShape(S.OVAL, { x: 6.5, y: y + 0.05, w: 0.18, h: 0.18, fill: { color: c }, line: { color: c } });
      txt(s, h, { x: 6.8, y, w: 2.7, h: 0.26, fontSize: 11.5, bold: true });
      txt(s, b, { x: 6.8, y: y + 0.25, w: 2.7, h: 0.4, fontSize: 9.5, color: C.muted });
    });
    txt(s, "Compare the Wi-Fi status packet (0x66): battery V×10 and one flying bit. The radio reply has a richer state but, so far, no battery.",
      { x: 0.5, y: 4.5, w: 5.6, h: 0.5, fontSize: 10.5, italic: true });
    s.addNotes("The state went 04, 05, 06 at takeoff with event 20; back to 04 with event 80 on landing; straight from 06 to 04 on the emergency stop. During a gyro calibration it drops to 00 for about 2.4 seconds, the same value as while booting.");
  }

  // 33 ── Drone reply catalogue ──────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Drone reply catalogue", "Real a0 payloads. Coloured bytes are the ones that change between these states.");
    byteHeader(s, 2.75, 1.33, 0.42);
    const rows = [
      ["Just powered on", "byte 1 = 1F, state 00", "a01f0000000000001fe271000091a4ad", { 1: C.blue, 6: C.grey }],
      ["Starting / calibrating", "state 00", "a0170000000000001fe271000089a4ad", { 6: C.grey }],
      ["Landed, ready", "state 04", "a0170000000004001fe27100008da4ad", { 6: C.teal }],
      ["Spin-up", "state 05, after takeoff pulse", "a0170000000005001fe27100008ea4ad", { 6: C.orange }],
      ["Took off", "state 06, event 20", "a0170000000006001fe2712000afa4ad", { 6: C.red, 11: C.red }],
      ["Landing", "state 06, event 80", "a0170000000006001fe27180000fa4ad", { 6: C.red, 11: C.red }],
      ["After a record press", "state 04, byte 12 = 01", "a0170000000004001fe27100018ea4ad", { 6: C.teal, 12: C.purple }],
    ];
    rows.forEach(([n, note, h, hl], i) => droneRow(s, 1.6 + i * 0.5, n, note, h, hl, { h: 0.3 }));
    foot(s, "Bytes 8–10 (1F E2 71) look like an ID echo of the remote's E2 71; they were 00 in a few damaged packets. Byte 13 = (b1 + b4 + … + b12) & 0xFF.");
    s.addNotes("These cover every drone state we have seen. The landing packet was captured with the state still at 06 and the landing event set; the next packets show 04.");
  }

  // 34 ── The 29 Sep session ─────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "How the map was finished: 29 September", "Five captures in 25 minutes, one control per step, each step time-stamped in chat");
    const t0 = 8, t1 = 33, x0 = 0.6, W = 8.8; // minutes past 04:00
    const X = (m) => x0 + W * (m - t0) / (t1 - t0);
    s.addShape(S.LINE, { x: x0, y: 2.55, w: W, h: 0, line: { color: C.grey, width: 1 } });
    for (let m = 10; m <= 32; m += 4) {
      s.addShape(S.LINE, { x: X(m), y: 2.5, w: 0, h: 0.1, line: { color: C.grey, width: 1 } });
      txt(s, "04:" + String(m).padStart(2, "0"), { x: X(m) - 0.3, y: 2.62, w: 0.6, h: 0.2, fontSize: 8, color: C.grey, align: "center" });
    }
    const runs = [
      [8.25, 12.2, "A", "landed, ch 65", C.teal], [12.4, 14.5, "A2", "landed, ch 65", C.teal], [14.75, 17.7, "B", "props off", C.orange],
      [27.7, 30.2, "C", "record", C.purple], [30.3, 32.8, "C2", "circle, stop", C.purple],
    ];
    for (const [a, b, n, l, c] of runs) {
      s.addShape(S.ROUNDED_RECTANGLE, { x: X(a), y: 1.75, w: X(b) - X(a) - 0.03, h: 0.62, fill: { color: c }, line: { color: c }, rectRadius: 0.05 });
      txt(s, n, { x: X(a), y: 1.77, w: X(b) - X(a), h: 0.3, fontSize: 12, bold: true, color: C.white, align: "center" });
      txt(s, l, { x: X(a) - 0.1, y: 2.05, w: X(b) - X(a) + 0.2, h: 0.28, fontSize: 7.5, color: C.white, align: "center" });
    }
    s.addShape(S.RECTANGLE, { x: X(16.43), y: 2.4, w: X(17.7) - X(16.43), h: 0.1, fill: { color: C.red }, line: { color: C.red } });
    txt(s, "silent", { x: X(16.3), y: 1.45, w: 1.0, h: 0.25, fontSize: 8.5, bold: true, color: C.red });
    txt(s, "gap: sniffer\nsilent, checked", { x: X(19), y: 1.75, w: 1.8, h: 0.5, fontSize: 8.5, color: C.muted, align: "center" });
    const ev = [
      ["A", "tilt wheel, calibrate ×2, photo ×2, headless on/off"], ["A2", "speed long, drone auto-off and reboot, 360° long, 360° short, NULL"],
      ["B", "takeoff, flip arm ×2, flip fired, speed long; then nothing received from 04:16:26"],
      ["C", "record ×2, takeoff"], ["C2", "Circle Fly in flight, land, takeoff, emergency stop, stick-down reset"],
    ];
    ev.forEach(([n, b], i) => {
      const y = 3.05 + i * 0.38;
      chip(s, 0.5, y, 0.5, 0.28, n, [C.teal, C.teal, C.orange, C.purple, C.purple][i], { fs: 9 });
      txt(s, b, { x: 1.15, y, w: 8.3, h: 0.28, fontSize: 10, valign: "middle" });
    });
    foot(s, "Captures nrf_rx_20260929_040815 … 043017. Single-channel runs catch short pulses best; runs B–C2 hop all four to see every channel's b3.");
    s.addNotes("Each run followed a written step list with the button's position on the remote. The operator reported each step in chat, which gave a wall-clock time to match against the log. Run B lost reception at 04:16:26 for unknown reasons, so its last steps were repeated in runs C and C2.");
  }

  // 35 ── Corrections ────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "What the first pass got wrong", "The 28 Sep map was mostly right. Four entries changed when each control was tested alone.");
    const rows = [
      ["Byte 10 bit 7", "flip", "gyro calibration", "Two isolated presses of the calibrate button, 5 s apart; the drone's state dropped to 00 each time."],
      ["Byte 11 bit 0", "\"360 mode\"", "flip armed", "The 360° button's short press arms a flip; the bit clears when the stick fires it."],
      ["Byte 12 bits 5–6", "trim knob", "camera tilt", "Turning the wheel tilted the camera. The remote has no trim control."],
      ["Byte 3", "constant (ID?)", "checksum high bits", "b3 = 4 × (sum >> 8), true for all 21,383 remote packets."],
    ];
    rows.forEach(([b, old, now, why], i) => {
      const y = 1.45 + i * 0.88;
      card(s, 0.5, y, 9.0, 0.75, C.light, C.light);
      txt(s, b, { x: 0.65, y: y + 0.08, w: 1.6, h: 0.3, fontFace: MONO, fontSize: 10.5, bold: true });
      chip(s, 2.35, y + 0.12, 1.35, 0.32, old, C.grey, { fs: 9 });
      arrow(s, 3.78, y + 0.28, 0.35, C.grey);
      chip(s, 4.2, y + 0.12, 1.6, 0.32, now, C.teal, { fs: 9 });
      txt(s, why, { x: 6.0, y: y + 0.06, w: 3.4, h: 0.62, fontSize: 9.5, color: C.muted, valign: "middle" });
    });
    foot(s, "Lesson: a whole sequence pressed at once gives the order of bits, not their meaning. One control per step, with its own timestamp, does.");
    s.addNotes("On 28 Sep the flip bit was placed by the order of presses because the drone had auto-powered off during the isolated flip test. The drone's own reaction (its state byte) is what confirmed calibration on 29 Sep.");
  }

  // 36 ── Evidence ───────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "How much evidence is behind this", "Every raw capture from 28–29 Sep, decoded with the same tools");
    s.addChart(pres.charts.BAR, [{ name: "packets", labels: ["remote e2", "drone a0", "empty ack", "no CRC match", "other / damaged", "bind"], values: [21383, 10179, 9879, 296, 12, 11] }], {
      x: 0.4, y: 1.3, w: 5.6, h: 3.6, barDir: "bar", chartColors: [C.orange], showValue: true, dataLabelPosition: "outEnd", dataLabelFontSize: 9, dataLabelColor: C.text,
      catAxisLabelColor: C.text, valAxisHidden: true, catAxisLabelFontSize: 10, valGridLine: { style: "none" }, catGridLine: { style: "none" },
      catAxisLineColor: C.border, showLegend: false, catAxisOrientation: "maxMin", valAxisMaxVal: 26000,
      showTitle: true, title: "Raw captures by what they decoded to", titleFontSize: 10, titleColor: C.text, titleFontFace: SANS,
    });
    const stats = [["41,760", "raw captures"], ["17", "capture runs"], ["0", "remote packets breaking the checksum rules"]];
    stats.forEach(([v, l], i) => {
      const y = 1.45 + i * 1.05;
      txt(s, v, { x: 6.4, y, w: 3.1, h: 0.55, fontFace: SERIF, fontSize: 30, bold: true, color: C.orange });
      txt(s, l, { x: 6.4, y: y + 0.55, w: 3.1, h: 0.3, fontSize: 10.5, color: C.muted });
    });
    foot(s, "Counted over captures/nrf_rx_2026092*/serial.log with tools/nrf_decode.py. \"Other / damaged\": 8 unknown payloads and 4 with a different address.");
    s.addNotes("The empty acks and a0 replies together match the remote packets roughly one for one, as expected if every remote packet is acknowledged. The damaged ones are a handful of drone replies with zeroed bytes that still passed the radio CRC.");
  }

  // 37 ── Wi-Fi vs radio ─────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Same flight controller, two dialects", "What the laptop sends over Wi-Fi vs what the remote sends over the air");
    const hdr = (t) => ({ text: t, options: { bold: true, color: C.white, fill: { color: C.bgDark } } });
    const rows = [
      [hdr(""), hdr("Wi-Fi (app / drone_fly.py)"), hdr("Remote radio")],
      ["Transport", "UDP to drone:8080 via camera board", "XN297 GFSK 1 Mbps, 4-channel hop"],
      ["Rate", "every 50 ms (20 Hz)", "every ~3.6 ms (~280/s)"],
      ["Length", "20 bytes, 66 14 … 99", "16 bytes, e2 … a4 ad"],
      ["Stick order", "roll, pitch, throttle, yaw (bytes 2–5)", "throttle, yaw, pitch, roll (bytes 4–7)"],
      ["Centre / range", "128, speed scale 0.5 / 0.8 / 0.9", "128, ±64 / ±96 / ?"],
      ["Takeoff / land", "byte 6 bit 0 held 1.5 s", "byte 12 = 0c for ~0.2 s"],
      ["Emergency stop", "byte 6 bit 1", "byte 12 bit 4"],
      ["Calibrate", "byte 6 bit 2 for ~1 s", "byte 10 bit 7 for ~0.2 s"],
      ["Checksum", "XOR of bytes 2–17", "10-bit sum of b1, b4–b12 (b13 + b3)"],
      ["Reply", "0x66: battery V×10, flying bit", "a0: flight state, takeoff/land events"],
    ].map((r, i) => i === 0 ? r : r.map((c, j) => ({ text: c, options: { bold: j === 0, color: j === 0 ? C.text : C.muted, fill: { color: i % 2 ? C.white : C.light } } })));
    s.addTable(rows, { x: 0.5, y: 1.35, w: 9.0, colW: [1.6, 3.7, 3.7], fontFace: SANS, fontSize: 10, border: { type: "solid", color: C.border, pt: 0.5 }, rowH: 0.3, valign: "middle" });
    foot(s, "Both end up at the HuiYuan (HY) flight controller. The camera board re-frames the Wi-Fi packet; the remote talks to it directly.");
    s.addNotes("Wi-Fi column from the decompiled app and our flight tests (KNOWLEDGE section 4). Remote column from the captures. Both links carry the same controls, but the packet layouts, rates and checksums differ.");
  }

  // 38 ── Method & pitfalls ──────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.light };
    title(s, "How we mapped it, and what tripped us up", "The method that worked, and the traps to avoid next time");
    const cards = [
      [C.teal, I.check, "One control per step", "Each press was its own step, reported with a time and what the drone did. Pressing everything in one run was ambiguous."],
      [C.orange, I.timer, "Short pulses", "Buttons last 0.2–0.5 s. One hop channel gives ~25–70 packets/s; cycling all four gives ~12–25."],
      [C.red, I.power, "Drone auto-off", "It powers down after ~5 min landed. It rebooted mid-run on 29 Sep; the link came back by itself."],
      [C.purple, I.swap, "The mirrored back view", "The manual's back drawing swaps left and right. Identify back buttons by icon and behaviour."],
      [C.blue, I.link, "Sniffer went silent", "Run B received nothing for ~10 min after 04:16:26, then recovered. Check the packet rate during a run."],
      [C.grey, I.help, "Wrong guesses", "Flip, 360 and trim were all misread at first (previous slide). Test each control alone."],
    ];
    cards.forEach(([c, ic, h, b], i) => {
      const col = i % 3, row = Math.floor(i / 3);
      const x = 0.5 + col * 3.07, y = 1.4 + row * 1.85;
      card(s, x, y, 2.9, 1.65, C.white, C.border);
      iconDot(s, x + 0.18, y + 0.18, 0.5, c, ic);
      txt(s, h, { x: x + 0.8, y: y + 0.18, w: 2.0, h: 0.5, fontSize: 12, bold: true, valign: "middle" });
      txt(s, b, { x: x + 0.18, y: y + 0.78, w: 2.6, h: 0.8, fontSize: 9.5, color: C.muted });
    });
    s.addNotes("Most of the confusion in the button mapping came from doing the whole sequence at once. The guided runs, one button per step with a timestamp and a note of what the drone did, fixed it.");
  }

  // 39 ── Toward transmitting ────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Toward transmitting: the decoder in reverse", "What an ESP32 + nRF24 would have to do to replace the remote. Props off for every first test.");
    const steps = [
      [C.red, "Build the payload", "e2, next channel, 71, b3, sticks, buttons 00 00 40 00 0s, b13, a4 ad"],
      [C.text, "Fill in the checksum", "sum = b1 + b4…b12; b13 = low byte; b3 = 4 × (sum >> 8)"],
      [C.blue, "Bit-reverse and scramble", "reverse each byte, prepend address DD EE DD CC + control field, XOR the table"],
      [C.purple, "Add the CRC", "CRC-16 from 0xB5D2, XOR the per-length constant"],
      [C.orange, "Bind, then hop", "bind packet on ch 40 until acked; then 54 → 61 → 65 → 63 every ~3.6 ms"],
    ];
    steps.forEach(([c, h, b], i) => {
      const y = 1.4 + i * 0.7;
      s.addShape(S.OVAL, { x: 0.5, y, w: 0.46, h: 0.46, fill: { color: c }, line: { color: c } });
      txt(s, String(i + 1), { x: 0.5, y, w: 0.46, h: 0.46, fontSize: 13, bold: true, color: C.white, align: "center", valign: "middle" });
      txt(s, h, { x: 1.1, y: y - 0.02, w: 4.5, h: 0.26, fontSize: 12, bold: true });
      txt(s, b, { x: 1.1, y: y + 0.24, w: 4.6, h: 0.4, fontSize: 9.5, color: C.muted });
      if (i < 4) darrow(s, 0.73, y + 0.47, 0.2, C.grey);
    });
    card(s, 6.0, 1.4, 3.5, 3.5, C.bgDark, C.bgDark);
    iconDot(s, 6.2, 1.58, 0.5, C.orange, I.send);
    txt(s, "Open questions first", { x: 6.85, y: 1.6, w: 2.55, h: 0.45, fontSize: 12.5, bold: true, color: C.dText, valign: "middle" });
    txt(s, [
      { text: "Does the nRF24 need XN297 emulation to send? (DIY-Multiprotocol does it.)", options: { bullet: true, breakLine: true } },
      { text: "Is the address or hop list tied to this remote?", options: { bullet: true, breakLine: true } },
      { text: "Will the drone accept a second transmitter while the real remote is on?", options: { bullet: true, breakLine: true } },
      { text: "Safety: which packet do we send if the laptop crashes?", options: { bullet: true } },
    ], { x: 6.2, y: 2.2, w: 3.15, h: 2.6, fontSize: 10, color: C.dMuted, paraSpaceAfter: 4 });
    s.addNotes("Every step here is the inverse of a decoding slide in part 3, and tools/nrf_decode.py already contains the tables. The unknowns are practical: transmitting XN297 frames from an nRF24 needs the same preamble trick in reverse, and we don't yet know how the drone handles two transmitters.");
  }

  // 40 ── Next steps ─────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.bgDark };
    title(s, "Next steps", "In priority order", true);
    const steps = [
      ["Transmit from the nRF24 (props off)", "Send bind on ch 40 with the hop list, then e2 packets with both checksum parts. Flight control with no Wi-Fi at all."],
      ["Find the battery in a0", "Log the drone's reply bytes through a whole flight as the battery drains; confirm the b12 recording flag."],
      ["Is the hop list fixed?", "Re-bind several times; a second remote would show whether the address CC DD EE DD is shared."],
      ["Speed-3 stick range; why run B went silent", "One short capture at speed 3; watch the packet rate during long runs."],
    ];
    steps.forEach(([h, b], i) => numBullet(s, 0.6, 1.5 + i * 0.85, i + 1, h, b, { dark: true, w: 8.2, hs: 14, bs: 11.5, bh: 0.4 }));
    txt(s, "Evidence: captures/nrf_* · Notes: docs/KNOWLEDGE.md §4 · Tools: tools/nrf_sniff.py, tools/nrf_decode.py",
      { x: 0.6, y: 5.0, w: 8.8, h: 0.3, fontSize: 10.5, color: C.dMuted });
    s.addNotes("The button map is complete. Transmitting is the big one: the ESP32 plus nRF24 could replace the remote. Do it props off first.");
  }

  // 41 ── Glossary ───────────────────────────────────────────────────────────
  {
    const s = pres.addSlide(); s.background = { color: C.white };
    title(s, "Glossary", "Terms used in this deck");
    const g = [
      ["nRF24L01+", "Nordic's cheap 2.4 GHz radio chip; our listener."], ["XN297", "A Chinese nRF24-like chip used in toy remotes; scrambles its frames."],
      ["GFSK", "Gaussian frequency-shift keying: bits as small frequency shifts."], ["Preamble", "Fixed bits before the address that let a receiver lock on (71 0F 55)."],
      ["Address", "Bytes a receiver matches before accepting a frame (CC DD EE DD)."], ["Whitening", "XOR with a fixed table so the air has no long runs of equal bits."],
      ["Control field", "10 bits after the address: length, packet ID, no-ack."], ["CRC", "Cyclic redundancy check; a 16-bit fingerprint of the frame."],
      ["Ack", "The receiver's reply confirming a packet; here it can carry data."], ["Hop list", "The channels a link cycles through: 54, 61, 65, 63."],
      ["Bind", "First contact: the remote hands the drone its hop list on ch 40."], ["RPD", "nRF24 flag: more than −64 dBm heard on this channel."],
      ["e2 / a0", "Remote packet type / drone reply type (payload byte 0)."], ["Latched", "A bit that stays set until a second press (headless)."],
    ];
    g.forEach(([t, d], i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const x = 0.5 + col * 4.6, y = 1.4 + row * 0.52;
      txt(s, t, { x, y, w: 1.45, h: 0.45, fontFace: MONO, fontSize: 10.5, bold: true, color: C.orange, valign: "middle" });
      txt(s, d, { x: x + 1.5, y, w: 2.95, h: 0.45, fontSize: 9.5, color: C.text, valign: "middle" });
    });
    s.addNotes("Reference for readers new to radio work.");
  }

  await pres.writeFile({ fileName: OUT });
  console.log("wrote", OUT);
})();
