// Bridges the renderer to the main process for session recording and replay loading.
// No radio or drone access; the renderer talks to the ESP32 directly over Web Serial.
import { contextBridge, ipcRenderer } from "electron";
import type { PortChoice } from "./core/serial/esp32usb.js";

contextBridge.exposeInMainWorld("bridge", {
  recStart: (): Promise<string> => ipcRenderer.invoke("rec:start"),
  recChunk: (tMs: number, hex: string): Promise<void> => ipcRenderer.invoke("rec:chunk", tMs, hex),
  recStop: (): Promise<string | null> => ipcRenderer.invoke("rec:stop"),
  replayLoad: (path: string): Promise<string> => ipcRenderer.invoke("replay:load", path),
  // Several ESP32s plugged in: main asks which to open; answer with its portId ("" = cancel).
  onChoosePort: (cb: (ports: PortChoice[]) => void): void => {
    ipcRenderer.on("serial:choose", (_e, ports: PortChoice[]) => cb(ports));
  },
  choosePort: (portId: string): void => ipcRenderer.send("serial:chosen", portId),
});
