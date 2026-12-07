import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Ring } from "../src/core/session/ring.js";
import { Session } from "../src/core/session/session.js";
import { frame } from "../src/core/protocol/frames.js";
import * as cp from "../src/core/protocol/messages.js";
import { fromHex } from "../src/core/decoded.js";

describe("Ring", () => {
  it("keeps the newest cap items in order", () => {
    const r = new Ring<number>(3);
    for (let i = 0; i < 5; i++) r.push(i);
    expect(r.toArray()).toEqual([2, 3, 4]);
  });
});

describe("Session", () => {
  it("routes a Wi-Fi status packet into the drone state and packet ring", () => {
    const s = new Session();
    // WIFI_PKT: status 66 27 ... (battery 0x27=39, isFly 0) from drone port 8081.
    const status = fromHex("66270000000000000027");
    const wifiPayload = new Uint8Array(40 + status.length);
    const dv = new DataView(wifiPayload.buffer);
    dv.setUint16(36, 50000, true); // sport
    dv.setUint16(38, 8081, true); // dport
    wifiPayload.set(status, 40);
    s.feed(frame(cp.MSG.WIFI_PKT, 0, wifiPayload));
    expect(s.wifi.length).toBe(1);
    expect(s.drone.isFly).toBe(0);
    expect(s.drone.battery).toBeCloseTo(3.9);
    expect(s.wifi.toArray()[0].decoded.kind).toBe("status");
  });

  function wifiPkt(sport: number, dport: number, udp: Uint8Array): Uint8Array {
    const w = new Uint8Array(40 + udp.length);
    const dv = new DataView(w.buffer);
    dv.setUint16(36, sport, true);
    dv.setUint16(38, dport, true);
    w.set(udp, 40);
    return frame(cp.MSG.WIFI_PKT, 0, w);
  }

  it("marks status (drone ephemeral port -> client 8081) as drone->client", () => {
    // As overheard 2026-10-01: 172.16.10.1:53166 -> 172.16.10.2:8081.
    const s = new Session();
    s.feed(wifiPkt(53166, 8081, fromHex("66260400000000000022")));
    const row = s.wifi.toArray()[0];
    expect(row.dir).toBe("in");
    expect(row.decoded.summary.startsWith("drone→client")).toBe(true);
  });

  it("marks commands to drone:8080 as client->drone even from a client socket on 8081", () => {
    const s = new Session();
    s.feed(wifiPkt(8081, 8080, fromHex("09ac100a02")));
    const row = s.wifi.toArray()[0];
    expect(row.dir).toBe("out");
    expect(row.decoded.summary.startsWith("client→drone")).toBe(true);
  });

  it("drops overheard Wi-Fi that isn't drone protocol (DNS, mDNS, QUIC)", () => {
    const s = new Session();
    s.feed(wifiPkt(59802, 53, fromHex("cea101000001000000000000")));
    s.feed(wifiPkt(5353, 5353, fromHex("000084000000000800000004")));
    s.feed(wifiPkt(51259, 443, fromHex("4012345678")));
    expect(s.wifi.length).toBe(0);
  });

  it("ignores bad-checksum nRF payloads for the drone state", () => {
    const s = new Session();
    const nrf = (rawHex: string) => {
      const p = new Uint8Array(38);
      p[4] = 54;
      p.set(fromHex(rawHex), 6);
      return frame(cp.MSG.NRF_PKT, 0, p);
    };
    // Good a0 (landed), then a dropout a0 that passes the XN297 CRC but has b6 = 00
    // and a bad payload checksum (captured 2026-10-01).
    s.feed(nrf("3e5f9626a5bd9f660dae8c801257fffc4762bb9c66167c540000564b9994945a"));
    expect(s.drone.flightState).toBe("landed");
    s.feed(nrf("3e5f9626a53d9f660dae8c881269ee1fc762bb9c662091140000a55dd0a6976b"));
    expect(s.nrf.length).toBe(2); // still listed in the packet table, marked bad
    expect(s.nrf.toArray()[1].decoded.ok).toBe(false);
    expect(s.drone.flightState).toBe("landed");
  });

  it("decodes an nRF remote frame into sticks and buttons", () => {
    const s = new Session();
    // A real captured remote (e2) frame; TAKEOFF/LAND pressed, speed 3.
    const raw = fromHex("3e5f9626a5ad1a4589aeccc85229ee1f4742979c663b38940fae9bacfcfe772f");
    const nrf = new Uint8Array(38);
    nrf[4] = 65; // ch
    nrf.set(raw, 6);
    s.feed(frame(cp.MSG.NRF_PKT, 0, nrf));
    expect(s.nrf.length).toBe(1);
    expect(s.drone.sticks).not.toBeNull();
    expect(s.nrf.toArray()[0].decoded.kind).toBe("remote");
  });

  it("counts CRC errors from a corrupt frame without throwing", () => {
    const s = new Session();
    const good = frame(cp.MSG.LOG, 0, fromHex("0068"));
    good[2] ^= 0xff;
    s.feed(good);
    expect(s.health().crcErrors + s.health().cobsErrors).toBe(1);
  });
});

describe("Session source selection (scan + lock)", () => {
  const A = "78:53:d9:7a:d1:29";
  const B = "02:00:00:00:00:99";
  const macBytes = (m: string) => m.split(":").map((h) => parseInt(h, 16));

  function scan(mac: string, ch: number, ssid = "", idleMs = 0): Uint8Array {
    const s = new TextEncoder().encode(ssid);
    const p = new Uint8Array(14 + s.length);
    p.set(macBytes(mac), 0);
    p[6] = ch;
    p[7] = 256 - 50; // rssi -50
    p[8] = idleMs & 0xff;
    p[9] = idleMs >> 8;
    p[13] = s.length;
    p.set(s, 14);
    return frame(cp.MSG.SCAN, 0, p);
  }
  function source(mac: string, ch: number, flags: number, idleMs = 0): Uint8Array {
    const p = new Uint8Array(21);
    p.set(macBytes(mac), 0);
    p[6] = ch;
    p[7] = flags;
    p[8] = idleMs & 0xff;
    p[9] = idleMs >> 8;
    return frame(cp.MSG.SOURCE, 0, p);
  }
  function status(): Uint8Array {
    const udp = fromHex("66270000000000000027");
    const w = new Uint8Array(40 + udp.length);
    const dv = new DataView(w.buffer);
    dv.setUint16(36, 50000, true);
    dv.setUint16(38, 8081, true);
    w.set(udp, 40);
    return frame(cp.MSG.WIFI_PKT, 0, w);
  }
  // One complete video frame (info block + tiny JPEG) from src.
  function videoFrame(frameId: number, src: string): Uint8Array[] {
    const data = new Uint8Array([...new Uint8Array(44), 0xff, 0xd8, 0xff, 0x11, 0xff, 0xd9]);
    const part = new Uint8Array(3 + data.length);
    part[0] = frameId & 0xff;
    part.set(data, 3);
    const end = new Uint8Array(20);
    end[0] = frameId & 0xff;
    end.set(macBytes(src), 2);
    end[9] = 1; // cnt
    end[10] = 1; // got
    return [frame(cp.MSG.VIDEO_PART, 0, part), frame(cp.MSG.VIDEO_END, 0, end)];
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it("merges SCAN and SOURCE rows by mac", () => {
    const s = new Session();
    s.feed(scan(A, 2, "WE FONE FPV-7ad129"));
    s.feed(scan(B, 11));
    s.feed(source(A, 2, 0x12));
    const rows = s.rows();
    expect(rows.map((r) => r.mac)).toEqual([A, B]);
    expect(rows[0]).toMatchObject({ selected: true, status: "live", ch: 2, ssid: "WE FONE FPV-7ad129" });
    expect(rows[1]).toMatchObject({ selected: false, status: "live", ch: 11 });
  });

  it("learns the selection from SOURCE bit4", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    expect(s.selectedMac).toBe(A);
    expect(s.rows()[0].selected).toBe(true);
  });

  it("marks a non-selected row lost after 3 s and drops it after 120 s", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    s.feed(scan(B, 11));
    vi.advanceTimersByTime(3001);
    s.feed(source(A, 2, 0x10)); // the selected one is still live
    const b = s.rows().find((r) => r.mac === B)!;
    expect(b.status).toBe("lost");
    expect(b.lostForMs).toBeGreaterThanOrEqual(0);
    vi.advanceTimersByTime(120_000);
    expect(s.rows().find((r) => r.mac === B)).toBeUndefined();
  });

  it("selected row is lost from bit5 and never removed", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x30));
    vi.advanceTimersByTime(200_000);
    const a = s.rows().find((r) => r.mac === A)!;
    expect(a).toMatchObject({ selected: true, status: "lost" });
    expect(a.lostForMs).toBe(200_000);
  });

  it("clears Wi-Fi state when the selection changes but keeps nRF state", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    s.feed(status());
    for (const f of videoFrame(1, A)) s.feed(f);
    s.drone.sticks = { throttle: 1, yaw: 2, pitch: 3, roll: 4 };
    expect(s.drone.battery).toBeCloseTo(3.9);
    expect(s.video).not.toBeNull();
    s.feed(source(B, 11, 0x10));
    expect(s.selectedMac).toBe(B);
    expect(s.drone.battery).toBeNull();
    expect(s.drone.isFly).toBeNull();
    expect(s.wifi.length).toBe(0);
    expect(s.video).toBeNull();
    expect(s.drone.sticks).toEqual({ throttle: 1, yaw: 2, pitch: 3, roll: 4 });
  });

  it("drops video ends from a non-selected src", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    for (const f of videoFrame(1, B)) s.feed(f);
    expect(s.video).toBeNull();
    for (const f of videoFrame(2, A)) s.feed(f);
    expect(s.video?.frameId).toBe(2);
  });

  it("switchingTo clears on first frame from that mac", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    s.expectSwitch(B);
    expect(s.switchingTo).toBe(B);
    s.feed(source(B, 11, 0x10));
    expect(s.switchingTo).toBe(B);
    for (const f of videoFrame(3, B)) s.feed(f);
    expect(s.switchingTo).toBeNull();
  });

  // Review finding 4: the clicked drone's frames arrive before U2's next SOURCE.
  it("shows the clicked drone's first frame before its SOURCE arrives, and keeps it", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    s.expectSwitch(B);
    for (const f of videoFrame(4, B)) s.feed(f);
    expect(s.video?.frameId).toBe(4);
    expect(s.switchingTo).toBeNull();
    s.feed(source(B, 11, 0x10));
    expect(s.video?.frameId).toBe(4);
  });

  it("stops showing switching when the clicked drone is reported lost", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    s.expectSwitch(B);
    s.feed(source(B, 11, 0x30, 6000));
    expect(s.switchingTo).toBeNull();
  });

  it("gives up on switching after 5 s", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x10));
    s.expectSwitch(B);
    vi.advanceTimersByTime(5001);
    expect(s.switchingTo).toBeNull();
  });

  // Review finding 5: "lost · N s" counts from when the drone was last heard (idleMs).
  it("uses idleMs for last heard", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x30, 12000));
    s.feed(scan(B, 11, "", 7000));
    const rows = s.rows();
    expect(rows[0]).toMatchObject({ mac: A, status: "lost", lostForMs: 12000 });
    expect(rows[1]).toMatchObject({ mac: B, status: "lost", lostForMs: 7000 });
  });

  it("keeps counting past the 65535 ms idleMs cap", () => {
    const s = new Session();
    s.feed(source(A, 2, 0x30, 60000));
    vi.advanceTimersByTime(10_000);
    s.feed(source(A, 2, 0x30, 65535));
    expect(s.rows()[0].lostForMs).toBe(70000);
  });

  it("reads scanner presence from hello caps bit1", () => {
    const s = new Session();
    const hello = new Uint8Array(9);
    hello[0] = 2;
    hello[1] = 0x03;
    s.feed(frame(cp.MSG.HELLO_REPLY, 0, hello));
    expect(s.scanner).toBe(true);
  });
});
