#!/usr/bin/env python3
"""Local stand-in for the WE FONE FPV drone, for offline development.

Listens on 127.0.0.1:8080 and imitates what was observed on the real drone
(docs/KNOWLEDGE.md):
  - acks every packet with ff 53 54 08 XX (XX drifts 70..85)
  - answers 0f (board ID) and 28 (firmware version) with the recorded replies
  - once it gets 08 + IP, streams media/drone_frame.jpg at 13.75 fps in the
    real '@@' packet format with a 44-byte info block, to <sender>:8888
  - sends 66 29 <status> ... to <sender>:8081 at 5 Hz
  - takeoff/land: toggles isFly (byte 2 bit4) once bit0 has been held 1.4 s;
    stop (bit1) clears isFly immediately; calibrate (bit2) is counted, and is
    a violation while flying
Anything the real drone should never get is recorded in .violations and printed:
bad checksum/trailer, unknown flag bits, the SD-format command.

    python3 tools/fake_drone.py            # then: drone_fly.py --host 127.0.0.1
"""
import socket
import struct
import threading
import time
from pathlib import Path

FRAME_PATH = Path(__file__).resolve().parent.parent / "media" / "drone_frame.jpg"
BOARD_ID = bytes.fromhex("aaff0301010a0a011901010035")
VERSION = b"V4.4.5"
FORMAT_SD = bytes.fromhex("ff53540002")
FRAME_INTERVAL = 0.0727
CHUNK = 1390


class FakeDrone:
    def __init__(self, host="127.0.0.1", verbose=False):
        self.host = host
        self.verbose = verbose
        self.violations = []
        self.is_fly = 0
        self.control_count = 0
        self.flag_log = []           # (time, flags) for every control packet with a flag
        self.max_throttle = 0        # highest throttle byte seen
        self.last_sticks = None      # (roll, pitch, throttle, yaw) of the last control packet
        self.calibrations = 0
        self._bit2_prev = False
        self.battery = 41
        self._client = None          # (ip, port) of the last sender
        self._stream_until = 0.0
        self._bit0_since = None
        self._bit0_fired = False
        self._stop = threading.Event()
        self._jpeg = FRAME_PATH.read_bytes()
        self._xx = 78

    def start(self):
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._sock.bind((self.host, 8080))
        self._sock.settimeout(0.3)
        self._out = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._threads = [threading.Thread(target=f, daemon=True)
                         for f in (self._rx_loop, self._video_loop, self._status_loop)]
        for t in self._threads:
            t.start()
        return self

    def stop(self):
        self._stop.set()
        for t in self._threads:
            t.join(timeout=1)
        self._sock.close()
        self._out.close()

    def _violation(self, msg):
        self.violations.append(msg)
        print("VIOLATION:", msg, flush=True)

    def _rx_loop(self):
        while not self._stop.is_set():
            try:
                d, src = self._sock.recvfrom(4096)
            except socket.timeout:
                continue
            except OSError:
                return
            self._client = src
            self._xx = max(70, min(85, self._xx + (1 if time.time() % 2 < 1 else -1)))
            self._sock.sendto(b"\xff\x53\x54\x08" + bytes([self._xx]), src)
            if d.startswith(FORMAT_SD):
                self._violation(f"SD FORMAT command {d.hex(' ')}")
            elif d[:1] == b"\x08" and len(d) == 5:
                self._stream_until = time.monotonic() + 3.0
            elif d == b"\x0f":
                self._sock.sendto(BOARD_ID, src)
            elif d == b"\x28":
                self._sock.sendto(VERSION, src)
            elif d[:2] == b"\x66\x14":
                self._control(d)

    def _control(self, d):
        self.control_count += 1
        x = 0
        for b in d[2:18]:
            x ^= b
        if len(d) != 20 or d[18] != x or d[19] != 0x99 or any(d[8:18]):
            self._violation(f"malformed control packet {d.hex(' ')}")
            return
        if d[6] & 0x38 or d[7] & ~0x03:
            self._violation(f"unexpected flag bits {d.hex(' ')}")
        bit2 = bool(d[6] & 0x04)
        if bit2 and self.is_fly:
            self._violation(f"calibrate while flying {d.hex(' ')}")
        if bit2 and not self._bit2_prev:
            self.calibrations += 1
        self._bit2_prev = bit2
        flags = d[6] & 0x03
        self.max_throttle = max(self.max_throttle, d[4])
        self.last_sticks = (d[2], d[3], d[4], d[5])
        now = time.monotonic()
        if flags:
            self.flag_log.append((now, flags))
        if flags & 0x02:
            if self.is_fly and self.verbose:
                print("fake: STOP -> landed", flush=True)
            self.is_fly = 0
            self._bit0_since = None
            return
        if flags & 0x01:
            if self._bit0_since is None:
                self._bit0_since, self._bit0_fired = now, False
            elif not self._bit0_fired and now - self._bit0_since >= 1.4:
                self._bit0_fired = True
                self.is_fly ^= 1
                if self.verbose:
                    print(f"fake: toggle -> {'FLYING' if self.is_fly else 'landed'}", flush=True)
        else:
            self._bit0_since = None
        if self.verbose and (d[2:6] != b"\x80" * 4):
            print(f"fake: sticks r={d[2]} p={d[3]} t={d[4]} y={d[5]}", flush=True)

    def _video_loop(self):
        seq = 0
        next_t = time.monotonic()
        while not self._stop.is_set():
            if self._client and time.monotonic() < self._stream_until:
                info = bytearray(44)
                info[0:4] = b"\x00\x00\x01\xa1"
                info[10] = seq & 0xFF
                struct.pack_into("<I", info, 16, len(self._jpeg))
                info[24:28] = b"\x68\x01\x80\x02"
                struct.pack_into("<I", info, 32, int(time.monotonic() * 1e6) & 0xFFFFFFFF)
                info[36:40] = b"\xab\x61\x05\x00"
                info[42:44] = b"\xff\xd9"
                blob = bytes(info) + self._jpeg
                chunks = [blob[i:i + CHUNK] for i in range(0, len(blob), CHUNK)]
                for i, c in enumerate(chunks):
                    hdr = b"@@" + bytes([seq & 0xFF, 0, len(chunks), i]) + struct.pack("<H", len(c) + 10)
                    try:
                        self._out.sendto(hdr + c + b"##", (self._client[0], 8888))
                    except OSError:
                        pass
                seq += 1
            next_t += FRAME_INTERVAL
            self._stop.wait(max(0.0, next_t - time.monotonic()))

    def _status_loop(self):
        while not self._stop.is_set():
            if self._client:
                p = bytearray([0x66, self.battery, self.is_fly << 4, 0, 0, 0, 0, 0, 0, 0])
                x = 0
                for b in p[1:9]:
                    x ^= b
                p[9] = x
                try:
                    self._out.sendto(bytes(p), (self._client[0], 8081))
                except OSError:
                    pass
            self._stop.wait(0.2)


if __name__ == "__main__":
    fd = FakeDrone(verbose=True).start()
    print("fake drone on 127.0.0.1:8080 (Ctrl+C to stop)")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        fd.stop()
        print(f"{fd.control_count} control packets, {len(fd.violations)} violations")
