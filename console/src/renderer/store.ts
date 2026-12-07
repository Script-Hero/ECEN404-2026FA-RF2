// App state store. Owns one Session, the active transport, and a ~12 Hz publish loop
// that copies session snapshots into React state. Also builds config frames to send
// to the ESP32 (receiver settings only) and drives recording/replay.
import { create } from "zustand";
import { Session, emptyDrone, type PacketRow, type DroneState, type LinkHealth, type SourceRow } from "../core/session/session.js";
import { showFrame, resetVideo } from "./videoCanvas.js";
import { frame } from "../core/protocol/frames.js";
import { MSG, encodeSelect, type NrfSurvey, type Stats } from "../core/protocol/messages.js";
import { fromHex } from "../core/decoded.js";
import { WebSerialTransport, ReplayTransport, type Transport } from "./transport.js";
import type { PortChoice } from "../core/serial/esp32usb.js";

interface Bridge {
  recStart(): Promise<string>;
  recChunk(tMs: number, hex: string): Promise<void>;
  recStop(): Promise<string | null>;
  replayLoad(path: string): Promise<string>;
  onChoosePort(cb: (ports: PortChoice[]) => void): void;
  choosePort(portId: string): void;
}
const bridge = (globalThis as unknown as { bridge?: Bridge }).bridge;

const VISIBLE_ROWS = 250; // rows kept in React state per pane (the ring holds more)

export type PaneKind = "wifi" | "nrf";

interface State {
  mode: "off" | "live" | "replay";
  label: string;
  connected: boolean;
  error: string | null;
  hello: { proto: number; caps: number; mac: string; fw: string } | null;
  stats: Stats | null;
  health: LinkHealth;
  lineErrors: Record<string, number>;
  rows: SourceRow[];
  selectedMac: string | null;
  switchingTo: string | null;
  surveyCapable: boolean;
  survey: NrfSurvey | null;
  surveyAt: number;
  surveyCurrent: boolean;
  controllerPending: boolean;
  controllerError: string | null;
  drone: DroneState;
  hasVideo: boolean; // a picture is on the video canvas (videoCanvas.ts)
  // freshPct: share of the picture (from the top) that the last frame renewed
  videoInfo: { partial: boolean; frameId: number; freshPct: number } | null;
  nowMs: number; // session clock at the last publish, for "x s ago" read-outs
  wifiRows: PacketRow[];
  nrfRows: PacketRow[];
  logs: { level: number; text: string; t: number }[];
  recording: boolean;
  // Set while several ESP32s are plugged in and the user must pick one.
  portChoices: PortChoice[] | null;
  // per-pane UI
  paused: Record<PaneKind, boolean>;
  filter: Record<PaneKind, string>;
  selected: Record<PaneKind, number | null>;
  // actions
  connectLive(): Promise<void>;
  choosePort(portId: string | null): void;
  connectReplayText(text: string, name: string): Promise<void>;
  disconnect(): Promise<void>;
  toggleRecord(): Promise<void>;
  setChannel(ch: number): void;
  setSnaps(on: boolean): void;
  setNrfMode(mode: number): void;
  selectSource(mac: string, ch: number): void;
  clearSelection(): void;
  selectController(key: string | null): void;
  setPaused(k: PaneKind, v: boolean): void;
  setFilter(k: PaneKind, v: string): void;
  select(k: PaneKind, id: number | null): void;
}

let session = new Session();
let transport: Transport | null = null;
let txSeq = 0;
let pumpTimer: ReturnType<typeof setInterval> | null = null;
let lastFrameId = -1;
// The port picked in the chooser for the connect in progress ("" = cancelled).
let chosenPort: PortChoice | null | "" = null;
const picked = (): PortChoice | null | "" => chosenPort; // read after an await (defeats TS narrowing)

export const useStore = create<State>((set, get) => {
  bridge?.onChoosePort((ports) => set({ portChoices: ports }));

  function onBytes(b: Uint8Array): void {
    session.feed(b);
    if (get().recording && bridge) {
      let hex = "";
      for (const x of b) hex += x.toString(16).padStart(2, "0");
      bridge.recChunk(Math.round(performance.now()), hex).catch(() => {});
    }
  }

  function publish(): void {
    session.expireControllerState();
    const h = session.health();
    const now = Date.now();
    const connected = session.lastByteMs > 0 && now - session.lastByteMs < 2000;
    let hasVideo = get().hasVideo;
    let videoInfo = get().videoInfo;
    const v = session.video;
    if (!v && hasVideo) {
      // The session dropped its picture (another drone was selected): clear ours too.
      resetVideo();
      hasVideo = false;
      videoInfo = null;
      lastFrameId = -1;
    } else if (v && v.frameId !== lastFrameId) {
      lastFrameId = v.frameId;
      showFrame(v);
      hasVideo = true;
      const freshPct = v.partial && v.freshH !== null && v.h ? Math.round((100 * v.freshH) / v.h) : 100;
      videoInfo = { partial: v.partial, frameId: v.frameId, freshPct };
    }
    const pick = (rows: PacketRow[], k: PaneKind) => {
      const f = get().filter[k].toLowerCase();
      const filtered = f ? rows.filter((r) => r.decoded.kind.includes(f) || r.decoded.summary.toLowerCase().includes(f)) : rows;
      return filtered.slice(-VISIBLE_ROWS);
    };
    set({
      connected,
      hello: session.hello,
      stats: session.stats,
      health: h,
      lineErrors: { ...transport?.lineErrors },
      rows: session.rows(),
      selectedMac: session.selectedMac,
      switchingTo: session.switchingTo,
      surveyCapable: session.surveyCapable,
      survey: session.survey,
      surveyAt: session.surveyAt,
      surveyCurrent: session.surveyCurrent,
      controllerPending: session.controllerRequest !== null,
      controllerError: session.controllerError,
      drone: { ...session.drone },
      hasVideo,
      videoInfo,
      nowMs: session.sessionMs(),
      wifiRows: get().paused.wifi ? get().wifiRows : pick(session.wifi.toArray(), "wifi"),
      nrfRows: get().paused.nrf ? get().nrfRows : pick(session.nrf.toArray(), "nrf"),
      logs: session.logs.toArray().slice(-40),
    });
  }

  function startPump(): void {
    if (!pumpTimer) pumpTimer = setInterval(publish, 80);
  }

  async function begin(t: Transport, mode: "live" | "replay"): Promise<void> {
    if (transport) await get().disconnect();
    session = new Session();
    lastFrameId = -1;
    resetVideo();
    transport = t;
    set({ mode, label: t.label, error: null, hasVideo: false, videoInfo: null });
    set({ wifiRows: [], nrfRows: [], selected: { wifi: null, nrf: null } });
    publish();
    try {
      await t.start((bytes) => { if (transport === t) onBytes(bytes); });
      if (transport !== t) return;
      startPump();
      // HELLO only: leave the receiver's default (or existing lock) intact.
      if (t.send) t.send(frame(MSG.HELLO, txSeq++, new Uint8Array(0))).catch(() => {});
    } catch (e) {
      if (transport === t) {
        transport = null;
        set({ error: e instanceof Error ? e.message : String(e), mode: "off" });
      }
    }
  }

  function sendConfig(type: number, payload: Uint8Array): void {
    if (transport?.send) transport.send(frame(type, txSeq++, payload)).catch(() => {});
  }

  return {
    mode: "off",
    label: "",
    connected: false,
    error: null,
    hello: null,
    stats: null,
    health: { crcErrors: 0, cobsErrors: 0, overflows: 0, bytesPerSec: 0 },
    lineErrors: {},
    rows: [],
    selectedMac: null,
    switchingTo: null,
    drone: emptyDrone(),
    surveyCapable: false,
    survey: null,
    surveyAt: 0,
    surveyCurrent: false,
    controllerPending: false,
    controllerError: null,
    hasVideo: false,
    videoInfo: null,
    nowMs: 0,
    wifiRows: [],
    nrfRows: [],
    logs: [],
    recording: false,
    portChoices: null,
    paused: { wifi: false, nrf: false },
    filter: { wifi: "", nrf: "" },
    selected: { wifi: null, nrf: null },

    async connectLive() {
      const t = new WebSerialTransport();
      chosenPort = null;
      try {
        await t.pick();
      } catch (e) {
        // Closing the chooser is not an error.
        set({ error: picked() === "" ? null : e instanceof Error ? e.message : String(e) });
        return;
      } finally {
        set({ portChoices: null });
      }
      // Two boards share a USB id, so name the tty that was picked.
      const p = picked();
      if (p) t.label = `serial ${p.name}`;
      await begin(t, "live");
    },
    choosePort(portId) {
      const choices = get().portChoices;
      chosenPort = (portId && choices?.find((c) => c.portId === portId)) || "";
      set({ portChoices: null });
      bridge?.choosePort(portId ?? "");
    },
    async connectReplayText(text, name) {
      await begin(new ReplayTransport(text, name), "replay");
    },
    async disconnect() {
      const closing = transport;
      transport = null;
      if (pumpTimer) {
        clearInterval(pumpTimer);
        pumpTimer = null;
      }
      set({ mode: "off", connected: false });
      session.reset();
      set({ wifiRows: [], nrfRows: [], selected: { wifi: null, nrf: null } });
      publish();
      await closing?.stop();
    },
    async toggleRecord() {
      if (!bridge) return;
      if (get().recording) {
        await bridge.recStop();
        set({ recording: false });
      } else {
        await bridge.recStart();
        set({ recording: true });
      }
    },
    setChannel(ch) {
      sendConfig(MSG.SET_CHANNEL, Uint8Array.of(ch));
    },
    setSnaps(on) {
      sendConfig(MSG.SNAPS, Uint8Array.of(on ? 1 : 0));
    },
    setNrfMode(mode) {
      sendConfig(MSG.NRF_MODE, Uint8Array.of(mode));
    },
    clearSelection() {
      // Unpin: U2 forwards every source again (and auto-pins the next one if U3 is up).
      sendConfig(MSG.SELECT_SOURCE, new Uint8Array(7));
    },
    selectSource(mac, ch) {
      // Lock U2 onto this drone; the session shows "switching" until its first frame.
      sendConfig(MSG.SELECT_SOURCE, encodeSelect(mac, ch));
      session.expectSwitch(mac);
      publish();
    },
    selectController(key) {
      if (get().mode !== "live" || !transport?.send) return;
      const receiver = session;
      const seq = txSeq & 0xffff;
      if (!receiver.requestController(key, seq)) return;
      txSeq++;
      const payload = key === null ? new Uint8Array(0) : fromHex(key);
      transport.send(frame(MSG.SELECT_CONTROLLER, seq, payload)).catch(() => {
        if (session === receiver) {
          receiver.controllerWriteFailed(seq);
          publish();
        }
      });
      publish();
    },
    setPaused(k, v) {
      set((s) => ({ paused: { ...s.paused, [k]: v } }));
    },
    setFilter(k, v) {
      set((s) => ({ filter: { ...s.filter, [k]: v } }));
    },
    select(k, id) {
      set((s) => ({ selected: { ...s.selected, [k]: id } }));
    },
  };
});
