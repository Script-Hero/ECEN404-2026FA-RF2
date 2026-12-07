// Classify an overheard Wi-Fi UDP payload from the drone protocol (KNOWLEDGE §3),
// producing a kind, a values object, and a field map for the hex inspector. The
// kind/values shapes match tools/gen_console_vectors.py so test/wifi.test.ts can
// check them against the real capture vectors. Ports of tools/dronelink.py parsing.
import { ip as fmtIp, type Decoded, type Field } from "../decoded.js";

export interface Classified {
  kind: string;
  values: Record<string, string | number>;
  decoded: Decoded;
}

const ACK_PREFIX = [0xff, 0x53, 0x54, 0x08];

function controlXorOk(p: Uint8Array): boolean {
  let x = 0;
  for (let i = 2; i < 18; i++) x ^= p[i];
  return x === p[18];
}

function u32be(p: Uint8Array, o: number): number {
  return ((p[o] << 8) | p[o + 1]) * 65536 + ((p[o + 2] << 8) | p[o + 3]);
}

// Direction from the ports: the client sends commands to drone:8080 (replies come
// back from 8080), and the drone sends status from an ephemeral port to the
// client's 8081. dport 8080 is checked first because a client may send its
// commands from its own 8081 socket. Anything not on 8080/8081 isn't drone protocol
// (it's the phone's own DNS/mDNS/HTTPS traffic) and gets "".
export function wifiDir(sport: number, dport: number): "in" | "out" | "" {
  if (dport === 8080) return "out";
  if (sport === 8080 || dport === 8081) return "in";
  return "";
}

// The payload's leading bytes identify the message.
export function classify(p: Uint8Array, sport: number, dport: number): Classified {
  const values: Record<string, string | number> = {};
  const fields: Field[] = [];
  let kind = "unknown";
  let ok: boolean | undefined;

  if (p.length === 20 && p[0] === 0x66 && p[1] === 0x14) {
    kind = "control";
    ok = controlXorOk(p);
    Object.assign(values, {
      roll: p[2], pitch: p[3], throttle: p[4], yaw: p[5],
      takeoff: p[6] & 1, stop: (p[6] >> 1) & 1, calibrate: (p[6] >> 2) & 1,
      speed: (p[6] >> 6) - 1, headless: p[7] & 1, xorOk: ok ? 1 : 0,
    });
    fields.push(
      { off: 2, len: 1, name: "roll", value: String(p[2]) },
      { off: 3, len: 1, name: "pitch", value: String(p[3]) },
      { off: 4, len: 1, name: "throttle", value: String(p[4]) },
      { off: 5, len: 1, name: "yaw", value: String(p[5]) },
      { off: 6, len: 1, name: "flags/speed", value: `speed ${(p[6] >> 6) - 1}` },
      { off: 18, len: 1, name: "xor", value: ok ? "ok" : "BAD" },
    );
  } else if (p.length === 10 && p[0] === 0x66) {
    kind = "status";
    values.battery = p[1];
    values.b2 = p[2];
    values.isFly = (p[2] >> 4) & 1;
    fields.push(
      { off: 1, len: 1, name: "battery", value: (p[1] / 10).toFixed(1), unit: "V" },
      { off: 2, len: 1, name: "isFly", value: String((p[2] >> 4) & 1) },
    );
  } else if (p.length === 5 && ACK_PREFIX.every((b, i) => p[i] === b)) {
    kind = "ack";
    values.xx = p[4];
    fields.push({ off: 4, len: 1, name: "ack value", value: String(p[4]) });
  } else if (p.length === 5 && (p[0] === 0x08 || p[0] === 0x09)) {
    kind = p[0] === 0x08 ? "video-request" : "heartbeat";
    values.ip = fmtIp(p.subarray(1, 5));
    fields.push({ off: 1, len: 4, name: "client IP", value: fmtIp(p.subarray(1, 5)) });
  } else if (p.length === 1 && (p[0] === 0x0f || p[0] === 0x28)) {
    kind = "query";
    values.opcode = p[0];
  } else if (p.length >= 12 && p[0] === 0xaa && p[1] === 0xff) {
    kind = "board-id";
    Object.assign(values, {
      chipMaker: p[2], chipType: p[3], transport: p[7], frameRate: p[8],
      deviceId: (p[11] << 8) | p[12],
    });
  } else if (p.length === 6 && p[0] === 0xff && p[1] === 0x53 && p[2] === 0x54 && p[3] === 0x33) {
    kind = "camera-index";
    values.camera = p[5];
  } else if (p.length > 0 && p.every((b) => (b >= 0x20 && b < 0x7f) || b === 0x0a || b === 0x0d || b === 0x09)) {
    kind = "text";
    values.text = new TextDecoder().decode(p);
  }

  void u32be;
  const d = wifiDir(sport, dport);
  const dir = d === "in" ? "drone→client" : d === "out" ? "client→drone" : "";
  return { kind, values, decoded: { kind, summary: summarize(kind, values, dir), fields, ok } };
}

function summarize(kind: string, v: Record<string, string | number>, dir: string): string {
  const tag = dir ? `${dir}  ` : "";
  switch (kind) {
    case "control":
      return `${tag}sticks r${v.roll} p${v.pitch} t${v.throttle} y${v.yaw} speed ${v.speed}${v.xorOk ? "" : " XOR BAD"}`;
    case "status":
      return `${tag}battery ${((v.battery as number) / 10).toFixed(1)}V ${v.isFly ? "FLYING" : "LANDED"}`;
    case "ack":
      return `${tag}ack XX=${v.xx}`;
    case "heartbeat":
    case "video-request":
      return `${tag}${kind} from ${v.ip}`;
    case "board-id":
      return `${tag}board id device ${v.deviceId}`;
    case "text":
      return `${tag}text "${v.text}"`;
    default:
      return `${tag}${kind}`;
  }
}
