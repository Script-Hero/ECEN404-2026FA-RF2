// Builds presentations/technical/luke_rf_simulation_results.pptx: Luke Bollenbacher's RF & MCU hardware simulation results in
// detail (ECEN 403 LTspice amplifier model, Wilkinson splitter v1 and v2 in Keysight ADS / Momentum, VNA check).
// Same look as build_decoding_detail_deck.js (deck_style.js).
// Run: (scratch dir) npm install pptxgenjs image-size; NODE_PATH=<dir>/node_modules node docs/deck_src/build_luke_sim_deck.js
// Figures in luke_sim_img/ are Luke's own screenshots, extracted from the team decks in ../old_presentations:
//   pa403_*        403 Final Presentation slides 6-7 (LTspice, Altium)
//   v1_*           Status Update 3 slides 16-20 (ADS schematic/layout co-simulation, RT/duroid 5880 substrate)
//   v2_*           Status Update 4 slides 10-13 (Momentum, RO4350B)
//   vna_*, splitter_installed   Status Update 5 slide 10 (cropped photos)
// Every number on a slide is read off those screenshots (ADS marker boxes, Momentum antenna-parameter panels, VNA markers,
// the LTspice .meas log); the loss budget is derived from the ADS ExcessIL / DissRadLoss markers.
const path = require("path");
const pptxgen = require("pptxgenjs");
const { C, MONO, W, makeDeck } = require("./deck_style");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "presentations/technical/luke_rf_simulation_results.pptx");
const IMG = (f) => path.join(__dirname, "luke_sim_img", f);

const D = makeDeck(pptxgen, { author: "Luke Bollenbacher", title: "RF & MCU Hardware: Simulation Results" });
const { pres, S, txt, slide, card, chip, arrow, foot, takeaway, image, table, pass } = D;
const notes = (s, say, evidence) => s.addNotes(`SAY\n${say}\n\nEVIDENCE / NOTES\n${evidence}`);
const m = (t, o) => ({ text: t, mono: true, o });
const good = (t) => ({ text: t, mono: true, o: { bold: true, color: C.green } });
const bad = (t) => ({ text: t, mono: true, o: { bold: true, color: C.red } });
function kv(s, x, y, w, rows, o = {}) {
  // Big-number list: [value, label, colour]
  rows.forEach(([v, l, c], i) => {
    const yy = y + i * (o.step || 0.62);
    txt(s, v, { x, y: yy, w: o.vw || 1.7, h: 0.5, fontSize: o.vs || 18, bold: true, color: c || C.blue, valign: "middle" });
    txt(s, l, { x: x + (o.vw || 1.7) + 0.1, y: yy, w: w - (o.vw || 1.7) - 0.1, h: 0.5, fontSize: o.ls || 12, color: C.muted, valign: "middle" });
  });
}
function box(s, x, y, w, h, t, fill, o = {}) {
  s.addShape(S.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: fill }, line: { color: o.line || fill }, rectRadius: 0.06 });
  txt(s, t, { x, y, w, h, fontSize: o.fs || 12, bold: true, color: o.tc || C.white, align: "center", valign: "middle", fontFace: o.font });
}
const line = (s, x, y, w, h, c = C.text, wd = 2) => s.addShape(S.LINE, { x, y, w, h, line: { color: c, width: wd } });

// 1 ── Title + roadmap ────────────────────────────────────────────────────────
{
  const s = slide("RF & MCU Hardware: Simulation Results",
    "Luke Bollenbacher · Every simulation behind the amplifier chain and the Wilkinson splitter, plus the built board");
  const st = [
    [C.purple, "ECEN 403", "LTspice", "Transmit amplifier chain", "17.6 dB AC power gain\n15.6 dB transient voltage gain"],
    [C.blue, "Splitter v1", "ADS layout co-sim", "RT/duroid 5880 (εr 2.2)", "3.16 dB per arm\n24.4 dB isolation"],
    [C.teal, "Splitter v2", "ADS Momentum EM", "Rogers RO4350B (εr 3.66)", "3.28 dB per arm\n27.3 dB isolation"],
    [C.orange, "Built board", "Keysight PNA-X VNA", "v2, before ground-tab rework", "S21 −0.39 dB\nS32 −9.66 dB"],
  ];
  st.forEach(([c, a, tool, sub, res], i) => {
    const x = 0.55 + i * 3.1;
    card(s, x, 1.75, 2.93, 3.6, C.light);
    s.addShape(S.RECTANGLE, { x, y: 1.75, w: 2.93, h: 0.12, fill: { color: c }, line: { color: c } });
    txt(s, a, { x: x + 0.2, y: 2.0, w: 2.6, h: 0.4, fontSize: 20, bold: true, color: c });
    txt(s, tool, { x: x + 0.2, y: 2.45, w: 2.6, h: 0.3, fontSize: 13.5, bold: true });
    txt(s, sub, { x: x + 0.2, y: 2.78, w: 2.6, h: 0.3, fontSize: 12.5, color: C.muted });
    s.addShape(S.LINE, { x: x + 0.2, y: 3.3, w: 2.53, h: 0, line: { color: C.border, width: 1 } });
    txt(s, res, { x: x + 0.2, y: 3.45, w: 2.6, h: 1.0, fontFace: MONO, fontSize: 14, bold: true, color: C.text });
    if (i < 3) arrow(s, x + 2.95, 3.55, 0.13, C.grey);
  });
  txt(s, "Simulated (sim) and measured (VNA) values are kept apart on every slide. All plots are the original ADS, Momentum, LTspice and VNA screenshots.",
    { x: 0.55, y: 5.6, w: W - 1.1, h: 0.4, fontSize: 13, color: C.muted });
  takeaway(s, "Tools moved from an ideal circuit model (LTspice) to full-layout EM simulation (Momentum).", 6.25, { fs: 15 });
  foot(s, "Sources: 403 Final Presentation slides 6–7; Status Updates 3, 4 and 5 (radio hardware slides); RF2_KNOWLEDGE_BASE.md §4.2.");
  notes(s,
    "This deck collects every simulation behind the RF hardware. In ECEN 403 I modelled the transmit amplifier chain in LTspice. In 404 the job changed to receiving, so the RF board needed a splitter to feed two ESP32s from one horn. I designed it twice in Keysight ADS: first on RT/duroid 5880, then on the cheaper RO4350B with full electromagnetic simulation in Momentum. The last slide compares the simulation with what the network analyzer measured on the built board.",
    "v1 substrate inferred from the ADS MSUB block: H 1.575 mm, Er 2.2, TanD 0.0009 (RT/duroid 5880 values; the team KB calls it RO5880, ~$598). v2 MSUB: H 1.524 mm, Er 3.66, TanD 0.0037 (RO4350B). Measured values from SU5 slide 10, before the bottom ground tabs were soldered.");
}

// 2 ── Splitter design basis + requirements ───────────────────────────────────
{
  const s = slide("The Splitter: One Horn Feeding Two Receivers",
    "A 2-way Wilkinson divider: equal split, matched ports, and isolation between the two ESP32 inputs");
  // Native Wilkinson sketch
  card(s, 0.55, 1.6, 5.6, 3.55, C.light);
  box(s, 0.8, 3.05, 1.05, 0.6, "Port 1\nfrom horn", C.dark, { fs: 11 });
  line(s, 1.85, 3.35, 0.45, 0);
  line(s, 2.3, 2.2, 0, 2.3);
  line(s, 2.3, 2.2, 0.35, 0); line(s, 2.3, 4.5, 0.35, 0);
  box(s, 2.65, 1.95, 1.75, 0.5, "λ/4 · 70.7 Ω", C.blue, { fs: 12, font: MONO });
  box(s, 2.65, 4.25, 1.75, 0.5, "λ/4 · 70.7 Ω", C.blue, { fs: 12, font: MONO });
  line(s, 4.4, 2.2, 0.75, 0); line(s, 4.4, 4.5, 0.75, 0);
  line(s, 4.75, 2.2, 0, 0.75); line(s, 4.75, 3.75, 0, 0.75);
  box(s, 4.35, 2.95, 0.8, 0.8, "100 Ω", C.red, { fs: 13, font: MONO });
  box(s, 5.15, 1.9, 0.9, 0.6, "Port 2\nESP32", C.teal, { fs: 10.5 });
  box(s, 5.15, 4.2, 0.9, 0.6, "Port 3\nESP32", C.teal, { fs: 10.5 });
  txt(s, "Z_arm = √2 · Z0 = 70.7 Ω     R = 2 · Z0 = 100 Ω     ideal |S21| = |S31| = −3.01 dB",
    { x: 0.7, y: 4.82, w: 5.3, h: 0.3, fontSize: 11.5, fontFace: MONO, color: C.text, align: "center" });
  // Requirements
  txt(s, "Design requirements (2.400–2.4835 GHz)", { x: 6.4, y: 1.55, w: 6.4, h: 0.3, fontSize: 15, bold: true });
  table(s, [
    ["Parameter", "Meaning", "Target"],
    [m("S21, S31"), "power to each ESP32", "≥ −3.5 dB, ±0.2 dB"],
    [m("S11, S22, S33"), "port match (return loss)", "≤ −15 dB"],
    [m("S32"), "isolation between ESP32s", "≤ −20 dB"],
    ["Resistor 90–110 Ω", "tolerance case", "S11–S33, S32 ≤ −20 dB"],
  ], 6.4, 1.92, [1.95, 2.2, 2.23], { fs: 12, rowH: 0.36 });
  txt(s, "Two substrates simulated", { x: 6.4, y: 4.05, w: 6.4, h: 0.3, fontSize: 15, bold: true });
  table(s, [
    ["", "v1", "v2"],
    ["Laminate", "RT/duroid 5880", "RO4350B"],
    ["εr / thickness", "2.2 / 1.575 mm", "3.66 / 1.524 mm"],
    ["Loss tangent", "0.0009", "0.0037"],
    ["Why", "low loss", "v1 board ~$598: cheaper"],
  ], 6.4, 4.42, [1.95, 2.2, 2.23], { fs: 12, rowH: 0.3 });
  takeaway(s, "Isolation keeps one ESP32's reflections from reaching the other receiver.", 6.25, { fs: 15 });
  foot(s, "Substrate values from the MSUB blocks in the ADS schematics (Figures 4 and 17). Requirements from Status Update 4, slide 15.");
  notes(s,
    "The horn has one output but the board has two ESP32 receivers, so the signal has to be split. A Wilkinson divider does that with two quarter-wave lines of 70.7 ohms and a 100 ohm resistor between the outputs. Ideally each output gets half the power, minus 3 dB, and the resistor isolates the two outputs from each other. The table is what I designed to: at most 3.5 dB loss per arm, every port matched below minus 15 dB, and 20 dB of isolation, even with a resistor 10 percent off.",
    "70.7 = 50·√2; 100 = 2·50. Requirement text verbatim from SU4 slide 15 (RF Splitter Board Design & Simulation). Cost figure (~$598) from the team KB; it is the quoted price of the v1 laminate board, not a per-sheet price.");
}

// 3 ── 403 LTspice ───────────────────────────────────────────────────────────────
{
  const s = slide("ECEN 403: Transmit Amplifier Chain in LTspice",
    "ESP32 → nRF24L01 → PMA3-73-1W+ GaAs amplifier → 50 Ω path → SMA → horn (the transmit design before the 404 pivot)");
  image(s, IMG("pa403_schematic.png"), 0.55, 1.55, 4.3, 2.65, "RF board schematic (Altium)");
  image(s, IMG("pa403_layout.png"), 0.55, 4.3, 4.3, 1.75, "RF board layout and placement");
  // Model diagram
  card(s, 5.1, 1.55, 7.68, 1.95, C.light);
  txt(s, "LTspice behavioural model", { x: 5.3, y: 1.62, w: 7, h: 0.3, fontSize: 14.5, bold: true });
  const chain = [["Source\n5 V, 2.4 GHz", C.dark], ["50 Ω\nsource", C.grey], ["Gain ×5\n(VCVS E1)", C.purple], ["2.5 Ω\noutput", C.grey], ["50 Ω\nload", C.teal]];
  chain.forEach(([t, c], i) => {
    const x = 5.3 + i * 1.5;
    box(s, x, 2.05, 1.2, 0.75, t, c, { fs: 11 });
    if (i < 4) arrow(s, x + 1.22, 2.42, 0.26, C.grey);
  });
  txt(s, ".ac dec 100 1Meg 10Gig   ·   .tran 25n, gain measured over 10–25 ns", { x: 5.3, y: 2.95, w: 7.3, h: 0.3, fontFace: MONO, fontSize: 11, color: C.muted });
  // Results
  table(s, [
    ["Analysis", "Expression", "Result"],
    ["AC small-signal", m("20·log10 √(P_out / P_in)"), good("17.58 dB, flat 1 MHz–10 GHz (≈ 7.6 V/V)")],
    ["Transient at 2.4 GHz", m("Vout_rms / Vin_rms"), good("3.134 / 0.522 = 6.0 V/V → 15.56 dB")],
  ], 5.1, 3.65, [2.0, 2.65, 3.03], { fs: 12, rowH: 0.42 });
  image(s, IMG("pa403_ltspice_log.png"), 5.1, 5.0, 3.4, 1.45, "LTspice .meas log, transient run", { frame: true });
  card(s, 8.7, 5.0, 4.08, 1.42, C.orangeBg);
  txt(s, "Why the two differ, and the limit", { x: 8.85, y: 5.07, w: 3.8, h: 0.28, fontSize: 13, bold: true, color: C.orange });
  txt(s, "AC references input power after the 50 Ω source divider; transient sees that divider and the 2.5 Ω + 50 Ω load. An ideal model has no parasitics, so it is flat by design.",
    { x: 8.85, y: 5.37, w: 3.8, h: 1.05, fontSize: 10.5, color: C.text });
  takeaway(s, "LTspice checked the gain stage, but can't see layout or parasitics at 2.4 GHz: the splitter moved to ADS.", 6.62, { fs: 14, h: 0.42 });
  notes(s,
    "In ECEN 403 the RF board was a transmitter: the ESP32 drove an nRF24, then a GaAs amplifier into a 50 ohm line to the horn. I checked the amplifier stage in LTspice two ways. The AC analysis gives 17.6 dB of power gain, flat to 10 GHz. The transient run at 2.4 GHz gives a voltage gain of 6, about 15.6 dB; it is lower because it includes the voltage divider at the source and the loading at the output. The model is ideal, so it is flat by construction, and that is the lesson: for 2.4 GHz layout I needed an EM tool, which is why the splitter was done in Keysight ADS.",
    "Transient numbers from the LTspice log (Figure 3): vin_rms 0.5223 V, vout_rms 3.1339 V, gain 6.000, gain_dB 15.563. The earlier slides wrote 20log10(5.11); the log itself says 6.0 V/V. AC plot axis reads 17.581 dB. A post-order requirement change removed the second-stage PA and the 404 pivot to receive-only retired this board.");
}

// 4 ── v1 design ───────────────────────────────────────────────────────────────
{
  const s = slide("Splitter v1: Microstrip Wilkinson on RT/duroid 5880",
    "Schematic and layout co-simulated in Keysight ADS; the isolation branch was tuned with a parallel L and C");
  image(s, IMG("v1_schematic.png"), 0.55, 1.55, 6.6, 4.25, "v1 schematic in ADS (microstrip lines, tees, bends; R ∥ L ∥ C isolation branch)");
  image(s, IMG("v1_layout.png"), 7.35, 1.55, 5.43, 4.25, "v1 layout (P1 input, P2 / P3 outputs)");
  card(s, 0.55, 5.95, 12.23, 0.95, C.light);
  const facts = [["Substrate", "εr 2.2, h 1.575 mm, tan δ 0.0009, 35 µm Cu"], ["Isolation branch", "100 Ω ∥ L ∥ C across the outputs"], ["Optimizer", "ADS gradient optimizer with S-parameter goals"]];
  facts.forEach(([a, b], i) => {
    const x = 0.75 + i * 4.05;
    txt(s, a, { x, y: 6.02, w: 3.9, h: 0.3, fontSize: 13, bold: true, color: C.blue });
    txt(s, b, { x, y: 6.34, w: 3.9, h: 0.5, fontSize: 12, color: C.text });
  });
  foot(s, "Source: Status Update 3, slide 17 (Figures 12–13 there).");
  notes(s,
    "Version 1 is a microstrip Wilkinson on a low-loss RT/duroid 5880 laminate. The schematic uses ADS microstrip models for every line, tee and bend, and the layout on the right was co-simulated with it. Instead of the resistor alone, the isolation branch has an inductor and a capacitor in parallel with the 100 ohm resistor, which let me tune the output match and isolation at 2.4 GHz. The next two slides show how those two values were chosen and how sensitive the design is to them.",
    "Values read from the schematic: MSUB H=1.575 mm, Er=2.2, TanD=0.0009, T=35 um; R1=100 Ohm, L1=6.8 nH (optimizable) in parallel with a capacitor. Optimizer goals and OPTIM block visible at the left of the schematic.");
}

// 5 ── v1 inductor ─────────────────────────────────────────────────────────────────
{
  const s = slide("Splitter v1: Choosing the Inductor With EM Co-Simulation",
    "The calculated 6.8 nH runs high in a real part; co-simulating the layout moved the optimum to ≈ 5.9 nH (5.6 nH part)");
  image(s, IMG("v1_sparams_6p8nH.png"), 0.55, 1.55, 6.05, 3.25, "Co-sim S-parameters, L = 6.8 nH (calculated)");
  image(s, IMG("v1_sparams_5p9nH.png"), 6.73, 1.55, 6.05, 3.25, "Co-sim S-parameters, L_eff = 5.9 nH (5.6 nH part)");
  table(s, [
    ["At 2.400 GHz", m("S11"), m("S22"), m("S33"), m("S21"), m("S31"), m("S32")],
    ["L = 6.8 nH", m("−26.50"), m("−23.93"), m("−23.95"), m("−3.156"), m("−3.157"), m("−24.39")],
    ["L_eff = 5.9 nH", m("−26.50"), good("−29.77"), good("−29.81"), m("−3.156"), m("−3.157"), m("−24.40")],
  ], 0.55, 4.95, [2.0, 1.2, 1.2, 1.2, 1.2, 1.2, 1.2], { fs: 12.5, rowH: 0.36 });
  card(s, 9.35, 4.95, 3.43, 1.08, C.orangeBg);
  txt(s, "Datasheet: a 6.8 nH part behaves like 7.3 nH at 2.4 GHz (self-resonance), so real performance would be worse than the 6.8 nH curve.",
    { x: 9.48, y: 5.0, w: 3.2, h: 1.0, fontSize: 11, color: C.text });
  takeaway(s, "Only the output match moves: S22 and S33 improve by ~6 dB; input match, split and isolation are unchanged.", 6.3, { fs: 14 });
  foot(s, "Source: Status Update 3, slide 16 (ADS marker m1 at 2.400 GHz). Values in dB.");
  notes(s,
    "The textbook value for the inductor was 6.8 nanohenries. But the datasheet shows a real 6.8 nH part acts like 7.3 at 2.4 GHz because of its self-resonance, so the plain schematic result is optimistic. Co-simulating the actual layout put the best value at about 5.9 nH, and the nearest standard part is 5.6 nH. The table shows that the change only affects the output ports: their match improves by about 6 dB, while the input match, the split and the isolation stay the same.",
    "Both plots: 1-6 GHz, markers m1 2.400 GHz and m2 4.928 GHz. At m2: S21 −4.040, S32 −15.07 (6.8 nH) / −15.63 (5.9 nH), S11 −10.89 both.");
}

// 6 ── v1 tolerance ───────────────────────────────────────────────────────────────
{
  const s = slide("Splitter v1: Tolerance to Component Variation",
    "Capacitance swept ±0.05 pF and inductance ±0.3 nH around the chosen values; three curves per S-parameter");
  image(s, IMG("v1_sweep_C.png"), 0.55, 1.55, 6.05, 3.0, "Co-sim capacitance sweep, ±0.05 pF");
  image(s, IMG("v1_sweep_L.png"), 6.73, 1.55, 6.05, 3.0, "Co-sim inductance sweep, ±0.3 nH");
  table(s, [
    ["Range over the sweep, 2.400 GHz", m("S11"), m("S22"), m("S33"), m("S21 / S31"), m("S32")],
    ["C ± 0.05 pF", m("−26.50"), m("−26.4 … −33.3"), m("−26.5 … −33.4"), m("−3.16"), m("−23.5 … −24.7")],
    ["L ± 0.3 nH", m("−26.50"), m("−27.3 … −32.7"), m("−27.3 … −32.8"), m("−3.16"), m("−23.7 … −24.7")],
    ["Target", "≤ −15", "≤ −15", "≤ −15", "≥ −3.5", "≤ −20"],
  ], 0.55, 4.75, [3.3, 1.3, 1.95, 1.95, 1.6, 2.13], { fs: 12, rowH: 0.34 });
  takeaway(s, "Every swept case passes every target: the chosen L and C are balanced and tolerant to part variation.", 6.3, { fs: 14 });
  foot(s, "Source: Status Update 3, slide 16 (sweep marker tables at m1 = 2.400 GHz). Values in dB.");
  notes(s,
    "Real parts are never exactly their nominal value, so I swept both tuning parts. The capacitor moved by 0.05 picofarads either way and the inductor by 0.3 nanohenries. Across all six cases the worst output match is about minus 26 dB, the isolation stays between 23.5 and 24.7 dB, and the split does not move at all. Every case clears the targets with margin.",
    "S11 and S21/S31 are identical across all sweep points (−26.504 dB and −3.156/−3.157 dB). The order of the three sweep indices is not labelled in the screenshots, so ranges are given rather than per-value results. S33 L-sweep upper value read as −32.77 from the marker table; check against the ADS dataset if quoting exactly.");
}

// 7 ── v1 insertion + loss budget ──────────────────────────────────────────────────
{
  const s = slide("Splitter v1: Insertion Loss and the Loss Budget",
    "Equal split of 3.16 dB per arm against the ideal 3.01 dB; the extra 0.15 dB is 3.3 % of the input power");
  image(s, IMG("v1_insertion.png"), 0.55, 1.55, 5.9, 2.85, "Co-sim insertion loss S21, S31 (and reverse)");
  image(s, IMG("v1_excess_loss.png"), 0.55, 4.45, 5.9, 2.5, "Excess insertion loss and dissipative + radiative loss");
  card(s, 6.65, 1.55, 6.13, 3.6, C.white, C.border);
  txt(s, "Input power at 2.4 GHz, per cent (sim)", { x: 6.85, y: 1.62, w: 5.7, h: 0.3, fontSize: 14, bold: true });
  s.addChart(pres.charts.BAR, [{ name: "share of input power", labels: ["To port 2", "To port 3", "Heat in copper + laminate", "Radiated", "Reflected at input"], values: [48.3, 48.3, 2.3, 0.8, 0.2] }], {
    x: 6.75, y: 1.95, w: 5.95, h: 3.15, barDir: "bar", chartColors: [C.teal, C.teal, C.orange, C.purple, C.grey], varyColors: true,
    showValue: true, dataLabelFormatCode: "0.0", dataLabelFontSize: 11, dataLabelPosition: "outEnd", valAxisHidden: true, valAxisMaxVal: 60, valGridLine: { style: "none" },
    catAxisLabelFontSize: 11.5, catAxisOrientation: "maxMin", showLegend: false, barGapWidthPct: 40,
  });
  table(s, [
    ["Marker at 2.4 GHz", "Value", "Meaning"],
    [m("S21, S31"), m("−3.156, −3.157 dB"), "48.3 % of input reaches each ESP32"],
    [m("ExcessIL"), m("−0.146 dB"), "3.3 % of input lost in total"],
    [m("DissRadLoss"), m("−0.136 dB"), "3.1 % absorbed or radiated"],
    [m("S11"), m("−26.5 dB"), "0.2 % reflected"],
  ], 6.65, 5.3, [1.7, 1.85, 2.58], { fs: 11.5, rowH: 0.32 });
  foot(s, "Source: Status Update 3, slide 19. ExcessIL = 10·log10(|S21|² + |S31|²); DissRadLoss = 10·log10(|S11|² + |S21|² + |S31|²). Radiated share from the Momentum far field (slide 9).");
  notes(s,
    "Each arm loses 3.16 dB against the ideal 3.01, so about 3.3 percent of the input power never reaches a receiver. The ADS equations split that up: 0.2 percent is reflected at the input, and the remaining 3.1 percent is absorbed or radiated by the board. The far-field simulation on slide 9 puts the radiated part at 0.8 percent, so about 2.3 percent turns into heat in the copper and laminate. Most of the loss is heat, not leakage.",
    "Derived: 10^(−0.3156)=0.4834 per arm; 1−10^(−0.0146)=3.3%; 1−10^(−0.0136)=3.1%; |S11|²=10^(−2.65)=0.22%. Radiated 0.76% (SU3 slide 18) = 24.5% Momentum radiation efficiency × 3.1% absorbed+radiated. At m4 4.928 GHz: ExcessIL −1.029 dB, DissRadLoss −0.602 dB.");
}

// 8 ── v1 isolation + return loss ─────────────────────────────────────────────────
{
  const s = slide("Splitter v1: Isolation and Port Match",
    "Isolation peaks right at 2.4 GHz; every port is matched better than −26 dB there");
  image(s, IMG("v1_isolation.png"), 0.55, 1.55, 6.05, 3.4, "Co-sim isolation S32, 1–6 GHz");
  image(s, IMG("v1_return.png"), 6.73, 1.55, 6.05, 3.4, "Co-sim return loss S11, S22, S33");
  table(s, [
    ["", m("S32 (isolation)"), m("S11"), m("S22"), m("S33"), m("S21")],
    ["2.400 GHz", good("−24.40"), good("−26.50"), good("−29.77"), good("−29.81"), m("−3.156")],
    ["4.928 GHz (out of band)", m("−15.63"), m("−10.89"), m("−14.46"), m("−14.47"), m("−4.040")],
  ], 0.55, 5.15, [3.0, 2.0, 1.75, 1.75, 1.75, 1.98], { fs: 12.5, rowH: 0.36 });
  takeaway(s, "24.4 dB isolation: only 0.4 % of what one ESP32 port sends back reaches the other.", 6.35, { fs: 14 });
  foot(s, "Source: Status Update 3, slide 20 (markers m5–m8). Values in dB.");
  notes(s,
    "Isolation is deepest right at 2.4 GHz, at 24.4 dB, which means less than half a percent of the power couples between the two receivers. All three ports are matched better than minus 26 dB in the band. Outside the band, near 4.9 GHz, the design is much weaker, as expected for quarter-wave lines, but nothing we receive is up there.",
    "10^(−2.44) = 0.36%. Return-loss null slightly above 2.4 GHz for S11 and slightly below for S22/S33 (curves). The 4.928 GHz marker is near 2× the design frequency where λ/4 arms become λ/2.");
}

// 9 ── v1 EM fields ───────────────────────────────────────────────────────────────
{
  const s = slide("Splitter v1: Current Flow and Radiated Leakage",
    "Full-layout EM simulation at 2.4 GHz: does the board split cleanly, and does it act like an antenna?");
  image(s, IMG("v1_current.png"), 0.55, 1.55, 4.2, 3.6, "Surface current density at 2.4 GHz");
  image(s, IMG("v1_farfield.png"), 4.9, 1.55, 4.3, 3.6, "Far-field radiated leakage pattern at 2.4 GHz");
  image(s, IMG("v1_antenna_params.png"), 9.35, 1.55, 3.43, 3.6, "Momentum antenna parameters");
  kv(s, 0.55, 5.35, 6.2, [["Even split", "current divides equally into both arms; almost none crosses the isolation gap", C.teal], ["0.76 %", "of input power radiates (0.03 dB): the board is a poor antenna, as a splitter should be", C.purple]], { vw: 1.6, step: 0.6 });
  table(s, [["Antenna parameter", "v1"], ["Directivity", m("7.77 dBi")], ["Gain", m("1.67 dBi")], ["Radiation efficiency", m("24.5 %")], ["Peak at (θ, φ)", m("26°, 0°")]],
    7.4, 5.25, [3.1, 2.28], { fs: 12, rowH: 0.3 });
  foot(s, "Source: Status Update 3, slide 18. Efficiency is Momentum's radiated / absorbed power; × 3.1 % absorbed + radiated (slide 7) = 0.76 % of the input.");
  notes(s,
    "Momentum solves the fields on the actual copper. On the left, the current splits evenly into the two arms and almost none crosses the gap at the isolation branch. In the middle and right is what the board radiates by accident. Only 0.76 percent of the input power leaves as radiation, three hundredths of a dB, so the losses on the previous slide are mostly heat, not leakage.",
    "Panel values: input power 7.72e-5 W, radiated 1.89e-5 W, directivity 7.774 dBi, gain 1.671 dBi, radiation efficiency 24.53 %, max intensity at θ=26°, φ=0°. Momentum's input power here is the power absorbed by the structure, so efficiency is relative to the absorbed share, not to the incident power.");
}

// 10 ── v2 design ───────────────────────────────────────────────────────────────
{
  const s = slide("Splitter v2: Redesigned on Rogers RO4350B",
    "Same topology, a cheaper laminate: arms re-tuned with Momentum so the EM result, not the schematic, lands on 2.4 GHz");
  image(s, IMG("v2_schematic.png"), 0.55, 1.55, 7.6, 3.95, "v2 schematic in ADS (70.7 Ω λ/4 arms, 100 Ω isolation resistor)");
  image(s, IMG("v2_layout.png"), 8.35, 1.55, 4.43, 3.95, "v2 layout, top view: SMA edge launches on all three ports");
  const facts = [
    ["Substrate", "RO4350B: εr 3.66, h 1.524 mm, tan δ 0.0037, 35 µm Cu", C.teal],
    ["Isolation", "plain 100 Ω resistor between the outputs (no L / C)", C.red],
    ["EM tuning", "arms lengthened +3.19 mm from the schematic optimum: the schematic alone resonated near 1.9 GHz", C.orange],
    ["Sweep", "1–6 GHz in 4 MHz steps; gradient optimizer on dB(S11), dB(S22), dB(S32)", C.blue],
  ];
  facts.forEach(([a, b, c], i) => {
    const x = 0.55 + (i % 2) * 6.17, y = 5.7 + Math.floor(i / 2) * 0.62;
    s.addShape(S.RECTANGLE, { x, y: y + 0.05, w: 0.07, h: 0.48, fill: { color: c }, line: { color: c } });
    txt(s, a, { x: x + 0.18, y, w: 1.4, h: 0.58, fontSize: 13, bold: true, valign: "middle" });
    txt(s, b, { x: x + 1.6, y, w: 4.45, h: 0.58, fontSize: 11.5, color: C.text, valign: "middle" });
  });
  foot(s, "Source: Status Update 4, slide 10; parameters read from the schematic's MSUB, S-PARAMETERS, GOAL and note blocks.");
  notes(s,
    "Version 2 keeps the Wilkinson topology but moves to RO4350B, which is much cheaper than the v1 laminate. Its higher permittivity shortens the lines, so the arms were re-tuned. The note on the schematic is the key detail: the schematic-only optimum resonated near 1.9 GHz, so I lengthened the arms by 3.19 millimetres until the full EM simulation centred on 2.4 GHz. The isolation branch is a single 100 ohm resistor, and all three ports use SMA edge launches.",
    "Schematic note (verbatim): 'Final: arms lengthened +3.19 mm from schematic optimum to match EM. Schematic alone shows ~1.9 GHz; EM/cosim confirms 2.4'. Port 1 = coaxial SMA in from the horn; ports 2 and 3 = ESP32 outputs.");
}

// 11 ── v2 S-parameters ───────────────────────────────────────────────────────────
{
  const s = slide("Splitter v2: 3-Port Momentum S-Parameters",
    "With the 100 Ω resistor in the EM model; full 1–6 GHz span and a 2–3 GHz zoom on the Wi-Fi band");
  image(s, IMG("v2_sparams_1to6.png"), 0.55, 1.55, 6.05, 2.95, "3-port Momentum co-simulation, 1–6 GHz");
  image(s, IMG("v2_sparams_2to3.png"), 6.73, 1.55, 6.05, 2.95, "3-port Momentum co-simulation, 2–3 GHz");
  table(s, [
    ["At 2.400 GHz", "Simulated", "Target", "Result"],
    [m("S21  /  S31"), m("−3.277  /  −3.278 dB"), "≥ −3.5 dB", pass()],
    [m("|S21 − S31|"), m("0.001 dB"), "≤ 0.2 dB", pass()],
    [m("S11  (input match)"), m("−18.87 dB"), "≤ −15 dB", pass()],
    [m("S22  /  S33"), m("−23.01  /  −22.99 dB"), "≤ −15 dB", pass()],
    [m("S32  (isolation)"), m("−27.27 dB"), "≤ −20 dB", pass()],
  ], 0.55, 4.7, [3.0, 3.0, 1.8, 1.2], { fs: 12, rowH: 0.33 });
  card(s, 9.75, 4.7, 3.03, 2.0, C.light);
  txt(s, "Across 2–3 GHz", { x: 9.9, y: 4.78, w: 2.8, h: 0.3, fontSize: 14, bold: true });
  txt(s, "Return loss and isolation stay below −15 dB over the whole window. The only resonance is near 5.4 GHz, far outside Wi-Fi.",
    { x: 9.9, y: 5.1, w: 2.75, h: 1.55, fontSize: 12, color: C.text });
  foot(s, "Source: Status Update 4, slide 11 (marker m1 = 2.400 GHz). Design requirement from Status Update 4, slide 15: PASS (SIM).");
  notes(s,
    "These are the full electromagnetic results for version 2, with the resistor included. At 2.4 GHz each arm loses 3.28 dB and the two arms match each other to a thousandth of a dB. The input is matched at minus 18.9 dB, the outputs at minus 23, and the isolation between the outputs is 27.3 dB. Every design target passes in simulation, and over the whole 2 to 3 GHz window the match and isolation stay below minus 15 dB.",
    "Marker m1 (2.400 GHz): S11 −18.868, S22 −23.011, S33 −22.991, S21 −3.277, S31 −3.278, S32 −27.271 dB. Compared with v1, the split costs 0.12 dB more (higher loss tangent: 0.0037 vs 0.0009) and the input match is 7.6 dB weaker, but isolation is 2.9 dB better.");
}

// 12 ── v2 Smith + current ─────────────────────────────────────────────────────────
{
  const s = slide("Splitter v2: Port Impedances and Current Flow",
    "Smith chart from 2 to 3 GHz, and the Momentum current map at 2.4 GHz");
  image(s, IMG("v2_smith.png"), 0.55, 1.55, 5.0, 3.55, "Momentum Smith chart, S11 and S22, 2–3 GHz");
  image(s, IMG("v2_current_top.png"), 5.75, 1.55, 3.45, 3.55, "Current map, top view");
  image(s, IMG("v2_current_iso.png"), 9.33, 1.55, 3.45, 3.55, "Current map, isometric");
  table(s, [
    ["At 2.400 GHz", "Γ (mag ∠ angle)", "Normalised Z", "Impedance", "Power reflected"],
    ["Input, port 1", m("0.114 ∠ −171.9°"), m("0.797 − j0.026"), m("39.9 − j1.3 Ω"), good("1.3 %")],
    ["Output, port 2", m("0.071 ∠ 148.7°"), m("0.884 + j0.065"), m("44.2 + j3.3 Ω"), good("0.5 %")],
  ], 0.55, 5.3, [2.0, 2.3, 2.1, 2.1, 1.8], { fs: 12, rowH: 0.36 });
  card(s, 11.05, 5.3, 1.73, 1.08, C.light);
  txt(s, "Current splits evenly and follows the trace edges, with no leakage onto the ground pads.", { x: 11.12, y: 5.33, w: 1.6, h: 1.03, fontSize: 10, color: C.text });
  foot(s, "Source: Status Update 4, slides 11–12 (Smith markers m2, m3; Z0 = 50 Ω). Impedance = 50 Ω × normalised Z; reflected power = |Γ|².");
  notes(s,
    "The Smith chart shows both the input and the output sitting close to 50 ohms at 2.4 GHz: about 40 ohms at the input and 44 at the output, so only 1.3 and 0.5 percent of the power is reflected. The current maps show the split is symmetric, and the current concentrates along the trace edges as expected for microstrip, with nothing leaking onto the ground pads.",
    "Marker m2: S(1,1) = 0.114 / −171.891, Z0·(0.797 − j0.026). Marker m3: S(2,2) = 0.071 / 148.712, Z0·(0.884 + j0.065). 0.114² = 1.30%, 0.071² = 0.50%.");
}

// 13 ── v2 radiation ───────────────────────────────────────────────────────────────
{
  const s = slide("Splitter v2: Radiated Leakage (Momentum Far Field)",
    "A splitter should be a bad antenna: weak, broad radiation with no beam");
  image(s, IMG("v2_farfield_bottom.png"), 0.55, 1.55, 3.8, 3.55, "Far field, bottom view");
  image(s, IMG("v2_farfield_phicut.png"), 4.5, 1.55, 4.3, 3.55, "Far field, isometric with φ-cut");
  image(s, IMG("v2_antenna_params.png"), 8.95, 1.55, 3.83, 3.55, "Momentum antenna parameters, v2");
  table(s, [
    ["Antenna parameter (2.4 GHz)", "v1 (RT/duroid 5880)", "v2 (RO4350B)"],
    ["Directivity", m("7.77 dBi"), m("7.54 dBi")],
    ["Gain", m("1.67 dBi"), good("−3.36 dBi")],
    ["Radiation efficiency (of absorbed power)", m("24.5 %"), good("8.1 %")],
    ["Direction of peak (θ, φ)", m("26°, 0°"), m("45°, 0°")],
  ], 0.55, 5.3, [4.2, 2.4, 2.4], { fs: 12, rowH: 0.31 });
  card(s, 9.75, 5.3, 3.03, 1.55, C.light);
  txt(s, "v2 radiates a smaller share of what it absorbs, and its peak points 45° off the board, well below useful antenna levels.",
    { x: 9.9, y: 5.38, w: 2.8, h: 1.45, fontSize: 11.5, color: C.text });
  foot(s, "Source: Status Update 4, slide 12 and Status Update 3, slide 18 (Momentum antenna-parameter panels).");
  notes(s,
    "The same far-field check for version 2. The pattern is broad and weak, with its peak 45 degrees off the board. Compared with version 1, it radiates a smaller fraction of the power it absorbs, 8 percent instead of 24, and its gain as an antenna is minus 3.4 dBi. That is what we want from a splitter: power goes to the two outputs, not into the air.",
    "Panel values v2: input power 1.166e-4 W, radiated 9.49e-6 W, directivity 7.538 dBi, gain −3.356 dBi, radiation efficiency 8.139 %, U max at θ=45°, φ=0°. Correction: Status Update 4 wrote '3.4 dBi gain'; the panel shows −3.36 dBi (the minus sign was dropped).");
}

// 14 ── v2 resistor sweep ─────────────────────────────────────────────────────────
{
  const s = slide("Splitter v2: Isolation Resistor Sweep, 80–120 Ω",
    "How much does the design depend on the resistor value? Swept in 5 Ω steps with the full EM model");
  image(s, IMG("v2_iso_vs_R.png"), 0.55, 1.55, 4.0, 3.3, "Isolation S32 vs frequency, R = 80–120 Ω");
  image(s, IMG("v2_R_sensitivity.png"), 4.67, 1.55, 4.0, 3.3, "Sensitivity to R at 2.4 GHz");
  image(s, IMG("v2_design_space.png"), 8.78, 1.55, 4.0, 3.3, "Design-space map: worst of S22 and S32");
  const pts = [
    [C.blue, "Higher R, deeper but lower", "R = 120 Ω reaches −56.3 dB isolation, but at 2.267 GHz. R = 100 Ω bottoms out at −27.4 dB at 2.361 GHz."],
    [C.red, "A trade-off at 2.4 GHz", "Output match and isolation cross near 95 Ω at about 25 dB; at 100 Ω they are −23.0 and −27.3 dB."],
    [C.teal, "100 Ω sits inside the safe region", "Worst case of match and isolation stays below −22 dB across all of Wi-Fi channels 1–13 (−23.0 dB at 2.4 GHz)."],
  ];
  pts.forEach(([c, h, b], i) => {
    const x = 0.55 + i * 4.11;
    card(s, x, 5.05, 3.95, 1.85, C.light);
    s.addShape(S.RECTANGLE, { x, y: 5.05, w: 3.95, h: 0.09, fill: { color: c }, line: { color: c } });
    txt(s, h, { x: x + 0.18, y: 5.22, w: 3.6, h: 0.3, fontSize: 13.5, bold: true, color: c });
    txt(s, b, { x: x + 0.18, y: 5.56, w: 3.6, h: 1.3, fontSize: 12, color: C.text });
  });
  foot(s, "Source: Status Update 4, slide 13 (markers m1–m3; design-space map: optimum R per frequency, white dot = design point 100 Ω, 2.4 GHz).");
  notes(s,
    "The resistor sets the isolation, so I swept it from 80 to 120 ohms. A larger resistor gives a deeper isolation notch, but the notch moves down in frequency, below the band. At exactly 2.4 GHz the output match and the isolation trade against each other and cross near 95 ohms. The map on the right takes the worse of the two at every frequency and resistor value: the 100 ohm design point stays inside the minus 22 dB region across the whole Wi-Fi band, which also covers the 90 to 110 ohm tolerance requirement.",
    "m1: R=120 Ω, 2.267 GHz, S32 −56.347 dB (minimum). m2: R=100 Ω, 2.361 GHz, S32 −27.396 dB (minimum). m3 (R=100, 2.4 GHz): S11 −18.868, S22 −23.011, S32 −27.271. Map legend: 'Design: 100 Ω, 2.4 GHz (−23.0 dB)'. Wi-Fi ch 1–13 band shaded on the map.");
}

// 15 ── Sim vs measured ──────────────────────────────────────────────────────────────
{
  const s = slide("Simulation vs. the Built Board",
    "v2 measured on a Keysight PNA-X before the bottom ground tabs were soldered");
  table(s, [
    ["Quantity (2.4 GHz)", "Target", "v1 sim", "v2 sim", "v2 measured"],
    [m("S21 (through)"), "≥ −3.5 dB", m("−3.156"), m("−3.277"), { text: "−0.39 *", mono: true, o: { bold: true, color: C.orange } }],
    [m("S31 (through)"), "≥ −3.5 dB", m("−3.157"), m("−3.278"), "not measured"],
    [m("S32 (isolation)"), "≤ −20 dB", m("−24.40"), m("−27.27"), bad("−9.66")],
    [m("S11 (input match)"), "≤ −15 dB", m("−26.50"), m("−18.87"), "not reported"],
    [m("S22 / S33"), "≤ −15 dB", m("−29.8 / −29.8"), m("−23.0 / −23.0"), "not reported"],
  ], 0.55, 1.55, [2.4, 1.4, 1.55, 1.55, 1.6], { fs: 12, rowH: 0.36 });
  image(s, IMG("vna_s21.jpg"), 0.55, 3.85, 4.15, 2.6, "VNA through path, marker −0.39 dB");
  image(s, IMG("vna_s32.jpg"), 4.85, 3.85, 4.15, 2.6, "VNA isolation, marker −9.66 dB");
  image(s, IMG("splitter_installed.jpg"), 9.2, 1.55, 3.58, 4.9, "v2 splitter installed in the housing");
  takeaway(s, "Simulation met every target. The built board passed with a revised ≥ 9 dB isolation criterion; both outputs only receive.", 6.55, { fs: 13.5, h: 0.45 });
  foot(s, "* −0.39 dB is above the −3 dB a lossless equal split allows: likely calibration or reference-plane setup. Source: Status Update 5, slides 10–11.");
  notes(s,
    "In simulation both versions met every target. On the built version 2 board the network analyzer measured 9.66 dB of isolation instead of the simulated 27, before the bottom ground tabs were soldered. Because both outputs only receive and the link has a large margin against our 50 foot requirement, we accepted at least 9 dB. The through-path value of minus 0.39 dB should be read with care: a lossless two-way split cannot deliver more than minus 3 dB to one port, so that number points to the measurement setup rather than the board.",
    "SU5 rewrote the acceptance criterion from S32 ≤ −20 dB to '≥ 9 dB isolation' (PASS (PCB)) with the link-margin argument (0.5–1 km margin vs 50 ft). The VNA screens label the trace S12; the second trace on each screen (S11) reads −42.2 dB and −5.05 dB but which physical port it represents is not recorded, so it is not on the slide. Recommend a re-measure after the ground-tab rework with a full SOLT calibration and unused ports terminated in 50 Ω.");
}

pres.writeFile({ fileName: OUT }).then((f) => console.log("wrote", f));
