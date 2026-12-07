import { afterEach, describe, expect, it, vi } from "vitest";
import { frame, unframe } from "../src/core/protocol/frames.js";
import { controllerKey, MSG, parseMessage } from "../src/core/protocol/messages.js";
import { decodeFields } from "../src/core/nrf/remote.js";
import { Session } from "../src/core/session/session.js";
import { A, B, SHARED_EDGE, packet, survey } from "./controllerWire.js";

const managed = 0x09;
const attributed = 0x0d;
afterEach(() => vi.useRealTimers());

describe("controller survey wire format", () => {
  it("decodes the key in display order and both unsigned little-endian counters", () => {
    const f = unframe(survey(1, 1, 1, [A, B], 0xf0010203).subarray(0, -1));
    const m = parseMessage(f.type, f.payload);
    expect(f.type).toBe(0x21);
    expect(m).toMatchObject({ t: "nrfSurvey", mode: 1, recentEvidence: true, selectedIndex: 1 });
    if (m.t !== "nrfSurvey") throw Error("missing snapshot");
    expect(m.rows[0]).toEqual({ address: "ccddeedd", hops: [54, 61, 65, 63], ageMs: 0xf0010203, samples: 0x10203040 });
    expect(m.rows.map(controllerKey)).toEqual([A, B]);
  });

  it("ignores malformed reports without partially replacing the previous one", () => {
    const s = new Session();
    s.feed(survey(0, 1, 0, [A]));
    const before = s.survey;
    const good = unframe(survey(0, 1, 0, [A]).subarray(0, -1)).payload;
    const withByte = (i: number, v: number) => { const p = good.slice(); p[i] = v; return p; };
    const invalid = [good.subarray(0, 3), good.subarray(0, -1), new Uint8Array([...good, 0]), withByte(0, 3),
      withByte(1, 2), withByte(2, 1), withByte(0, 0), withByte(0, 2), withByte(3, 9),
      withByte(9, 54), withByte(9, 126), withByte(9, 53), unframe(survey(0, 0, 255, [A, A]).subarray(0, -1)).payload];
    invalid.forEach((p, i) => {
      expect(parseMessage(MSG.NRF_SURVEY, p).t).toBe("unknown");
      s.feed(frame(MSG.NRF_SURVEY, 1 + i, p));
      expect(s.survey).toBe(before);
    });
    expect(parseMessage(MSG.NRF_PKT, new Uint8Array(37)).t).toBe("unknown");
    expect(parseMessage(MSG.CMD_ACK, new Uint8Array(1)).t).toBe("unknown");
    expect(decodeFields(Uint8Array.of(0xe2)).ok).toBe(false);
  });
});

describe("selected nRF readings", () => {
  it("adopts a mid-stream lock, follows keys across table reorder, and replaces missing rows", () => {
    const s = new Session();
    s.feed(packet(0, attributed)); // capture started before its first report
    expect(s.surveyCapable).toBe(true);
    expect(s.drone.sticks).toBeNull();
    s.feed(survey(1, 1, 0, [A, B]));
    s.feed(packet(2, managed));
    expect(s.drone.sticks).toBeNull();
    s.feed(packet(3, attributed));
    s.feed(packet(4, attributed, true));
    expect(s.drone.sticks?.throttle).toBe(128);
    expect(s.drone.flightState).toBe("landed");
    s.feed(survey(5, 1, 1, [B, A]));
    expect(s.drone.sticks?.throttle).toBe(128);
    s.feed(survey(6, 1, 0, [B]));
    s.feed(packet(7, attributed)); // even flagged, A's 65→63 isn't B's edge
    s.feed(packet(8, managed, true));
    expect(s.nrf.length).toBe(6);
    expect(s.survey?.rows.map(controllerKey)).toEqual([B]);
    expect(s.drone).toMatchObject({ sticks: null, speed: null, buttons: [], flightState: null });
    s.feed(survey(9, 0, 255, []));
    expect(s.survey?.rows).toEqual([]);
  });

  it("doesn't attribute a shared e2 edge, an ambiguous a0, or a different address", () => {
    const s = new Session();
    s.feed(survey(1, 1, 0, [A, SHARED_EDGE]));
    s.feed(packet(2, attributed));
    s.feed(packet(3, attributed, true, 65));
    s.feed(survey(4, 1, 0, ["ffffffff" + A.slice(8)]));
    s.feed(packet(5, attributed));
    expect(s.nrf.toArray().every((r) => r.decoded.ok)).toBe(true);
    expect(s.drone.sticks).toBeNull();
    expect(s.drone.flightState).toBeNull();
  });

  it("fails closed across missing snapshots and RF loss; a fresh report can resume the same lock", () => {
    vi.useFakeTimers(); vi.setSystemTime(1_000_000);
    const s = new Session();
    s.feed(survey(65535, 1, 0, [A]));
    s.feed(packet(0, attributed)); // normal sequence wrap
    expect(s.drone.sticks).not.toBeNull();
    s.feed(packet(2, attributed)); // frame 1 could have been a selection change
    expect(s.drone.sticks).toBeNull();
    s.feed(survey(3, 1, 0, [A], 1000));
    s.feed(packet(4, attributed));
    expect(s.drone.sticks).toBeNull();
    expect(s.selectedController && controllerKey(s.selectedController)).toBe(A);
    s.feed(survey(5, 1, 0, [A]));
    s.feed(packet(6, attributed));
    expect(s.drone.sticks).not.toBeNull();
    vi.advanceTimersByTime(1001);
    s.expireControllerState();
    expect(s.surveyCurrent).toBe(false);
    expect(s.drone.sticks).toBeNull();
  });

  it("keeps Wi-Fi selection and state independent of nRF switch, loss and unlock", () => {
    const s = new Session();
    const source = (seq: number, id: number) => {
      const p = new Uint8Array(21);
      p[5] = id; p[6] = 2; p[7] = 0x10;
      return frame(MSG.SOURCE, seq, p);
    };
    s.feed(source(1, 1));
    s.feed(survey(2, 1, 0, [A]));
    s.feed(packet(3, attributed));
    s.feed(source(4, 2));
    expect(s.drone.sticks).not.toBeNull();
    const p = new Uint8Array(50); new DataView(p.buffer).setUint16(38, 8081, true);
    p.set([0x66, 39, 0, 0, 0, 0, 0, 0, 0, 39], 40);
    s.feed(frame(MSG.WIFI_PKT, 5, p));
    s.feed(survey(6, 1, 0, [A], 1100));
    expect(s.drone.sticks).toBeNull();
    s.feed(survey(7, 1, 0, [B]));
    s.feed(survey(8, 0, 255, [A, B]));
    expect(s.selectedMac).toBe("00:00:00:00:00:02");
    expect(s.drone.battery).toBe(3.9);
    expect(s.wifi.length).toBe(1);
  });

  it("resets capability, lock and readings before replaying an older session", () => {
    const s = new Session();
    const hello = Uint8Array.of(2, 5, 0, 1, 2, 3, 4, 5, 0);
    s.feed(frame(MSG.HELLO_REPLY, 0, hello));
    s.feed(packet(1, 0)); // can't act as a legacy frame after a capable HELLO
    expect(s.drone.sticks).toBeNull();
    s.feed(survey(2, 2, 255, [B]));
    s.feed(packet(3, 0));
    expect(s.drone.sticks).toBeNull();
    s.reset();
    expect(s.hello).toBeNull(); expect(s.survey).toBeNull(); expect(s.surveyCapable).toBe(false);
    s.feed(packet(1, 0));
    expect(s.drone.sticks).not.toBeNull(); // legacy behavior still works
  });
});
