#!/usr/bin/env python3
"""Unattended data-collection session for the WE FONE FPV drone.

Runs on its own while the laptop is on the drone's Wi-Fi (no internet), and
writes everything to captures/session_<timestamp>/ for later analysis:

  notices.csv      every packet on laptop UDP :8081 (the 0x66 flight-controller
                   status packets live here), tagged with time and phase
  replies.csv      every reply to our command socket (query answers)
  info_blocks.csv  the bytes before the JPEG in each frame's packet 0
  video_fps.csv    complete/dropped frames per 10 s window
  events.log       what was sent and when (phase changes, queries)
  summary.txt      decoded overview (also printed at the end)

Phases:
  default    video + logging only. Nothing that could move the drone is sent.
  --control  PROPS OFF. After a 30 s baseline, also sends the 20-byte neutral
             control packet at 20 Hz (sticks centred, throttle 128) and steps
             through speed levels 0/1/2, 30 s each, then goes back to logging
             only. The takeoff, stop, calibrate and flip bits are never set,
             and this is enforced in control_packet().
  --hold     with --control: keep sending the neutral packet (speed 0) for the
             rest of the session instead of going back to logging only.

Only read-only queries are sent (never the SD-format command ff 53 54 00 02).
Stop early with Ctrl+C; the summary is still written.

Usage:
    python3 tools/drone_session.py [--minutes 10] [--control [--hold]] [--host 172.16.10.1]
"""
import argparse
import csv
import socket
import struct
import threading
import time
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

CMD_PORT = 8080
NOTICE_PORT = 8081
STREAM_PORT = 8888
CONTROL_PERIOD = 0.05  # SendHSControlThread sleeps 50 ms
PHASE_SECONDS = 30

# Read-only queries (WifiCommandHelper). Each is sent 3 times, as the app retries.
QUERIES = [
    ("board type", b"\x0f"),
    ("firmware version", b"\x28"),
    ("video orientation", b"\x2c"),
    ("wifi code", b"B"),
    ("country code", b"G"),
    ("wifi name", b"\xff\x53\x54\x57\x01"),
    ("camera index", b"\xff\x53\x54\x33\x16"),
    ("sd card info", b"\xff\x53\x54\x00\x01"),
]
FORBIDDEN = b"\xff\x53\x54\x00\x02"  # SD format
ACK_PREFIX = b"\xff\x53\x54\x08"  # drone acks every :8080 packet with this + 1 value byte


def control_packet(speed):
    """Neutral 20-byte HS control packet. Only the speed level can vary."""
    if speed not in (0, 1, 2):
        raise ValueError(speed)
    p = bytearray(20)
    p[0], p[1] = 0x66, 0x14
    p[2:6] = b"\x80\x80\x80\x80"  # roll, pitch, throttle, yaw all centred
    p[6] = (speed + 1) << 6
    p[7] = 0x02
    x = 0
    for b in p[2:18]:
        x ^= b
    p[18], p[19] = x, 0x99
    # Hard safety: bits 0-3 of byte 6 (takeoff, stop, calibrate, flip) stay clear,
    # and bit0 of byte 7 (headless) too.
    assert p[6] & 0x0F == 0 and p[7] == 0x02 and p[2:6] == b"\x80" * 4
    return bytes(p)


assert control_packet(0).hex() == "66148080808040020000000000000000000042" + "99"


def decode_notice(data):
    if len(data) == 10 and data[0] == 0x66:
        s = data[2]
        speed = {0b01: 1, 0b10: 2, 0b11: 3}.get((s >> 2) & 3, 0)
        return (f"b1={data[1]} (0x{data[1]:02x}) b2=0x{s:02x} "
                f"[photo={s & 1} video={s >> 1 & 1} speed={speed} fly={s >> 4 & 1}]")
    return ""


class Session:
    def __init__(self, args):
        self.args = args
        self.host = args.host
        self.t0 = time.monotonic()
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.phase = "startup"
        self.phase_start = 0.0
        self.control_speed = None  # None = not sending control packets

        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        root = Path(args.out) if args.out else Path(__file__).resolve().parent.parent / "captures"
        self.out = root / f"session_{stamp}"
        self.out.mkdir(parents=True)

        self.events = open(self.out / "events.log", "w", buffering=1)
        self.notices_f = open(self.out / "notices.csv", "w", newline="", buffering=1)
        self.notices = csv.writer(self.notices_f)
        self.notices.writerow(["t", "wall", "phase", "src", "len", "hex", "decoded"])
        self.replies_f = open(self.out / "replies.csv", "w", newline="", buffering=1)
        self.replies = csv.writer(self.replies_f)
        self.replies.writerow(["t", "phase", "last_query", "src", "len", "hex", "ascii"])
        self.info_f = open(self.out / "info_blocks.csv", "w", newline="", buffering=1)
        self.info = csv.writer(self.info_f)
        self.info.writerow(["t", "frame_counter", "len", "hex"])
        self.fps_f = open(self.out / "video_fps.csv", "w", newline="", buffering=1)
        self.fps = csv.writer(self.fps_f)
        self.fps.writerow(["t_end", "phase", "complete", "dropped", "fps"])

        # stats for the summary
        self.notice_count = Counter()          # hex -> count
        self.notice_first = {}                 # hex -> t
        self.notice_last = {}                  # hex -> t
        self.b1_series = []                    # (t, byte1) for 0x66 packets
        self.b2_by_phase = defaultdict(Counter)
        self.reply_count = Counter()           # (query, hex) -> count
        self.frames_by_phase = Counter()
        self.drops_by_phase = Counter()
        self.phase_time = Counter()
        self.info_samples = []
        self.last_query = ""
        self.control_sent = 0
        self.link_down = False
        self.last_frame_t = 0.0
        self.video_stalled = False
        self.acks = []                         # (t, XX) for ff 53 54 08 XX
        self.win_complete = self.win_dropped = 0

        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        probe.connect((self.host, CMD_PORT))
        self.me = probe.getsockname()[0]
        probe.close()
        self.me_bytes = socket.inet_aton(self.me)

        self.cmd = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.cmd.bind(("", 0))
        self.cmd.settimeout(0.5)

    def now(self):
        return time.monotonic() - self.t0

    def log(self, msg):
        line = f"[{self.now():8.2f}] {msg}"
        print(line)
        self.events.write(line + "\n")

    def send(self, data):
        assert data != FORBIDDEN and not data.startswith(FORBIDDEN)
        try:
            self.cmd.sendto(data, (self.host, CMD_PORT))
        except OSError as e:  # drone off / Wi-Fi dropped: keep trying
            if not self.link_down:
                self.link_down = True
                self.log(f"send failed ({e}); drone off or Wi-Fi dropped? retrying")
            return
        if self.link_down:
            self.link_down = False
            self.log("send works again")

    # --- threads -------------------------------------------------------------
    def heartbeat(self):
        while not self.stop.is_set():
            self.send(b"\x09" + self.me_bytes)
            self.send(b"\x08" + self.me_bytes)
            self.stop.wait(1.0)

    def control(self):
        next_t = time.monotonic()
        while not self.stop.is_set():
            speed = self.control_speed
            if speed is not None:
                self.send(control_packet(speed))
                self.control_sent += 1
            next_t += CONTROL_PERIOD
            self.stop.wait(max(0.0, next_t - time.monotonic()))

    def cmd_rx(self):
        while not self.stop.is_set():
            try:
                data, src = self.cmd.recvfrom(65535)
            except socket.timeout:
                continue
            except OSError:
                return
            t = self.now()
            text = "".join(chr(b) if 32 <= b < 127 else "." for b in data)
            self.replies.writerow([f"{t:.3f}", self.phase, self.last_query,
                                   f"{src[0]}:{src[1]}", len(data), data.hex(" "), text])
            with self.lock:
                if len(data) == 5 and data[:4] == ACK_PREFIX:
                    self.acks.append((t, data[4]))
                else:
                    self.reply_count[(self.last_query, data.hex(" "))] += 1
            if data[:1] == b"\x66":  # status packets may also come back here
                self.record_notice(t, f"cmd:{src[1]}", data)

    def notice_rx(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("", NOTICE_PORT))
        s.settimeout(0.5)
        while not self.stop.is_set():
            try:
                data, src = s.recvfrom(65535)
            except socket.timeout:
                continue
            self.record_notice(self.now(), f"{src[0]}:{src[1]}", data)
        s.close()

    def record_notice(self, t, src, data):
        h = data.hex(" ")
        self.notices.writerow([f"{t:.3f}", datetime.now().isoformat(timespec="milliseconds"),
                               self.phase, src, len(data), h, decode_notice(data)])
        with self.lock:
            self.notice_count[h] += 1
            self.notice_first.setdefault(h, t)
            self.notice_last[h] = t
            if len(data) == 10 and data[0] == 0x66:
                self.b1_series.append((t, data[1]))
                self.b2_by_phase[self.phase][data[2]] += 1

    def video_rx(self):
        rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        rx.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        rx.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 * 1024 * 1024)
        rx.bind(("", STREAM_PORT))
        rx.settimeout(0.5)
        parts, expected, counter = [], 0, None
        win_start = self.now()
        while not self.stop.is_set():
            t = self.now()
            if t - win_start >= 10:
                span = t - win_start
                self.fps.writerow([f"{t:.1f}", self.phase, self.win_complete,
                                   self.win_dropped, f"{self.win_complete / span:.2f}"])
                self.win_complete = self.win_dropped = 0
                win_start = t
            if self.last_frame_t and not self.video_stalled and t - self.last_frame_t > 5:
                self.video_stalled = True
                self.log("no video for 5 s; drone off?")
            try:
                pkt, _ = rx.recvfrom(65535)
            except socket.timeout:
                continue
            if len(pkt) < 10 or pkt[:2] != b"@@":
                continue
            count, idx = pkt[4], pkt[5]
            length = struct.unpack_from("<H", pkt, 6)[0]
            payload = pkt[8:length - 2]
            if idx == 0:
                if parts:
                    self.drop()
                parts, expected, counter = [], count, pkt[2]
            if idx != len(parts):
                if parts:
                    self.drop()
                parts, expected = [], 0
                continue
            parts.append(payload)
            if expected and len(parts) == expected:
                blob = b"".join(parts)
                start, end = blob.find(b"\xff\xd8\xff"), blob.rfind(b"\xff\xd9")
                if 0 <= start < end:
                    self.win_complete += 1
                    self.last_frame_t = t
                    if self.video_stalled:
                        self.video_stalled = False
                        self.log("video is back")
                    with self.lock:
                        self.frames_by_phase[self.phase] += 1
                        n = sum(self.frames_by_phase.values())
                    if n <= 300 or n % 25 == 0:
                        block = blob[:start]
                        self.info.writerow([f"{t:.3f}", counter, len(block), block.hex(" ")])
                        self.info_samples.append(block)
                else:
                    self.drop()
                parts, expected = [], 0
        rx.close()

    def drop(self):
        self.win_dropped += 1
        with self.lock:
            self.drops_by_phase[self.phase] += 1

    # --- main schedule -------------------------------------------------------
    def set_phase(self, name, speed):
        t = self.now()
        self.phase_time[self.phase] += t - self.phase_start
        self.phase, self.phase_start = name, t
        self.control_speed = speed
        if speed is None:
            self.log(f"phase '{name}': logging only, no control packets")
        else:
            self.log(f"phase '{name}': control packets at 20 Hz, speed {speed}, "
                     f"packet {control_packet(speed).hex(' ')}")

    def schedule(self):
        total = self.args.minutes * 60
        if not self.args.control:
            return [("log_only", total, None)]
        plan = [("baseline", PHASE_SECONDS, None),
                ("neutral_speed0", PHASE_SECONDS, 0),
                ("neutral_speed1", PHASE_SECONDS, 1),
                ("neutral_speed2", PHASE_SECONDS, 2),
                ("neutral_speed0_again", PHASE_SECONDS, 0)]
        rest = total - sum(d for _, d, _ in plan)
        if rest > 0:
            if self.args.hold:
                plan.append(("hold_neutral_speed0", rest, 0))
            else:
                plan.append(("log_only", rest, None))
        return plan

    def run_queries(self):
        for name, data in QUERIES:
            self.last_query = name
            self.log(f"query {name}: {data.hex(' ')}")
            for _ in range(3):
                self.send(data)
                time.sleep(0.3)
            time.sleep(0.5)
        self.last_query = "(none, unsolicited)"

    def progress(self, end_t):
        with self.lock:
            b1 = self.b1_series[-1][1] if self.b1_series else None
            n = sum(self.notice_count.values())
            frames = sum(self.frames_by_phase.values())
        left = max(0, end_t - self.now())
        self.log(f"progress: phase={self.phase} frames={frames} notices={n} "
                 f"last b1={b1} control_sent={self.control_sent} ({left / 60:.1f} min left)")

    def run(self):
        self.log(f"session dir {self.out}")
        self.log(f"drone={self.host} laptop={self.me} minutes={self.args.minutes} "
                 f"control={self.args.control}")
        threads = [threading.Thread(target=f, daemon=True, name=f.__name__)
                   for f in (self.notice_rx, self.cmd_rx, self.video_rx, self.heartbeat, self.control)]
        for t in threads:
            t.start()
        try:
            self.set_phase("queries", None)
            self.run_queries()
            plan = self.schedule()
            end_t = self.now() + sum(d for _, d, _ in plan)
            for name, duration, speed in plan:
                self.set_phase(name, speed)
                phase_end = self.now() + duration
                last_p = self.now()
                while self.now() < phase_end:
                    time.sleep(0.5)
                    if self.now() - last_p >= 30:
                        self.progress(end_t)
                        last_p = self.now()
        except KeyboardInterrupt:
            self.log("interrupted by user")
        finally:
            self.control_speed = None
            self.set_phase("end", None)
            self.stop.set()
            for t in threads:
                t.join(timeout=2)
            self.cmd.close()
            summary = self.summary()
            (self.out / "summary.txt").write_text(summary)
            print("\n" + summary)
            for f in (self.events, self.notices_f, self.replies_f, self.info_f, self.fps_f):
                f.close()

    # --- summary -------------------------------------------------------------
    def summary(self):
        L = [f"Session {self.out.name}  ({self.now() / 60:.1f} min, control={self.args.control}, "
             f"control packets sent={self.control_sent})", ""]

        L.append("== Query replies ==")
        if not self.reply_count:
            L.append("  (none)")
        for (q, h), n in self.reply_count.items():
            L.append(f"  {q:<22} x{n:<4} {h[:80]}")
        L.append("")

        L.append("== ff 53 54 08 XX acks (one per packet we send) ==")
        if self.acks:
            per_min = defaultdict(list)
            for t, v in self.acks:
                per_min[int(t // 60)].append(v)
            for m in sorted(per_min):
                vs = per_min[m]
                L.append(f"  minute {m:3d}: n {len(vs):5d}  XX min {min(vs)} max {max(vs)} "
                         f"mean {sum(vs) / len(vs):.1f}")
            L.append(f"  last ack at {self.acks[-1][0]:.1f}s, XX {self.acks[-1][1]}")
        else:
            L.append("  none")
        L.append(f"  last video frame at {self.last_frame_t:.1f}s")
        L.append("")

        L.append("== Notices (distinct payloads) ==")
        total = sum(self.notice_count.values())
        L.append(f"  total {total}, distinct {len(self.notice_count)}")
        for h, n in self.notice_count.most_common(30):
            data = bytes.fromhex(h)
            L.append(f"  x{n:<6} first {self.notice_first[h]:7.1f}s last {self.notice_last[h]:7.1f}s  "
                     f"{h[:60]}  {decode_notice(data)}")
        L.append("")

        L.append("== 0x66 byte 1 over time (voltage?) ==")
        if self.b1_series:
            per_min = defaultdict(list)
            for t, v in self.b1_series:
                per_min[int(t // 60)].append(v)
            for m in sorted(per_min):
                vs = per_min[m]
                L.append(f"  minute {m:3d}: min {min(vs)} max {max(vs)} "
                         f"mode {Counter(vs).most_common(1)[0][0]}  (n={len(vs)})")
            first, last = self.b1_series[0][1], self.b1_series[-1][1]
            L.append(f"  first {first} -> last {last}")
        else:
            L.append("  no 0x66 packets seen")
        L.append("")

        L.append("== 0x66 byte 2 by phase (status bits) ==")
        for ph, c in self.b2_by_phase.items():
            vals = ", ".join(f"0x{v:02x} x{n}" for v, n in c.most_common())
            L.append(f"  {ph:<22} {vals}")
        L.append("")

        L.append("== Video ==")
        for ph in self.frames_by_phase.keys() | self.drops_by_phase.keys():
            dur = self.phase_time.get(ph)
            fps = f"{self.frames_by_phase[ph] / dur:.2f} fps" if dur else ""
            L.append(f"  {ph:<22} frames {self.frames_by_phase[ph]:<6} dropped "
                     f"{self.drops_by_phase[ph]:<5} {fps}")
        L.append("")

        L.append("== Info block (bytes before JPEG in packet 0) ==")
        if self.info_samples:
            lens = Counter(len(b) for b in self.info_samples)
            L.append(f"  samples {len(self.info_samples)}, lengths {dict(lens)}")
            n = min(lens)
            var = [i for i in range(n) if len({b[i] for b in self.info_samples}) > 1]
            L.append(f"  offsets that vary: {var}")
            L.append(f"  first sample: {self.info_samples[0].hex(' ')}")
        else:
            L.append("  no frames")
        return "\n".join(L) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--host", default="172.16.10.1")
    ap.add_argument("--minutes", type=float, default=10, help="total session length")
    ap.add_argument("--out", help="parent dir for the session folder (default: captures/)")
    ap.add_argument("--control", action="store_true",
                    help="also send neutral control packets (PROPELLERS OFF)")
    ap.add_argument("--hold", action="store_true",
                    help="with --control: keep sending neutral packets until the end "
                         "instead of stopping after the speed steps")
    args = ap.parse_args()
    if args.hold and not args.control:
        ap.error("--hold needs --control")

    if args.control:
        print("--control sends 20-byte flight-control packets (sticks centred, no takeoff).")
        if input("Type 'props off' to confirm the propellers are removed: ").strip().lower() != "props off":
            raise SystemExit("aborted")
    Session(args).run()


if __name__ == "__main__":
    main()
