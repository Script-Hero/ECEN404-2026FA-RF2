// Observed drone/pilot state: a passive read-out only. Wi-Fi 0x66 gives battery and
// flying/landed; the video info block (or the beacon) gives time since power-on; the
// client's frames give the pilot's device and signal; nRF a0 gives flight state; the
// sticks, speed and buttons come from nRF e2 or the phone app's Wi-Fi control packets. There are no controls here — the console never sends to the drone.
import { useStore } from "../store.js";
import { fmtDuration } from "../../core/wifi/observe.js";

function StickGauge({ x, y, label }: { x: number; y: number; label: string }) {
  // x,y are 0..255 stick bytes, 128 centre. Map to a -1..1 crosshair.
  const nx = (x - 128) / 128;
  const ny = (y - 128) / 128;
  const cx = 30 + nx * 24;
  const cy = 30 - ny * 24; // up = higher value
  return (
    <div className="gauge">
      <svg viewBox="0 0 60 60">
        <rect x="1" y="1" width="58" height="58" fill="none" stroke="var(--rule-strong)" vectorEffect="non-scaling-stroke" />
        <line x1="30" y1="6" x2="30" y2="54" stroke="var(--rule)" vectorEffect="non-scaling-stroke" />
        <line x1="6" y1="30" x2="54" y2="30" stroke="var(--rule)" vectorEffect="non-scaling-stroke" />
        <circle cx={cx} cy={cy} r="3.5" fill="var(--tx)" />
      </svg>
      <div className="cap">{label}</div>
    </div>
  );
}

// Sticks older than this are not shown as live.
const CONTROL_FRESH_MS = 2000;

export function DroneStatePane() {
  const drone = useStore((s) => s.drone);
  const nowMs = useStore((s) => s.nowMs);
  const stale = useStore((s) => s.rows.find((r) => r.selected)?.status === "lost");
  const managed = useStore((s) => s.surveyCapable);
  const controllerLocked = useStore((s) => s.surveyCurrent && s.survey?.mode === 1);
  const battery = drone.battery;
  const low = battery !== null && battery <= 3.3;

  // Legacy recordings have one combined stick display. A selected controller link
  // must never borrow the phone's sticks, even if the phone was heard more recently.
  const wifi = drone.wifiControl;
  const wifiFresh = wifi !== null && nowMs - wifi.t < CONTROL_FRESH_MS;
  const nrfFresh = drone.sticks !== null && nowMs - drone.lastRemoteMs < CONTROL_FRESH_MS;
  const useWifi = !managed && wifi !== null && (wifiFresh || !drone.sticks) && !(nrfFresh && !wifiFresh);
  const sticks = useWifi ? wifi.sticks : drone.sticks;
  const speed = useWifi ? wifi.speed : drone.speed;
  const buttons = useWifi ? wifi.flags : drone.buttons;
  const stickSrc = useWifi ? "phone app, Wi-Fi 66 14" : "remote, nRF e2";

  const uptime =
    drone.cameraUptimeS !== null
      ? { s: drone.cameraUptimeS + (nowMs - drone.cameraSeenMs) / 1000, src: "camera clock" }
      : drone.beaconUptimeS !== null
        ? { s: drone.beaconUptimeS + (nowMs - drone.beaconSeenMs) / 1000, src: "beacon" }
        : null;

  const pilot = drone.pilot;
  const pilotFresh = pilot !== null && nowMs - pilot.lastMs < 10_000;
  const diff = pilot && drone.droneRssi !== null ? Math.round(pilot.rssi - drone.droneRssi) : null;

  return (
    <div className="pane">
      <div className="pane-head">
        <span className="title">Drone state</span>
        <span>observed · read-only</span>
      </div>
      <div className="pane-body state-body">
        <div className="state">
          <div className="row">
            <div>
              <div className="lbl">Wi-Fi telemetry (0x66){stale ? " (stale)" : ""}</div>
              <div className={"big" + (stale ? " muted" : "")}>
                {drone.isFly === null ? <span className="muted">no status</span> : drone.isFly ? "FLYING" : "LANDED"}
              </div>
            </div>
            <div style={{ textAlign: "center" }}>
              <div className="lbl" title={uptime ? `from the ${uptime.src}; an estimate` : "needs video or a beacon"}>
                switched on for
              </div>
              <div className={"big" + (stale ? " muted" : "")}>
                {uptime ? `≈ ${fmtDuration(uptime.s)}` : <span className="muted">—</span>}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div className="lbl">battery</div>
              <div className={"big " + (stale ? "muted" : low ? "bad" : "")}>
                {battery === null ? <span className="muted">—</span> : `${battery.toFixed(1)} V`}
              </div>
            </div>
          </div>

          <div>
            <div className="lbl">pilot's device (from its Wi-Fi frames to the drone)</div>
            {pilot ? (
              <div className={"pilot" + (pilotFresh ? "" : " muted")}>
                <div>
                  <b>{pilot.mac}</b>
                  {pilot.randomMac ? " (randomised: a phone)" : ""} · {pilot.ip}
                </div>
                <div>
                  signal <b>{Math.round(pilot.rssi)} dBm</b>
                  {drone.droneRssi !== null && (
                    <>
                      {" "}· drone <b>{Math.round(drone.droneRssi)} dBm</b>
                      {diff !== null && Math.abs(diff) >= 3 && (
                        <> · {diff > 0 ? "pilot" : "drone"} is {Math.abs(diff)} dB stronger here</>
                      )}
                    </>
                  )}
                </div>
                {pilot.names.length > 0 && (
                  <div className="names" title="hostnames the device looked up over the drone's open Wi-Fi (plain DNS)">
                    looks up: {pilot.names.slice(0, 4).join(", ")}
                  </div>
                )}
              </div>
            ) : (
              <div className="muted">no client heard</div>
            )}
            {managed && wifi && (
              <div className="pilot muted">
                Phone sticks{wifiFresh ? "" : " (last heard)"} · throttle {wifi.sticks.throttle}, yaw {wifi.sticks.yaw},
                {" "}pitch {wifi.sticks.pitch}, roll {wifi.sticks.roll} · speed {wifi.speed}
                {wifi.flags.length > 0 && ` · ${wifi.flags.join(", ")}`}
              </div>
            )}
          </div>

          <div className={"row" + (managed ? " remote-head" : "")}>
            <div>
              <div className="lbl">{managed ? "Selected nRF link · flight state" : "nRF flight state (a0, remote link)"}</div>
              <div className="big">{drone.flightState ?? <span className="muted">—</span>}</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div className="lbl">speed</div>
              <div className="big">{speed ?? <span className="muted">—</span>}</div>
            </div>
          </div>

          <div className="sticks">
            <div className="lbl">{managed ? "Selected nRF sticks" : `pilot sticks${sticks ? ` (${stickSrc})` : ""}`}</div>
            {sticks ? (
              <div className="gauges">
                <StickGauge x={sticks.yaw} y={sticks.throttle} label="throttle / yaw" />
                <StickGauge x={sticks.roll} y={sticks.pitch} label="pitch / roll" />
              </div>
            ) : (
              <div className="muted">{!managed ? "no remote or phone control heard" :
                controllerLocked ? "No recent sticks attributable to this link" : "No confirmed controller lock"}</div>
            )}
          </div>

          <div>
            <div className="lbl">active buttons</div>
            {buttons.length ? (
              <div className="chips">
                {buttons.map((b) => (
                  <span key={b} className="chip">{b}</span>
                ))}
              </div>
            ) : (
              <div className="muted">{managed && !sticks ? "—" : "none"}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
