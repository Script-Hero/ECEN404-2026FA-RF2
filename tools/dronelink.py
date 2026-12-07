"""Drone I/O for the WE FONE FPV drone (no GUI). See docs/KNOWLEDGE.md §3-4.

    link = DroneLink("172.16.10.1", log_dir=Path("captures/flight_x"))
    link.start()
    link.set_sticks(roll, pitch, throttle, yaw)   # 0..255, 128 = centre
    link.takeoff_land() / link.emergency_stop()
    jpeg, seq = link.latest_frame(); st = link.state()
    link.close()

Background threads send the 08/09 heartbeats every second and a control
packet every 50 ms, and receive acks (command socket), 0x66 status packets
(:8081) and video (:8888). Send errors are recorded, never raised.
"""
import collections
import csv
import socket
import struct
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

CMD_PORT = 8080
NOTICE_PORT = 8081
STREAM_PORT = 8888
CONTROL_PERIOD = 0.05
HEARTBEAT_PERIOD = 1.0
PULSE_S = 1.5
CALIBRATE_S = 1.0   # app holds the calibrate bit ~1 s (ControlActivity NOTIFY_CALIBRATION)
TRIM_MAX = 16       # app trim bar: 0..32 around 16, 2 units per step
LINK_TIMEOUT = 1.0

TAKEOFF, STOP, CALIBRATE = 0x01, 0x02, 0x04
SPEED_SCALE = (0.5, 0.8, 0.9)  # app's speedLimit() for speed levels 0/1/2
ACK_PREFIX = b"\xff\x53\x54\x08"


def _scale(value, speed):
    """App's SendHSControlThread.speedLimit: shrink deflection around 128."""
    f = SPEED_SCALE[speed]
    if value > 128:
        return int((value - 128) * f + 128)
    if value < 128:
        return int(128 - (128 - value) * f)
    return 128


def _clamp(v):
    return max(0, min(255, v))


def build_control(roll, pitch, throttle, yaw, speed=0, headless=False, flags=0,
                  trim=(0, 0, 0)):
    """20-byte HS control packet. Roll/pitch/yaw are speed-scaled, then trim
    (roll, pitch, yaw steps of 2) is added, as in the app; throttle is untouched.
    Flags: exactly one of takeoff/land, stop, calibrate. Stop sends centred sticks."""
    if flags not in (0, TAKEOFF, STOP, CALIBRATE):
        raise ValueError(f"flags {flags:#x}")
    if any(abs(t) > TRIM_MAX for t in trim):
        raise ValueError(f"trim {trim}")
    if speed not in (0, 1, 2):
        raise ValueError(f"speed {speed}")
    for v in (roll, pitch, throttle, yaw):
        if not 0 <= v <= 255:
            raise ValueError(f"stick value {v}")
    p = bytearray(20)
    p[0], p[1] = 0x66, 0x14
    if flags & STOP:
        p[2:6] = b"\x80\x80\x80\x80"
    else:
        p[2] = _clamp(_scale(roll, speed) + 2 * trim[0])
        p[3] = _clamp(_scale(pitch, speed) + 2 * trim[1])
        p[4] = throttle
        p[5] = _clamp(_scale(yaw, speed) + 2 * trim[2])
    p[6] = flags | (speed + 1) << 6
    p[7] = 0x02 | (1 if headless else 0)
    x = 0
    for b in p[2:18]:
        x ^= b
    p[18], p[19] = x, 0x99
    return bytes(p)


def parse_status(data):
    """0x66 flight-controller status -> (byte1, byte2), else None."""
    if len(data) == 10 and data[0] == 0x66:
        return data[1], data[2]
    return None


def parse_ack(data):
    """ff 53 54 08 XX (sent for every packet the drone receives) -> XX, else None."""
    if len(data) == 5 and data[:4] == ACK_PREFIX:
        return data[4]
    return None


class FrameAssembler:
    """Reassembles '@@' video packets into (jpeg, info_block) frames."""

    def __init__(self):
        self.parts, self.expected = [], 0
        self.dropped = 0

    def feed(self, pkt):
        if len(pkt) < 10 or pkt[:2] != b"@@":
            return None
        count, idx = pkt[4], pkt[5]
        length = struct.unpack_from("<H", pkt, 6)[0]
        payload = pkt[8:length - 2]
        if idx == 0:
            if self.parts:
                self.dropped += 1
            self.parts, self.expected = [], count
        if idx != len(self.parts):
            if self.parts:
                self.dropped += 1
            self.parts, self.expected = [], 0
            return None
        self.parts.append(payload)
        if not (self.expected and len(self.parts) == self.expected):
            return None
        blob = b"".join(self.parts)
        self.parts, self.expected = [], 0
        start, end = blob.find(b"\xff\xd8\xff"), blob.rfind(b"\xff\xd9")
        if not 0 <= start < end:
            self.dropped += 1
            return None
        return blob[start:end + 2], blob[:start]


@dataclass
class LinkState:
    link_up: bool = False
    send_error: str = ""
    is_fly: int = None            # None until the first 0x66 status packet
    battery_raw: int = None       # 0x66 byte 1 (probably volts x10, unverified)
    ack_value: int = None         # XX of the last ack
    acks_per_s: float = 0.0
    video_fps: float = 0.0
    frames: int = 0
    dropped: int = 0
    connected_since: float = None  # monotonic time the link last came up
    flags_active: str = None      # "takeoff" / "stop" / "calibrate" / None
    sticks: dict = field(default_factory=dict)
    speed: int = 0
    headless: bool = False
    trim: tuple = (0, 0, 0)       # roll, pitch, yaw trim steps
    recording: bool = False


class DroneLink:
    def __init__(self, host="172.16.10.1", log_dir=None):
        self.host = host
        self.log_dir = Path(log_dir) if log_dir else None
        self._lock = threading.Lock()
        self._stop_evt = threading.Event()
        self._threads = []
        self._sticks = {"roll": 128, "pitch": 128, "throttle": 128, "yaw": 128}
        self._speed = 0
        self._headless = False
        self._fly_until = 0.0
        self._stop_until = 0.0
        self._cal_until = 0.0
        self._trim = (0, 0, 0)
        self._send_error = ""
        self._is_fly = None
        self._battery = None
        self._ack_value = None
        self._last_ack = None
        self._connected_since = None
        self._ack_times = collections.deque()
        self._frame_times = collections.deque()
        self._frames = 0
        self._frame = (None, 0)
        self._assembler = FrameAssembler()
        self._record = None
        self._events = collections.deque(maxlen=50)
        self._me = None
        self._files = []
        self._t0 = time.monotonic()
        self.sent = 0

    # --- public API ----------------------------------------------------------
    def start(self):
        if self.log_dir:
            self.log_dir.mkdir(parents=True, exist_ok=True)
            self._events_f = self._open("events.log")
            self._sent_csv = self._csv("sent.csv", ["t", "hex"])
            self._status_csv = self._csv("status.csv", ["t", "hex", "b1", "b2", "isFly"])
            self._acks_csv = self._csv("acks.csv", ["t", "xx"])
        self._cmd = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._cmd.bind(("", 0))
        self._cmd.settimeout(0.5)
        self._notice = self._udp_listener(NOTICE_PORT)
        self._video = self._udp_listener(STREAM_PORT, rcvbuf=4 * 1024 * 1024)
        for fn in (self._heartbeat_loop, self._control_loop, self._cmd_loop,
                   self._notice_loop, self._video_loop):
            t = threading.Thread(target=fn, daemon=True, name=fn.__name__)
            t.start()
            self._threads.append(t)
        self.event(f"link started, drone {self.host}")

    def set_sticks(self, roll, pitch, throttle, yaw):
        with self._lock:
            self._sticks = {"roll": int(roll), "pitch": int(pitch),
                            "throttle": int(throttle), "yaw": int(yaw)}

    def set_speed(self, level):
        if level not in (0, 1, 2):
            raise ValueError(level)
        self._speed = level
        self.event(f"speed level {level + 1}")

    def set_headless(self, on):
        self._headless = bool(on)
        self.event(f"headless {'on' if on else 'off'}")

    def set_trim(self, roll, pitch, yaw):
        t = tuple(max(-TRIM_MAX, min(TRIM_MAX, int(v))) for v in (roll, pitch, yaw))
        with self._lock:
            self._trim = t
        return t

    def calibrate(self):
        """Hold bit2 (gyro/level calibration) for 1 s. Only while reported LANDED
        and no other pulse is running. Returns False if refused."""
        now = time.monotonic()
        with self._lock:
            if self._is_fly != 0 or self._flags(now):
                return False
            self._cal_until = now + CALIBRATE_S
        self.event("calibrate pulse (keep the drone level)")
        return True

    def takeoff_land(self):
        """Hold bit0 for 1.5 s. Returns False if another pulse is running."""
        now = time.monotonic()
        with self._lock:
            if self._flags(now):
                return False
            self._fly_until = now + PULSE_S
        self.event("takeoff/land pulse" + ("" if self._is_fly is None else
                                           (" (land)" if self._is_fly else " (takeoff)")))
        return True

    def emergency_stop(self):
        with self._lock:
            self._fly_until = 0.0
            self._cal_until = 0.0
            self._stop_until = time.monotonic() + PULSE_S
            self._sticks = {"roll": 128, "pitch": 128, "throttle": 128, "yaw": 128}
        self.event("EMERGENCY STOP")

    def set_recording(self, path):
        with self._lock:
            if self._record:
                self._record.close()
                self._record = None
            if path:
                Path(path).parent.mkdir(parents=True, exist_ok=True)
                self._record = open(path, "ab")
        self.event(f"recording to {Path(path).name}" if path else "recording stopped")

    def latest_frame(self):
        return self._frame

    def recent_events(self, n=4):
        return list(self._events)[-n:]

    def state(self):
        now = time.monotonic()
        with self._lock:
            while self._ack_times and now - self._ack_times[0] > 2.0:
                self._ack_times.popleft()
            while self._frame_times and now - self._frame_times[0] > 2.0:
                self._frame_times.popleft()
            flags = self._flags(now)
            return LinkState(
                link_up=self._last_ack is not None and now - self._last_ack < LINK_TIMEOUT,
                send_error=self._send_error,
                is_fly=self._is_fly,
                battery_raw=self._battery,
                ack_value=self._ack_value,
                acks_per_s=len(self._ack_times) / 2.0,
                video_fps=len(self._frame_times) / 2.0,
                frames=self._frames,
                dropped=self._assembler.dropped,
                connected_since=self._connected_since,
                flags_active={TAKEOFF: "takeoff", STOP: "stop", CALIBRATE: "calibrate"}.get(flags),
                sticks=dict(self._sticks),
                speed=self._speed,
                headless=self._headless,
                trim=self._trim,
                recording=self._record is not None,
            )

    def close(self):
        """Stop pulse if the drone is (or might be) flying, then shut down."""
        if self._threads and self._is_fly != 0:
            self.emergency_stop()
            while time.monotonic() < self._stop_until + 0.2:
                time.sleep(0.05)
        self._stop_evt.set()
        for t in self._threads:
            t.join(timeout=1.5)
        self.set_recording(None)
        for s in ("_cmd", "_notice", "_video"):
            if hasattr(self, s):
                getattr(self, s).close()
        self.event(f"link closed, {self.sent} control packets sent")
        for f in self._files:
            f.close()

    # --- internals -----------------------------------------------------------
    def now(self):
        return time.monotonic() - self._t0

    def event(self, msg):
        line = f"[{self.now():7.2f}] {msg}"
        self._events.append(line)
        if self.log_dir and hasattr(self, "_events_f") and not self._events_f.closed:
            self._events_f.write(line + "\n")

    def _open(self, name):
        f = open(self.log_dir / name, "w", newline="", buffering=1)
        self._files.append(f)
        return f

    def _csv(self, name, header):
        w = csv.writer(self._open(name))
        w.writerow(header)
        return w

    def _log_row(self, attr, row):
        if self.log_dir:
            getattr(self, attr).writerow(row)

    @staticmethod
    def _udp_listener(port, rcvbuf=None):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        if rcvbuf:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf)
        s.bind(("", port))
        s.settimeout(0.5)
        return s

    def _flags(self, now):
        if now < self._stop_until:
            return STOP
        if now < self._fly_until:
            return TAKEOFF
        if now < self._cal_until:
            return CALIBRATE
        return 0

    def _send(self, data):
        try:
            self._cmd.sendto(data, (self.host, CMD_PORT))
        except OSError as e:
            if not self._send_error:
                self.event(f"send failed: {e}")
            self._send_error = str(e)
            return False
        if self._send_error:
            self.event("sending works again")
            self._send_error = ""
        return True

    def _local_ip(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect((self.host, CMD_PORT))
            return socket.inet_aton(s.getsockname()[0])
        except OSError:
            return None
        finally:
            s.close()

    def _heartbeat_loop(self):
        while not self._stop_evt.is_set():
            if self._me is None:
                self._me = self._local_ip()
            if self._me is not None:
                self._send(b"\x09" + self._me)
                self._send(b"\x08" + self._me)
            self._stop_evt.wait(HEARTBEAT_PERIOD)

    def _control_loop(self):
        next_t = time.monotonic()
        while not self._stop_evt.is_set():
            now = time.monotonic()
            with self._lock:
                s = self._sticks
                pkt = build_control(s["roll"], s["pitch"], s["throttle"], s["yaw"],
                                    self._speed, self._headless, self._flags(now), self._trim)
            if self._send(pkt):
                self.sent += 1
                if pkt[6] & 0x3F or pkt[2:6] != b"\x80\x80\x80\x80":  # flag or stick/trim
                    self._log_row("_sent_csv", [f"{self.now():.3f}", pkt.hex(" ")])
            next_t += CONTROL_PERIOD
            if next_t < now:  # fell behind (e.g. suspended): don't burst
                next_t = now + CONTROL_PERIOD
            self._stop_evt.wait(max(0.0, next_t - time.monotonic()))

    def _cmd_loop(self):
        while not self._stop_evt.is_set():
            try:
                data, _ = self._cmd.recvfrom(65535)
            except socket.timeout:
                continue
            except OSError:
                return
            xx = parse_ack(data)
            if xx is not None:
                now = time.monotonic()
                with self._lock:
                    if self._last_ack is None or now - self._last_ack >= LINK_TIMEOUT:
                        self._connected_since = now
                        up = True
                    else:
                        up = False
                    self._last_ack = now
                    self._ack_value = xx
                    self._ack_times.append(now)
                if up:
                    self.event("link up")
                self._log_row("_acks_csv", [f"{self.now():.3f}", xx])
            elif parse_status(data):
                self._on_status(data)

    def _notice_loop(self):
        while not self._stop_evt.is_set():
            try:
                data, _ = self._notice.recvfrom(65535)
            except socket.timeout:
                continue
            except OSError:
                return
            if parse_status(data):
                self._on_status(data)

    def _on_status(self, data):
        b1, b2 = parse_status(data)
        fly = b2 >> 4 & 1
        changed = fly != self._is_fly
        self._is_fly, self._battery = fly, b1
        self._log_row("_status_csv", [f"{self.now():.3f}", data.hex(" "), b1, b2, fly])
        if changed:
            self.event("FLYING" if fly else "LANDED")

    def _video_loop(self):
        while not self._stop_evt.is_set():
            try:
                pkt, _ = self._video.recvfrom(65535)
            except socket.timeout:
                continue
            except OSError:
                return
            frame = self._assembler.feed(pkt)
            if frame is None:
                continue
            jpeg = frame[0]
            with self._lock:
                self._frames += 1
                self._frame = (jpeg, self._frames)
                self._frame_times.append(time.monotonic())
                if self._record:
                    self._record.write(jpeg)


def new_log_dir(prefix="flight"):
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    return Path(__file__).resolve().parent.parent / "captures" / f"{prefix}_{stamp}"
