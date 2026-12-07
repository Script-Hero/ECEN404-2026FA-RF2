// Top status bar: connection, firmware, lock/channel, RSSI, link rate, link errors, queue drops,
// nRF rate, and the connect/replay/record controls.
import { useRef } from "react";
import { useStore } from "../store.js";

const LOCK = ["SEARCH", "LOCKED", "MANUAL", "STA", "LOST"];

const num = (v: unknown): number => (typeof v === "number" ? v : 0);

export function StatusBar() {
  const s = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const stats = s.stats;
  const kbps = (s.health.bytesPerSec / 1024).toFixed(1);

  const onReplayFile = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    await s.connectReplayText(text, f.name);
  };

  return (
    <>
      <div className="statusbar">
        <span className="sb-item">
          <span className={"dot " + (s.connected ? "up" : "down")} />
          <b>{s.mode === "off" ? "disconnected" : s.label}</b>
        </span>
        {s.hello && <span className="sb-item">fw <b>{s.hello.fw}</b></span>}
        {stats && (
          <>
            <span className="sb-item">ch <b>{stats.ch}</b> {LOCK[stats.lock as number] ?? ""}</span>
            <span className="sb-item">src <b>{stats.srcs}</b>/{stats.conf}</span>
            <span className="sb-item">RSSI <b>{stats.rssi}</b> dBm</span>
            {num(stats.seqNew) > 0 && (
              <span
                className="sb-item"
                title="802.11 packets heard / sent by the drone on the video stream, from sequence numbers; retries: share of the drone's frames it had to resend to its own client; bad FCS: frames from the drone that reached the radio corrupted"
              >
                air <b>{Math.round((100 * num(stats.seqNew)) / (num(stats.seqNew) + num(stats.seqGap)))}%</b>
                {num(stats.retry) > 0 && num(stats.framesData) > 0 && (
                  <> rty <b>{Math.round((100 * num(stats.retry)) / num(stats.framesData))}%</b></>
                )}
                {num(stats.fcsFail) > 0 && <> fcs <b>{num(stats.fcsFail)}</b></>}
              </span>
            )}
            <span className="sb-item">nRF <b>{stats.nrfPkts}</b> p/s (ch {stats.nrfCh})</span>
            <span className="sb-item">qdrop <b>{stats.qDrop}</b></span>
          </>
        )}
        <span className="sb-item">link <b>{kbps}</b> KB/s</span>
        {(s.health.crcErrors > 0 || s.health.cobsErrors > 0 || s.health.overflows > 0) && (
          <span className="sb-item bad">
            crc {s.health.crcErrors} cobs {s.health.cobsErrors} ovf {s.health.overflows}
          </span>
        )}
        {(s.lineErrors.BufferOverrunError ?? 0) > 0 && (
          <span className="sb-item bad">overrun {s.lineErrors.BufferOverrunError}</span>
        )}
        <span className="spacer" />
        {s.recording && <span className="sb-item"><span className="dot rec" />REC</span>}
        <div className="controls" style={{ display: "flex", gap: 6 }}>
          {s.mode === "off" ? (
            <>
              <button onClick={() => s.connectLive()}>Connect ESP32</button>
              <button onClick={() => fileRef.current?.click()}>Open replay…</button>
            </>
          ) : (
            <button onClick={() => s.disconnect()}>Disconnect</button>
          )}
          <button onClick={() => s.toggleRecord()} disabled={s.mode !== "live"}>
            {s.recording ? "Stop rec" : "Record"}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".dcap,.txt"
          style={{ display: "none" }}
          onChange={(e) => onReplayFile(e.target.files?.[0])}
        />
      </div>
      {s.error && <div className="banner">error: {s.error}</div>}
      {s.portChoices && (
        <div className="port-chooser-backdrop" onClick={() => s.choosePort(null)}>
          <div className="port-chooser" onClick={(e) => e.stopPropagation()}>
            <b>Several ESP32s are plugged in. Which one?</b>
            {s.portChoices.map((p) => (
              <button key={p.portId} onClick={() => s.choosePort(p.portId)}>
                <b>{p.name}</b>
                {p.detail && <span className="port-detail">{p.detail}</span>}
              </button>
            ))}
            <button className="port-cancel" onClick={() => s.choosePort(null)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}
