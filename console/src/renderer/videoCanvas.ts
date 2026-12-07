// Draws the video. Complete frames replace the picture. A partial frame (packets lost
// on the air) only has valid pixels in its top strip, so just that strip is pasted over
// the previous picture instead of showing a frame that turns grey part-way down.
// The picture lives in an off-screen canvas so it survives the pane re-rendering.
import type { VideoFrame } from "../core/session/session.js";

const backing = document.createElement("canvas");
let visible: HTMLCanvasElement | null = null;
let generation = 0;
let chain: Promise<void> = Promise.resolve();

function blit(): void {
  if (!visible || !backing.width) return;
  if (visible.width !== backing.width || visible.height !== backing.height) {
    visible.width = backing.width;
    visible.height = backing.height;
  }
  visible.getContext("2d")?.drawImage(backing, 0, 0);
}

export function attachVideoCanvas(el: HTMLCanvasElement | null): void {
  visible = el;
  blit();
}

export function resetVideo(): void {
  generation++;
  backing.width = 0;
  backing.height = 0;
}

function decode(jpeg: Uint8Array): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([jpeg as unknown as BlobPart], { type: "image/jpeg" }));
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

// Frames are decoded one after another so a slow decode can't land out of order.
export function showFrame(f: VideoFrame): void {
  const gen = generation;
  chain = chain.then(async () => {
    if (gen !== generation) return;
    let bytes = f.jpeg;
    if (f.partial) {
      // End the cut stream with an EOI so the decoder finishes what it has.
      bytes = new Uint8Array(f.jpeg.length + 2);
      bytes.set(f.jpeg);
      bytes[f.jpeg.length] = 0xff;
      bytes[f.jpeg.length + 1] = 0xd9;
    }
    const img = await decode(bytes);
    if (!img || gen !== generation) return;
    const ctx = backing.getContext("2d");
    if (!ctx) return;
    const fresh = f.partial && f.freshH !== null ? Math.min(f.freshH, img.naturalHeight) : img.naturalHeight;
    if (backing.width !== img.naturalWidth || backing.height !== img.naturalHeight) {
      backing.width = img.naturalWidth; // also clears: no older picture to keep
      backing.height = img.naturalHeight;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, backing.width, backing.height);
    }
    if (fresh > 0) ctx.drawImage(img, 0, 0, img.naturalWidth, fresh, 0, 0, img.naturalWidth, fresh);
    blit();
  });
}
