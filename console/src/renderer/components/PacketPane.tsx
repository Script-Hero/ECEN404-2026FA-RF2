// One packet pane: a virtualized-enough table (last N rows) with filter + pause, and
// a hex inspector for the selected row. Used for both the Wi-Fi and nRF panes.
import { useStore, type PaneKind } from "../store.js";
import { HexView } from "./HexView.js";
import { ControllerLinks } from "./ControllerLinks.js";
import type { PacketRow } from "../../core/session/session.js";

const dirClass = (d: PacketRow["dir"]) => (d === "in" ? "dir-in" : d === "out" ? "dir-out" : "muted");
const dirLabel = (d: PacketRow["dir"]) => (d === "in" ? "◀ rx" : d === "out" ? "tx ▶" : "· ");

export function PacketPane({ kind, title, hint }: { kind: PaneKind; title: string; hint: string }) {
  const rows = useStore((s) => (kind === "wifi" ? s.wifiRows : s.nrfRows));
  const paused = useStore((s) => s.paused[kind]);
  const filter = useStore((s) => s.filter[kind]);
  const selectedId = useStore((s) => s.selected[kind]);
  const setPaused = useStore((s) => s.setPaused);
  const setFilter = useStore((s) => s.setFilter);
  const select = useStore((s) => s.select);

  const selected = rows.find((r) => r.id === selectedId) ?? null;

  return (
    <div className="pane">
      <div className="pane-head">
        <span className="title">{title}</span>
        <span>{hint}</span>
        <span className="spacer" />
        <input
          className="filter"
          placeholder="filter…"
          value={filter}
          onChange={(e) => setFilter(kind, e.target.value)}
        />
        <button onClick={() => setPaused(kind, !paused)}>{paused ? "resume" : "pause"}</button>
      </div>
      {kind === "nrf" && <ControllerLinks />}
      <div className="pane-body">
        {rows.length === 0 ? (
          <div className="empty">no packets yet</div>
        ) : (
          <table className="rows">
            <thead>
              <tr>
                <th style={{ width: 64 }}>t (s)</th>
                <th style={{ width: 44 }}>dir</th>
                <th style={{ width: 96 }}>type</th>
                <th>decoded</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice().reverse().map((r) => (
                <tr key={r.id} className={r.id === selectedId ? "sel" : ""} onClick={() => select(kind, r.id)}>
                  <td className="muted">{(r.t / 1000).toFixed(2)}</td>
                  <td className={dirClass(r.dir)}>{dirLabel(r.dir)}</td>
                  <td className="kind">{r.decoded.kind}</td>
                  <td className={r.decoded.ok === false ? "bad" : "muted"}>{r.decoded.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {selected && <HexView raw={selected.raw} decoded={selected.decoded} />}
    </div>
  );
}
