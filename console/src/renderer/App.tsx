// Top-level layout: status bar over a 2x2 instrument grid.
import { StatusBar } from "./components/StatusBar.js";
import { VideoPane } from "./components/VideoPane.js";
import { DroneStatePane } from "./components/DroneStatePane.js";
import { PacketPane } from "./components/PacketPane.js";

export function App() {
  return (
    <div className="app">
      <StatusBar />
      <div className="grid">
        <VideoPane />
        <DroneStatePane />
        <PacketPane kind="wifi" title="Wi-Fi packets" hint="overheard 172.16.10.x UDP" />
        <PacketPane kind="nrf" title="nRF packets" hint="XN297 remote link" />
      </div>
    </div>
  );
}
