// Pilot device, Wi-Fi sticks, uptime and partial-frame handling: data the console
// already received but used to discard.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Session } from "../src/core/session/session.js";
import { frame } from "../src/core/protocol/frames.js";
import * as cp from "../src/core/protocol/messages.js";
import { fromHex } from "../src/core/decoded.js";
import { cameraUptimeS, dnsQueryName, isRandomMac, fmtDuration } from "../src/core/wifi/observe.js";

const DRONE = "78:53:d9:7a:d1:29";
const PHONE = "9e:e0:8e:f8:56:01";
const macBytes = (m: string) => m.split(":").map((h) => parseInt(h, 16));

// WIFI_PKT as the firmware sends it. ds 1 = phone -> drone, 2 = drone -> phone.
function wifi(ds: 1 | 2, rssi: number, sport: number, dport: number, udp: Uint8Array): Uint8Array {
  const w = new Uint8Array(40 + udp.length);
  const dv = new DataView(w.buffer);
  w[5] = rssi & 0xff;
  w[7] = ds;
  w.set(macBytes(ds === 1 ? DRONE : PHONE), 10); // addr1 receiver
  w.set(macBytes(ds === 1 ? PHONE : DRONE), 16); // addr2 transmitter
  w.set(macBytes(DRONE), 22);
  w.set(ds === 1 ? [172, 16, 10, 2] : [172, 16, 10, 1], 28);
  w.set(ds === 1 ? [172, 16, 10, 1] : [172, 16, 10, 2], 32);
  dv.setUint16(36, sport, true);
  dv.setUint16(38, dport, true);
  w.set(udp, 40);
  return frame(cp.MSG.WIFI_PKT, 0, w);
}

function control(roll: number, pitch: number, throttle: number, yaw: number, b6 = 0x80, b7 = 0x02): Uint8Array {
  const p = new Uint8Array(20);
  p.set([0x66, 0x14, roll, pitch, throttle, yaw, b6, b7]);
  let x = 0;
  for (let i = 2; i < 18; i++) x ^= p[i];
  p[18] = x;
  p[19] = 0x99;
  return p;
}

function dnsQuery(name: string): Uint8Array {
  const out = [0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0];
  for (const l of name.split(".")) out.push(l.length, ...new TextEncoder().encode(l));
  out.push(0, 0, 1, 0, 1);
  return Uint8Array.from(out);
}

describe("observe helpers", () => {
  it("turns the camera clock into time since power-on", () => {
    // captures/session_20260922_025114: first frames after the two power-ons
    expect(cameraUptimeS(2861.37e6)).toBeCloseTo(1.37, 1);
    expect(cameraUptimeS(2868.79e6)).toBeCloseTo(8.79, 1);
    // console_2026-10-29T14-44-03.dcap: about 10 min in
    expect(cameraUptimeS(3459.59e6)).toBeCloseTo(599.59, 1);
    // the u32 microsecond counter wraps at 4294.97 s
    expect(cameraUptimeS(100e6)).toBeCloseTo(4294.967296 - 2860 + 100, 1);
  });

  it("spots randomised MACs", () => {
    expect(isRandomMac(PHONE)).toBe(true);
    expect(isRandomMac("16:26:63:79:ed:8c")).toBe(true);
    expect(isRandomMac(DRONE)).toBe(false);
  });

  it("reads DNS query names and rejects everything else", () => {
    expect(dnsQueryName(dnsQuery("connectivitycheck.gstatic.com"))).toBe("connectivitycheck.gstatic.com");
    const resp = dnsQuery("a.example.com");
    resp[2] |= 0x80;
    expect(dnsQueryName(resp)).toBeNull();
    expect(dnsQueryName(dnsQuery("www.google.com").subarray(0, 20))).toBeNull(); // cut short
    expect(dnsQueryName(new Uint8Array(40))).toBeNull();
    const ptr = dnsQuery("a.example.com");
    ptr[12] = 0xc0; // compression pointer where a label should be
    expect(dnsQueryName(ptr)).toBeNull();
  });

  it("formats durations", () => {
    expect(fmtDuration(599.6)).toBe("10:00");
    expect(fmtDuration(65)).toBe("1:05");
    expect(fmtDuration(3725)).toBe("1:02:05");
  });
});

describe("Session: pilot device and phone sticks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it("learns the pilot from a command to port 8080, then tracks its signal and DNS", () => {
    const s = new Session();
    // DNS before any drone command: not yet known to be the pilot
    s.feed(wifi(1, -40, 40000, 53, dnsQuery("early.example.com")));
    expect(s.drone.pilot).toBeNull();
    s.feed(wifi(1, -44, 45000, 8080, fromHex("09ac100a02")));
    expect(s.drone.pilot).toMatchObject({ mac: PHONE, randomMac: true, ip: "172.16.10.2", rssi: -44, names: [] });
    s.feed(wifi(1, -54, 40001, 53, dnsQuery("connectivitycheck.gstatic.com")));
    s.feed(wifi(1, -54, 40002, 53, dnsQuery("www.google.com")));
    s.feed(wifi(1, -54, 40003, 53, dnsQuery("connectivitycheck.gstatic.com")));
    expect(s.drone.pilot!.names).toEqual(["connectivitycheck.gstatic.com", "www.google.com"]);
    expect(s.drone.pilot!.rssi).toBeLessThan(-44);
    expect(s.drone.pilot!.rssi).toBeGreaterThan(-54);
    // DNS is not drone protocol: it never reaches the packet pane
    expect(s.wifi.length).toBe(1);
    // the drone's own frames give its signal
    s.feed(wifi(2, -34, 50000, 8081, fromHex("66270000000000000027")));
    expect(s.drone.droneRssi).toBe(-34);
  });

  it("puts the phone app's control packets into the drone state", () => {
    const s = new Session();
    s.feed(wifi(1, -44, 45000, 8080, control(200, 60, 128, 90, 0x80 | 0x01, 0x03)));
    expect(s.drone.wifiControl).toMatchObject({
      sticks: { roll: 200, pitch: 60, throttle: 128, yaw: 90 },
      speed: 2,
      flags: ["TAKEOFF/LAND", "HEADLESS"],
    });
    const bad = control(1, 2, 3, 4);
    bad[18] ^= 0xff; // wrong XOR: shown in the packet pane, must not move the sticks
    s.feed(wifi(1, -44, 45000, 8080, bad));
    expect(s.drone.wifiControl!.sticks.roll).toBe(200);
    expect(s.wifi.length).toBe(2);
  });
});

describe("Session: uptime and partial frames from real video", () => {
  const snap = new Uint8Array(readFileSync(fileURLToPath(new URL("./fixtures/snap_a.jpg", import.meta.url))));

  // Send blob (info block + JPEG) as VIDEO_PARTs of 1390 bytes, keeping only `got` parts.
  function videoFrames(frameId: number, cameraUs: number, got: number | null): { msgs: Uint8Array[]; cnt: number } {
    const info = new Uint8Array(44);
    info.set([0, 0, 1, 0xa1]);
    new DataView(info.buffer).setUint32(32, cameraUs, true);
    info.set([0xff, 0xd9], 42);
    const blob = new Uint8Array(44 + snap.length);
    blob.set(info);
    blob.set(snap, 44);
    const cnt = Math.ceil(blob.length / 1390);
    const n = got ?? cnt;
    const msgs: Uint8Array[] = [];
    for (let i = 0; i < n; i++) {
      const d = blob.subarray(i * 1390, (i + 1) * 1390);
      const part = new Uint8Array(3 + d.length);
      part[0] = frameId & 0xff;
      part[2] = i;
      part.set(d, 3);
      msgs.push(frame(cp.MSG.VIDEO_PART, 0, part));
    }
    const end = new Uint8Array(20);
    end[0] = frameId & 0xff;
    end.set(macBytes(DRONE), 2);
    end[9] = cnt;
    end[10] = n;
    end[11] = n < cnt ? 1 : 0;
    msgs.push(frame(cp.MSG.VIDEO_END, 0, end));
    return { msgs, cnt };
  }

  it("reads the camera clock and marks the fresh strip of a partial frame", () => {
    const s = new Session();
    const full = videoFrames(1, 3459_590_000, null);
    for (const m of full.msgs) s.feed(m);
    expect(s.video).toMatchObject({ frameId: 1, partial: false, freshH: null });
    expect(s.drone.cameraUptimeS).toBeCloseTo(599.59, 1);

    const half = Math.floor(full.cnt / 2);
    for (const m of videoFrames(2, 3459_662_000, half).msgs) s.feed(m);
    expect(s.video!.frameId).toBe(2);
    expect(s.video!.partial).toBe(true);
    expect(s.video!.h).toBe(656);
    // whole 16-px MCU rows only, strictly inside the picture
    expect(s.video!.freshH! % 16).toBe(0);
    expect(s.video!.freshH!).toBeGreaterThan(100);
    expect(s.video!.freshH!).toBeLessThan(656);
  });

  it("keeps the previous picture when a partial frame has no whole row", () => {
    const s = new Session();
    for (const m of videoFrames(1, 1, null).msgs) s.feed(m);
    for (const m of videoFrames(2, 2, 1).msgs) s.feed(m); // header + a few MCUs at most
    expect(s.video!.frameId).toBe(1);
  });
});

describe("Session: idle drones and beacon uptime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  function scan(mac: string, flags: number, tsfS: number): Uint8Array {
    const ssid = new TextEncoder().encode("WE FONE FPV-7ad129");
    const p = new Uint8Array(18 + ssid.length);
    p.set(macBytes(mac), 0);
    p[6] = 2;
    p[7] = 256 - 50;
    p[12] = flags;
    p[13] = ssid.length;
    p.set(ssid, 14);
    new DataView(p.buffer).setUint32(14 + ssid.length, tsfS, true);
    return frame(cp.MSG.SCAN, 0, p);
  }

  it("lists a beacon-only drone as idle with its uptime, and keeps it between beacons", () => {
    const s = new Session();
    s.feed(scan(DRONE, 0x03, 120));
    expect(s.rows()[0]).toMatchObject({ mac: DRONE, status: "idle", ch: 2, uptimeS: 120 });
    vi.advanceTimersByTime(20_000);
    expect(s.rows()[0]).toMatchObject({ status: "idle", uptimeS: 140 });
    vi.advanceTimersByTime(30_000);
    expect(s.rows()[0].status).toBe("lost");
    s.feed(scan(DRONE, 0x00, 175)); // it started streaming
    expect(s.rows()[0].status).toBe("live");
  });
});
