#!/usr/bin/env python3
"""Golden vectors that keep the console firmware and app faithful to the Python
reference decoders (which are themselves checked against real captures).

    python3 tools/gen_console_vectors.py

Writes console/test/vectors/*.json, console/test/fixtures/snap_{a,b}.jpg and
firmware/drone_console/test/vectors.h. Deterministic: same captures, same output.
"""
import json
import shutil
import struct
from pathlib import Path

import console_proto as cp
import dronelink as dl
import jpegpatch
import nrf_decode

ROOT = Path(__file__).resolve().parent.parent
CAP = ROOT / "captures"
JS_OUT = ROOT / "console" / "test" / "vectors"
FIX_OUT = ROOT / "console" / "test" / "fixtures"
C_OUT = ROOT / "firmware" / "drone_console" / "test" / "vectors.h"

NRF_FILES = ["nrf_rx_20260928_023710_sticks_retry_bind", "nrf_rx_20260928_022132_controls",
             "nrf_rx_20260929_043017_runC2_circle_estop_guided", "nrf_rx_20260929_041444_runB_propsoff_guided",
             "nrf_rx_20260928_022448_drone_off_on"]
SNAP_DIR = CAP / "esp32sniff_20260928_013056" / "snapshots"
FLIGHT = CAP / "flight_20260922_040531"


def framing():
    pattern = bytes((k * 31 + 7) & 0xFF for k in range(3 + 1390))
    cases = [(cp.HELLO, 0, b""), (cp.LOG, 1, b"\x00hello"), (cp.NRF_PKT, 65535, bytes(38)),
             (cp.VIDEO_PART, 7, pattern), (cp.STATS, 300, cp.pack_stats(uptimeS=9, ch=2, rssi=-50)),
             (cp.SET_CHANNEL, 12, bytes([2])), (cp.SNAPS, 0xFFFE, bytes([1]))]
    return [{"type": t, "seq": s, "payloadHex": p.hex(), "wireHex": cp.frame(t, s, p).hex()} for t, s, p in cases]


def messages():
    raw = bytes.fromhex("3E5F9626A5AD1A4589AECCC85229EE1F4742979C663B38940FAE9BACFCFE772F")
    pls = [
        (cp.HELLO_REPLY, cp.pack_hello_reply(1, 1, "24:0a:c4:12:34:56", "drone_console 1.0.0")),
        (cp.LOG, cp.pack_log(1, "video lost on ch=2")),
        (cp.STATS, cp.pack_stats(uptimeS=77, ch=2, lock=1, srcs=1, conf=1, framesAll=900, framesData=610,
                                 vidPkts=590, vidBytes=812345, rssi=-52, rssiMin=-60, rssiMax=-44, nrfCh=61,
                                 fdone=10, fabandon=3, seqNew=600, seqGap=4, wifiPkts=48, wifiDrop=0,
                                 nrfPkts=281, nrfValid=270, qDrop=2, videoSent=1, heap=150000, retry=61,
                                 fcsFail=7)),
        (cp.SOURCE, cp.pack_source(mac="78:53:d9:7a:d1:29", ch=2, flags=0b1011, idleMs=12, vid=590, fdone=10,
                                   fabandon=3, seqNew=600, seqGap=4, rssi=-52, tsfS=754)),
        (cp.SOURCE, cp.pack_source(mac="02:00:00:00:00:99", ch=6, flags=0b110010, idleMs=65535, rssi=0)),
        (cp.SCAN, cp.pack_scan(mac="78:53:d9:7a:d1:29", ch=2, rssi=-47, idleMs=180, vid=212, flags=1,
                               ssid="WE FONE FPV-7ad129", tsfS=754)),
        (cp.SCAN, cp.pack_scan(mac="02:00:00:00:00:99", ch=6, rssi=-61, idleMs=900, vid=0, flags=3,
                               ssid="WE FONE FPV-emu0099", tsfS=31)),
        (cp.WIFI_PKT, cp.pack_wifi(tMs=123456, ch=2, rssi=-48, flags=1, ds=1, seq=2047,
                                   addr1="78:53:d9:7a:d1:29", addr2="6e:c4:2e:53:57:c2", addr3="78:53:d9:7a:d1:29",
                                   srcIp="172.16.10.2", dstIp="172.16.10.1", sport=40000, dport=8080,
                                   payload=dl.build_control(128, 128, 128, 128))),  # an overheard control packet
        (cp.VIDEO_PART, cp.pack_vpart(9, 42, b"\x00\x00\x01\xa1" + bytes(20))),
        (cp.VIDEO_END, cp.pack_vend(frameId=9, src="78:53:d9:7a:d1:29", ctr=17, cnt=43, got=40, flags=1,
                                    len=55600, sum=7000000)),
        (cp.NRF_PKT, cp.pack_nrf(4000000123, 65, 3, raw)),
        (cp.CMD_ACK, cp.pack_ack(cp.SET_CHANNEL, 4242, 0)),
    ]
    return [{"type": t, "payloadHex": p.hex(), "parsed": cp.parse(t, p)} for t, p in pls]


def nrf_lines(name):
    rows = []
    for line in open(CAP / name / "packets.txt"):
        f = line.split()
        if len(f) == 4 and f[0] == "P":
            rows.append((int(f[2]), f[3]))
    return rows


def nrf():
    out = []
    dec = nrf_decode.Decoder(4)
    for name in NRF_FILES:
        rows = nrf_lines(name)
        step = max(1, len(rows) // 60)
        picked = rows[::step][:60] + [r for r in rows if r[0] == 40][:10]
        for ch, hx in picked:
            raw = bytes.fromhex(hx)
            r = nrf_decode.xn297(raw, 4)
            desc = None
            if r and r["mode"] == "enh" and r["scr"] and r["addr"] == "ccddeedd":
                desc = nrf_decode.describe(bytes.fromhex(r["payload"]))
            out.append({"file": name, "ch": ch, "raw": hx.lower(), "dec": r, "text": dec.decode(raw),
                        "describe": desc})
    return out


def wifi():
    out = []

    def add(hx, sport, dport, kind, values):
        out.append({"hex": hx, "sport": sport, "dport": dport, "kind": kind, "values": values})

    seen = set()
    for line in list(open(FLIGHT / "sent.csv"))[1:]:
        hx = line.split(",")[1].strip().replace(" ", "")
        if hx in seen:
            continue
        seen.add(hx)
        p = bytes.fromhex(hx)
        x = 0
        for b in p[2:18]:
            x ^= b
        add(hx, 40000, 8080, "control", {
            "roll": p[2], "pitch": p[3], "throttle": p[4], "yaw": p[5],
            "takeoff": p[6] & 1, "stop": p[6] >> 1 & 1, "calibrate": p[6] >> 2 & 1,
            "speed": (p[6] >> 6) - 1, "headless": p[7] & 1, "xorOk": int(x == p[18])})
        if len(seen) >= 40:
            break
    for line in list(open(FLIGHT / "status.csv"))[1:400:20]:
        hx = line.split(",")[1].strip().replace(" ", "")
        b1, b2 = dl.parse_status(bytes.fromhex(hx))
        add(hx, 50000, 8081, "status", {"battery": b1, "b2": b2, "isFly": b2 >> 4 & 1})
    for line in list(open(FLIGHT / "acks.csv"))[1:200:10]:
        xx = int(line.split(",")[1])
        hx = (dl.ACK_PREFIX + bytes([xx])).hex()
        add(hx, 8080, 40000, "ack", {"xx": dl.parse_ack(bytes.fromhex(hx))})
    add("09ac100a02", 40000, 8080, "heartbeat", {"ip": "172.16.10.2"})
    add("08ac100a02", 40000, 8080, "video-request", {"ip": "172.16.10.2"})
    add("0f", 40000, 8080, "query", {"opcode": 0x0F})
    add("aaff0301010a0a0119010100" "35", 8080, 40000, "board-id",
        {"chipMaker": 3, "chipType": 1, "transport": 1, "frameRate": 25, "deviceId": 53})
    add(b"V4.4.5".hex(), 8080, 40000, "text", {"text": "V4.4.5"})
    add(b"drone0\n".hex(), 8080, 40000, "text", {"text": "drone0\n"})
    add("ff5354331600", 8080, 40000, "camera-index", {"camera": 0})
    add("deadbeef", 1234, 5678, "unknown", {})
    return out


def jpeg():
    snaps = sorted(SNAP_DIR.glob("*_match.jpg"))[:2]
    FIX_OUT.mkdir(parents=True, exist_ok=True)
    out = []
    for name, src in zip(("snap_a.jpg", "snap_b.jpg"), snaps):
        shutil.copyfile(src, FIX_OUT / name)
        data = src.read_bytes()
        for cut in (300, 1000, 2000, 5000, 10000, 20000, 30000, len(data) // 2, len(data) - 3000, len(data)):
            try:
                n, mx, my, w, h, mw, mh = jpegpatch.count_mcus(data[:cut])
            except jpegpatch.JpegError:
                n, mx, my, w, h, mw, mh = -1, 0, 0, 0, 0, 0, 0
            out.append({"file": name, "cut": cut, "n": n, "mx": mx, "my": my, "w": w, "h": h,
                        "mcuW": mw, "mcuH": mh})
    return out


def c_bytes(b):
    return "{" + ",".join("0x%02x" % x for x in b) + "}" if b else "{0}"


def write_c(frames, nrf_rows):
    L = ["// GENERATED by tools/gen_console_vectors.py -- do not edit.", "#pragma once", "#include <stdint.h>", ""]
    L.append("typedef struct { uint8_t type; uint16_t seq; const uint8_t *pl; int pn; const uint8_t *wire; int wn; } frame_vec_t;")
    L.append("static const frame_vec_t FRAME_VECTORS[] = {")
    for f in frames:
        pl, wire = bytes.fromhex(f["payloadHex"]), bytes.fromhex(f["wireHex"])
        L.append("  {%d, %d, (const uint8_t[])%s, %d, (const uint8_t[])%s, %d}," % (
            f["type"], f["seq"], c_bytes(pl), len(pl), c_bytes(wire), len(wire)))
    L += ["};", "#define N_FRAME_VECTORS (int)(sizeof(FRAME_VECTORS) / sizeof(FRAME_VECTORS[0]))", ""]
    L.append("typedef struct { uint8_t raw[32]; int ok; int plen; uint8_t payload[32]; } xn297_vec_t;")
    L.append("static const xn297_vec_t XN297_VECTORS[] = {")
    n = 0
    for r in nrf_rows:
        d = r["dec"]
        if d is not None and not (d["mode"] == "enh" and d["scr"]):
            continue                       # firmware only decodes enhanced + scrambled
        pl = bytes.fromhex(d["payload"]) if d else b""
        L.append("  {%s, %d, %d, %s}," % (c_bytes(bytes.fromhex(r["raw"])), 1 if d else 0, len(pl), c_bytes(pl)))
        n += 1
        if n >= 150:
            break
    L += ["};", "#define N_XN297_VECTORS (int)(sizeof(XN297_VECTORS) / sizeof(XN297_VECTORS[0]))", ""]
    C_OUT.parent.mkdir(parents=True, exist_ok=True)
    C_OUT.write_text("\n".join(L))


def dump(name, obj):
    JS_OUT.mkdir(parents=True, exist_ok=True)
    (JS_OUT / name).write_text(json.dumps(obj, indent=1) + "\n")


def main():
    fr, nr = framing(), nrf()
    dump("framing.json", fr)
    dump("messages.json", messages())
    dump("nrf.json", nr)
    dump("wifi.json", wifi())
    dump("jpeg.json", jpeg())
    write_c(fr, nr)
    ok = sum(1 for r in nr if r["dec"])
    print("framing %d, nrf %d (%d decoded), wifi/jpeg written, C header %s" % (len(fr), len(nr), ok, C_OUT))


if __name__ == "__main__":
    main()
