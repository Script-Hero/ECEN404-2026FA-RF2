// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hex } from "../src/core/decoded.js";
import { frame, unframe } from "../src/core/protocol/frames.js";
import { MSG } from "../src/core/protocol/messages.js";
import { ControllerLinks } from "../src/renderer/components/ControllerLinks.js";
import { DroneStatePane } from "../src/renderer/components/DroneStatePane.js";
import { useStore } from "../src/renderer/store.js";
import { WebSerialTransport } from "../src/renderer/transport.js";
import { A, B, packet, survey } from "./controllerWire.js";

let root: Root;
let screen: HTMLDivElement;
const state = useStore.getState;
const tick = () => act(() => { vi.advanceTimersByTime(80); });
const click = (label: string) => {
  const b = [...screen.querySelectorAll("button")].find((el) => el.textContent === label);
  if (!b) throw Error(`Missing button: ${label}`);
  act(() => b.click());
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  screen = document.createElement("div");
  root = createRoot(screen);
  act(() => root.render(<><ControllerLinks /><DroneStatePane /></>));
});
afterEach(async () => {
  await act(async () => { await state().disconnect(); root.unmount(); });
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

describe("controller receiver controls", () => {
  it("sends only receiver config, and waits for the reported selection (including a refused click)", async () => {
    let deliver!: (bytes: Uint8Array) => void;
    vi.spyOn(WebSerialTransport.prototype, "pick").mockResolvedValue();
    vi.spyOn(WebSerialTransport.prototype, "start").mockImplementation(async (cb) => { deliver = cb; });
    const write = vi.spyOn(WebSerialTransport.prototype, "send").mockResolvedValue();
    const sent = () => write.mock.calls.map(([wire]) => unframe(wire.subarray(0, -1)));
    await act(async () => { await state().connectLive(); });
    expect(sent().map((f) => f.type)).toEqual([MSG.HELLO]); // no automatic NRF_MODE follow
    deliver(survey(0, 0, 255, [A, B])); tick();
    expect(screen.textContent).toContain("Surveying · controller traffic heard");
    click("Lock");
    const first = sent().at(-1)!;
    expect(first.type).toBe(0x8d); expect(hex(first.payload)).toBe(A);
    expect(screen.textContent).toContain("Waiting for selection confirmation");
    expect(screen.querySelector("tr.sel")).toBeNull();
    const ack = (seq: number, cmdSeq: number, result: number) =>
      frame(MSG.CMD_ACK, seq, Uint8Array.of(MSG.SELECT_CONTROLLER, cmdSeq & 255, cmdSeq >> 8, result));
    deliver(ack(1, first.seq + 1, 1)); tick();
    expect(state().controllerPending).toBe(true);
    deliver(ack(2, first.seq, 1)); tick();
    expect(screen.textContent).toContain("Receiver refused");
    expect(screen.querySelector("tr.sel")).toBeNull();
    click("Lock");
    deliver(ack(3, sent().at(-1)!.seq, 0)); tick();
    expect(screen.querySelector("tr.sel")).toBeNull(); // even a successful ACK isn't a lock report
    deliver(survey(4, 1, 1, [B, A]));
    deliver(packet(5, 0x0d)); tick();
    expect(screen.querySelector("tr.sel")?.textContent).toContain("54 → 61 → 65 → 63");
    expect(screen.textContent).toContain("discovery paused");
    expect(screen.querySelectorAll(".gauge")).toHaveLength(2);
    click("Lock"); // B is the only unlocked row; a stale key must not replace A.
    const switchToB = sent().at(-1)!;
    expect(hex(switchToB.payload)).toBe(B);
    deliver(ack(6, switchToB.seq, 2)); tick();
    expect(screen.textContent).toContain("rejected the link key");
    expect(screen.querySelector("tr.sel")?.textContent).toContain("54 → 61 → 65 → 63");
    expect(screen.querySelectorAll(".gauge")).toHaveLength(2);
    deliver(survey(7, 1, 1, [B, A], 1001)); tick();
    expect(screen.textContent).toContain("signal lost");
    expect(screen.querySelectorAll(".gauge")).toHaveLength(0);
    click("Unlock");
    expect(sent().at(-1)?.payload.length).toBe(0);
    expect(screen.querySelector("tr.sel")).not.toBeNull();
    deliver(survey(8, 0, 255, [B])); tick();
    expect(screen.querySelector("tr.sel")).toBeNull();
    expect(screen.textContent).not.toContain("54 → 61 → 65 → 63");
  });

  it("replays the table, selected gauges, loss and unlock without HELLO or interactive controls", async () => {
    const capture = [
      [0, packet(10, 0x0d)], [100, survey(11, 1, 0, [A, B])], [101, packet(12, 0x0d)],
      [300, survey(13, 1, 0, [A, B], 1200)], [400, survey(14, 0, 255, [B])],
    ] as const;
    const text = capture.map(([t, wire]) => `${t} ${hex(wire)}`).join("\n");
    await act(async () => { await state().connectReplayText(text, "mid-lock.dcap"); });
    tick();
    expect(screen.querySelectorAll(".gauge")).toHaveLength(0);
    tick();
    expect(screen.querySelectorAll(".gauge")).toHaveLength(2);
    expect(screen.querySelector("tr.sel")).not.toBeNull();
    expect(screen.querySelectorAll("button")).toHaveLength(0);
    state().selectController(B); state().selectController(null);
    expect(state().controllerPending).toBe(false);
    tick(); tick();
    expect(screen.textContent).toContain("signal lost");
    expect(screen.querySelectorAll(".gauge")).toHaveLength(0);
    tick(); tick();
    expect(screen.textContent).toContain("Surveying");
    expect(screen.querySelector("tr.sel")).toBeNull();
    await act(async () => { await state().connectReplayText(`0 ${hex(packet(1, 0))}`, "legacy.dcap"); });
    tick();
    expect(state().survey).toBeNull();
    expect(screen.querySelectorAll(".gauge")).toHaveLength(2);
    expect(screen.textContent).not.toContain("Selected nRF sticks");
  });
});
