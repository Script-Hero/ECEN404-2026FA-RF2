#!/usr/bin/env python3
"""Sniff the physical remote's 2.4 GHz link with an nRF24L01+ on an ESP32 (firmware/nrf24_sniffer).

    python3 tools/nrf_sniff.py scan --seconds 20            # RPD carrier map, channels 0-125
    python3 tools/nrf_sniff.py rx --chans 65 --seconds 20   # XN297 capture, decoded live
                                    # (remote hops 54,61,65,63; bind search on ch 40)
    python3 tools/nrf_sniff.py rx --chans 8-72 --dwell 20 --addr AA00 --aw 2   # nRF24 noise-address trick
    python3 tools/nrf_sniff.py decode captures/nrf_xxx/packets.txt

Every run writes captures/nrf_<mode>_<time>/ with the raw serial log and a summary.
Needs pyserial (system python3 has it).
"""
import argparse
import collections
import os
import sys
import time

import serial

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nrf_decode  # noqa: E402

PORT = "/dev/serial/by-id/usb-Silicon_Labs_CP2102_USB_to_UART_Bridge_Controller_0001-if00-port0"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def open_port(port):
    p = serial.Serial(port, 921600, timeout=0.2)
    p.dtr = False
    p.rts = False
    time.sleep(0.3)
    p.write(b"\n")
    time.sleep(0.3)
    p.reset_input_buffer()
    return p


def outdir(mode, label):
    name = "nrf_%s_%s%s" % (mode, time.strftime("%Y%m%d_%H%M%S"), "_" + label if label else "")
    d = os.path.join(ROOT, "captures", name)
    os.makedirs(d)
    return d


def run(p, command, seconds, log, on_line):
    p.write(command.encode() + b"\n")
    log.write("# cmd %s\n" % command)
    t0 = time.time()
    while time.time() - t0 < seconds:
        raw = p.readline()
        if not raw:
            continue
        line = raw.decode(errors="replace").rstrip()
        log.write("%.3f %s\n" % (time.time() - t0, line))
        on_line(line)
    p.write(b"\n")
    time.sleep(1.2)
    for line in p.read(1 << 20).decode(errors="replace").splitlines():
        log.write("# tail %s\n" % line)


def cmd_scan(a):
    d = outdir("scan", a.label)
    total = collections.Counter()
    sweeps = [0]

    def on_line(line):
        if line.startswith("S "):
            f = line.split()
            lo, n = int(f[1]), int(f[3])
            sweeps[0] += n
            for i, c in enumerate(f[4:]):
                total[lo + i] += int(c)
            hot = ["%d:%s" % (lo + i, c) for i, c in enumerate(f[4:]) if c != "0"]
            print("sweep x%d  hits: %s" % (n, " ".join(hot) or "-"), flush=True)
        elif line.startswith(("I", "E")):
            print(line)

    with open_port(a.port) as p, open(os.path.join(d, "serial.log"), "w") as log:
        run(p, "s %d %d %d %d %d" % (a.sweeps, a.dwell_us, a.rate, a.lo, a.hi), a.seconds, log, on_line)
    lines = ["RPD scan: %d sweeps, dwell %d us, rate %d, channels %d-%d" % (sweeps[0], a.dwell_us, a.rate, a.lo, a.hi)]
    for ch in range(a.lo, a.hi + 1):
        if total[ch]:
            lines.append("ch %3d (%d MHz)  %5d  %5.1f%%  %s" % (
                ch, 2400 + ch, total[ch], 100.0 * total[ch] / max(1, sweeps[0]), "#" * min(60, total[ch] * 60 // max(1, sweeps[0]))))
    if len(lines) == 1:
        lines.append("no hits")
    open(os.path.join(d, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))
    print("->", d)


def cmd_rx(a):
    d = outdir("rx", a.label)
    stats = collections.Counter()
    pk = open(os.path.join(d, "packets.txt"), "w")
    dec = nrf_decode.Decoder(a.xn297_aw) if a.addr.upper() == "550F71" else None

    def on_line(line):
        if line.startswith("P "):
            pk.write(line + "\n")
            stats["raw"] += 1
            if dec:
                r = dec.decode(bytes.fromhex(line.split()[3]))
                if r:
                    stats["valid"] += 1
                    if not a.quiet:
                        print("ch %s %s" % (line.split()[2], r), flush=True)
            elif not a.quiet:
                print(line, flush=True)
        elif line.startswith("R "):
            print("  [%s raw/s, %d valid total]" % (line[2:], stats["valid"]), flush=True)
        elif line.startswith(("I", "E")):
            print(line)

    cmd = "r %d %d %s %s %d %d %d" % (a.rate, a.aw, a.addr, a.chans, a.dwell, a.plen, a.crc)
    with open_port(a.port) as p, open(os.path.join(d, "serial.log"), "w") as log:
        run(p, cmd, a.seconds, log, on_line)
    pk.close()
    s = "cmd: %s\nraw packets: %d\nvalid (xn297 crc): %d\n" % (cmd, stats["raw"], stats["valid"])
    open(os.path.join(d, "summary.txt"), "w").write(s)
    print(s + "-> " + d)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default=PORT)
    ap.add_argument("--label", default="")
    sub = ap.add_subparsers(dest="mode", required=True)
    s = sub.add_parser("scan")
    s.add_argument("--seconds", type=float, default=20)
    s.add_argument("--sweeps", type=int, default=5, help="sweeps per report line")
    s.add_argument("--dwell-us", type=int, default=1000)
    s.add_argument("--rate", type=int, default=1)
    s.add_argument("--lo", type=int, default=0)
    s.add_argument("--hi", type=int, default=125)
    r = sub.add_parser("rx")
    r.add_argument("--seconds", type=float, default=20)
    r.add_argument("--rate", type=int, default=1, help="0=250k 1=1M 2=2M")
    r.add_argument("--aw", type=int, default=3, help="sniffer address width (2 = noise trick)")
    r.add_argument("--addr", default="550F71", help="RX_ADDR_P0 hex, LSByte first (550F71 = XN297 preamble)")
    r.add_argument("--chans", default="40")
    r.add_argument("--dwell", type=int, default=0, help="ms per channel when hopping")
    r.add_argument("--plen", type=int, default=32)
    r.add_argument("--crc", type=int, default=0)
    r.add_argument("--xn297-aw", type=int, default=4, help="XN297 address length to try first (3-5)")
    r.add_argument("--quiet", action="store_true")
    dd = sub.add_parser("decode")
    dd.add_argument("file")
    a = ap.parse_args()
    if a.mode == "scan":
        cmd_scan(a)
    elif a.mode == "rx":
        cmd_rx(a)
    else:
        nrf_decode.main_file(a.file)


if __name__ == "__main__":
    main()
