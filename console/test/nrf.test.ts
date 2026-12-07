import { describe, it, expect } from "vitest";
import vectors from "./vectors/nrf.json";
import { xn297 } from "../src/core/nrf/xn297.js";
import { decodeText } from "../src/core/nrf/remote.js";
import { fromHex } from "../src/core/decoded.js";

describe("xn297 + describe golden vectors", () => {
  it("decodes every captured frame exactly like tools/nrf_decode.py", () => {
    let decoded = 0;
    let rejected = 0;
    for (const v of vectors) {
      const raw = fromHex(v.raw);
      const r = xn297(raw, 4);
      if (v.dec === null) {
        expect(r).toBeNull();
        rejected++;
      } else {
        expect(r).toEqual(v.dec);
        decoded++;
      }
      // The high-level text (Decoder.decode) must match too.
      expect(decodeText(raw)).toBe(v.text);
    }
    expect(decoded).toBeGreaterThan(300);
    expect(rejected).toBeGreaterThan(0);
  });

  it("reproduces the describe() string for drone-link frames", () => {
    for (const v of vectors) {
      if (v.describe === null) continue;
      expect(decodeText(fromHex(v.raw))).toBe(v.describe);
    }
  });
});
