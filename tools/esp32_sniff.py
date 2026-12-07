#!/usr/bin/env python3
"""Prove the drone video can be received passively with an ESP32 (docs/KNOWLEDGE.md §9, option B).

The ESP32 (firmware/esp32_sniffer) listens in promiscuous mode and never joins
the drone. It detects video by payload alone: it hops channels, locks where it
hears valid '@@...##' packets, and tracks every transmitter that sends them
("sources", by MAC). The drone's SSID and MAC are only labels (known=1);
--forget-known clears them to show detection doesn't need them. This script:
  - acts as the normal client (08/09 heartbeats) so the drone streams, and keeps
    the directly received JPEGs as ground truth (--no-client if the phone app is
    the client instead);
  - reads the ESP32's per-second stats and the whole frames it reassembles from
    sniffed packets, and checks each sniffed JPEG against the direct stream.

Setup: laptop joined to the drone Wi-Fi, ESP32 on USB, drone_view.py/drone_fly.py
closed (this script binds :8888). Needs pyserial (system python3 has it):
    python3 tools/esp32_sniff.py                  # 120 s run
    python3 tools/esp32_sniff.py --duration 300 --channel 2
    python3 tools/esp32_sniff.py --selftest       # ESP32 + serial check, no drone needed
Live view of the sniffed feed (payload-only detection, until Ctrl-C):
    python3 tools/esp32_sniff.py --stream
  If drone_fly.py is open it stays the client (it keeps its own feed and flight
  control); otherwise this script requests the video itself.
The CP2102 serial link (~89 KB/s, fails above 921600 baud) limits delivery to
~1.7 frames/s even though the ESP32 rebuilds ~75 % of all frames.
Partial frames: if no complete frame turns up for 250 ms, the ESP32 sends the
good leading packets of an incomplete one; jpegpatch.py pastes the decodable
top part onto the last good picture (files named ..._partKofN_...). With a
direct client, each prefix is checked against the same frame received directly.
Writes captures/esp32sniff_<time>/: stats.csv, sources.csv (per source per
second), direct.csv, events.log, snapshots/*.jpg + snapshots.csv,
sniffed.mp4 (real timing), summary.txt.
"""
import argparse
import collections
import csv
import hashlib
import queue
import shutil
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

import dronelink as dl
import jpegpatch

STAT_SUMS = ("all", "drone", "bcn", "data", "retry", "ht", "nonht", "sgi", "ldpc", "cwb40",
             "agg", "trunc", "vid", "vid_bytes", "status", "other_udp", "bad_vid",
             "seq_new", "seq_gap", "seq_dup", "fdone", "fabandon", "mcs_hi", "prot")
SRC_SUMS = ("frames", "vid", "vid_bytes", "fdone", "fabandon", "seq_new", "seq_gap", "seq_dup")


def parse_kv(line):
    """'S t=1 ch=2 mcs=0,1 ...' -> {'t': 1, 'ch': 2, 'mcs': [0, 1], ...}"""
    out = {}
    for tok in line.split()[1:]:
        k, _, v = tok.partition("=")
        try:
            out[k] = [int(x) for x in v.split(",")] if "," in v else int(v)
        except ValueError:
            out[k] = v
    return out


def byte_sum(data):
    return sum(data) & 0xFFFFFFFF


def jpeg_from_blob(blob):
    """Reassembled '@@' payloads -> (jpeg, info_block) like dronelink.FrameAssembler."""
    start, end = blob.find(b"\xff\xd8\xff"), blob.rfind(b"\xff\xd9")
    if not 0 <= start < end:
        return None, None
    return blob[start:end + 2], blob[:start]


def info_frame_no(info):
    return info[10] if info and len(info) > 10 else None


def read_messages(stream):
    """Yield ('S'|'D'|'I'|'J'|'?', payload) from a byte stream with .readline() and .read(n).

    'J' yields (header dict, blob or None if the byte count/checksum didn't match)."""
    while True:
        raw = stream.readline()
        if not raw:
            yield None, None          # timeout tick
            continue
        line = raw.decode("ascii", "replace").strip()
        if line.startswith("S "):
            yield "S", parse_kv(line)
        elif line.startswith("D "):
            yield "D", parse_kv(line)
        elif line.startswith("I "):
            yield "I", line[2:]
        elif line.startswith("J "):
            hdr = parse_kv(line)
            n = hdr.get("len", 0)
            blob = read_exact(stream, n)
            ok = blob is not None and byte_sum(blob) == hdr.get("sum")
            yield "J", (hdr, blob if ok else None)
        elif "I ready" in line:       # glued to the bootloader's junk (no newline before it)
            yield "?", line[:line.index("I ready")]
            yield "I", line[line.index("I ready") + 2:]
        elif line:
            yield "?", line


class SerialPump:
    """Reads the serial port on its own thread, so slow processing (ffmpeg,
    ffplay) never stalls it. The CP2102 has no flow control: if nobody reads,
    the kernel buffer overflows and bytes are silently lost. Offers the
    readline()/read(n) interface read_messages() needs."""

    def __init__(self, ser, max_buffer=32 * 1024 * 1024):
        self.ser = ser
        self.buf = bytearray()
        self.cond = threading.Condition()
        self.closed = False
        self.dropped = 0
        self.max_buffer = max_buffer
        self.timeout = ser.timeout or 0.5
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while not self.closed:
            try:
                data = self.ser.read(max(1, self.ser.in_waiting)) if self.ser.is_open else b""
            except Exception:
                data = b""
                time.sleep(0.05)
            if data:
                with self.cond:
                    if len(self.buf) + len(data) > self.max_buffer:
                        self.dropped += len(data)
                    else:
                        self.buf += data
                    self.cond.notify_all()

    def readline(self):
        with self.cond:
            end = time.monotonic() + self.timeout
            while True:
                i = self.buf.find(b"\n")
                if i >= 0:
                    line = bytes(self.buf[:i + 1])
                    del self.buf[:i + 1]
                    return line
                left = end - time.monotonic()
                if left <= 0 or self.closed:
                    return b""
                self.cond.wait(left)

    def read(self, n):
        with self.cond:
            end = time.monotonic() + self.timeout
            while not self.buf and not self.closed:
                left = end - time.monotonic()
                if left <= 0:
                    return b""
                self.cond.wait(left)
            out = bytes(self.buf[:n])
            del self.buf[:n]
            return out

    def write(self, data):
        self.ser.write(data)

    def close(self):
        self.closed = True
        with self.cond:
            self.cond.notify_all()


class Viewer:
    """ffplay fed from a 1-deep queue on its own thread: if ffplay is slow, old
    frames are dropped instead of blocking the caller."""

    def __init__(self, title):
        self.q = queue.Queue(maxsize=1)
        self.proc = subprocess.Popen(
            ["ffplay", "-loglevel", "error", "-fflags", "nobuffer", "-flags", "low_delay",
             "-window_title", title, "-f", "mjpeg", "-"], stdin=subprocess.PIPE)
        threading.Thread(target=self._run, daemon=True).start()

    def show(self, jpeg):
        try:
            self.q.get_nowait()
        except queue.Empty:
            pass
        try:
            self.q.put_nowait(jpeg)
        except queue.Full:
            pass

    def _run(self):
        while self.proc.poll() is None:
            jpeg = self.q.get()
            if jpeg is None:
                return
            try:
                self.proc.stdin.write(jpeg)
                self.proc.stdin.flush()
            except (BrokenPipeError, OSError):
                return

    def close(self):
        self.show(None)
        self.proc.terminate()


def selftest_blob(cnt=44, plen=1390):
    """What the firmware's 't' command sends: byte k = k*31+7."""
    return bytes((k * 31 + 7) & 0xFF for k in range(cnt * plen))


def run_selftest(ser, rounds=5, cnt=56, stall=0.0):
    """cnt=56 packets = 77.8 KB, the size of a detailed drone frame. stall sleeps
    after each frame to prove slow processing no longer loses bytes."""
    want = selftest_blob(cnt)
    ok = 0
    t_end = time.monotonic() + 10 + 5 * rounds
    sent = 0
    for kind, msg in read_messages(ser):
        if time.monotonic() > t_end:
            break
        if kind == "I" and msg.startswith("ready") or (kind == "S" and sent == 0):
            ser.write(f"t{cnt}\n".encode())
            t_sent = time.monotonic()
            sent = 1
        elif kind == "J" and msg[0].get("ctr") == 200:
            good = msg[1] == want
            ok += good
            dt = time.monotonic() - t_sent
            print(f"selftest frame {sent}: {'OK' if good else 'BAD'} ({msg[0].get('len')} bytes, "
                  f"{dt:.2f} s -> {msg[0].get('len', 0) / dt / 1e3:.0f} KB/s)")
            if sent == rounds:
                break
            if stall:
                ser.write(f"t{cnt}\n".encode())      # queue the next one, then stall
                time.sleep(stall)
                t_sent = time.monotonic() - stall
                sent += 1
                continue
            ser.write(f"t{cnt}\n".encode())
            t_sent = time.monotonic()
            sent += 1
    print(f"SELFTEST {'PASS' if ok == rounds else 'FAIL'}: {ok}/{rounds} frames of {len(want)} bytes intact")
    return ok == rounds


def read_exact(stream, n, timeout=5.0):
    buf = bytearray()
    t_end = time.monotonic() + timeout
    while len(buf) < n and time.monotonic() < t_end:
        chunk = stream.read(n - len(buf))
        if chunk:
            buf += chunk
    return bytes(buf) if len(buf) == n else None


def port_in_use(port):
    """True if another program already listens on UDP :port. Two sockets can share
    it via SO_REUSEADDR, but Linux then hands each unicast packet to only one of
    them (the newest), so drone_fly.py would silently lose its video to us."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.bind(("", port))
        return False
    except OSError:
        return True
    finally:
        probe.close()


class DirectClient:
    """Minimal drone client: 08/09 heartbeats + video on :8888 (ground truth)."""

    def __init__(self, host, gap=None):
        self.host = host
        self.gap = gap            # (start, end) seconds after start() with no heartbeats sent
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.frames = 0
        self.recent = collections.OrderedDict()   # sha1 -> (t, info frame no)
        self.by_fn = collections.OrderedDict()    # info frame no -> (t, sha1) (latest)
        self.jpegs = collections.OrderedDict()    # info frame no -> (t, jpeg) (last 64)
        self.error = ""

    def start(self):
        self.cmd = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.rx = dl.DroneLink._udp_listener(dl.STREAM_PORT, rcvbuf=4 * 1024 * 1024)
        for fn in (self._heartbeat, self._video):
            threading.Thread(target=fn, daemon=True).start()

    def _heartbeat(self):
        me = None
        t0 = time.monotonic()
        while not self.stop.is_set():
            if self.gap and self.gap[0] <= time.monotonic() - t0 < self.gap[1]:
                self.stop.wait(0.2)
                continue
            try:
                if me is None:
                    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                    s.connect((self.host, dl.CMD_PORT))
                    ip = s.getsockname()[0]
                    s.close()
                    if ip.split(".")[:3] != self.host.split(".")[:3]:
                        # UDP sends "succeed" over any network, so this is the only sign
                        raise OSError(f"laptop is {ip}, not on the drone's network ({self.host}): join its Wi-Fi")
                    me = socket.inet_aton(ip)
                self.cmd.sendto(b"\x09" + me, (self.host, dl.CMD_PORT))
                self.cmd.sendto(b"\x08" + me, (self.host, dl.CMD_PORT))
                self.error = ""
            except OSError as e:
                self.error, me = str(e), None
            self.stop.wait(1.0)

    def _video(self):
        asm = dl.FrameAssembler()
        while not self.stop.is_set():
            try:
                pkt, _ = self.rx.recvfrom(65535)
            except socket.timeout:
                continue
            except OSError:
                return
            fr = asm.feed(pkt)
            if fr is None:
                continue
            jpeg, info = fr
            sha, fn = hashlib.sha1(jpeg).hexdigest(), info_frame_no(info)
            with self.lock:
                self.frames += 1
                self.recent[sha] = (time.monotonic(), fn)
                now = time.monotonic()
                self.by_fn[fn] = (now, sha)
                self.by_fn.move_to_end(fn)
                self.jpegs[fn] = (now, jpeg)
                self.jpegs.move_to_end(fn)
                while len(self.jpegs) > 64:
                    self.jpegs.popitem(last=False)
                while len(self.recent) > 2000:
                    self.recent.popitem(last=False)

    # The info frame number is one byte: it wraps every 256 frames (~18.6 s). Only
    # direct frames younger than this can be the same frame; an older one with the
    # same number (e.g. after the direct feed stalled) would give a false 'corrupt'.
    SAME_FRAME_S = 5.0

    def _fresh(self, table, fn):
        entry = table.get(fn) if fn is not None else None
        if entry and time.monotonic() - entry[0] < self.SAME_FRAME_S:
            return entry[1]
        return None

    def lookup(self, sha, fn):
        """'match' (byte-identical frame seen directly), 'corrupt' (same frame
        number seen recently with different bytes) or 'unseen'."""
        with self.lock:
            if sha in self.recent:
                return "match"
            if self._fresh(self.by_fn, fn) is not None:
                return "corrupt"
            return "unseen"

    def lookup_prefix(self, prefix, fn):
        """For a partial frame: 'prefix_match' if a recent direct frame with the
        same frame number starts with exactly these bytes."""
        with self.lock:
            full = self._fresh(self.jpegs, fn)
        if full is None:
            return "unseen"
        return "prefix_match" if full.startswith(prefix) else "prefix_mismatch"


class SnapshotHandler:
    """Turns 'J' messages into saved JPEGs (patching partial frames)."""

    def __init__(self, snap_dir, client=None):
        self.dir = snap_dir
        self.client = client
        self.counts = collections.Counter()
        self.fresh = []                        # fresh-MCU share of each partial
        self.patcher = jpegpatch.Patcher() if jpegpatch.available() else None

    def handle(self, hdr, blob):
        """-> (file name, JPEG to show, verdict, note) or (None, None, reason, note)."""
        c = self.counts
        c["total"] += 1
        n = c["total"]
        if blob is None:
            c["serial_error"] += 1
            return None, None, "serial_error", f"ctr={hdr.get('ctr')}: serial transfer error"
        cnt, got = hdr.get("cnt", 0), hdr.get("got", hdr.get("cnt", 0))
        if got >= cnt:
            jpeg, info = jpeg_from_blob(blob)
            if jpeg is None:
                c["no_jpeg"] += 1
                return None, None, "no_jpeg", f"ctr={hdr.get('ctr')}: no JPEG markers in {len(blob)} bytes"
            fn = info_frame_no(info)
            verdict = self.client.lookup(hashlib.sha1(jpeg).hexdigest(), fn) if self.client else "no_client"
            c[verdict] += 1
            name = f"snap_{n:04d}_fn{fn}_{verdict}.jpg"
            (self.dir / name).write_bytes(jpeg)
            if self.patcher:
                try:
                    self.patcher.full(jpeg)
                except jpegpatch.JpegError:
                    pass
            return name, jpeg, verdict, f"{len(jpeg)} B JPEG"

        c["partial"] += 1
        start = blob.find(b"\xff\xd8\xff")
        if start < 0:
            c["no_jpeg"] += 1
            return None, None, "no_jpeg", f"partial ctr={hdr.get('ctr')}: no JPEG start"
        prefix, fn = blob[start:], info_frame_no(blob[:start])
        verdict = self.client.lookup_prefix(prefix, fn) if self.client else "no_client"
        c[verdict] += 1
        tag = f"snap_{n:04d}_fn{fn}_part{got}of{cnt}"
        (self.dir / f"{tag}_raw.jpg").write_bytes(prefix + b"\xff\xd9")
        if not self.patcher:
            return None, None, verdict, f"{tag}: ffmpeg missing, raw prefix saved only"
        try:
            patched, frac = self.patcher.partial(prefix)
        except jpegpatch.JpegError as e:
            patched, frac = None, 0.0
            c["patch_error"] += 1
            return None, None, verdict, f"{tag}: {e}"
        if patched is None:
            c["patch_error"] += 1
            return None, None, verdict, f"{tag}: nothing decodable"
        self.fresh.append(frac)
        name = f"{tag}_{verdict}.jpg"
        (self.dir / name).write_bytes(patched)
        return name, patched, verdict, f"partial {got}/{cnt} packets, {100 * frac:.0f}% fresh"


def source_lines(sources):
    """Summary lines, one per video source."""
    out = []
    for mac, t in sorted(sources.items(), key=lambda kv: -kv[1].get("vid", 0)):
        seq = t.get("seq_new", 0) + t.get("seq_gap", 0)
        cap = f"{100 * t.get('seq_new', 0) / seq:.1f}%" if seq else "-"
        rssi = t["rssi"]
        out.append(
            f"  {mac}: {'confirmed' if t.get('conf') else 'unconfirmed'}, "
            f"{'known drone' if t.get('known') else 'unknown device'}, ch {','.join(map(str, sorted(t['chans'])))}, "
            f"seen {t['first']:.0f}-{t['last']:.0f} s, video pkts {t.get('vid', 0)}, frames completed "
            f"{t.get('fdone', 0)} (lost {t.get('fabandon', 0)}), seq capture {cap}")
        if rssi:
            out[-1] += f", rssi {min(rssi)}..{max(rssi)} dBm"
    return out


def make_mp4(snap_times, path, event):
    """Snapshots -> mp4 with each frame held until the next one arrived."""
    if len(snap_times) < 2 or not shutil.which("ffmpeg"):
        return
    lst = path.with_suffix(".ffconcat")
    lines = ["ffconcat version 1.0"]
    for (t, p), (t_next, _) in zip(snap_times, snap_times[1:] + [(snap_times[-1][0] + 0.5, None)]):
        lines += [f"file '{p.resolve()}'", f"duration {t_next - t:.3f}"]
    lines.append(f"file '{snap_times[-1][1].resolve()}'")
    lst.write_text("\n".join(lines) + "\n")
    r = subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
                        "-vf", "fps=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path)])
    span = snap_times[-1][0] - snap_times[0][0]
    event(f"{path.name}: {len(snap_times)} frames over {span:.0f} s ({len(snap_times) / span:.2f} fps)"
          if r.returncode == 0 else f"ffmpeg failed making {path.name}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default="/dev/ttyUSB0")
    ap.add_argument("--baud", type=int, default=921600)
    ap.add_argument("--host", default="172.16.10.1")
    ap.add_argument("--duration", type=float, default=120, help="seconds (0 = until Ctrl-C)")
    ap.add_argument("--channel", type=int, default=0, help="force a channel (0 = ESP32 hops until it hears video)")
    ap.add_argument("--forget-known", action="store_true",
                    help="clear the ESP32's known SSID/MAC labels (detection never uses them)")
    ap.add_argument("--no-client", action="store_true", help="don't request video (phone app is the client)")
    ap.add_argument("--client-gap", metavar="START:END", default=None,
                    help="stop sending heartbeats between these seconds (does the video stop? relock test)")
    ap.add_argument("--view", action="store_true", help="show sniffed frames live in ffplay")
    ap.add_argument("--stream", action="store_true",
                    help="live demo: --view --forget-known --duration 0, and --no-client if another "
                         "program (drone_fly.py) already receives the video")
    ap.add_argument("--selftest", action="store_true", help="check the ESP32 + serial link only, then exit")
    ap.add_argument("--selftest-stall", type=float, default=0.0, help=argparse.SUPPRESS)
    args = ap.parse_args()

    try:
        import serial
    except ImportError:
        sys.exit("pyserial missing: run with the system python3, or pip install pyserial")

    if args.selftest:
        ser = serial.Serial(args.port, args.baud, timeout=0.5)
        ser.dtr, ser.rts = False, True
        time.sleep(0.1)
        ser.rts = False
        ser.reset_input_buffer()
        pump = SerialPump(ser)
        ok = run_selftest(pump, stall=args.selftest_stall)
        if pump.dropped:
            print(f"host buffer overflow: {pump.dropped} bytes dropped")
        pump.close()
        sys.exit(0 if ok else 1)

    stream_note = ""
    if args.stream:
        args.view = args.forget_known = True
        args.duration = 0
        if not args.no_client and port_in_use(dl.STREAM_PORT):
            args.no_client = True
            stream_note = f"UDP :{dl.STREAM_PORT} in use (drone_fly.py?): letting it be the client"
    if not args.no_client and port_in_use(dl.STREAM_PORT):
        sys.exit(f"UDP :{dl.STREAM_PORT} is already in use (drone_fly.py / drone_view.py open?). "
                 "It would steal that program's video. Close it, or use --no-client to let it be the client.")
    out = dl.new_log_dir("esp32sniff")
    (out / "snapshots").mkdir(parents=True)
    events = open(out / "events.log", "w", buffering=1)
    t0 = time.monotonic()

    def event(msg):
        line = f"{time.monotonic() - t0:8.2f}  {msg}"
        print(line)
        events.write(line + "\n")

    event(f"log dir {out}")
    if stream_note:
        event(stream_note)
    ser = serial.Serial(args.port, args.baud, timeout=0.5)
    ser.dtr, ser.rts = False, True        # reset the ESP32 (EN low) ...
    time.sleep(0.1)
    ser.rts = False                       # ... and boot normally
    ser.reset_input_buffer()
    pump = SerialPump(ser)

    client = None
    if not args.no_client:
        gap = tuple(float(x) for x in args.client_gap.split(":")) if args.client_gap else None
        client = DirectClient(args.host, gap)
        client.start()
        event(f"direct client started (requesting video from {args.host})"
              + (f", heartbeats paused {gap[0]:g}-{gap[1]:g} s" if gap else ""))

    stats_f = open(out / "stats.csv", "w", newline="")
    stats_w = None
    direct_w = csv.writer(open(out / "direct.csv", "w", newline=""))
    direct_w.writerow(["t", "frames_total", "fps", "error"])

    snap_w = csv.writer(open(out / "snapshots.csv", "w", newline="", buffering=1))
    snap_w.writerow(["t", "file", "info_frame_no", "bytes", "verdict", "src"])
    src_f = open(out / "sources.csv", "w", newline="")
    src_w = csv.writer(src_f)
    src_w.writerow(["host_t", "src", "ch", "known", "conf", "idle_ms", "rssi"] + list(SRC_SUMS))
    sources = {}      # mac -> totals + first/last seen, channels, labels
    snap_times = []   # (t, path) for the mp4
    player = Viewer("ESP32 sniffed video (found by payload)" if args.forget_known
                    else "ESP32 sniffed video") if args.view else None

    totals = collections.Counter()
    mcs = [0] * 8
    rssi = []
    handler = SnapshotHandler(out / "snapshots", client)
    snaps = handler.counts
    ready = False
    first_lock = None     # (host t, message) of the first channel lock
    last_direct = 0
    last_print = 0.0

    try:
        for kind, msg in read_messages(pump):
            now = time.monotonic() - t0
            if args.duration and now > args.duration:
                break
            if kind == "I":
                event(f"esp32: {msg}")
                if msg.startswith("channel locked") and first_lock is None:
                    first_lock = (now, msg)
                if msg.startswith("ready") and not ready:
                    ready = True
                    if args.forget_known:
                        pump.write(b"k0\n")
                    if args.channel:
                        pump.write(f"c{args.channel}\n".encode())
                    pump.write(b"s1\n")
            elif kind == "D":
                mac = msg.get("src")
                src_w.writerow([f"{now:.2f}", mac] + [msg.get(k) for k in ("ch", "known", "conf", "idle_ms", "rssi")]
                               + [msg.get(k, 0) for k in SRC_SUMS])
                src_f.flush()
                tot = sources.setdefault(mac, dict(first=now, chans=set(), rssi=[]))
                for k in SRC_SUMS:
                    tot[k] = tot.get(k, 0) + msg.get(k, 0)
                tot.update(last=now, known=msg.get("known"), conf=msg.get("conf"))
                tot["chans"].add(msg.get("ch"))
                if msg.get("rssi"):       # 0 = only beacons heard that second (no RSSI kept for those)
                    tot["rssi"].append(msg.get("rssi"))
            elif kind == "S":
                if stats_w is None:
                    stats_w = csv.writer(stats_f)
                    stats_w.writerow(["host_t"] + list(msg))
                stats_w.writerow([f"{now:.2f}"] + [",".join(map(str, v)) if isinstance(v, list) else v
                                                   for v in msg.values()])
                stats_f.flush()
                for k in STAT_SUMS:
                    totals[k] += msg.get(k, 0)
                for i, n in enumerate(msg.get("mcs", [])[:8]):
                    mcs[i] += n
                if msg.get("data"):
                    rssi.append(msg.get("rssi"))
                fps = ""
                if client:
                    with client.lock:
                        total = client.frames
                    fps = total - last_direct
                    last_direct = total
                    direct_w.writerow([f"{now:.2f}", total, fps, client.error])
                seq = msg.get("seq_new", 0) + msg.get("seq_gap", 0)
                cap = f"{100 * msg.get('seq_new', 0) / seq:5.1f}%" if seq else "   - "
                top = max(range(8), key=lambda i: msg.get("mcs", [0] * 8)[i]) if msg.get("ht") else None
                print(f"{now:6.1f}s ch{msg.get('ch')}{'' if msg.get('lock') else '?'} "
                      f"src {msg.get('conf', 0)}/{msg.get('srcs', 0)} "
                      f"heard {msg.get('drone', 0):4d} video-source frames ({msg.get('ht', 0)} HT"
                      f"{f', mostly MCS{top}' if top is not None else ''}) rssi {msg.get('rssi')} | "
                      f"video pkts {msg.get('vid', 0):3d} capture {cap} | "
                      f"frames sniffed {msg.get('fdone', 0):2d} (lost {msg.get('fabandon', 0)}) "
                      f"direct {fps} | snaps {snaps['match']}/{snaps['total']} identical, {snaps['partial']} partial"
                      f"{' | client: ' + client.error if client and client.error else ''}")
            elif kind == "J":
                name, shown, verdict, note = handler.handle(*msg)
                snaps = handler.counts
                if name:
                    snap_w.writerow([f"{now:.3f}", name, name.split("_fn")[1].split("_")[0],
                                     len(shown), verdict, msg[0].get("src", "")])
                    snap_times.append((now, out / "snapshots" / name))
                    if player:
                        player.show(shown)
                if verdict not in ("match", "prefix_match") or snaps["total"] <= 3 or "partial" in note:
                    event(f"snapshot {name or ''}: {note}, {verdict}")
            elif kind == "?":
                events.write(f"{now:8.2f}  esp32 raw: {msg[:120]}\n")
            if not ready and now > 5 and now - last_print > 5:
                last_print = now
                event("no 'ready' from the ESP32 yet (wrong port/baud, or firmware not flashed?)")
    except KeyboardInterrupt:
        event("interrupted")
    finally:
        if client:
            client.stop.set()
        pump.close()
        ser.close()
        if player:
            player.close()
        if pump.dropped:
            event(f"host serial buffer overflowed: {pump.dropped} bytes dropped")
    make_mp4(snap_times, out / "sniffed.mp4", event)

    seq = totals["seq_new"] + totals["seq_gap"]
    ht = totals["ht"]
    lines = [
        f"ESP32 passive sniff of '@@' video, {datetime.now():%Y-%m-%d %H:%M}, {time.monotonic() - t0:.0f} s"
        + (" (known SSID/MAC labels cleared)" if args.forget_known else ""),
        f"first lock: {first_lock[1]} at {first_lock[0]:.1f} s" if first_lock else "first lock: never",
        f"video sources (any transmitter sending valid '@@' packets): {len(sources)}",
        *source_lines(sources),
        f"frames heard from video sources: {totals['drone']} (beacons {totals['bcn']}, data {totals['data']}, retries {totals['retry']})",
        f"PHY: HT {ht}, non-HT {totals['nonht']}; MCS histogram {mcs} (>7: {totals['mcs_hi']}); "
        f"SGI {totals['sgi']}, LDPC {totals['ldpc']}, 40 MHz {totals['cwb40']}, A-MPDU {totals['agg']}",
        f"RSSI (per-second averages): {min(rssi) if rssi else '-'} .. {max(rssi) if rssi else '-'} dBm",
        f"802.11 sequence capture: {totals['seq_new']} of ~{seq} ({100 * totals['seq_new'] / seq:.1f}%)" if seq
        else "802.11 sequence capture: no data frames",
        f"video packets parsed: {totals['vid']} ({totals['vid_bytes'] / 1e6:.1f} MB), bad {totals['bad_vid']}, truncated {totals['trunc']}; "
        f"encrypted data frames on the channel: {totals['prot']}",
        f"video frames completed by sniffing: {totals['fdone']}, lost (incomplete): {totals['fabandon']}",
    ]
    if client:
        lines.append(f"video frames received directly (ground truth): {client.frames}")
    lines.append(f"snapshots: {dict(snaps)}")
    if handler.fresh:
        lines.append(f"partial frames: {len(handler.fresh)}, average fresh share "
                     f"{100 * sum(handler.fresh) / len(handler.fresh):.0f}% (rest filled from the previous picture)")
    proven = (snaps["match"] + snaps["prefix_match"] > 0 and snaps["corrupt"] == 0
              and snaps["prefix_mismatch"] == 0)
    lines.append("VERDICT: " + (
        f"PASS - {snaps['match']} sniffed JPEGs are byte-identical to the directly received ones"
        + (f", {snaps['prefix_match']} partial prefixes match them exactly" if snaps["prefix_match"] else "")
        if proven else
        "PASS (no ground truth) - sniffed frames decoded to JPEGs, compare by eye" if not client and snaps["no_client"]
        else "NOT PROVEN - see events.log / stats.csv"))
    (out / "summary.txt").write_text("\n".join(lines) + "\n")
    print("\n" + "\n".join(lines))


if __name__ == "__main__":
    main()
