import { fromHex } from "../src/core/decoded.js";
import { frame } from "../src/core/protocol/frames.js";
import { MSG } from "../src/core/protocol/messages.js";

export const A = "ccddeedd363d413f"; // 54 → 61 → 65 → 63
export const B = "ccddeedd32383f37"; // same address, other cycle
export const SHARED_EDGE = "ccddeedd323b413f"; // also 65 → 63

export function survey(seq: number, mode: number, selectedIndex: number, keys: string[], ageMs = 0, evidence = true): Uint8Array {
  const p = new Uint8Array(4 + 16 * keys.length);
  p.set([mode, Number(evidence), selectedIndex, keys.length]);
  const d = new DataView(p.buffer);
  keys.forEach((key, i) => {
    const at = 4 + i * 16;
    p.set(fromHex(key), at);
    d.setUint32(at + 8, ageMs, true);
    d.setUint32(at + 12, 0x10203040 + i, true);
  });
  return frame(MSG.NRF_SURVEY, seq, p);
}

// Raw bytes, channel and next hop from real e2/a0 observations in vectors/nrf.json.
export function packet(seq: number, flags: number, a0 = false, ch = a0 ? 61 : 65): Uint8Array {
  const raw = a0 ? "3e5f9626a53d9f660dae8c801257fffc4762bb9c661e0d5400004328baa52751" :
    "3e5f9626a4ad1a4589aeccc85229ee1f4762a85c662f4c540e8d33fdee6b63da";
  const p = new Uint8Array(38);
  p.set([ch, flags], 4);
  p.set(fromHex(raw), 6);
  return frame(MSG.NRF_PKT, seq, p);
}
