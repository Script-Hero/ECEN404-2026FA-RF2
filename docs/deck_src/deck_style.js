// Shared look for the wide (13.33 x 7.5 in) decks: build_decoding_detail_deck.js and build_luke_sim_deck.js.
// Palette and fonts follow demo_slides_neil.pptx (white slides, Calibri, Courier New for bytes).
// Needs pptxgenjs and image-size: npm install pptxgenjs image-size, then run with NODE_PATH=<dir>/node_modules.
const fs = require("fs");
const sizeOf = require("image-size").imageSize || require("image-size");

const C = {
  text: "1B2230", muted: "5F6B7D", grey: "8792A4", faint: "A7B0BE", border: "D5DBE4",
  light: "F2F4F8", pale: "E3E7EE", dark: "121826", white: "FFFFFF",
  red: "E85148", orange: "F2A33A", blue: "4C7EEA", teal: "1FA89D", purple: "A05CE0", pink: "D6458F", green: "3FA34D",
  tealBg: "E7F4F3", pinkBg: "FBEAF3", orangeBg: "FDF3E4", blueBg: "EAF0FD", purpleBg: "F3ECFC", redBg: "FCEBEA",
};
const SANS = "Calibri", MONO = "Courier New";
const W = 13.333, H = 7.5;

function makeDeck(pptxgen, meta) {
  const pres = new pptxgen();
  pres.layout = "LAYOUT_WIDE";
  pres.author = meta.author;
  pres.title = meta.title;
  const S = pres.shapes;
  let fig = 0;

  const txt = (s, text, o) =>
    s.addText(text, Object.assign({ fontFace: SANS, fontSize: 14, color: C.text, margin: 0, valign: "top", fit: "none" }, o));

  function slide(title, sub) {
    const s = pres.addSlide();
    s.background = { color: C.white };
    txt(s, title, { x: 0.55, y: 0.3, w: W - 1.1, h: 0.7, fontSize: 30, bold: true, valign: "middle" });
    if (sub) txt(s, sub, { x: 0.57, y: 0.98, w: W - 1.1, h: 0.4, fontSize: 15, color: C.muted, valign: "middle" });
    return s;
  }
  function card(s, x, y, w, h, fill = C.light, line) {
    s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: fill }, line: { color: line || fill, width: 0.75 }, rectRadius: 0.08 });
  }
  function chip(s, x, y, w, h, t, fill, o = {}) {
    s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: fill }, line: { color: o.line || fill, width: 0.75 }, rectRadius: 0.05 });
    txt(s, t, { x, y, w, h, fontFace: o.font || MONO, fontSize: o.fs || 14, bold: o.bold ?? true, color: o.tc || C.white, align: "center", valign: "middle" });
    if (o.label) txt(s, o.label, { x: x - 0.1, y: y + h + 0.04, w: w + 0.2, h: 0.26, fontSize: o.lfs || 11, color: o.lc || C.muted, align: "center" });
  }
  // items: [{t, c, w?, l?, tc?}] laid out left to right; returns the x after the last chip.
  function chipRow(s, x, y, h, items, o = {}) {
    const gap = o.gap ?? 0.06;
    for (const it of items) {
      const w = it.w ?? o.w ?? 0.5;
      chip(s, x, y, w, h, it.t, it.c, { label: it.l, tc: it.tc, fs: it.fs || o.fs, lfs: o.lfs, line: it.line });
      x += w + gap;
    }
    return x;
  }
  // A packet as equal-width byte chips with the byte offset underneath.
  function bytes(s, x, y, hexes, colours, o = {}) {
    const cw = o.cw ?? 0.5, h = o.h ?? 0.42, gap = o.gap ?? 0.06;
    hexes.forEach((b, i) => {
      const c = colours[i] || C.light;
      const pale = c === C.light || c === C.pale;
      chip(s, x + i * (cw + gap), y, cw, h, b, c, { tc: pale ? C.muted : C.white, line: pale ? C.border : c, fs: o.fs || 14 });
      if (o.index !== false) txt(s, String((o.start ?? 0) + i), { x: x + i * (cw + gap), y: y + h + 0.03, w: cw, h: 0.22, fontSize: 10, color: C.grey, align: "center" });
    });
    return x + hexes.length * (cw + gap);
  }
  function tag(s, x, y, w, t, fill, o = {}) {
    s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h: o.h || 0.28, fill: { color: fill }, line: { color: fill }, rectRadius: 0.05 });
    txt(s, t, { x, y, w, h: o.h || 0.28, fontFace: o.font || MONO, fontSize: o.fs || 11, bold: true, color: o.tc || C.white, align: "center", valign: "middle" });
  }
  function arrow(s, x, y, w, color = C.grey, o = {}) {
    s.addShape(S.LINE, { x, y, w, h: o.h || 0, flipH: !!o.left, line: { color, width: o.width || 2, endArrowType: "triangle", dashType: o.dash || "solid" } });
  }
  function darrow(s, x, y, h, color = C.grey) {
    s.addShape(S.LINE, { x, y, w: 0, h, line: { color, width: 2, endArrowType: "triangle" } });
  }
  function foot(s, t) {
    txt(s, t, { x: 0.55, y: 7.08, w: W - 1.1, h: 0.3, fontSize: 10, italic: true, color: C.muted, valign: "middle" });
  }
  // One-line result bar near the bottom of a slide.
  function takeaway(s, t, y = 6.5, o = {}) {
    card(s, 0.55, y, W - 1.1, o.h || 0.5, C.dark);
    txt(s, t, { x: 0.8, y, w: W - 1.6, h: o.h || 0.5, fontSize: o.fs || 15, bold: true, color: C.white, valign: "middle" });
  }
  // Image fitted inside a box (aspect kept, centred), with an optional continuously numbered caption under it.
  function image(s, path, x, y, w, h, caption, o = {}) {
    const d = sizeOf(fs.readFileSync(path));
    const capH = caption ? 0.3 : 0;
    const bh = h - capH;
    const k = Math.min(w / d.width, bh / d.height);
    const iw = d.width * k, ih = d.height * k;
    const ix = x + (w - iw) / 2, iy = y + (o.top ? 0 : (bh - ih) / 2);
    if (o.frame !== false) s.addShape(S.RECTANGLE, { x: ix - 0.02, y: iy - 0.02, w: iw + 0.04, h: ih + 0.04, fill: { color: C.white }, line: { color: C.border, width: 0.75 } });
    s.addImage({ path, x: ix, y: iy, w: iw, h: ih });
    if (caption) {
      fig += 1;
      txt(s, `Figure ${fig}: ${caption}`, { x: x - 0.1, y: iy + ih + 0.06, w: w + 0.2, h: 0.26, fontSize: 11, italic: true, color: C.muted, align: "center" });
    }
    return { x: ix, y: iy, w: iw, h: ih };
  }
  // Native table. rows[0] is the header. widths in inches.
  function table(s, rows, x, y, widths, o = {}) {
    const fs = o.fs || 12;
    const data = rows.map((r, ri) =>
      r.map((cell) => {
        const c = typeof cell === "object" && cell !== null && !Array.isArray(cell) ? cell : { text: String(cell) };
        const base = ri === 0
          ? { bold: true, color: C.white, fill: { color: o.head || C.text } }
          : { color: C.text, fill: { color: ri % 2 ? C.white : C.light } };
        return { text: c.text, options: Object.assign({ fontFace: c.mono ? MONO : SANS, fontSize: fs, valign: "middle", margin: [2, 5, 2, 5] }, base, c.o || {}) };
      }));
    s.addTable(data, { x, y, w: widths.reduce((a, b) => a + b, 0), colW: widths, rowH: o.rowH || 0.32, border: { type: "solid", pt: 0.75, color: C.border }, autoPage: false });
  }
  // Small status pill used in tables and cards.
  const pass = (t = "PASS") => ({ text: t, o: { bold: true, color: C.white, fill: { color: C.green }, align: "center" } });
  const note = (t) => ({ text: t, o: { bold: true, color: C.text, fill: { color: "FFE7B8" }, align: "center" } });

  return { pres, S, txt, slide, card, chip, chipRow, bytes, tag, arrow, darrow, foot, takeaway, image, table, pass, note };
}

module.exports = { C, SANS, MONO, W, H, makeDeck };
