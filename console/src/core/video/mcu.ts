// How many complete 16x16 MCUs a (possibly truncated) baseline JPEG holds.
// TypeScript port of tools/jpegpatch.py:parse_header()+count_mcus(). Used to show a
// partial frame's fresh fraction and to know where to cut it. The drone's JPEGs are
// baseline 4:2:0 with no restart markers, so nothing after the first missing packet
// decodes; this walks the Huffman stream (no IDCT) to find the last intact MCU.
// test/video.test.ts checks it against the Python reference over real snapshot frames.

export class JpegError extends Error {}

interface Header {
  w: number;
  h: number;
  restart: number;
  comps: [number, number, number, number, number][]; // cid, h, v, dcTab, acTab
  dht: Map<number, [Uint8Array, Uint8Array]>; // (class<<4|id) -> (counts[16], syms)
  scanStart: number;
}

export interface McuResult {
  n: number;
  mx: number;
  my: number;
  w: number;
  h: number;
  mcuW: number;
  mcuH: number;
}

function u16(d: Uint8Array, o: number): number {
  return (d[o] << 8) | d[o + 1];
}

function parseHeader(j: Uint8Array): Header {
  if (j[0] !== 0xff || j[1] !== 0xd8) throw new JpegError("no SOI");
  let i = 2;
  let restart = 0;
  let w = 0;
  let h = 0;
  let sof: [number, number, number][] = [];
  const dht = new Map<number, [Uint8Array, Uint8Array]>();
  while (i + 4 <= j.length) {
    if (j[i] !== 0xff) throw new JpegError(`expected marker at ${i}`);
    const m = j[i + 1];
    if (m === 0xff) {
      i++;
      continue;
    }
    const length = u16(j, i + 2);
    const seg = j.subarray(i + 4, i + 2 + length);
    if ([0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(m))
      throw new JpegError(`unsupported SOF ${m.toString(16)}`);
    if (m === 0xc0) {
      h = u16(seg, 1);
      w = u16(seg, 3);
      const n = seg[5];
      sof = [];
      for (let k = 0; k < n; k++) sof.push([seg[6 + 3 * k], seg[7 + 3 * k] >> 4, seg[7 + 3 * k] & 15]);
    } else if (m === 0xc4) {
      let p = 0;
      while (p < seg.length) {
        const tcth = seg[p];
        const counts = seg.subarray(p + 1, p + 17);
        let total = 0;
        for (const c of counts) total += c;
        const syms = seg.subarray(p + 17, p + 17 + total);
        dht.set(tcth, [Uint8Array.from(counts), Uint8Array.from(syms)]);
        p += 17 + total;
      }
    } else if (m === 0xdd) {
      restart = u16(seg, 0);
    } else if (m === 0xda) {
      const n = seg[0];
      const sel = new Map<number, [number, number]>();
      for (let k = 0; k < n; k++) sel.set(seg[1 + 2 * k], [seg[2 + 2 * k] >> 4, seg[2 + 2 * k] & 15]);
      const comps = sof.map(([cid, ch, cv]) => {
        const s = sel.get(cid)!;
        return [cid, ch, cv, s[0], s[1]] as [number, number, number, number, number];
      });
      return { w, h, restart, comps, dht, scanStart: i + 2 + length };
    }
    i += 2 + length;
  }
  throw new JpegError("no SOS");
}

// 65536-entry table: next 16 bits -> (length<<8 | symbol), 0 = invalid code.
function buildTable(counts: Uint8Array, syms: Uint8Array): Int32Array {
  const table = new Int32Array(65536);
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    for (let c = 0; c < counts[length - 1]; c++) {
      const span = 1 << (16 - length);
      const start = code << (16 - length);
      const val = (length << 8) | syms[k];
      table.fill(val, start, start + span);
      code++;
      k++;
    }
    code <<= 1;
  }
  return table;
}

const tableCache = new Map<string, Int32Array>();
function cachedTable(counts: Uint8Array, syms: Uint8Array): Int32Array {
  let key = "";
  for (const c of counts) key += c.toString(16).padStart(2, "0");
  key += "|";
  for (const s of syms) key += s.toString(16).padStart(2, "0");
  let t = tableCache.get(key);
  if (!t) {
    t = buildTable(counts, syms);
    tableCache.set(key, t);
  }
  return t;
}

export function countMcus(jpeg: Uint8Array): McuResult {
  const hdr = parseHeader(jpeg);
  if (hdr.restart) throw new JpegError("restart markers not handled");
  const comps = hdr.comps;
  let hmax = 1;
  let vmax = 1;
  for (const c of comps) {
    hmax = Math.max(hmax, c[1]);
    vmax = Math.max(vmax, c[2]);
  }
  const mcuW = 8 * hmax;
  const mcuH = 8 * vmax;
  const mx = Math.ceil(hdr.w / mcuW);
  const my = Math.ceil(hdr.h / mcuH);

  const blocks: [Int32Array, Int32Array][] = [];
  for (const [, ch, cv, td, ta] of comps) {
    const dc = cachedTable(...hdr.dht.get(td)!);
    const ac = cachedTable(...hdr.dht.get(0x10 | ta)!);
    for (let r = 0; r < ch * cv; r++) blocks.push([dc, ac]);
  }

  // Cut the scan at the first real marker (EOI etc.), then unstuff FF00 -> FF.
  let scan = jpeg.subarray(hdr.scanStart);
  let k = 0;
  while (true) {
    k = scan.indexOf(0xff, k);
    if (k < 0 || k + 1 >= scan.length) break;
    const next = scan[k + 1];
    if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) {
      scan = scan.subarray(0, k);
      break;
    }
    k += 2;
  }
  const unstuffed: number[] = [];
  for (let p = 0; p < scan.length; p++) {
    unstuffed.push(scan[p]);
    if (scan[p] === 0xff && p + 1 < scan.length && scan[p + 1] === 0x00) p++;
  }
  unstuffed.push(0, 0, 0);
  const data = Uint8Array.from(unstuffed);
  const total = (data.length - 3) * 8;

  const read16 = (pos: number): number => {
    const i = pos >> 3;
    return (((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) >> (8 - (pos & 7))) & 0xffff;
  };

  let pos = 0;
  let n = 0;
  try {
    while (n < mx * my) {
      for (const [dc, ac] of blocks) {
        let e = dc[read16(pos)];
        if (!e) throw new JpegError("bad DC code");
        pos += (e >> 8) + (e & 0xff);
        let c = 1;
        while (c < 64) {
          e = ac[read16(pos)];
          if (!e) throw new JpegError("bad AC code");
          const s = e & 0xff;
          pos += (e >> 8) + (s & 15);
          if (s & 15) c += (s >> 4) + 1;
          else if (s === 0xf0) c += 16;
          else break; // EOB
        }
        if (pos > total) throw new RangeError("eof");
      }
      n++;
    }
  } catch (err) {
    if (err instanceof JpegError && err.message.startsWith("restart")) throw err;
    // ran into the cut or garbage past it: n is the count of intact MCUs
  }
  return { n, mx, my, w: hdr.w, h: hdr.h, mcuW, mcuH };
}
