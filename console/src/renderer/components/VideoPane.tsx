// Video pane: the decoded JPEG stream plus the source table. Every drone the U3
// scanner hears is a row; clicking one locks U2 onto it (SELECT_SOURCE).
import { useStore } from "../store.js";
import { attachVideoCanvas } from "../videoCanvas.js";
import { fmtDuration } from "../../core/wifi/observe.js";

export function VideoPane() {
  const hasVideo = useStore((s) => s.hasVideo);
  const info = useStore((s) => s.videoInfo);
  const stats = useStore((s) => s.stats);
  const rows = useStore((s) => s.rows);
  const switchingTo = useStore((s) => s.switchingTo);
  const selectSource = useStore((s) => s.selectSource);
  const clearSelection = useStore((s) => s.clearSelection);

  const fps = stats ? stats.videoSent : 0;
  const sel = rows.find((r) => r.selected);
  const lost = sel?.status === "lost";
  return (
    <div className="pane">
      <div className="pane-head">
        <span className="title">Video</span>
        <span>1184×656</span>
        <span className="spacer" />
        <span>{typeof fps === "number" ? `${fps} fps` : ""}</span>
        {info?.partial && <span className="dir-out">partial</span>}
      </div>
      <div className="pane-body" style={{ overflow: "hidden" }}>
        <div className="videowrap">
          <div className="videobox">
            {switchingTo ? (
              <div className="novideo">switching to {switchingTo}…</div>
            ) : hasVideo ? (
              <>
                <canvas ref={attachVideoCanvas} className={lost ? "stale" : ""} />
                {info && (
                  <div className="overlay">
                    frame #{info.frameId}
                    {info.partial ? ` · top ${info.freshPct}% new, rest from the last full frame` : ""}
                  </div>
                )}
                {lost && <div className="lostmark">signal lost</div>}
              </>
            ) : (
              <div className="novideo">{lost ? "signal lost" : "waiting for a locked video source…"}</div>
            )}
          </div>
          <div className="sources">
            <table className="rows">
              <thead>
                <tr>
                  <th>source</th>
                  <th style={{ width: 26 }}>ch</th>
                  <th style={{ width: 34 }}>rssi</th>
                  <th style={{ width: 40 }}>pkts</th>
                  <th style={{ width: 62 }}>
                    {sel ? (
                      <button className="unlock" title="unlock: show every drone again" onClick={clearSelection}>
                        unlock
                      </button>
                    ) : (
                      "status"
                    )}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td className="muted" colSpan={5}>none</td>
                  </tr>
                )}
                {rows.map((r) => (
                  <tr
                    key={r.mac}
                    className={(r.selected ? "sel " : "") + "pick"}
                    title={
                      r.selected
                        ? "locked on this drone"
                        : r.status === "idle"
                          ? "switched on but not streaming (seen by its beacon); click to wait on its channel"
                          : "click to lock onto this drone"
                    }
                    onClick={() => !r.selected && selectSource(r.mac, r.ch)}
                  >
                    <td className={r.selected ? "kind" : ""}>
                      {r.mac}
                      {r.known ? " ★" : ""}
                      {(r.ssid || r.uptimeS !== null) && (
                        <div className="muted ssid">
                          {r.ssid}
                          {r.uptimeS !== null ? `${r.ssid ? " · " : ""}on ${fmtDuration(r.uptimeS)}` : ""}
                        </div>
                      )}
                    </td>
                    <td className="muted">{r.ch || "—"}</td>
                    <td className="muted">{r.rssi || "—"}</td>
                    <td className="muted">{r.vid}</td>
                    <td className={r.status === "lost" ? "bad" : "muted"}>
                      {r.status === "lost"
                        ? `lost · ${Math.round((r.lostForMs ?? 0) / 1000)} s`
                        : r.status === "idle"
                          ? "on, no video"
                          : "live"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
