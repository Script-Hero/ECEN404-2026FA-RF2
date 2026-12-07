// Decode device->host message payloads into typed objects. The shapes match
// tools/console_proto.py:parse() exactly (verified by test/messages.test.ts against
// the golden vectors), so the Python reference is the source of truth for the wire.
import { hex, mac as fmtMac, ip as fmtIp } from "../decoded.js";

export const MSG = {
  HELLO_REPLY: 0x01,
  LOG: 0x02,
  STATS: 0x03,
  SOURCE: 0x04,
  SCAN: 0x05,
  WIFI_PKT: 0x10,
  VIDEO_PART: 0x11,
  VIDEO_END: 0x12,
  NRF_PKT: 0x20,
  NRF_SURVEY: 0x21,
  CMD_ACK: 0x31,
  // host -> device (config only; nothing here transmits to the drone)
  HELLO: 0x80,
  SET_CHANNEL: 0x81,
  SNAPS: 0x82,
  CLEAR_LABELS: 0x83,
  NRF_MODE: 0x89,
  SELFTEST: 0x8a,
  SELECT_SOURCE: 0x8c,
  SELECT_CONTROLLER: 0x8d,
} as const;

export type Hello = { t: "hello"; proto: number; caps: number; mac: string; fw: string };
export type Log = { t: "log"; level: number; text: string };
export type Stats = { t: "stats" } & Record<string, number | string>;
export type Source = {
  t: "source"; mac: string; ch: number; flags: number; idleMs: number; vid: number;
  fdone: number; fabandon: number; seqNew: number; seqGap: number; rssi: number;
  tsfS: number; // beacon timestamp in seconds (time since the drone's AP started), 0 = none
};
// One drone seen by the U3 scanner (relayed by U2).
export type Scan = {
  t: "scan"; mac: string; ch: number; rssi: number; idleMs: number; vid: number; flags: number; ssid: string;
  tsfS: number; // beacon timestamp in seconds, 0 = none (flags bit1 = idle: beacons only, no video)
};
export type Wifi = {
  t: "wifi"; tMs: number; ch: number; rssi: number; flags: number; ds: number; seq: number;
  addr1: string; addr2: string; addr3: string; srcIp: string; dstIp: string;
  sport: number; dport: number; payload: string;
};
export type VPart = { t: "vpart"; frameId: number; idx: number; data: string };
export type VEnd = {
  t: "vend"; frameId: number; src: string; ctr: number; cnt: number; got: number;
  flags: number; len: number; sum: number;
};
export type Nrf = { t: "nrf"; tUs: number; ch: number; flags: number; raw: string };
export type ControllerLink = { address: string; hops: number[]; ageMs: number; samples: number };
export type NrfSurvey = {
  t: "nrfSurvey"; mode: number; recentEvidence: boolean; selectedIndex: number; rows: ControllerLink[];
};
export const CAP_NRF_SURVEY = 0x04;
export const NRF_ATTRIBUTED = 0x04;
export const NRF_MANAGED = 0x08;
export type Ack = { t: "ack"; cmd: number; cmdSeq: number; result: number };
export type Unknown = { t: "unknown"; type: number; payload: string };
export type Message =
  | Hello | Log | Stats | Source | Scan | Wifi | VPart | VEnd | Nrf | NrfSurvey | Ack | Unknown;

const STATS_KEYS = [
  ["uptimeS", "u32"], ["ch", "u8"], ["lock", "u8"], ["srcs", "u8"], ["conf", "u8"],
  ["framesAll", "u32"], ["framesData", "u32"], ["vidPkts", "u32"], ["vidBytes", "u32"],
  ["rssi", "i8"], ["rssiMin", "i8"], ["rssiMax", "i8"], ["nrfCh", "u8"],
  ["fdone", "u16"], ["fabandon", "u16"], ["seqNew", "u32"], ["seqGap", "u32"],
  ["wifiPkts", "u16"], ["wifiDrop", "u16"], ["nrfPkts", "u16"], ["nrfValid", "u16"],
  ["qDrop", "u16"], ["videoSent", "u16"], ["heap", "u32"],
  // firmware 1.2+ (0 on older firmware, where these were reserved): 802.11 retries heard
  // from video sources, and bad-FCS frames whose sender address matched a video source
  ["retry", "u16"], ["fcsFail", "u16"],
] as const;

function reader(p: Uint8Array) {
  const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
  let o = 0;
  return {
    u8: () => dv.getUint8(o++),
    i8: () => dv.getInt8(o++),
    u16: () => { const v = dv.getUint16(o, true); o += 2; return v; },
    u32: () => { const v = dv.getUint32(o, true); o += 4; return v; },
    mac: () => fmtMac(p.subarray(o, (o += 6))),
    ip: () => fmtIp(p.subarray(o, (o += 4))),
    rest: () => hex(p.subarray(o)),
    at: (n: number) => n,
  };
}

export function parseMessage(type: number, payload: Uint8Array): Message {
  const r = reader(payload);
  switch (type) {
    case MSG.HELLO_REPLY: {
      if (payload.length < 9 || payload.length < 9 + payload[8]) break;
      const proto = r.u8();
      const caps = r.u8();
      const mac = r.mac();
      const n = r.u8();
      return { t: "hello", proto, caps, mac, fw: new TextDecoder().decode(payload.subarray(9, 9 + n)) };
    }
    case MSG.LOG:
      return { t: "log", level: payload[0], text: new TextDecoder().decode(payload.subarray(1)) };
    case MSG.STATS: {
      const m: Stats = { t: "stats" };
      const rd = r as unknown as Record<string, () => number>;
      for (const [key, ty] of STATS_KEYS) m[key] = rd[ty]();
      return m;
    }
    case MSG.SOURCE:
      return {
        t: "source", mac: r.mac(), ch: r.u8(), flags: r.u8(), idleMs: r.u16(), vid: r.u16(),
        fdone: r.u16(), fabandon: r.u16(), seqNew: r.u16(), seqGap: r.u16(), rssi: r.i8(),
        tsfS: payload.length >= 25 ? r.u32() : 0,
      };
    case MSG.SCAN: {
      const m: Scan = {
        t: "scan", mac: r.mac(), ch: r.u8(), rssi: r.i8(), idleMs: r.u16(), vid: r.u16(), flags: r.u8(), ssid: "",
        tsfS: 0,
      };
      const n = r.u8();
      m.ssid = String.fromCharCode(...payload.subarray(14, 14 + n));
      if (payload.length >= 18 + n) m.tsfS = new DataView(payload.buffer, payload.byteOffset + 14 + n, 4).getUint32(0, true);
      return m;
    }
    case MSG.WIFI_PKT:
      return {
        t: "wifi", tMs: r.u32(), ch: r.u8(), rssi: r.i8(), flags: r.u8(), ds: r.u8(), seq: r.u16(),
        addr1: r.mac(), addr2: r.mac(), addr3: r.mac(), srcIp: r.ip(), dstIp: r.ip(),
        sport: r.u16(), dport: r.u16(), payload: hex(payload.subarray(40)),
      };
    case MSG.VIDEO_PART:
      return { t: "vpart", frameId: r.u16(), idx: r.u8(), data: hex(payload.subarray(3)) };
    case MSG.VIDEO_END:
      return {
        t: "vend", frameId: r.u16(), src: r.mac(), ctr: r.u8(), cnt: r.u8(), got: r.u8(),
        flags: r.u8(), len: r.u32(), sum: r.u32(),
      };
    case MSG.NRF_PKT:
      if (payload.length !== 38) break;
      return { t: "nrf", tUs: r.u32(), ch: r.u8(), flags: r.u8(), raw: hex(payload.subarray(6, 38)) };
    case MSG.NRF_SURVEY: {
      const [mode, evidence, selectedIndex, count] = payload;
      if (payload.length < 4 || count > 8 || payload.length !== 4 + count * 16 ||
          mode > 2 || evidence > 1 || (mode === 1 ? selectedIndex >= count : selectedIndex !== 255)) break;
      const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const rows: ControllerLink[] = [];
      const keys = new Set<string>();
      for (let i = 0; i < count; i++) {
        const pos = 4 + i * 16;
        const address = hex(payload.subarray(pos, pos + 4));
        const hops = Array.from(payload.subarray(pos + 4, pos + 8));
        const key = hex(payload.subarray(pos, pos + 8));
        if (new Set(hops).size !== 4 || hops[0] !== Math.min(...hops) || Math.max(...hops) > 125 || keys.has(key)) break;
        keys.add(key);
        rows.push({ address, hops, ageMs: dv.getUint32(pos + 8, true), samples: dv.getUint32(pos + 12, true) });
      }
      if (rows.length === count) return { t: "nrfSurvey", mode, recentEvidence: !!evidence, selectedIndex, rows };
      break;
    }
    case MSG.CMD_ACK:
      if (payload.length !== 4) break;
      return { t: "ack", cmd: r.u8(), cmdSeq: r.u16(), result: r.u8() };
  }
  return { t: "unknown", type, payload: hex(payload) };
}

// SELECT_SOURCE payload: mac[6] + ch u8 (0 = unknown). An all-zero mac clears the selection.
export function encodeSelect(mac: string, ch: number): Uint8Array {
  const out = new Uint8Array(7);
  mac.split(":").forEach((h, i) => (out[i] = parseInt(h, 16)));
  out[6] = ch;
  return out;
}

// The key is the exact eight wire bytes. Row indices are local to one snapshot.
export function controllerKey(link: ControllerLink): string {
  return link.address + hex(Uint8Array.from(link.hops));
}
