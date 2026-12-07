import { describe, it, expect } from "vitest";
import framing from "./vectors/framing.json";
import messages from "./vectors/messages.json";
import { crc16 } from "../src/core/protocol/crc16.js";
import { cobsEncode, cobsDecode } from "../src/core/protocol/cobs.js";
import { frame, unframe, Deframer } from "../src/core/protocol/frames.js";
import { parseMessage, encodeSelect, MSG } from "../src/core/protocol/messages.js";
import { fromHex, hex } from "../src/core/decoded.js";

describe("crc16", () => {
  it("has the CCITT-FALSE check value", () => {
    expect(crc16(new TextEncoder().encode("123456789"))).toBe(0x29b1);
  });
});

describe("cobs", () => {
  it("round-trips and never emits a zero", () => {
    for (const data of [new Uint8Array(0), Uint8Array.of(0, 0), fromHex("11220033"), new Uint8Array(1000).fill(5)]) {
      const enc = cobsEncode(data);
      expect(enc.includes(0)).toBe(false);
      expect(hex(cobsDecode(enc))).toBe(hex(data));
    }
  });
  it("rejects an overrunning block", () => {
    expect(() => cobsDecode(Uint8Array.of(5, 0x11))).toThrow();
  });
});

describe("framing golden vectors", () => {
  it("builds each frame exactly like the firmware and Python codec", () => {
    for (const v of framing) {
      const wire = frame(v.type, v.seq, fromHex(v.payloadHex));
      expect(hex(wire)).toBe(v.wireHex);
    }
  });
  it("parses each frame back to (type, seq, payload)", () => {
    for (const v of framing) {
      const wire = fromHex(v.wireHex);
      const f = unframe(wire.subarray(0, wire.length - 1)); // drop delimiter
      expect(f.type).toBe(v.type);
      expect(f.seq).toBe(v.seq);
      expect(hex(f.payload)).toBe(v.payloadHex);
    }
  });
});

describe("deframer", () => {
  it("resyncs after garbage and splits back-to-back frames", () => {
    const junk = new TextEncoder().encode("ets Jun 8 2016 rst:0x1\r\n");
    const a = frame(framing[0].type, framing[0].seq, fromHex(framing[0].payloadHex));
    const b = frame(0x02, 9, fromHex("0068")); // LOG
    const stream = new Uint8Array([...junk, 0, ...a, ...b]);
    const d = new Deframer();
    const out: ReturnType<Deframer["feed"]> = [];
    for (let i = 0; i < stream.length; i += 7) out.push(...d.feed(stream.subarray(i, i + 7)));
    expect(out.map((f) => f.seq)).toEqual([framing[0].seq, 9]);
    expect(d.crcErrors + d.cobsErrors).toBe(1);
  });

  it("recovers after an over-long chunk", () => {
    const big = new Uint8Array(1600 + 200).fill(7);
    const good = frame(0x02, 42, fromHex("006f6b"));
    const d = new Deframer();
    const out = d.feed(new Uint8Array([...big, 0, ...good]));
    expect(out.map((f) => f.seq)).toEqual([42]);
    expect(d.overflows).toBe(1);
  });
});

describe("message golden vectors", () => {
  it("decodes every message shape identically to the Python reference", () => {
    for (const v of messages) {
      const parsed = parseMessage(v.type, fromHex(v.payloadHex));
      expect(parsed).toEqual(v.parsed);
    }
  });
});

describe("SELECT_SOURCE", () => {
  it("encodes mac + channel", () => {
    expect(MSG.SELECT_SOURCE).toBe(0x8c);
    expect(hex(encodeSelect("78:53:d9:7a:d1:29", 2))).toBe("7853d97ad12902");
  });
});
