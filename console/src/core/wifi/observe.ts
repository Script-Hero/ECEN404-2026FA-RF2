// Things the console can read off traffic it already receives but that aren't drone
// protocol messages: the pilot's device (from client->drone frames), the names its
// phone looks up (plain DNS on the drone's open network), and how long the drone has
// been switched on (camera clock in the video info block, KNOWLEDGE §3).

// The camera's microsecond clock (info block offset 32) does not start at zero: after
// the two power-ons in captures/session_20260922_025114 the first frames read 2861.4 s
// and 2868.8 s, so power-on is about 2860 s. It is a u32, so it wraps every 71.6 min.
export const CAMERA_BOOT_OFFSET_S = 2860;
const U32_US_S = 4294.967296;

// Seconds since the drone was switched on, from the camera clock (estimate, +-10 s).
export function cameraUptimeS(cameraUs: number): number {
  const s = cameraUs / 1e6 - CAMERA_BOOT_OFFSET_S;
  return ((s % U32_US_S) + U32_US_S) % U32_US_S;
}

// A locally administered MAC (bit 1 of the first byte) is what phones use when they
// randomise their address per network.
export function isRandomMac(mac: string): boolean {
  return (parseInt(mac.slice(0, 2), 16) & 0x02) !== 0;
}

// The first question name of a DNS query (not a response), or null. The payload may be
// cut at 256 bytes by the firmware; a name that runs past the end returns null.
export function dnsQueryName(p: Uint8Array): string | null {
  if (p.length < 17) return null;
  if (p[2] & 0x80) return null; // QR = response
  if (((p[4] << 8) | p[5]) < 1) return null; // no question
  const labels: string[] = [];
  let o = 12;
  for (;;) {
    if (o >= p.length) return null;
    const n = p[o++];
    if (n === 0) break;
    if (n > 63 || o + n > p.length) return null; // compression pointer or truncated
    let s = "";
    for (let i = 0; i < n; i++) {
      const c = p[o + i];
      if (c < 0x21 || c > 0x7e) return null;
      s += String.fromCharCode(c);
    }
    labels.push(s);
    o += n;
  }
  return labels.length ? labels.join(".").toLowerCase() : null;
}

export function fmtDuration(s: number): string {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
