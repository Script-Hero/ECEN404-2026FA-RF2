#!/usr/bin/env python3
"""Live view from a Vison "WE FONE FPV" drone camera (MJPEG over UDP).

Video packets arrive on UDP :8888 once we send 0x08 + our IPv4 to drone:8080
every second. Packet layout (worked out from a capture):
    0  2  "@@"
    2  1  frame counter
    3  1  0x00
    4  1  packets in this frame
    5  1  packet index (0-based)
    6  2  packet length incl. header+trailer, little-endian
    8  .. payload (packet 0 starts with a ~44-byte info block, then the JPEG)
   -2  2  "##"

Frames are piped to ffplay. Use --save out.mjpeg to also record them.
Usage: python3 drone_view.py [--host 172.16.10.1] [--save out.mjpeg]
"""
import argparse
import socket
import struct
import subprocess
import threading

CMD_PORT = 8080
STREAM_PORT = 8888


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="172.16.10.1")
    ap.add_argument("--save", help="also write raw MJPEG frames to this file")
    args = ap.parse_args()

    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    probe.connect((args.host, CMD_PORT))
    me = socket.inet_aton(probe.getsockname()[0])
    probe.close()

    cmd = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    stop = threading.Event()

    def heartbeat():
        while not stop.is_set():
            cmd.sendto(b"\x09" + me, (args.host, CMD_PORT))
            cmd.sendto(b"\x08" + me, (args.host, CMD_PORT))
            stop.wait(1.0)

    threading.Thread(target=heartbeat, daemon=True).start()

    rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    rx.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    rx.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 * 1024 * 1024)
    rx.bind(("", STREAM_PORT))

    player = subprocess.Popen(
        ["ffplay", "-loglevel", "error", "-fflags", "nobuffer", "-flags", "low_delay",
         "-framedrop", "-window_title", "drone", "-f", "mjpeg", "-"],
        stdin=subprocess.PIPE)
    save = open(args.save, "wb") if args.save else None

    parts, expected, frames = [], 0, 0
    try:
        while player.poll() is None:
            pkt, _ = rx.recvfrom(65535)
            if len(pkt) < 10 or pkt[:2] != b"@@":
                continue
            count, idx = pkt[4], pkt[5]
            length = struct.unpack_from("<H", pkt, 6)[0]
            payload = pkt[8:length - 2]
            if idx == 0:
                parts, expected = [], count
            if idx != len(parts):  # lost a packet - drop this frame
                parts, expected = [], 0
                continue
            parts.append(payload)
            if expected and len(parts) == expected:
                blob = b"".join(parts)
                start, end = blob.find(b"\xff\xd8\xff"), blob.rfind(b"\xff\xd9")
                if 0 <= start < end:
                    jpeg = blob[start:end + 2]
                    player.stdin.write(jpeg)
                    player.stdin.flush()
                    if save:
                        save.write(jpeg)
                    frames += 1
                parts, expected = [], 0
    except (KeyboardInterrupt, BrokenPipeError):
        pass
    finally:
        stop.set()
        if save:
            save.close()
        player.terminate()
        print(f"{frames} frames shown")


if __name__ == "__main__":
    main()
