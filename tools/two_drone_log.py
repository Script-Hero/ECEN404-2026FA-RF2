#!/usr/bin/env python3
"""Field logger for the two-drone test of the console PCB (U3 scans, U2 locks).

Works offline (stdlib + pyserial): the laptop is on the drone's Wi-Fi with no internet.

    .venv/bin/python tools/two_drone_log.py [--port /dev/ttyUSB0]

Opens the PCB at 3 Mbaud and logs every SCAN / SOURCE / STATS / LOG / CMD_ACK as JSON
lines (events.jsonl) plus VIDEO_END counts per source MAC, into
captures/two_drone_<time>/. While running, type a row number + Enter to send
SELECT_SOURCE for that drone, 0 + Enter to clear the selection, or q + Enter to quit.
A table of the drones U3 currently reports is printed every 2 s. On exit it writes
summary.json: MACs seen with channels, each selection with the time to the first
frame from the new drone, and lost/resume events. Receive only: SELECT_SOURCE is a
receiver filter, nothing here transmits to a drone.
"""
import argparse
import collections
import json
import os
import select
import sys
import threading
import time

import serial

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import console_proto as cp  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_PORT = "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A50285BI-if00-port0"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default=DEFAULT_PORT)
    a = ap.parse_args()

    out = os.path.join(ROOT, "captures", time.strftime("two_drone_%Y%m%d_%H%M%S"))
    os.makedirs(out)
    ev_f = open(os.path.join(out, "events.jsonl"), "w")
    s = serial.Serial()
    s.port, s.baudrate, s.timeout = a.port, cp.BAUD, 0.05
    s.dtr = s.rts = False
    s.open()

    t0 = time.monotonic()
    lock = threading.Lock()
    scans = {}                                # mac -> last SCAN dict
    seen = collections.defaultdict(set)       # mac -> channels reported
    frames = collections.Counter()            # VIDEO_END per src
    selections = []                           # {t, mac, firstFrameS}
    events = []                               # lost / resume / selected-changed
    state = {"sel": None, "lost": False, "stop": False, "seq": 0}

    def now():
        return round(time.monotonic() - t0, 3)

    def send(type_, payload):
        s.write(cp.frame(type_, state["seq"], payload))
        state["seq"] += 1

    def reader():
        d = cp.Deframer()
        while not state["stop"]:
            data = s.read(8192)
            for t, _sq, pl in d.feed(data):
                if t == cp.VIDEO_PART:
                    continue
                m = cp.parse(t, pl)
                ts = now()
                with lock:
                    if t == cp.VIDEO_END:
                        frames[m["src"]] += 1
                        for sel in selections:
                            if sel["mac"] == m["src"] and sel["firstFrameS"] is None:
                                sel["firstFrameS"] = round(ts - sel["t"], 2)
                        continue
                    if t == cp.SCAN:
                        scans[m["mac"]] = dict(m, at=ts)
                        seen[m["mac"]].add(m["ch"])
                    elif t == cp.SOURCE and m["flags"] & 0x10:
                        lost = bool(m["flags"] & 0x20)
                        if m["mac"] != state["sel"]:
                            events.append({"t": ts, "event": "selected", "mac": m["mac"], "ch": m["ch"]})
                            state["sel"], state["lost"] = m["mac"], lost
                        elif lost != state["lost"]:
                            events.append({"t": ts, "event": "lost" if lost else "resumed", "mac": m["mac"],
                                           "ch": m["ch"]})
                            state["lost"] = lost
                    if t != cp.NRF_PKT and t != cp.WIFI_PKT:
                        ev_f.write(json.dumps(dict(m, ts=ts)) + "\n")

    th = threading.Thread(target=reader, daemon=True)
    th.start()
    send(cp.HELLO, b"")
    print("logging to %s; row number + Enter = select, 0 = clear, q = quit" % os.path.relpath(out, ROOT))
    last_print = 0
    rows = []
    try:
        while True:
            if time.monotonic() - last_print > 2:
                last_print = time.monotonic()
                with lock:
                    rows = sorted(scans.values(), key=lambda m: m["mac"])
                    sel, lost = state["sel"], state["lost"]
                print("\n%6.1fs  selected: %s%s" % (now(), sel, " (LOST)" if lost else ""))
                for i, m in enumerate(rows, 1):
                    age = now() - m["at"]
                    print("  %d) %s ch %2d rssi %4d  %-20s %s  frames %d" % (
                        i, m["mac"], m["ch"], m["rssi"], m["ssid"], "live" if age < 3 else "lost %.0fs" % age,
                        frames[m["mac"]]))
            r, _, _ = select.select([sys.stdin], [], [], 0.2)
            if not r:
                continue
            line = sys.stdin.readline().strip()
            if line == "q":
                break
            if line == "0":
                send(cp.SELECT_SOURCE, bytes(7))
                print("cleared selection")
            elif line.isdigit() and 1 <= int(line) <= len(rows):
                m = rows[int(line) - 1]
                send(cp.SELECT_SOURCE, cp.pack_select(m["mac"], m["ch"]))
                with lock:
                    selections.append({"t": now(), "mac": m["mac"], "ch": m["ch"], "firstFrameS": None})
                print("selecting %s on ch %d" % (m["mac"], m["ch"]))
            elif line:
                print("no row %r in the last table (%d rows)" % (line, len(rows)))
    except KeyboardInterrupt:
        pass
    finally:
        state["stop"] = True
        th.join(1)
        s.close()
        ev_f.close()
    summary = {"port": a.port, "durationS": now(),
               "drones": {mac: {"channels": sorted(ch), "frames": frames[mac]} for mac, ch in seen.items()},
               "selections": selections, "events": events}
    json.dump(summary, open(os.path.join(out, "summary.json"), "w"), indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
