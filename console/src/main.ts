// Electron main process. Creates the window, selects the ESP32 serial port by its
// USB VID:PID (asking the renderer which one if several are plugged in), and writes session recordings to disk. It does no radio work and
// never touches the drone; all RF is on the ESP32, reached over Web Serial from the
// renderer.
import { app, BrowserWindow, ipcMain } from "electron";
import { mkdir, readFile } from "node:fs/promises";
import { createWriteStream, type WriteStream } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { esp32Ports, portChoice } from "./core/serial/esp32usb.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Injected by the Forge Vite plugin.
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

let win: BrowserWindow | null = null;

// A pending "which ESP32?" question to the renderer, answered over serial:chosen.
let answerChoice: ((portId: string) => void) | null = null;

ipcMain.on("serial:chosen", (_e, portId: string) => {
  const answer = answerChoice;
  answerChoice = null;
  answer?.(portId);
});

// Resolves to the portId to grant, or "" if there is no ESP32 or the user cancels.
function chooseEsp32(portList: Electron.SerialPort[], wc: Electron.WebContents): Promise<string> {
  const ports = esp32Ports(portList);
  if (ports.length <= 1) return Promise.resolve(ports[0]?.portId ?? "");
  answerChoice?.(""); // a newer request supersedes an unanswered one
  return new Promise((resolve) => {
    answerChoice = resolve;
    wc.send("serial:choose", ports.map(portChoice));
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#0e1013",
    title: "Drone Radio Console",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const session = win.webContents.session;

  // Grant Web Serial to our own renderer.
  session.setPermissionCheckHandler((_wc, permission) => permission === "serial");
  session.on("select-serial-port", async (event, portList, wc, callback) => {
    event.preventDefault();
    // Only ever grant an ESP32; "" makes requestPort reject, which the UI reports.
    const portId = await chooseEsp32(portList, wc);
    const name = portList.find((p) => p.portId === portId)?.portName;
    if (!portId || process.platform !== "linux" || !name) {
      callback(portId);
      return;
    }
    // Chromium keeps the tty's existing VMIN, and pyserial (tools/*.py) leaves VMIN=0.
    // Then an empty read() returns 0, which Chromium takes as "device has been lost"
    // and the app gets no data. Restore the tty default (VMIN=1) before granting.
    execFile("stty", ["-F", `/dev/${name}`, "min", "1", "time", "0"], () => callback(portId));
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }
  win.on("closed", () => (win = null));
}

// --- session recording (raw serial bytes with timestamps -> .dcap) ---------
// One write stream per recording: its writes land in call order. (Per-chunk
// appendFile calls ran concurrently and reordered chunks, corrupting frames.)
let recPath: string | null = null;
let recStream: WriteStream | null = null;

function closeRec(): Promise<void> {
  const s = recStream;
  recStream = null;
  return s ? new Promise((resolve) => s.end(resolve)) : Promise.resolve();
}

ipcMain.handle("rec:start", async () => {
  await closeRec();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = join(app.getPath("userData"), "captures");
  await mkdir(dir, { recursive: true });
  recPath = join(dir, `console_${stamp}.dcap`);
  recStream = createWriteStream(recPath);
  recStream.write(`#dcap1 ${new Date().toISOString()}\n`);
  return recPath;
});

// Each chunk logged as "<ms> <hexbytes>\n" so replay can reproduce the timing.
ipcMain.handle("rec:chunk", (_e, tMs: number, hex: string) => {
  recStream?.write(`${tMs} ${hex}\n`);
});

ipcMain.handle("rec:stop", async () => {
  const p = recPath;
  recPath = null;
  await closeRec();
  return p;
});

ipcMain.handle("replay:load", async (_e, path: string) => {
  return readFile(path, "utf8");
});

app.whenReady().then(createWindow);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
