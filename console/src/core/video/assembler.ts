// Reassemble VIDEO_PART payloads (same frameId) into a JPEG, mirroring the drone's
// '@@' frame format (KNOWLEDGE §3): concatenate parts in idx order, drop the 44-byte
// info block, and cut from the first ff d8 ff to the last ff d9. A VIDEO_END with the
// partial flag delivers only the leading run of packets, so the tail is missing and
// only the top of the picture decodes. A part lost on the serial link is handled the
// same way: the frame is cut at the first gap and shown as partial.
export interface AssembledFrame {
  frameId: number;
  src: string;
  jpeg: Uint8Array; // may be truncated (no ff d9) when partial
  partial: boolean;
  ctr: number;
  cameraUs: number | null; // camera clock from the info block (offset 32), if part 0 has one
}

function indexOfSeq(b: Uint8Array, seq: number[], from = 0): number {
  outer: for (let i = from; i + seq.length <= b.length; i++) {
    for (let k = 0; k < seq.length; k++) if (b[i + k] !== seq[k]) continue outer;
    return i;
  }
  return -1;
}

function lastIndexOfSeq(b: Uint8Array, seq: number[]): number {
  outer: for (let i = b.length - seq.length; i >= 0; i--) {
    for (let k = 0; k < seq.length; k++) if (b[i + k] !== seq[k]) continue outer;
    return i;
  }
  return -1;
}

// parts: idx -> payload bytes (info block on part 0). Returns null if part 0 is
// missing or no SOI is found.
export function assemble(
  frameId: number,
  src: string,
  parts: (Uint8Array | undefined)[],
  got: number,
  partial: boolean,
  ctr: number,
): AssembledFrame | null {
  // Keep the contiguous run 0..k-1: nothing after a gap decodes (no restart markers).
  let k = 0;
  let total = 0;
  while (k < got && parts[k]) total += parts[k++]!.length;
  if (k === 0) return null;
  if (k < got) partial = true;
  const blob = new Uint8Array(total);
  let o = 0;
  for (let i = 0; i < k; i++) {
    blob.set(parts[i]!, o);
    o += parts[i]!.length;
  }
  const start = indexOfSeq(blob, [0xff, 0xd8, 0xff]);
  if (start < 0) return null;
  const end = lastIndexOfSeq(blob, [0xff, 0xd9]);
  // Complete frame: cut to the last EOI. Partial: keep everything from SOI on.
  const jpeg = !partial && end > start ? blob.subarray(start, end + 2) : blob.subarray(start);
  // Info block: 00 00 01 a1 ..., u32 LE microsecond camera clock at offset 32.
  const hasInfo = start >= 44 && blob[0] === 0 && blob[1] === 0 && blob[2] === 1 && blob[3] === 0xa1;
  const cameraUs = hasInfo ? new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getUint32(32, true) : null;
  return { frameId, src, jpeg, partial, ctr, cameraUs };
}
