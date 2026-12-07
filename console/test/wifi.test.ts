import { describe, it, expect } from "vitest";
import vectors from "./vectors/wifi.json";
import { classify } from "../src/core/wifi/classify.js";
import { fromHex } from "../src/core/decoded.js";

describe("wifi classify golden vectors", () => {
  it("labels each overheard packet and extracts the same fields as the reference", () => {
    for (const v of vectors) {
      const c = classify(fromHex(v.hex), v.sport, v.dport);
      expect(c.kind, v.hex).toBe(v.kind);
      expect(c.values).toEqual(v.values);
    }
  });
});
