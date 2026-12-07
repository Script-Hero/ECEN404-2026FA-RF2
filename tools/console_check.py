#!/usr/bin/env python3
"""Quick live check of the drone_console ESP32: listen for N seconds and summarise.

    python3 tools/console_check.py /dev/ttyUSB0 [--secs 30]

Prints a few samples of each message type as they arrive, then a summary: Wi-Fi lock
and video frames, overheard Wi-Fi packets, nRF packets (raw / valid XN297). Receive
only; it sends HELLO and nothing else.
"""
import argparse
import collections
import time

import serial

from console_proto import BAUD, HELLO, HELLO_REPLY, NRF_PKT, STATS, VIDEO_END, VIDEO_PART, WIFI_PKT, \
    Deframer, frame, parse

SAMPLES = {WIFI_PKT: 3, NRF_PKT: 3, VIDEO_END: 3}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("port")
    ap.add_argument("--secs", type=float, default=30)
    a = ap.parse_args()

    s = serial.Serial()
    s.port, s.baudrate, s.timeout = a.port, BAUD, 0.1
    s.dtr = s.rts = False
    s.open()
    d = Deframer()
    counts = collections.Counter()
    shown = collections.Counter()
    last_stats = None
    locked_seen = False
    nrf_valid = nrf_total = 0
    video_full = 0
    t0 = time.monotonic()
    s.write(frame(HELLO, 0, b""))
    while time.monotonic() - t0 < a.secs:
        for t, sq, pl in d.feed(s.read(4096)):
            counts[t] += 1
            if t == VIDEO_PART:
                continue
            m = parse(t, pl)
            if t == STATS:
                last_stats = m
                locked_seen |= m.get("lock") == 1
                print("%5.1fs stats ch=%s lock=%s srcs=%s vid=%s wifi=%s nrfCh=%s nrf=%s/%s drops=%s" % (
                    time.monotonic() - t0, m.get("ch"), m.get("lock"), m.get("srcs"), m.get("vidPkts"),
                    m.get("wifiPkts"), m.get("nrfCh"), m.get("nrfValid"), m.get("nrfPkts"), m.get("qDrop")),
                    flush=True)
                nrf_valid += m.get("nrfValid", 0) or 0
                nrf_total += m.get("nrfPkts", 0) or 0
            elif t == VIDEO_END:
                if m.get("got") == m.get("cnt"):
                    video_full += 1
            if t in SAMPLES and shown[t] < SAMPLES[t]:
                shown[t] += 1
                print("   sample:", str(m)[:220], flush=True)
            elif t not in SAMPLES and t not in (STATS,):
                print("   ", str(m)[:220], flush=True)

    print("\n==== summary (%.0fs) ====" % a.secs)
    print("hello reply     :", "yes" if counts[HELLO_REPLY] else "NO")
    print("wifi locked     :", "yes" if locked_seen else "no")
    print("video frames    : %d (%d complete), parts %d" % (counts[VIDEO_END], video_full, counts[VIDEO_PART]))
    print("wifi pkts       :", counts[WIFI_PKT])
    print("nrf pkts        : %d frames forwarded, %d/%d valid per stats" % (counts[NRF_PKT], nrf_valid, nrf_total))
    print("errors          : crc=%d cobs=%d overflow=%d" % (d.crc_errors, d.cobs_errors, d.overflows))


if __name__ == "__main__":
    main()
