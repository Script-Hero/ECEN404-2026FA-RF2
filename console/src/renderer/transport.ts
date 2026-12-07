// Byte sources for the session. Live: Web Serial to the ESP32 (read-only use; we
// never write drone commands, only the receiver-config bytes the app chooses to send).
// Replay: a recorded .dcap file played back at its original timing. All RF is on the
// ESP32; these transports only move bytes over USB or from a file.

export interface Transport {
  readonly label: string;
  start(onBytes: (b: Uint8Array) => void): Promise<void>;
  stop(): Promise<void>;
  // Optional: send receiver-config bytes (HELLO, SET_CHANNEL, ...). Absent in replay.
  send?(b: Uint8Array): Promise<void>;
  // Optional: serial line errors seen so far, by Web Serial error name. Absent in replay.
  readonly lineErrors?: Readonly<Record<string, number>>;
}

import { ESP32_USB } from "../core/serial/esp32usb.js";

// Must match LINK_BAUD in firmware/drone_console/src/link.h: 3 Mbaud on the console
// PCB's FT232R, 921600 on the devkit's CP2102 (Silicon Labs), which can't go faster.
const BAUD = 3000000;
const CP210X_BAUD = 921600;
const baudFor = (info: { usbVendorId?: number }) => (info.usbVendorId === 0x10c4 ? CP210X_BAUD : BAUD);
// Web Serial's default read buffer is 255 bytes. At 3 Mbaud that fills in ~0.9 ms, so
// any renderer stall stopped the browser reading the tty; the kernel then throttled
// the FT232R and its 256-byte FIFO overran (dmesg: "ttyUSB0: N input overrun(s)"),
// dropping runs of 100-1000 bytes several times a second. 1 MiB covers ~5 s of stall.
const BUFFER_SIZE = 1 << 20;

// Minimal Web Serial typings (not in older DOM libs).
interface SerialPortLike {
  open(o: { baudRate: number; bufferSize?: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}
interface SerialLike {
  requestPort(o?: unknown): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

function serial(): SerialLike {
  const s = (navigator as unknown as { serial?: SerialLike }).serial;
  if (!s) throw new Error("Web Serial is not available in this environment");
  return s;
}

export class WebSerialTransport implements Transport {
  label = "serial";
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private stopped = false;
  lineErrors: Record<string, number> = {};

  // Always go through requestPort: the main process auto-selects the ESP32 by USB id
  // (no prompt) and prepares its tty on Linux before granting it.
  async pick(): Promise<void> {
    try {
      this.port = await serial().requestPort({
        filters: ESP32_USB.map((id) => ({ usbVendorId: id.vendorId, usbProductId: id.productId })),
      });
    } catch {
      throw new Error("ESP32 not found: plug in the board (CP2102/CH340 USB serial)");
    }
    const info = this.port.getInfo();
    this.label = `serial ${info.usbVendorId?.toString(16) ?? "?"}:${info.usbProductId?.toString(16) ?? "?"}`;
  }

  async start(onBytes: (b: Uint8Array) => void): Promise<void> {
    if (!this.port) await this.pick();
    await this.port!.open({ baudRate: baudFor(this.port!.getInfo()), bufferSize: BUFFER_SIZE });
    this.stopped = false;
    this.lineErrors = {};
    const port = this.port!;
    (async () => {
      // A line error (BreakError, FramingError, ParityError, BufferOverrunError) errors
      // the current stream and Web Serial puts a fresh one in port.readable; keep
      // reading from it. The console PCB's FTDI delivers a break right after open.
      // Only a lost device (readable becomes null) or stop() ends the loop.
      while (!this.stopped && port.readable) {
        const reader = port.readable.getReader();
        this.reader = reader;
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return; // stop() cancelled the reader
            if (value) onBytes(value);
          }
        } catch (e) {
          // Line error: count it (shown in the status bar) and retry on the new stream.
          // Device loss: the loop condition ends it.
          const name = e instanceof Error ? e.name : "Error";
          this.lineErrors[name] = (this.lineErrors[name] ?? 0) + 1;
        } finally {
          reader.releaseLock();
        }
      }
    })();
  }

  async send(b: Uint8Array): Promise<void> {
    if (!this.port?.writable) throw new Error("Serial port is not writable");
    const w = this.port.writable.getWriter();
    try {
      await w.write(b);
    } finally {
      w.releaseLock();
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* ignore */
    }
    this.reader = null;
    try {
      await this.port?.close();
    } catch {
      /* ignore */
    }
  }
}

export class ReplayTransport implements Transport {
  label: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  constructor(private readonly text: string, name: string) {
    this.label = `replay ${name}`;
  }

  async start(onBytes: (b: Uint8Array) => void): Promise<void> {
    const lines = this.text.split("\n").filter((l) => l && !l.startsWith("#"));
    const events = lines.map((l) => {
      const sp = l.indexOf(" ");
      return { t: Number(l.slice(0, sp)), hex: l.slice(sp + 1) };
    });
    this.stopped = false;
    const t0 = performance.now();
    const base = events.length ? events[0].t : 0;
    let i = 0;
    const tick = () => {
      if (this.stopped) return;
      const now = performance.now() - t0;
      while (i < events.length && events[i].t - base <= now) {
        const e = events[i++];
        const bytes = new Uint8Array(e.hex.length >> 1);
        for (let k = 0; k < bytes.length; k++) bytes[k] = parseInt(e.hex.substr(k * 2, 2), 16);
        onBytes(bytes);
      }
      if (i < events.length) this.timer = setTimeout(tick, 5);
    };
    tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
