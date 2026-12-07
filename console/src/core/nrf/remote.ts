// Human-readable views of the WE FONE remote link payloads (KNOWLEDGE §4), ported
// from tools/nrf_decode.py: describe(), checksum(), the E2 flag table and Decoder.
// describe()/decode() return the exact strings the Python reference produces (checked
// by test/nrf.test.ts); decodeFields() adds the byte-range map for the hex inspector.
import { xn297 } from "./xn297.js";
import { fromHex, hex, type Decoded, type Field } from "../decoded.js";

export function checksum(pl: Uint8Array): number {
  let s = pl[1];
  for (let i = 4; i < 13; i++) s += pl[i];
  return s & 0xff;
}

export function checksumHi(pl: Uint8Array): number {
  let s = pl[1];
  for (let i = 4; i < 13; i++) s += pl[i];
  return 4 * (s >> 8);
}

const E2_FLAGS: [number, number, string][] = [
  [8, 0x40, "HEADLESS"], [9, 0x40, "PHOTO"], [9, 0x80, "RECORD"], [10, 0x80, "CALIBRATE"],
  [11, 0x01, "FLIP_ARMED"], [11, 0x80, "HS_ROTATE"], [12, 0x0c, "TAKEOFF/LAND"], [12, 0x10, "ESTOP"],
  [12, 0x20, "TILT_UP"], [12, 0x40, "TILT_DOWN"], [12, 0x80, "CIRCLE"],
];

const STATE: Record<number, string> = { 0x00: "starting", 0x04: "landed", 0x05: "spin-up", 0x06: "flying" };

const d3 = (v: number) => String(v).padStart(3, " ");
const h2 = (v: number) => v.toString(16).padStart(2, "0");
const hrange = (pl: Uint8Array, a: number, b: number) => hex(pl.subarray(a, b));

export function activeFlags(pl: Uint8Array): string[] {
  return E2_FLAGS.filter(([i, bits]) => pl[i] & bits).map(([, , name]) => name);
}

// A remote stick packet: the type byte differs per remote (e2 on remote #1, 0d on
// remote #2, 2026-11-23), so only bind (00) and drone (a0) are excluded.
export const isRemote = (pl: Uint8Array) => pl.length === 16 && pl[0] !== 0x00 && pl[0] !== 0xa0;

// Exact port of nrf_decode.describe().
export function describe(pl: Uint8Array, includeLegacyId = true): string {
  if (pl.length === 0) return "ack (empty)";
  if (pl.length !== 16) return `?? len=${pl.length} ${hex(pl)}`;
  let ok = checksum(pl) === pl[13] ? "ok" : `BAD(${h2(checksum(pl))})`;
  if (isRemote(pl)) {
    if (checksumHi(pl) !== pl[3]) ok = `BAD(b3 ${h2(checksumHi(pl))})`;
    const flags = activeFlags(pl);
    const id = includeLegacyId ? ` id=${h2(pl[2])}${h2(pl[3])}${h2(pl[14])}${h2(pl[15])}` : "";
    return (
      `remote ${pl[0] === 0xe2 ? "" : `type=${h2(pl[0])} `}next_ch=${pl[1]} thr=${d3(pl[4])} yaw=${d3(pl[5])} pitch=${d3(pl[6])} roll=${d3(pl[7])} ` +
      `speed=${(pl[12] & 3) + 1} ${flags.length ? flags.join(",") : "-"} b8-12=${hrange(pl, 8, 13)}${id} csum=${ok}`
    );
  }
  if (pl[0] === 0xa0) {
    const state = STATE[pl[6]] ?? `?${h2(pl[6])}`;
    return `drone  state=${state} events=${h2(pl[11])} b1=${h2(pl[1])} b2-12=${hrange(pl, 2, 13)} csum=${ok}`;
  }
  if (pl[0] === 0x00) {
    const hop = "[" + Array.from(pl.subarray(4, 8)).join(", ") + "]";
    return `bind   ch=${pl[1]} hop=${hop} b12=${h2(pl[12])} csum=${ok}`;
  }
  return `?? ${hex(pl)} csum=${ok}`;
}

// Exact port of nrf_decode.Decoder.decode() with aw=4.
export function decodeText(raw: Uint8Array): string | null {
  const r = xn297(raw, 4);
  if (!r) return null;
  if (r.mode === "enh" && r.scr && r.addr === "ccddeedd") return describe(fromHex(r.payload));
  const extra = ` pid=${r.pid} ack=${r.ack}`;
  return `${r.mode} scr=${r.scr ? 1 : 0} len=${r.len} addr=${r.addr}${extra}  ${r.payload}`;
}

// Field map over a 16-byte remote/drone/bind payload, for the hex inspector.
export function decodeFields(pl: Uint8Array): Decoded {
  if (pl.length === 0) return { kind: "ack", summary: "empty ack", fields: [] };
  if (pl.length !== 16) return { kind: "unknown", summary: describe(pl), fields: [], ok: false };
  const ok = checksum(pl) === pl[13];
  if (isRemote(pl)) {
    const fields: Field[] = [
      { off: 0, len: 1, name: "type", value: `${h2(pl[0])} (remote)` },
      { off: 1, len: 1, name: "next hop", value: String(pl[1]), unit: "ch" },
      { off: 3, len: 1, name: "checksum hi", value: h2(pl[3]) },
      { off: 4, len: 1, name: "throttle", value: String(pl[4]) },
      { off: 5, len: 1, name: "yaw", value: String(pl[5]) },
      { off: 6, len: 1, name: "pitch", value: String(pl[6]) },
      { off: 7, len: 1, name: "roll", value: String(pl[7]) },
      { off: 8, len: 5, name: "buttons", value: activeFlags(pl).join(",") || "-" },
      { off: 12, len: 1, name: "speed", value: String((pl[12] & 3) + 1) },
      { off: 13, len: 1, name: "checksum", value: h2(pl[13]) },
    ];
    // The Python reference's "id" includes checksum bits; it isn't a controller ID.
    return { kind: "remote", summary: describe(pl, false), fields, ok: ok && checksumHi(pl) === pl[3] };
  }
  if (pl[0] === 0xa0) {
    const fields: Field[] = [
      { off: 0, len: 1, name: "type", value: "a0 (drone)" },
      { off: 6, len: 1, name: "flight state", value: STATE[pl[6]] ?? h2(pl[6]) },
      { off: 11, len: 1, name: "event", value: h2(pl[11]) },
      { off: 13, len: 1, name: "checksum", value: h2(pl[13]) },
    ];
    return { kind: "a0 drone", summary: describe(pl), fields, ok };
  }
  if (pl[0] === 0x00) {
    return {
      kind: "bind",
      summary: describe(pl),
      fields: [
        { off: 0, len: 1, name: "type", value: "00 (bind)" },
        { off: 1, len: 1, name: "channel", value: String(pl[1]), unit: "ch" },
        { off: 4, len: 4, name: "hop list", value: Array.from(pl.subarray(4, 8)).join(", ") },
      ],
      ok,
    };
  }
  return { kind: "unknown", summary: describe(pl), fields: [], ok };
}
