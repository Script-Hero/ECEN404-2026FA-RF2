#!/usr/bin/env python3
"""Probe a Vison-based "WE FONE FPV" drone and dump its video stream.

Protocol taken from the WF FPV V2 app (com.vison.macrochip.wffpvv2 1.1.7):
  - drone IP is the Wi-Fi gateway
  - commands: UDP to drone:8080 (0x0F = board type, 0x28 = firmware version)
  - keepalive: 0x09 + our IPv4 (4 bytes), every 1 s
  - UDP video: we listen on :8888, send 0x08 + our IPv4 to :8080 every 1 s
  - TCP video: connect drone:8888, send 01..09 28 28 every 1 s
  - some boards use RTSP on :554

Only read-only / video commands are sent. Nothing here moves the drone.

Usage: connect the laptop to the drone's Wi-Fi, then
    python3 drone_probe.py [--host IP] [--seconds 15]
"""
import argparse
import socket
import subprocess
import threading
import time

CMD_PORT = 8080
RX_PORT = 8081
STREAM_PORT = 8888
TCP_HEARTBEAT = bytes([1, 2, 3, 4, 5, 6, 7, 8, 9, 0x28, 0x28])

# board-ID reply prefixes -> (name, transport), from DeviceInfoManager.processDeviceType
BOARD_TYPES = [
    (b"\xaa\xff", "new-style board (see raw bytes)", "?"),
    (b"yuv", "YUV", "TCP"),
    (b"MJVGA", "MJ_VGA (JPEG)", "RTSP"),
    (b"VSVGA", "VS_VGA (JPEG)", "RTSP"),
    (b"VGA2", "VGA2 (JPEG)", "UDP"),
    (b"872ET_320_320", "VGA2_872ET_320 (JPEG)", "UDP"),
    (b"872AT_640_640", "VGA2_872AT_640 (JPEG)", "UDP"),
    (b"VGA", "VGA (H.264)", "UDP"),
    (b"RTSP720P", "RTSP_720 (H.264)", "RTSP"),
    (b"720P\x00", "720P (H.264)", "RTSP"),
    (b"RTSP1080P", "RTSP_1080 (H.264)", "RTSP"),
]


def default_gateway():
    out = subprocess.run(["ip", "route", "show", "default"], capture_output=True, text=True).stdout
    parts = out.split()
    return parts[parts.index("via") + 1] if "via" in parts else None


def local_ip_for(host):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.connect((host, CMD_PORT))
    ip = s.getsockname()[0]
    s.close()
    return ip


def show(label, data):
    text = "".join(chr(b) if 32 <= b < 127 else "." for b in data)
    print(f"  {label}: {data.hex(' ')}  |{text}|")


def query(sock, host, cmd, tries=6):
    for _ in range(tries):
        sock.sendto(cmd, (host, CMD_PORT))
        try:
            data, src = sock.recvfrom(4096)
            return data, src
        except socket.timeout:
            continue
    return None, None


def classify(reply):
    for prefix, name, transport in BOARD_TYPES:
        if reply.startswith(prefix):
            return name, transport
    return "unknown (old-style or unlisted board)", "TCP?"


def summarize(path, data):
    jpeg = data.count(b"\xff\xd8\xff")
    nal = data.count(b"\x00\x00\x00\x01")
    print(f"  {path}: {len(data)} bytes, JPEG starts={jpeg}, H.264/H.265 start codes={nal}")
    if data:
        show("first 32 bytes", data[:32])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", help="drone IP (default: Wi-Fi gateway)")
    ap.add_argument("--seconds", type=int, default=15, help="how long to collect video")
    args = ap.parse_args()

    host = args.host or default_gateway()
    if not host:
        raise SystemExit("No default gateway - are you connected to the drone's Wi-Fi?")
    me = local_ip_for(host)
    me_bytes = socket.inet_aton(me)
    print(f"drone={host}  laptop={me}")

    cmd = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    cmd.bind(("", 0))
    cmd.settimeout(0.5)

    print("\n[1] board type (0x0F)")
    reply, src = query(cmd, host, b"\x0f")
    transport = "?"
    if reply:
        show(f"reply from {src[0]}:{src[1]}", reply)
        name, transport = classify(reply)
        print(f"  -> {name}, video transport: {transport}")
    else:
        print("  no reply (check that UDP 8080 isn't blocked and you're on the drone's Wi-Fi)")

    print("\n[2] firmware version (0x28)")
    reply, _ = query(cmd, host, b"\x28")
    show("reply", reply) if reply else print("  no reply")

    print(f"\n[3] collecting video for {args.seconds}s (UDP :{STREAM_PORT} and TCP {host}:{STREAM_PORT})")
    stop = threading.Event()
    udp_buf, tcp_buf, extra = bytearray(), bytearray(), []

    def heartbeat():
        while not stop.is_set():
            cmd.sendto(b"\x09" + me_bytes, (host, CMD_PORT))
            cmd.sendto(b"\x08" + me_bytes, (host, CMD_PORT))
            stop.wait(1.0)

    def udp_video():
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("", STREAM_PORT))
        s.settimeout(0.5)
        while not stop.is_set():
            try:
                data, _ = s.recvfrom(65535)
                udp_buf.extend(data)
            except socket.timeout:
                pass
        s.close()

    def udp_notices():
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("", RX_PORT))
        s.settimeout(0.5)
        while not stop.is_set():
            try:
                data, src = s.recvfrom(65535)
                extra.append((f"udp:{RX_PORT}", data))
            except socket.timeout:
                pass
        s.close()

    def tcp_video():
        try:
            s = socket.create_connection((host, STREAM_PORT), timeout=3)
        except OSError as e:
            extra.append(("tcp", f"connect failed: {e}".encode()))
            return
        s.settimeout(0.5)
        last = 0.0
        while not stop.is_set():
            if time.time() - last >= 1.0:
                s.sendall(TCP_HEARTBEAT)
                last = time.time()
            try:
                data = s.recv(65535)
                if not data:
                    break
                tcp_buf.extend(data)
            except socket.timeout:
                pass
        s.close()

    threads = [threading.Thread(target=f, daemon=True) for f in (heartbeat, udp_video, udp_notices, tcp_video)]
    for t in threads:
        t.start()
    time.sleep(args.seconds)
    stop.set()
    for t in threads:
        t.join(timeout=3)

    open("drone_udp_stream.bin", "wb").write(udp_buf)
    open("drone_tcp_stream.bin", "wb").write(tcp_buf)
    summarize("drone_udp_stream.bin", udp_buf)
    summarize("drone_tcp_stream.bin", tcp_buf)
    for label, data in extra[:5]:
        show(label, data[:64])

    print(f"\n[4] RTSP port {host}:554")
    try:
        socket.create_connection((host, 554), timeout=2).close()
        print(f"  open - try: ffplay rtsp://{host}:554/livestream/12")
    except OSError:
        print("  closed")


if __name__ == "__main__":
    main()
