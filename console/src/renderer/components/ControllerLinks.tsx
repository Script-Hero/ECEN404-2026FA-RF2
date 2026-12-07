import { controllerKey } from "../../core/protocol/messages.js";
import { CONTROLLER_LOST_MS } from "../../core/session/session.js";
import { useStore } from "../store.js";

export function ControllerLinks() {
  const { mode, hello, survey, surveyCapable, surveyAt, surveyCurrent, nowMs,
    controllerError, controllerPending, selectController } = useStore();
  const live = mode === "live";
  const canSelect = live && surveyCurrent && !controllerPending;
  const elapsed = Math.max(0, nowMs - surveyAt);
  const selected = survey?.rows[survey.selectedIndex];
  let status: string;
  if (!survey) {
    status = !surveyCapable && hello ? "Survey unavailable on this receiver" : "No survey report";
  } else if (!surveyCurrent) {
    status = "Waiting for a fresh report";
  } else if (survey.mode === 1 && selected) {
    status = `Locked${selected.ageMs + elapsed >= CONTROLLER_LOST_MS ? " · signal lost" : ""} · discovery paused`;
  } else if (survey.mode === 2) {
    status = "Discovery paused · other receiver mode";
  } else {
    status = survey.recentEvidence ? "Surveying · controller traffic heard" : "Surveying · no recent controller traffic";
  }

  return (
    <section className="controller-links" aria-label="Controller links">
      <div className="controller-head controls">
        <b>Controller links</b>
        <span className="muted" role="status">{status}</span>
        {mode === "replay" && <span className="replay-tag">replay</span>}
        {live && survey && survey.mode !== 0 && (
          <button disabled={!canSelect} onClick={() => selectController(null)}>
            {survey.mode === 1 ? "Unlock" : "Resume survey"}
          </button>
        )}
      </div>
      {survey && <>
        <p className="survey-note">Independent of Wi-Fi. Remotes with the same address and hop cycle share one row.</p>
        {survey.rows.length ? <table className="rows">
          <thead><tr><th>Address</th><th>Hop cycle</th><th>Last heard</th><th>Samples</th><th>Selection</th></tr></thead>
          <tbody>{survey.rows.map((row, i) => {
            const key = controllerKey(row);
            const locked = i === survey.selectedIndex;
            return <tr key={key} className={locked ? "sel" : ""}>
              <td>{row.address.toUpperCase()}</td><td>{row.hops.join(" → ")}</td>
              <td>{((row.ageMs + elapsed) / 1000).toFixed(1)} s</td><td>{row.samples}</td>
              <td className="controls">{locked ? "selected" : live ? (
                <button disabled={!canSelect} aria-label={`Lock ${row.address}, hops ${row.hops.join(", ")}`}
                  onClick={() => selectController(key)}>Lock</button>
              ) : "—"}</td>
            </tr>;
          })}</tbody>
        </table> : <div className="survey-note">No confirmed hop cycles yet.</div>}
      </>}
      {controllerPending && <div className="survey-note" role="status">Waiting for selection confirmation…</div>}
      {controllerError && <div className="survey-note bad" role="alert">{controllerError}</div>}
    </section>
  );
}
