// Shared types and formatting helpers for the decoded views.

// A named byte-range within a packet, used by the hex inspector to highlight and
// label fields. off/len are byte offsets into the packet the field belongs to.
export interface Field {
  off: number;
  len: number;
  name: string;
  value: string;
  unit?: string;
}

// A decoded packet for a table row plus its inspector.
export interface Decoded {
  kind: string; // e.g. "control", "status", "remote", "a0 drone"
  summary: string; // one-line description for the table
  fields: Field[]; // field map over the raw bytes
  ok?: boolean; // checksum / CRC validity, if the packet carries one
}

export function hex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

export function fromHex(s: string): Uint8Array {
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

export function mac(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(":");
}

export function ip(b: Uint8Array): string {
  return Array.from(b).join(".");
}
