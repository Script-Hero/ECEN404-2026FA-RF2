// Serial frame build/parse and a streaming deframer. Mirrors tools/console_proto.py
// and firmware/drone_console/src/proto.h. A frame body is type|seq|payload|crc16,
// COBS-encoded and terminated by 0x00. Bad chunks are counted, never thrown out of
// the deframer, and it resyncs at the next delimiter.
import { crc16 } from "./crc16.js";
import { cobsEncode, cobsDecode } from "./cobs.js";

export const MAX_BODY = 1600;

export interface Frame {
  type: number;
  seq: number;
  payload: Uint8Array;
}

// Full wire bytes including the trailing 0x00 delimiter.
export function frame(type: number, seq: number, payload: Uint8Array): Uint8Array {
  const body = new Uint8Array(3 + payload.length + 2);
  body[0] = type;
  body[1] = seq & 0xff;
  body[2] = (seq >> 8) & 0xff;
  body.set(payload, 3);
  const c = crc16(body.subarray(0, 3 + payload.length));
  body[3 + payload.length] = c & 0xff;
  body[4 + payload.length] = (c >> 8) & 0xff;
  const enc = cobsEncode(body);
  const wire = new Uint8Array(enc.length + 1);
  wire.set(enc, 0);
  wire[enc.length] = 0;
  return wire;
}

export function unframe(chunk: Uint8Array): Frame {
  const body = cobsDecode(chunk);
  if (body.length < 5) throw new Error("body too short");
  const got = body[body.length - 2] | (body[body.length - 1] << 8);
  if (crc16(body.subarray(0, body.length - 2)) !== got) throw new Error("crc mismatch");
  return { type: body[0], seq: body[1] | (body[2] << 8), payload: body.subarray(3, body.length - 2) };
}

export class Deframer {
  private buf: number[] = [];
  private skip = false;
  crcErrors = 0;
  cobsErrors = 0;
  overflows = 0;

  feed(data: Uint8Array): Frame[] {
    const out: Frame[] = [];
    for (const b of data) {
      if (b) {
        if (this.skip) continue;
        if (this.buf.length >= MAX_BODY + 16) {
          this.overflows++;
          this.skip = true;
          this.buf = [];
          continue;
        }
        this.buf.push(b);
        continue;
      }
      const chunk = Uint8Array.from(this.buf);
      this.buf = [];
      if (this.skip) {
        this.skip = false;
        continue;
      }
      if (chunk.length === 0) continue;
      try {
        out.push(unframe(chunk));
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("crc")) this.crcErrors++;
        else if (e instanceof Error && e.message === "body too short") this.crcErrors++;
        else this.cobsErrors++;
      }
    }
    return out;
  }
}
