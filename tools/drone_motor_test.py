#!/usr/bin/env python3
"""Interactive PROPS-OFF motor test for the WE FONE FPV drone.

Sends the 20-byte control packet at 20 Hz (speed level 0). Normally all sticks
are centred (128). Keys:

  t        takeoff/land toggle: byte 6 bit0 held for 1.5 s (as the app does)
  space    emergency stop: byte 6 bit1 held for 1.5 s. It also centres the
           sticks and cancels any stick move or sequence.
  1..8     one stick move, held for 3 s, then back to centre:
             1 throttle up    2 throttle down   3 yaw right    4 yaw left
             5 pitch forward  6 pitch back      7 roll right   8 roll left
  a        auto sequence: moves 1..8 in order, 3 s each, 2 s centred between
  q        quit (sends a stop pulse first). Ctrl+C does the same.

Stick values: throttle 200 / 56, others 192 / 64 (the app's full deflection at
speed 0, where it scales roll/pitch/yaw by 0.5). A move always ends at centre by
itself. Nothing else is sent apart from the 08/09 heartbeats. A status line shows the drone's 0x66 status (isFly = byte 2 bit4),
0x66 byte 1 and the last ack value.

Everything goes to captures/motor_<timestamp>/:
  events.log    key presses, flag pulses, isFly changes
  notices.csv   every 0x66 status packet
  acks.csv      every ff 53 54 08 XX ack
  sent.csv      every control packet with a flag bit set or a stick off centre
                (fully neutral ones are only counted)

Usage (laptop on the drone's Wi-Fi, PROPELLERS REMOVED):
    python3 tools/drone_motor_test.py [--host 172.16.10.1]
"""
import argparse
import csv
import select
import socket
import sys
import termios
import threading
import time
import tty
from datetime import datetime
from pathlib import Path

CMD_PORT = 8080
NOTICE_PORT = 8081
STREAM_PORT = 8888
PERIOD = 0.05
PULSE = 1.5
TAKEOFF, STOP = 0x01, 0x02
ACK_PREFIX = b"\xff\x53\x54\x08"
AXES = {"roll": 2, "pitch": 3, "throttle": 4, "yaw": 5}  # byte index in the packet
MOVE_S, GAP_S = 3.0, 2.0
MOVES = {  # key -> (label, axis, value)
    "1": ("throttle up", "throttle", 200),
    "2": ("throttle down", "throttle", 56),
    "3": ("yaw right", "yaw", 192),
    "4": ("yaw left", "yaw", 64),
    "5": ("pitch forward", "pitch", 192),
    "6": ("pitch back", "pitch", 64),
    "7": ("roll right", "roll", 192),
    "8": ("roll left", "roll", 64),
}


def control_packet(flags, axis=None, value=128):
    """HS control packet (speed 0). Only the takeoff and stop bits may be set, and at
    most one stick may be off centre. Stop always sends centred sticks."""
    if flags & ~(TAKEOFF | STOP):
        raise ValueError(flags)
    p = bytearray(20)
    p[0], p[1] = 0x66, 0x14
    p[2:6] = b"\x80\x80\x80\x80"  # roll, pitch, throttle, yaw centred
    if axis is not None and not flags & STOP:
        if not 0 <= value <= 255:
            raise ValueError(value)
        p[AXES[axis]] = value
    p[6] = 0x40 | flags           # speed level 0
    p[7] = 0x02
    x = 0
    for b in p[2:18]:
        x ^= b
    p[18], p[19] = x, 0x99
    assert sum(b != 0x80 for b in p[2:6]) <= 1 and p[6] & 0x3C == 0 and p[7] == 0x02
    return bytes(p)


assert control_packet(0).hex() == "66148080808040020000000000000000000042" + "99"


class MotorTest:
    def __init__(self, host, out=None):
        self.host = host
        self.t0 = time.monotonic()
        self.stop_evt = threading.Event()
        self.fly_until = 0.0
        self.stop_until = 0.0
        self.sent = self.sent_flagged = self.acks = self.notices = self.frames = 0
        self.last_ack = None
        self.last_status = None   # 0x66 byte 2
        self.last_b1 = None
        self.link_down = False
        self.move = None          # (axis, value, until) or None
        self.seq_cancel = threading.Event()
        self.seq_thread = None

        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        root = Path(out) if out else Path(__file__).resolve().parent.parent / "captures"
        self.out = root / f"motor_{stamp}"
        self.out.mkdir(parents=True)
        self.events = open(self.out / "events.log", "w", buffering=1)
        self.files = []
        self.notices_csv = self._csv("notices.csv", ["t", "src", "hex", "b1", "b2", "isFly"])
        self.acks_csv = self._csv("acks.csv", ["t", "xx"])
        self.sent_csv = self._csv("sent.csv", ["t", "flags", "axis", "value", "hex"])

        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        probe.connect((host, CMD_PORT))
        self.me = socket.inet_aton(probe.getsockname()[0])
        probe.close()
        self.cmd = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.cmd.bind(("", 0))
        self.cmd.settimeout(0.5)

    def _csv(self, name, header):
        f = open(self.out / name, "w", newline="", buffering=1)
        self.files.append(f)
        w = csv.writer(f)
        w.writerow(header)
        return w

    def now(self):
        return time.monotonic() - self.t0

    def log(self, msg):
        line = f"[{self.now():7.2f}] {msg}"
        sys.stdout.write("\r\033[K" + line + "\r\n")
        sys.stdout.flush()
        self.events.write(line + "\n")

    def send(self, data):
        try:
            self.cmd.sendto(data, (self.host, CMD_PORT))
        except OSError as e:
            if not self.link_down:
                self.link_down = True
                self.log(f"send failed ({e}); drone off / Wi-Fi dropped? retrying")
            return False
        if self.link_down:
            self.link_down = False
            self.log("send works again")
        return True

    def flags(self):
        t = time.monotonic()
        if t < self.stop_until:
            return STOP          # stop always wins over takeoff
        if t < self.fly_until:
            return TAKEOFF
        return 0

    def stick(self):
        m = self.move
        if m is None or time.monotonic() >= m[2] or self.flags() & STOP:
            return None, 128
        return m[0], m[1]

    # --- threads -------------------------------------------------------------
    def control(self):
        next_t = time.monotonic()
        while not self.stop_evt.is_set():
            f = self.flags()
            axis, value = self.stick()
            pkt = control_packet(f, axis, value)
            if self.send(pkt):
                self.sent += 1
                if f or axis:
                    self.sent_flagged += 1
                    self.sent_csv.writerow([f"{self.now():.3f}", f, axis or "", value, pkt.hex(" ")])
            next_t += PERIOD
            self.stop_evt.wait(max(0.0, next_t - time.monotonic()))

    def heartbeat(self):
        while not self.stop_evt.is_set():
            self.send(b"\x09" + self.me)
            self.send(b"\x08" + self.me)
            self.stop_evt.wait(1.0)

    def cmd_rx(self):
        while not self.stop_evt.is_set():
            try:
                data, src = self.cmd.recvfrom(65535)
            except socket.timeout:
                continue
            except OSError:
                return
            if len(data) == 5 and data[:4] == ACK_PREFIX:
                self.acks += 1
                self.last_ack = data[4]
                self.acks_csv.writerow([f"{self.now():.3f}", data[4]])
            elif data[:1] == b"\x66":
                self.on_status(data, f"cmd:{src[1]}")

    def notice_rx(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("", NOTICE_PORT))
        s.settimeout(0.5)
        while not self.stop_evt.is_set():
            try:
                data, src = s.recvfrom(65535)
            except socket.timeout:
                continue
            self.on_status(data, f"{src[0]}:{src[1]}")
        s.close()

    def video_sink(self):
        # The drone streams video because of the 08 heartbeat; just count it (link alive).
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("", STREAM_PORT))
        s.settimeout(0.5)
        while not self.stop_evt.is_set():
            try:
                pkt, _ = s.recvfrom(65535)
            except socket.timeout:
                continue
            if pkt[:2] == b"@@" and len(pkt) > 5 and pkt[5] == 0:
                self.frames += 1
        s.close()

    def on_status(self, data, src):
        self.notices += 1
        if len(data) == 10 and data[0] == 0x66:
            b1, b2 = data[1], data[2]
            self.notices_csv.writerow([f"{self.now():.3f}", src, data.hex(" "), b1, b2, b2 >> 4 & 1])
            if b2 != self.last_status:
                old = "none" if self.last_status is None else f"0x{self.last_status:02x}"
                self.log(f"status byte 2: {old} -> 0x{b2:02x} (isFly={b2 >> 4 & 1}, "
                         f"photo={b2 & 1}, video={b2 >> 1 & 1}, speed bits={b2 >> 2 & 3})")
                self.last_status = b2
            if b1 != self.last_b1:
                if self.last_b1 is not None:
                    self.log(f"0x66 byte 1: {self.last_b1} -> {b1}")
                self.last_b1 = b1
        else:
            self.notices_csv.writerow([f"{self.now():.3f}", src, data.hex(" "), "", "", ""])
            self.log(f"other notice from {src}: {data.hex(' ')}")

    # --- actions -------------------------------------------------------------
    def pulse_takeoff(self):
        t = time.monotonic()
        if t < self.stop_until:
            self.log("t ignored: stop pulse in progress")
        elif t < self.fly_until:
            self.log("t ignored: takeoff/land pulse already in progress")
        else:
            self.fly_until = t + PULSE
            self.log(f"TAKEOFF/LAND toggle: bit0 for {PULSE} s  {control_packet(TAKEOFF).hex(' ')}")

    def pulse_stop(self):
        self.seq_cancel.set()
        self.move = None
        self.fly_until = 0.0
        self.stop_until = time.monotonic() + PULSE
        self.log(f"EMERGENCY STOP: bit1 for {PULSE} s  {control_packet(STOP).hex(' ')}")

    def start_move(self, key, prefix=""):
        label, axis, value = MOVES[key]
        if time.monotonic() < self.stop_until:
            self.log(f"{key} ignored: stop pulse in progress")
            return False
        if self.last_status is None or not self.last_status >> 4 & 1:
            self.log("note: isFly=0, sticks may do nothing until after takeoff (t)")
        self.move = (axis, value, time.monotonic() + MOVE_S)
        self.log(f"{prefix}STICK {label}: byte {AXES[axis]} = {value} for {MOVE_S:.0f} s  "
                 f"{control_packet(0, axis, value).hex(' ')}")
        return True

    def start_sequence(self):
        if self.seq_thread and self.seq_thread.is_alive():
            self.log("a ignored: sequence already running")
            return
        self.seq_cancel.clear()

        def run():
            keys = sorted(MOVES)
            for i, k in enumerate(keys, 1):
                if self.seq_cancel.is_set() or not self.start_move(k, f"[{i}/{len(keys)}] "):
                    break
                if self.seq_cancel.wait(MOVE_S + GAP_S):
                    break
            self.log("sequence cancelled" if self.seq_cancel.is_set() else "sequence done")

        self.log(f"auto sequence: {len(MOVES)} moves, {MOVE_S:.0f} s each, {GAP_S:.0f} s centred between")
        self.seq_thread = threading.Thread(target=run, daemon=True)
        self.seq_thread.start()

    def status_line(self):
        fly = "?" if self.last_status is None else self.last_status >> 4 & 1
        f = {0: "neutral", TAKEOFF: "TAKEOFF", STOP: "STOP"}[self.flags()]
        axis, value = self.stick()
        if axis:
            f = f"{axis}={value}" if f == "neutral" else f"{f}+{axis}"
        link = "LINK DOWN" if self.link_down else "link ok"
        sys.stdout.write(f"\r\033[K{self.now():7.1f}s  sending {f:<12}  isFly={fly}  b1={self.last_b1}  "
                         f"ack XX={self.last_ack}  acks={self.acks}  frames={self.frames}  {link}   "
                         f"[t] [space]stop [1-8] [a]uto [q]")
        sys.stdout.flush()

    def run(self):
        self.log(f"log dir {self.out}")
        threads = [threading.Thread(target=f, daemon=True)
                   for f in (self.notice_rx, self.cmd_rx, self.video_sink, self.heartbeat, self.control)]
        for th in threads:
            th.start()
        fd = sys.stdin.fileno()
        saved = termios.tcgetattr(fd)
        try:
            tty.setcbreak(fd)
            self.log("sending neutral packets. Keys: t = takeoff/land, space = STOP, "
                     "1-8 = stick move, a = auto sequence, q = quit")
            while True:
                self.status_line()
                r, _, _ = select.select([sys.stdin], [], [], 0.2)
                if not r:
                    continue
                k = sys.stdin.read(1)
                if k == " ":
                    self.pulse_stop()
                elif k.lower() == "t":
                    self.pulse_takeoff()
                elif k in MOVES:
                    self.seq_cancel.set()  # a manual move replaces a running sequence
                    self.start_move(k)
                elif k.lower() == "a":
                    self.start_sequence()
                elif k.lower() == "q":
                    self.log("quit requested")
                    break
        except KeyboardInterrupt:
            self.log("Ctrl+C")
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, saved)
            self.shutdown()

    def shutdown(self):
        # Always finish with a full stop pulse, then a moment of neutral packets.
        try:
            self.pulse_stop()
            while time.monotonic() < self.stop_until + 0.5:
                self.status_line()
                time.sleep(0.1)
        except KeyboardInterrupt:
            pass
        self.stop_evt.set()
        time.sleep(0.3)
        self.cmd.close()
        self.log(f"done: {self.sent} control packets sent ({self.sent_flagged} with a flag or stick), "
                 f"{self.acks} acks, {self.notices} status packets, {self.frames} video frames")
        self.events.close()
        for f in self.files:
            f.close()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--host", default="172.16.10.1")
    ap.add_argument("--out", help="parent dir for the log folder (default: captures/)")
    args = ap.parse_args()
    if not sys.stdin.isatty():
        raise SystemExit("needs an interactive terminal (single-key input)")
    print("This test can START THE MOTORS. Propellers must be removed.")
    if input("Type 'props off' to continue: ").strip().lower() != "props off":
        raise SystemExit("aborted")
    MotorTest(args.host, args.out).run()


if __name__ == "__main__":
    main()
