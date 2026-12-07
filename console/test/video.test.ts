import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import jpegVectors from "./vectors/jpeg.json";
import { countMcus, JpegError } from "../src/core/video/mcu.js";
import { assemble } from "../src/core/video/assembler.js";

const dir = fileURLToPath(new URL("./fixtures/", import.meta.url));
const cache = new Map<string, Uint8Array>();
function fixture(name: string): Uint8Array {
  if (!cache.has(name)) cache.set(name, new Uint8Array(readFileSync(dir + name)));
  return cache.get(name)!;
}

describe("countMcus golden vectors", () => {
  it("counts intact MCUs in truncated frames exactly like jpegpatch.py", () => {
    for (const v of jpegVectors) {
      const data = fixture(v.file).subarray(0, v.cut);
      if (v.n === -1) {
        expect(() => countMcus(data), `${v.file}@${v.cut}`).toThrow(JpegError);
      } else {
        const r = countMcus(data);
        expect([r.n, r.mx, r.my, r.w, r.h, r.mcuW, r.mcuH], `${v.file}@${v.cut}`).toEqual([
          v.n, v.mx, v.my, v.w, v.h, v.mcuW, v.mcuH,
        ]);
      }
    }
  });

  it("a full frame is 74x41 MCUs", () => {
    const full = jpegVectors.find((v) => v.file === "snap_a.jpg" && v.n === 3034)!;
    expect([full.mx, full.my]).toEqual([74, 41]);
  });
});

describe("assemble", () => {
  it("reassembles a complete frame and cuts to the last EOI", () => {
    const info = new Uint8Array(44); // 44-byte info block (dropped)
    const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0x11, 0x22, 0xff, 0xd9, 0x99, 0x99);
    const parts = [new Uint8Array([...info, ...jpeg.subarray(0, 4)]), jpeg.subarray(4)];
    const f = assemble(3, "aa", parts, 2, false, 7)!;
    expect(Array.from(f.jpeg)).toEqual([0xff, 0xd8, 0xff, 0x11, 0x22, 0xff, 0xd9]);
    expect(f.partial).toBe(false);
  });

  it("keeps a partial frame from SOI on, without needing an EOI", () => {
    const info = new Uint8Array(44);
    const parts = [new Uint8Array([...info, 0xff, 0xd8, 0xff, 0x11]), Uint8Array.of(0x22, 0x33)];
    const f = assemble(4, "bb", parts, 2, true, 8)!;
    expect(Array.from(f.jpeg)).toEqual([0xff, 0xd8, 0xff, 0x11, 0x22, 0x33]);
    expect(f.partial).toBe(true);
  });

  it("cuts a frame with a lost part at the gap and marks it partial", () => {
    // Part 1 lost on the serial link: keep part 0, drop everything from the gap on
    // (the drone's JPEGs have no restart markers, so nothing after a gap decodes).
    const parts = [
      new Uint8Array([...new Uint8Array(44), 0xff, 0xd8, 0xff, 0x11]),
      undefined,
      Uint8Array.of(0x33, 0xff, 0xd9),
    ];
    const f = assemble(5, "cc", parts, 3, false, 9)!;
    expect(Array.from(f.jpeg)).toEqual([0xff, 0xd8, 0xff, 0x11]);
    expect(f.partial).toBe(true);
  });

  it("returns null when part 0 is missing", () => {
    const parts = [undefined, Uint8Array.of(0xff, 0xd8, 0xff)];
    expect(assemble(6, "dd", parts, 2, true, 9)).toBeNull();
  });
});
