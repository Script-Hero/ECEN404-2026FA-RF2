// Turns the stream of decoded device messages into UI state: latest stats, the live
// source list, ring buffers of decoded Wi-Fi and nRF packets, the observed drone
// state (from Wi-Fi 0x66 status and nRF a0/e2), and the latest video frame. Pure
// logic (no DOM); the renderer copies snapshots from here into its store.
import { Deframer, type Frame } from "../protocol/frames.js";
import {
  parseMessage, controllerKey, CAP_NRF_SURVEY, NRF_ATTRIBUTED, NRF_MANAGED, MSG,
  type Message, type Hello, type Stats, type Source, type Scan, type NrfSurvey, type ControllerLink,
} from "../protocol/messages.js";
import { classify, wifiDir } from "../wifi/classify.js";
import { xn297 } from "../nrf/xn297.js";
import { decodeFields, isRemote } from "../nrf/remote.js";
import { assemble } from "../video/assembler.js";
import { countMcus } from "../video/mcu.js";
import { cameraUptimeS, dnsQueryName, isRandomMac } from "../wifi/observe.js";
import { fromHex, type Decoded } from "../decoded.js";
import { Ring } from "./ring.js";

export interface PacketRow {
  id: number;
  t: number; // ms since session start
  dir: "in" | "out" | "self" | "";
  decoded: Decoded;
  raw: Uint8Array;
}

export interface VideoFrame {
  frameId: number;
  src: string;
  jpeg: Uint8Array;
  partial: boolean;
  ctr: number;
  // Partial frames only: the top freshH pixel rows decoded from this frame (whole MCU
  // rows before the first missing packet); the viewer keeps the older picture below.
  freshH: number | null;
  h: number | null; // picture height, when known (partial frames)
}

// The pilot's device, seen in client->drone frames on the drone's Wi-Fi.
export interface PilotState {
  mac: string;
  randomMac: boolean; // locally administered address: a phone randomising its MAC
  ip: string;
  rssi: number; // smoothed, dBm, at the console's antenna
  lastMs: number;
  names: string[]; // hostnames the device looked up (plain DNS), newest first
}

export interface WifiControl {
  sticks: { throttle: number; yaw: number; pitch: number; roll: number };
  speed: number; // 1..3
  flags: string[];
  t: number;
}

export interface DroneState {
  isFly: number | null; // 0/1 from Wi-Fi status
  battery: number | null; // volts, from Wi-Fi status byte1/10
  flightState: string | null; // from nRF a0
  sticks: { throttle: number; yaw: number; pitch: number; roll: number } | null; // from nRF e2
  speed: number | null;
  buttons: string[]; // active e2 flags
  lastRemoteMs: number;
  wifiControl: WifiControl | null; // the phone app's 0x66 0x14 control packets
  pilot: PilotState | null;
  droneRssi: number | null; // smoothed RSSI of the drone's own frames
  cameraUptimeS: number | null; // time since power-on from the camera clock (estimate)
  cameraSeenMs: number; // session ms cameraUptimeS was read
  beaconUptimeS: number | null; // time since the drone's AP started (beacon timestamp)
  beaconSeenMs: number;
}

export const emptyDrone = (): DroneState => ({
  isFly: null, battery: null, flightState: null, sticks: null, speed: null, buttons: [], lastRemoteMs: 0,
  wifiControl: null, pilot: null, droneRssi: null, cameraUptimeS: null, cameraSeenMs: 0,
  beaconUptimeS: null, beaconSeenMs: 0,
});
const ema = (old: number | null | undefined, v: number): number => (old == null ? v : old + 0.2 * (v - old));
const MAX_NAMES = 8;
const SCAN_IDLE = 0x02;

// One row of the source table: every drone the U3 scanner reports, merged with U2's
// SOURCE for the selected one.
export interface SourceRow {
  mac: string;
  ssid: string;
  ch: number;
  rssi: number;
  vid: number;
  known: boolean;
  selected: boolean;
  // idle: switched on and beaconing but not streaming video (scanner, by SSID)
  status: "live" | "lost" | "idle";
  lostForMs: number | null; // time since last heard, while lost
  uptimeS: number | null; // from its beacon timestamp, extrapolated to now
}

// Source-table timings (docs/design/specs/2026-11-05-dual-esp32-scan-lock-design.md).
export const ROW_LOST_MS = 3000; // a non-selected row with no SCAN for this long is lost
export const ROW_DROP_MS = 120_000; // ... and is removed after this long
// An idle drone is only known from beacons, which the scanner catches every ~10 s.
const IDLE_ROW_LOST_MS = 45_000;
const SRC_SELECTED = 0x10;
const SRC_LOST = 0x20;
const SRC_KNOWN = 0x01;
const VEND_SELFTEST = 0x04;
const SWITCH_TIMEOUT_MS = 5000; // give up showing "switching to ..." after this long
const IDLE_CAP = 0xffff; // SOURCE/SCAN idleMs saturates here
export const CONTROLLER_LOST_MS = 1000;
// Reports normally arrive every 250 ms. A missing report is not evidence of RF loss.
const SURVEY_STALE_MS = 1000;

export interface LinkHealth {
  crcErrors: number;
  cobsErrors: number;
  overflows: number;
  bytesPerSec: number;
}

export class Session {
  private deframer = new Deframer();
  private t0 = 0;
  private nextId = 1;
  private parts: (Uint8Array | undefined)[] = [];
  private curFrameId = -1;
  private bytesWindow: { t: number; n: number }[] = [];
  private lastSeq: number | null = null;
  private surveyContinuous = false;
  private lastFlightMs = 0;
  surveyCapable = false; // also learned from snapshots / marked packets in mid-session recordings
  survey: NrfSurvey | null = null;
  surveyAt = 0;
  controllerRequest: { key: string | null; seq: number; at: number } | null = null;
  controllerError: string | null = null;

  stats: Stats | null = null;
  sources = new Map<string, Source>();
  private scans = new Map<string, { m: Scan; heard: number }>();
  private sourceHeard = new Map<string, number>(); // session ms the source was last heard (at - idleMs)
  selectedMac: string | null = null;
  private selHeard: number | null = null; // when the selected drone was last heard
  scanner = false;
  private sw: { mac: string; at: number } | null = null;
  wifi = new Ring<PacketRow>(2000);
  nrf = new Ring<PacketRow>(2000);
  logs = new Ring<{ level: number; text: string; t: number }>(200);
  video: VideoFrame | null = null;
  drone: DroneState = emptyDrone();
  hello: Hello | null = null;
  lastByteMs = 0;

  reset(): void {
    this.deframer = new Deframer();
    this.nextId = 1;
    this.parts = [];
    this.curFrameId = -1;
    this.stats = null;
    this.sources.clear();
    this.scans.clear();
    this.sourceHeard.clear();
    this.selectedMac = null;
    this.selHeard = null;
    this.scanner = false;
    this.sw = null;
    this.lastSeq = null;
    this.surveyContinuous = false;
    this.surveyCapable = false;
    this.survey = null;
    this.surveyAt = 0;
    this.lastFlightMs = 0;
    this.controllerRequest = null;
    this.controllerError = null;
    this.hello = null;
    this.lastByteMs = 0;
    this.bytesWindow = [];
    this.wifi.clear();
    this.nrf.clear();
    this.logs.clear();
    this.video = null;
    this.drone = emptyDrone();
    this.t0 = 0;
  }

  health(): LinkHealth {
    const now = this.now();
    this.bytesWindow = this.bytesWindow.filter((s) => now - s.t < 1000);
    const bytes = this.bytesWindow.reduce((a, s) => a + s.n, 0);
    return {
      crcErrors: this.deframer.crcErrors,
      cobsErrors: this.deframer.cobsErrors,
      overflows: this.deframer.overflows,
      bytesPerSec: bytes,
    };
  }

  private now(): number {
    return this.t0 ? Date.now() - this.t0 : 0;
  }

  // Milliseconds since the session's first byte: the clock all the *Ms fields use.
  sessionMs(): number {
    return this.now();
  }

  // Feed raw serial bytes. Returns the frames decoded (for callers that want counts).
  feed(bytes: Uint8Array): Frame[] {
    if (!this.t0) this.t0 = Date.now();
    this.lastByteMs = Date.now();
    this.bytesWindow.push({ t: this.now(), n: bytes.length });
    const frames = this.deframer.feed(bytes);
    for (const f of frames) {
      // A missing device frame could have been a selection change. Wait for the
      // next full report rather than attributing new samples to the old key.
      if (this.surveyCapable && this.lastSeq !== null && f.seq !== ((this.lastSeq + 1) & 0xffff)) {
        this.surveyContinuous = false;
        this.clearRemote();
      }
      this.lastSeq = f.seq;
      this.handle(parseMessage(f.type, f.payload));
    }
    return frames;
  }

  private handle(m: Message): void {
    const t = this.now();
    switch (m.t) {
      case "hello":
        this.hello = m;
        this.scanner = (m.caps & 0x02) !== 0;
        if (m.caps & CAP_NRF_SURVEY) this.enableSurvey();
        break;
      case "nrfSurvey": {
        this.enableSurvey();
        const previous = this.selectedController;
        this.survey = m;
        this.surveyAt = t;
        this.surveyContinuous = true;
        const selected = this.selectedController;
        const key = selected && controllerKey(selected);
        if (!selected || !previous || key !== controllerKey(previous) || selected.ageMs >= CONTROLLER_LOST_MS) {
          this.clearRemote();
        }
        if (this.controllerRequest && (key !== null || m.mode === 0) && this.controllerRequest.key === key) {
          this.controllerRequest = null;
        }
        break;
      }
      case "ack":
        if (m.cmd === MSG.SELECT_CONTROLLER && this.controllerRequest?.seq === m.cmdSeq) {
          if (m.result !== 0) {
            this.controllerRequest = null;
            this.controllerError = m.result === 1 ? "Receiver refused the selection." :
              m.result === 2 ? "Receiver rejected the link key." : `Receiver error ${m.result}.`;
          } else {
            // Accepted, not yet reflected in a snapshot. Don't relabel an old row.
            this.surveyContinuous = false;
            this.clearRemote();
          }
        }
        break;
      case "log":
        this.logs.push({ level: m.level, text: m.text, t });
        break;
      case "stats":
        this.stats = m;
        break;
      case "source":
        this.onSource(m, t);
        break;
      case "scan":
        this.scans.set(m.mac, { m, heard: t - m.idleMs });
        break;
      case "wifi": {
        const dir = wifiDir(m.sport, m.dport);
        const raw = fromHex(m.payload);
        this.observe(m, raw, dir, t);
        if (!dir) break; // not drone protocol (phone DNS/mDNS/HTTPS on the same network)
        const decoded = classify(raw, m.sport, m.dport);
        this.wifi.push({ id: this.nextId++, t, dir, decoded: decoded.decoded, raw });
        if (decoded.kind === "status") {
          this.drone.isFly = decoded.values.isFly as number;
          this.drone.battery = (decoded.values.battery as number) / 10;
        } else if (decoded.kind === "control" && decoded.decoded.ok) {
          const v = decoded.values as Record<string, number>;
          const flags: string[] = [];
          if (v.takeoff) flags.push("TAKEOFF/LAND");
          if (v.stop) flags.push("ESTOP");
          if (v.calibrate) flags.push("CALIBRATE");
          if (v.headless) flags.push("HEADLESS");
          this.drone.wifiControl = {
            sticks: { throttle: v.throttle, yaw: v.yaw, pitch: v.pitch, roll: v.roll },
            speed: v.speed + 1, flags, t,
          };
        }
        break;
      }
      case "nrf": {
        const raw = fromHex(m.raw);
        const fr = xn297(raw, 4);
        const pl = fr ? fromHex(fr.payload) : new Uint8Array(0);
        const decoded = fr ? decodeFields(pl) : { kind: "undecoded", summary: "no valid XN297 frame", fields: [], ok: false };
        const dir: PacketRow["dir"] = pl[0] === 0xa0 ? "in" : isRemote(pl) ? "out" : "";
        this.nrf.push({ id: this.nextId++, t, dir, decoded, raw });
        if (m.flags & (NRF_MANAGED | NRF_ATTRIBUTED)) this.enableSurvey();
        if (!this.surveyCapable || ((m.flags & (NRF_MANAGED | NRF_ATTRIBUTED)) === (NRF_MANAGED | NRF_ATTRIBUTED) &&
            fr?.scr && this.matchesSelected(fr.addr, m.ch, pl, t))) {
          this.applyRemote(pl, decoded, t);
        }
        break;
      }
      case "vpart":
        if (m.frameId !== this.curFrameId) {
          this.curFrameId = m.frameId;
          this.parts = [];
        }
        this.parts[m.idx] = fromHex(m.data);
        break;
      case "vend": {
        // U2 filters by the selection already; this guards the moment a switch lands.
        // The drone just clicked counts too: its frames can land before U2's next SOURCE.
        const other = this.selectedMac !== null && m.src !== this.selectedMac && m.src !== this.sw?.mac &&
          (m.flags & VEND_SELFTEST) === 0;
        if (other) {
          this.parts = [];
          this.curFrameId = -1;
          break;
        }
        const f = assemble(m.frameId, m.src, this.parts, m.got, (m.flags & 1) === 1, m.ctr);
        if (f) {
          if (f.cameraUs !== null && (m.flags & VEND_SELFTEST) === 0) {
            this.drone.cameraUptimeS = cameraUptimeS(f.cameraUs);
            this.drone.cameraSeenMs = t;
          }
          let freshH: number | null = null;
          let h: number | null = null;
          let show = true;
          if (f.partial) {
            // Only whole MCU rows before the first missing packet are usable: count them
            // (Huffman walk, no decode) so the viewer can paste just that strip.
            try {
              const r = countMcus(f.jpeg);
              freshH = Math.min(r.h, Math.floor(r.n / r.mx) * r.mcuH);
              h = r.h;
            } catch {
              freshH = 0;
            }
            show = freshH > 0;
          }
          if (show) {
            this.video = { frameId: f.frameId, src: m.src, jpeg: f.jpeg, partial: f.partial, ctr: f.ctr, freshH, h };
          }
          if (this.sw?.mac === m.src) this.sw = null;
        }
        this.parts = [];
        this.curFrameId = -1;
        break;
      }
    }
  }

  get selectedController(): ControllerLink | null {
    return this.survey?.mode === 1 ? this.survey.rows[this.survey.selectedIndex] : null;
  }

  get surveyCurrent(): boolean {
    return this.surveyContinuous && this.now() - this.surveyAt < SURVEY_STALE_MS;
  }

  private enableSurvey(): void {
    if (!this.surveyCapable) this.clearRemote();
    this.surveyCapable = true;
  }

  private clearRemote(): void {
    const d = this.drone;
    d.sticks = null;
    d.speed = null;
    if (d.buttons.length) d.buttons = [];
    d.lastRemoteMs = 0;
    d.flightState = null;
    this.lastFlightMs = 0;
  }

  private matchesSelected(address: string, ch: number, pl: Uint8Array, t: number): boolean {
    const selected = this.selectedController;
    if (!this.surveyCurrent || !selected || selected.ageMs + t - this.surveyAt >= CONTROLLER_LOST_MS ||
        pl.length !== 16 || (!isRemote(pl) && pl[0] !== 0xa0)) return false;
    // The firmware's attribution bit is necessary but carries no key. Cross-check
    // against the snapshot, including shared edges (a0 has no next-hop byte).
    const matches = (row: ControllerLink) => {
      const i = row.hops.indexOf(ch);
      return row.address === address && i >= 0 && (pl[0] === 0xa0 || row.hops[(i + 1) % 4] === pl[1]);
    };
    return matches(selected) && !this.survey!.rows.some((row) => row !== selected && matches(row));
  }

  // Called by the display clock, even if serial has gone silent.
  expireControllerState(): void {
    const now = this.now();
    const selected = this.selectedController;
    if (this.surveyCapable && (!this.surveyCurrent || !selected ||
        selected.ageMs + now - this.surveyAt >= CONTROLLER_LOST_MS)) {
      this.clearRemote();
    } else if (this.surveyCapable) {
      if (now - this.drone.lastRemoteMs >= CONTROLLER_LOST_MS) {
        this.drone.sticks = null;
        this.drone.speed = null;
        if (this.drone.buttons.length) this.drone.buttons = [];
      }
      if (now - this.lastFlightMs >= CONTROLLER_LOST_MS) this.drone.flightState = null;
    }
    if (this.controllerRequest && now - this.controllerRequest.at >= SWITCH_TIMEOUT_MS) {
      this.controllerRequest = null;
      this.controllerError = "No selection confirmation from the receiver.";
    }
  }

  requestController(key: string | null, seq: number): boolean {
    if (!this.surveyCurrent || !this.survey || this.controllerRequest) return false;
    const selected = this.selectedController;
    if (key === null ? this.survey.mode === 0 :
        (selected && controllerKey(selected) === key) || !this.survey.rows.some((r) => controllerKey(r) === key)) return false;
    this.controllerError = null;
    this.controllerRequest = { key, seq, at: this.now() };
    return true;
  }

  controllerWriteFailed(seq: number): void {
    if (this.controllerRequest?.seq !== seq) return;
    this.controllerRequest = null;
    this.controllerError = "Could not write the selection to the receiver.";
  }

  // Pilot device, drone signal and DNS names, from any forwarded packet (the firmware
  // only forwards packets that involve the selected drone, or all while nothing is pinned).
  private observe(m: Extract<Message, { t: "wifi" }>, raw: Uint8Array, dir: string, t: number): void {
    if (m.ds === 2) {
      // FromDS: sent by the drone's access point. Only count frames from the drone itself.
      if (this.selectedMac === null || m.addr2 === this.selectedMac) this.drone.droneRssi = ema(this.drone.droneRssi, m.rssi);
      return;
    }
    if (m.ds !== 1) return;
    // ToDS: a client talking through the drone's AP. It is the pilot once it has sent
    // a drone command (to port 8080); only then do its other packets count.
    const p = this.drone.pilot;
    if (dir === "out" && (!p || p.mac !== m.addr2)) {
      this.drone.pilot = { mac: m.addr2, randomMac: isRandomMac(m.addr2), ip: m.srcIp, rssi: m.rssi, lastMs: t, names: [] };
      return;
    }
    if (!p || p.mac !== m.addr2) return;
    p.rssi = ema(p.rssi, m.rssi);
    p.lastMs = t;
    if (dir === "out") p.ip = m.srcIp;
    if (m.dport === 53) {
      const name = dnsQueryName(raw);
      if (name && p.names[0] !== name) {
        p.names = [name, ...p.names.filter((n) => n !== name)].slice(0, MAX_NAMES);
      }
    }
  }

  // Ask the session to show "switching" until the first frame from mac arrives, the
  // drone is reported lost, or SWITCH_TIMEOUT_MS passes.
  expectSwitch(mac: string): void {
    this.sw = { mac, at: this.now() };
  }

  get switchingTo(): string | null {
    if (this.sw && this.now() - this.sw.at > SWITCH_TIMEOUT_MS) this.sw = null;
    return this.sw?.mac ?? null;
  }

  private onSource(m: Source, t: number): void {
    this.sources.set(m.mac, m);
    this.sourceHeard.set(m.mac, t - m.idleMs);
    if (m.tsfS && (m.flags & SRC_SELECTED || this.selectedMac === null)) {
      this.drone.beaconUptimeS = m.tsfS;
      this.drone.beaconSeenMs = t;
    }
    // While a drone is pinned U2 reports only that one, with bit4 set; without bit4
    // nothing is pinned.
    const sel = (m.flags & SRC_SELECTED) !== 0 ? m.mac : null;
    if (sel !== this.selectedMac) {
      this.selectedMac = sel;
      this.selHeard = null;
      this.clearWifiState(this.video?.src === sel);
    }
    if (!sel) return;
    const lost = (m.flags & SRC_LOST) !== 0;
    if (lost && this.sw?.mac === sel) this.sw = null; // show "signal lost", not "switching"
    // idleMs saturates at 65535: past that, keep the earlier estimate.
    if (!lost || m.idleMs < IDLE_CAP || this.selHeard === null) this.selHeard = t - m.idleMs;
  }

  // A different drone is selected: nothing Wi-Fi-derived from the old one may stay.
  // The independent nRF receiver's selection and readings are unchanged.
  private clearWifiState(keepVideo: boolean): void {
    // nRF fields survive; everything read from Wi-Fi belongs to the old drone.
    const d = this.drone;
    this.drone = { ...emptyDrone(), flightState: d.flightState, sticks: d.sticks, speed: d.speed, buttons: d.buttons, lastRemoteMs: d.lastRemoteMs };
    this.wifi.clear();
    if (!keepVideo) this.video = null;
    this.parts = [];
    this.curFrameId = -1;
  }

  rows(): SourceRow[] {
    const now = this.now();
    const macs = new Set([...this.scans.keys(), ...this.sources.keys()]);
    const out: SourceRow[] = [];
    for (const mac of macs) {
      const sc = this.scans.get(mac);
      const src = this.sources.get(mac);
      const selected = mac === this.selectedMac;
      const heard = Math.max(sc?.heard ?? -Infinity, selected ? -Infinity : this.sourceHeard.get(mac) ?? -Infinity);
      if (!selected && now - heard > ROW_DROP_MS) {
        this.scans.delete(mac);
        this.sources.delete(mac);
        this.sourceHeard.delete(mac);
        continue;
      }
      let status: SourceRow["status"] = "live";
      let lostForMs: number | null = null;
      if (selected) {
        if (src && src.flags & SRC_LOST) {
          status = "lost";
          lostForMs = now - (this.selHeard ?? now);
        }
      } else if (now - heard > ROW_LOST_MS && !(sc && sc.m.flags & SCAN_IDLE && now - heard < IDLE_ROW_LOST_MS)) {
        status = "lost";
        lostForMs = now - heard;
      } else if (sc && sc.m.flags & SCAN_IDLE) {
        status = "idle";
      }
      const tsf = sc?.m.tsfS ? { s: sc.m.tsfS, at: sc.heard } : src?.tsfS ? { s: src.tsfS, at: this.sourceHeard.get(mac) ?? now } : null;
      const useSrc = selected && src && src.vid > 0;
      out.push({
        mac,
        ssid: sc?.m.ssid ?? "",
        ch: selected && src ? src.ch : sc?.m.ch ?? src?.ch ?? 0,
        rssi: useSrc ? src.rssi : sc?.m.rssi ?? src?.rssi ?? 0,
        vid: useSrc ? src.vid : sc?.m.vid ?? src?.vid ?? 0,
        known: !!(src && src.flags & SRC_KNOWN),
        selected,
        status,
        lostForMs,
        uptimeS: tsf ? tsf.s + Math.max(0, now - tsf.at) / 1000 : null,
      });
    }
    return out.sort((a, b) => Number(b.selected) - Number(a.selected) || a.mac.localeCompare(b.mac));
  }

  private applyRemote(pl: Uint8Array, decoded: Decoded, t: number): void {
    // A bad payload checksum is a reception dropout that slipped past the XN297 CRC
    // (zeroed middle bytes); it stays in the packet table but must not move the state.
    if (pl.length !== 16 || !decoded.ok) return;
    if (isRemote(pl)) {
      this.drone.sticks = { throttle: pl[4], yaw: pl[5], pitch: pl[6], roll: pl[7] };
      this.drone.speed = (pl[12] & 3) + 1;
      this.drone.buttons = decoded.kind === "remote" ? decoded.fields.find((f) => f.name === "buttons")?.value.split(",").filter((s) => s && s !== "-") ?? [] : [];
      this.drone.lastRemoteMs = t;
    } else if (pl[0] === 0xa0) {
      const st = decoded.fields.find((f) => f.name === "flight state")?.value;
      if (st) {
        this.drone.flightState = st;
        this.lastFlightMs = t;
      }
    }
  }
}
