// XN297 enhanced/scrambled decoder, TypeScript port of the enhanced branch of
// tools/nrf_decode.py:xn297() (aw=4). The console re-decodes every raw NRF_PKT the
// firmware forwards, independently of the on-chip decode. test/nrf.test.ts checks it
// against tools/nrf_decode.py over real captures.
import { hex } from "../decoded.js";

const SCRAMBLE = [
  0xe3, 0xb1, 0x4b, 0xea, 0x85, 0xbc, 0xe5, 0x66, 0x0d, 0xae, 0x8c, 0x88, 0x12, 0x69, 0xee, 0x1f,
  0xc7, 0x62, 0x97, 0xd5, 0x0b, 0x79, 0xca, 0xcc, 0x1b, 0x5d, 0x19, 0x10, 0x24, 0xd3, 0xdc, 0x3f,
  0x8e, 0xc5, 0x2f, 0xaa, 0x16, 0xf3, 0x95,
];
const XOR_SCR_ENH = [
  0x0000, 0x7ebf, 0x3ece, 0x07a4, 0xca52, 0x343b, 0x53f8, 0x8cd0, 0x9eac, 0xd0c0, 0x150d, 0x5186,
  0xd251, 0xa46f, 0x8435, 0xfa2e, 0x7ebd, 0x3c7d, 0x94e0, 0x3d5f, 0xa685, 0x4e47, 0xf045, 0xb483,
  0x7a1f, 0xdea2, 0x9642, 0xbf4b, 0x032f, 0x01d2, 0xdc86, 0x92a5, 0x183a, 0xb760, 0xa953,
];
const XOR_UNSCR_ENH = [
  0x0000, 0x8be6, 0xd8ec, 0xb87a, 0x42dc, 0xaa89, 0x83af, 0x10e4, 0xe83e, 0x5c29, 0xac76, 0x1c69,
  0xa4b2, 0x5961, 0xb4d3, 0x2a50, 0xcb27, 0x5128, 0x7cdb, 0x7a14, 0xd5d2, 0x57d7, 0xe31d, 0xce42,
  0x648d, 0xbf2d, 0x653b, 0x190c, 0x9117, 0x9a97, 0xabfc, 0xe68e, 0x0de7, 0x28a2, 0x1965,
];

export interface Xn297Frame {
  mode: "enh";
  scr: boolean;
  len: number;
  addr: string;
  pid: number;
  ack: number;
  payload: string;
}

function crcUpdate(crc: number, byte: number, bits: number): number {
  crc = (crc ^ (byte << 8)) & 0xffff;
  for (let i = 0; i < bits; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  return crc;
}

function bitrev(b: number): number {
  b = ((b & 0xf0) >> 4) | ((b & 0x0f) << 4);
  b = ((b & 0xcc) >> 2) | ((b & 0x33) << 2);
  b = ((b & 0xaa) >> 1) | ((b & 0x55) << 1);
  return b & 0xff;
}

// Decode one raw capture. Returns the enhanced-frame dict (matching nrf_decode.xn297)
// or null. aw fixed at 4, as tools/nrf_decode.py's Decoder(4) uses.
export function xn297(raw: Uint8Array, aw = 4): Xn297Frame | null {
  let crc = 0xb5d2;
  for (let i = 0; i < raw.length - 3; i++) {
    crc = crcUpdate(crc, raw[i], 8);
    const c2 = crcUpdate(crc, raw[i + 1] & 0xc0, 2);
    const got = ((raw[i + 1] << 10) | (raw[i + 2] << 2) | (raw[i + 3] >> 6)) & 0xffff;
    if (i < 3 || i - 3 >= XOR_UNSCR_ENH.length) continue;
    for (const [scr, table] of [
      [true, XOR_SCR_ENH],
      [false, XOR_UNSCR_ENH],
    ] as const) {
      if ((c2 ^ table[i - 3]) !== got) continue;
      const n = i;
      const unlen = Math.min(raw.length, n + 2);
      const un = new Uint8Array(unlen);
      for (let k = 0; k < unlen; k++) un[k] = raw[k] ^ (scr ? SCRAMBLE[k] : 0);
      let a = aw;
      for (const l of [aw, 3, 4, 5]) {
        if (l + 1 < unlen && un[l] >> 1 === n - l) {
          a = l;
          break;
        }
      }
      if (a > n) continue; // Early CRC collision: too short to contain this address.
      const pid = ((un[a] & 1) << 1) | (un[a + 1] >> 7);
      const ack = (un[a + 1] >> 6) & 1;
      const addr = new Uint8Array(a);
      for (let k = 0; k < a; k++) addr[k] = un[a - 1 - k];
      const pl = new Uint8Array(n - a);
      for (let k = a; k < n; k++) pl[k - a] = bitrev(((un[k + 1] << 2) | (un[k + 2] >> 6)) & 0xff);
      return { mode: "enh", scr, len: n, addr: hex(addr), pid, ack, payload: hex(pl) };
    }
  }
  return null;
}
