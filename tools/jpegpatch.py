"""Show incomplete drone frames instead of dropping them (docs/KNOWLEDGE.md §9).

The drone's JPEGs are baseline 4:2:0 with no restart markers, so a missing
packet desyncs the Huffman stream: nothing after the first gap can be decoded,
but everything before it can. Given the leading bytes of a frame, count_mcus()
walks the entropy-coded data (Huffman only, no IDCT) to find how many 16x16
MCUs are complete. Patcher then pastes exactly those onto the last good image,
so the top of the picture is fresh and the rest is the previous frame.

Stdlib + the ffmpeg binary (decode/encode).

    p = Patcher()
    jpeg = p.full(complete_jpeg)            # remembers it as the base
    jpeg, frac = p.partial(jpeg_prefix)     # frac = share of MCUs that are fresh
"""
import shutil
import struct
import subprocess


class JpegError(Exception):
    pass


def parse_header(jpeg):
    """-> dict(w, h, comps=[(id, h, v, dc_tab, ac_tab)], dht={(cls, id): (counts, syms)},
    scan_start, restart). Raises JpegError on anything but baseline Huffman."""
    if jpeg[:2] != b"\xff\xd8":
        raise JpegError("no SOI")
    i, info, dht, comps = 2, {"restart": 0}, {}, []
    while i + 4 <= len(jpeg):
        if jpeg[i] != 0xFF:
            raise JpegError(f"expected marker at {i}")
        m = jpeg[i + 1]
        if m == 0xFF:
            i += 1
            continue
        length = struct.unpack_from(">H", jpeg, i + 2)[0]
        seg = jpeg[i + 4:i + 2 + length]
        if m in (0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            raise JpegError(f"unsupported SOF {m:#x}")
        if m == 0xC0:
            info["h"], info["w"], n = struct.unpack_from(">HHB", seg, 1)
            comps = [(seg[6 + 3 * k], seg[7 + 3 * k] >> 4, seg[7 + 3 * k] & 15) for k in range(n)]
        elif m == 0xC4:
            j = 0
            while j < len(seg):
                tc_th = seg[j]
                counts = seg[j + 1:j + 17]
                syms = seg[j + 17:j + 17 + sum(counts)]
                dht[(tc_th >> 4, tc_th & 15)] = (counts, syms)
                j += 17 + sum(counts)
        elif m == 0xDD:
            info["restart"] = struct.unpack_from(">H", seg)[0]
        elif m == 0xDA:
            n = seg[0]
            sel = {seg[1 + 2 * k]: (seg[2 + 2 * k] >> 4, seg[2 + 2 * k] & 15) for k in range(n)}
            info["comps"] = [(cid, h, v) + sel[cid] for cid, h, v in comps]
            info["dht"] = dht
            info["scan_start"] = i + 2 + length
            return info
        i += 2 + length
    raise JpegError("no SOS")


def _lookup(counts, syms):
    """65536-entry table: next 16 bits -> (length << 8 | symbol), 0 = invalid code."""
    table = [0] * 65536
    code, k = 0, 0
    for length in range(1, 17):
        for _ in range(counts[length - 1]):
            span = 1 << (16 - length)
            start = code << (16 - length)
            table[start:start + span] = [length << 8 | syms[k]] * span
            code += 1
            k += 1
        code <<= 1
    return table


_TABLE_CACHE = {}


def count_mcus(jpeg):
    """How many complete MCUs the (possibly truncated) JPEG holds.
    -> (n_mcus, mcus_x, mcus_y, w, h, mcu_w, mcu_h)"""
    hdr = parse_header(jpeg)
    if hdr["restart"]:
        raise JpegError("restart markers not handled")   # the drone doesn't use them
    comps = hdr["comps"]
    hmax = max(c[1] for c in comps)
    vmax = max(c[2] for c in comps)
    mcu_w, mcu_h = 8 * hmax, 8 * vmax
    mx = -(-hdr["w"] // mcu_w)
    my = -(-hdr["h"] // mcu_h)

    tables = {}
    for key, (counts, syms) in hdr["dht"].items():
        ck = (bytes(counts), bytes(syms))
        if ck not in _TABLE_CACHE:
            _TABLE_CACHE[ck] = _lookup(counts, syms)
        tables[key] = _TABLE_CACHE[ck]
    blocks = []                       # (dc table, ac table) per block of one MCU
    for _cid, h, v, td, ta in comps:
        blocks += [(tables[(0, td)], tables[(1, ta)])] * (h * v)

    scan = jpeg[hdr["scan_start"]:]
    k = 0                             # cut at the first real marker (EOI etc.)
    while True:
        k = scan.find(b"\xff", k)
        if k < 0 or k + 1 >= len(scan):
            break
        if scan[k + 1] not in (0x00, 0xFF) and not 0xD0 <= scan[k + 1] <= 0xD7:
            scan = scan[:k]
            break
        k += 2
    data = scan.replace(b"\xff\x00", b"\xff") + b"\x00\x00\x00"
    total = (len(data) - 3) * 8

    pos, n = 0, 0
    fb = int.from_bytes
    try:
        while n < mx * my:
            for dc, ac in blocks:
                i = pos >> 3
                e = dc[fb(data[i:i + 3], "big") >> (8 - (pos & 7)) & 0xFFFF]
                if not e:
                    raise JpegError("bad DC code")
                pos += (e >> 8) + (e & 0xFF)
                c = 1
                while c < 64:
                    i = pos >> 3
                    e = ac[fb(data[i:i + 3], "big") >> (8 - (pos & 7)) & 0xFFFF]
                    if not e:
                        raise JpegError("bad AC code")
                    s = e & 0xFF
                    pos += (e >> 8) + (s & 15)
                    if s & 15:
                        c += (s >> 4) + 1
                    elif s == 0xF0:
                        c += 16
                    else:
                        break         # EOB
                if pos > total:
                    raise EOFError
            n += 1
    except (EOFError, IndexError, JpegError):
        pass                          # ran into the cut (or garbage past it)
    return n, mx, my, hdr["w"], hdr["h"], mcu_w, mcu_h


def _ffmpeg(args, data):
    r = subprocess.run(["ffmpeg", "-v", "quiet", *args], input=data, stdout=subprocess.PIPE)
    return r.stdout


def decode_rgb(jpeg, w, h):
    """JPEG (complete or truncated) -> rgb24 bytes, or None."""
    out = _ffmpeg(["-f", "mjpeg", "-i", "pipe:0", "-frames:v", "1", "-f", "rawvideo",
                   "-pix_fmt", "rgb24", "pipe:1"], jpeg)
    return out if len(out) == w * h * 3 else None


def encode_jpeg(rgb, w, h, q=3):
    return _ffmpeg(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-i", "pipe:0",
                    "-frames:v", "1", "-q:v", str(q), "-f", "mjpeg", "pipe:1"], rgb)


def available():
    return shutil.which("ffmpeg") is not None


class Patcher:
    """Keeps the last good picture; fills the undecodable part of partial frames from it."""

    def __init__(self):
        self.base = None              # (rgb, w, h)

    def full(self, jpeg):
        """A complete frame: becomes the new base. Returns it unchanged."""
        n, mx, my, w, h, *_ = count_mcus(jpeg)
        rgb = decode_rgb(jpeg, w, h)
        if rgb is not None:
            self.base = (rgb, w, h)
        return jpeg

    def partial(self, prefix):
        """Leading bytes of a frame -> (patched JPEG, share of fresh MCUs), or (None, 0)."""
        n, mx, my, w, h, mcu_w, mcu_h = count_mcus(prefix)
        if n == 0:
            return None, 0.0
        new = decode_rgb(prefix + b"\xff\xd9", w, h)
        if new is None:
            return None, 0.0
        if self.base and self.base[1:] == (w, h):
            out = bytearray(self.base[0])
        else:
            out = bytearray(b"\x80" * (w * h * 3))     # no base yet: grey
        rows, part = divmod(n, mx)
        stride = w * 3
        cut = min(rows * mcu_h, h) * stride
        out[:cut] = new[:cut]
        for y in range(rows * mcu_h, min((rows + 1) * mcu_h, h)):
            a = y * stride
            b = a + min(part * mcu_w, w) * 3
            out[a:b] = new[a:b]
        self.base = (bytes(out), w, h)
        return encode_jpeg(bytes(out), w, h), n / (mx * my)
