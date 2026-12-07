#!/usr/bin/env python3
"""Reference codec for the drone console serial protocol (docs/console_protocol.md).

The firmware (firmware/drone_console/src/proto.h) and the app
(console/src/core/protocol/) implement the same protocol; the vectors written by
tools/gen_console_vectors.py keep all three in step. parse() returns the same
camelCase keys as the app's parser so the vectors can be compared directly.

    python3 tools/console_proto.py monitor /dev/ttyUSB0              # print what the ESP32 sends
    python3 tools/console_proto.py monitor /dev/ttyUSB0 --selftest 44
"""
import argparse
import struct
import time

PROTO_VERSION = 1
BAUD = 3000000  # must match LINK_BAUD in firmware/drone_console/src/link.h (console PCB)
CP210X_BAUD = 921600  # devkit: its CP2102 can't do 3 Mbaud (esp32dev builds -DLINK_BAUD=921600)


def link_baud(port):
    """The firmware's link rate for this serial port: 921600 on a CP210x, else 3 Mbaud."""
    try:
        from serial.tools import list_ports
        for p in list_ports.comports():
            if p.device == port and p.vid == 0x10C4:
                return CP210X_BAUD
    except ImportError:
        pass
    return BAUD
MAX_BODY = 1600

HELLO_REPLY, LOG, STATS, SOURCE, SCAN = 0x01, 0x02, 0x03, 0x04, 0x05
WIFI_PKT, VIDEO_PART, VIDEO_END = 0x10, 0x11, 0x12
NRF_PKT = 0x20
NRF_SURVEY = 0x21
CMD_ACK = 0x31
# Host -> device: all configure the receiver; none cause a transmission.
HELLO, SET_CHANNEL, SNAPS, CLEAR_LABELS = 0x80, 0x81, 0x82, 0x83
NRF_MODE, SELFTEST = 0x89, 0x8A
SELECT_SOURCE = 0x8C   # pin the console onto one drone MAC (receive filter, no transmission)
SELECT_CONTROLLER = 0x8D  # addr[4] + canonical hops[4]; empty resumes survey
# 0x30 and 0x84-0x8B are reserved and unused in this receive-only version.
SCAN_FMT = "<6sBbHHBB"   # + ssid ASCII (ssidLen bytes); sent by U3, relayed by U2

STATS_FMT = "<IBBBBIIIIbbbBHHIIHHHHHHIHH"
STATS_KEYS = ("uptimeS", "ch", "lock", "srcs", "conf", "framesAll", "framesData", "vidPkts", "vidBytes",
              "rssi", "rssiMin", "rssiMax", "nrfCh", "fdone", "fabandon", "seqNew", "seqGap",
              "wifiPkts", "wifiDrop", "nrfPkts", "nrfValid", "qDrop", "videoSent", "heap", "retry",
              "fcsFail")
SOURCE_FMT = "<6sBBHHHHHHb"
SOURCE_KEYS = ("mac", "ch", "flags", "idleMs", "vid", "fdone", "fabandon", "seqNew", "seqGap", "rssi")
WIFI_FMT = "<IBbBBH6s6s6s4s4sHH"
WIFI_KEYS = ("tMs", "ch", "rssi", "flags", "ds", "seq", "addr1", "addr2", "addr3", "srcIp", "dstIp",
             "sport", "dport")
VEND_FMT = "<H6sBBBBII"
VEND_KEYS = ("frameId", "src", "ctr", "cnt", "got", "flags", "len", "sum")
NRF_FMT = "<IBB32s"
SURVEY_ROW = struct.Struct("<4s4sII")
MAC_KEYS = {"mac", "src", "addr1", "addr2", "addr3"}
IP_KEYS = {"srcIp", "dstIp"}


class CrcError(ValueError):
    pass


def crc16(data, crc=0xFFFF):
    """CRC-16/CCITT-FALSE."""
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return crc


def cobs_encode(data):
    out = bytearray([0])
    code_i, code = 0, 1
    for b in data:
        if b == 0:
            out[code_i] = code
            code_i, code = len(out), 1
            out.append(0)
            continue
        out.append(b)
        code += 1
        if code == 0xFF:
            out[code_i] = code
            code_i, code = len(out), 1
            out.append(0)
    out[code_i] = code
    return bytes(out)


def cobs_decode(data):
    out = bytearray()
    i = 0
    while i < len(data):
        code = data[i]
        if code == 0:
            raise ValueError("zero byte inside COBS data")
        i += 1
        if i + code - 1 > len(data):
            raise ValueError("COBS block overruns the chunk")
        out += data[i:i + code - 1]
        i += code - 1
        if code < 0xFF and i < len(data):
            out.append(0)
    return bytes(out)


def frame(type_, seq, payload):
    body = bytes([type_]) + struct.pack("<H", seq & 0xFFFF) + bytes(payload)
    body += struct.pack("<H", crc16(body))
    return cobs_encode(body) + b"\x00"


def unframe(chunk):
    body = cobs_decode(chunk)
    if len(body) < 5:
        raise CrcError("body too short")
    if crc16(body[:-2]) != struct.unpack_from("<H", body, len(body) - 2)[0]:
        raise CrcError("crc mismatch")
    return body[0], struct.unpack_from("<H", body, 1)[0], body[3:-2]


class Deframer:
    """Splits a byte stream at 0x00 delimiters; bad chunks are counted, never raised."""

    def __init__(self):
        self.buf = bytearray()
        self.skip = False
        self.crc_errors = self.cobs_errors = self.overflows = 0

    def feed(self, data):
        out = []
        for b in data:
            if b:
                if self.skip:
                    continue
                if len(self.buf) >= MAX_BODY + 16:
                    self.overflows += 1
                    self.skip = True
                    self.buf = bytearray()
                    continue
                self.buf.append(b)
                continue
            chunk, self.buf = bytes(self.buf), bytearray()
            if self.skip:
                self.skip = False
                continue
            if not chunk:
                continue
            try:
                out.append(unframe(chunk))
            except CrcError:
                self.crc_errors += 1
            except ValueError:
                self.cobs_errors += 1
        return out


def _mac(s):
    return bytes.fromhex(s.replace(":", ""))


def _ip(s):
    return bytes(int(x) for x in s.split("."))


def _fmt_mac(b):
    return ":".join("%02x" % x for x in b)


def _fmt_ip(b):
    return ".".join(str(x) for x in b)


def _pack(fmt, keys, kw, defaults=None):
    vals = []
    for k in keys:
        v = kw.get(k, (defaults or {}).get(k, 0))
        if k in MAC_KEYS:
            v = _mac(v) if v else bytes(6)
        elif k in IP_KEYS:
            v = _ip(v) if v else bytes(4)
        vals.append(v)
    return struct.pack(fmt, *vals)


def _unpack(fmt, keys, payload, t):
    vals = struct.unpack_from(fmt, payload)
    m = {"t": t}
    for k, v in zip(keys, vals):
        if k in MAC_KEYS:
            v = _fmt_mac(v)
        elif k in IP_KEYS:
            v = _fmt_ip(v)
        elif isinstance(v, bytes):
            v = v.hex()
        m[k] = v
    return m


def pack_stats(**kw):
    return _pack(STATS_FMT, STATS_KEYS, kw)


def pack_source(**kw):
    return _pack(SOURCE_FMT, SOURCE_KEYS, kw) + struct.pack("<I", kw.get("tsfS", 0))


def pack_scan(mac, ch, rssi, idleMs, vid, flags=0, ssid="", tsfS=0):
    """flags: bit0 new, bit1 idle (beacons only, no video). tsfS: beacon timestamp, seconds."""
    sb = ssid.encode()[:32]
    return (struct.pack(SCAN_FMT, _mac(mac), ch, rssi, min(idleMs, 0xFFFF), vid, flags, len(sb)) + sb +
            struct.pack("<I", tsfS))


def pack_select(mac, ch=0):
    return _mac(mac) + bytes([ch])


def pack_wifi(payload=b"", **kw):
    return _pack(WIFI_FMT, WIFI_KEYS, kw) + bytes(payload)


def pack_vpart(frame_id, idx, data):
    return struct.pack("<HB", frame_id, idx) + bytes(data)


def pack_vend(**kw):
    return _pack(VEND_FMT, VEND_KEYS, kw)


def pack_nrf(t_us, ch, flags, raw):
    return struct.pack(NRF_FMT, t_us & 0xFFFFFFFF, ch, flags, bytes(raw))


def pack_ack(cmd, cmd_seq, result):
    return struct.pack("<BHB", cmd, cmd_seq, result)


def pack_hello_reply(proto, caps, mac, fw):
    f = fw.encode()
    return struct.pack("<BB6sB", proto, caps, _mac(mac), len(f)) + f


def pack_log(level, text):
    return bytes([level]) + text.encode()


def parse(t, p):
    """Device message payload -> dict (keys match console/src/core/protocol/messages.ts)."""
    if t == HELLO_REPLY:
        n = p[8]
        return {"t": "hello", "proto": p[0], "caps": p[1], "mac": _fmt_mac(p[2:8]),
                "fw": p[9:9 + n].decode("ascii", "replace")}
    if t == LOG:
        return {"t": "log", "level": p[0], "text": p[1:].decode("ascii", "replace")}
    if t == STATS:
        return _unpack(STATS_FMT, STATS_KEYS, p, "stats")
    if t == SOURCE:
        m = _unpack(SOURCE_FMT, SOURCE_KEYS, p, "source")
        # tsfS (firmware 1.2+): the drone's beacon timestamp in seconds, 0 = none heard
        m["tsfS"] = struct.unpack_from("<I", p, 21)[0] if len(p) >= 25 else 0
        return m
    if t == SCAN:
        mac, ch, rssi, idle, vid, flags, n = struct.unpack_from(SCAN_FMT, p)
        return {"t": "scan", "mac": _fmt_mac(mac), "ch": ch, "rssi": rssi, "idleMs": idle, "vid": vid,
                "flags": flags, "ssid": bytes(p[14:14 + n]).decode("ascii", "replace"),
                "tsfS": struct.unpack_from("<I", p, 14 + n)[0] if len(p) >= 18 + n else 0}
    if t == WIFI_PKT:
        m = _unpack(WIFI_FMT, WIFI_KEYS, p, "wifi")
        m["payload"] = p[40:].hex()
        return m
    if t == VIDEO_PART:
        fid, idx = struct.unpack_from("<HB", p)
        return {"t": "vpart", "frameId": fid, "idx": idx, "data": p[3:].hex()}
    if t == VIDEO_END:
        return _unpack(VEND_FMT, VEND_KEYS, p, "vend")
    if t == NRF_PKT:
        t_us, ch, flags, raw = struct.unpack_from(NRF_FMT, p)
        return {"t": "nrf", "tUs": t_us, "ch": ch, "flags": flags, "raw": raw.hex()}
    if t == NRF_SURVEY and len(p) >= 4:
        mode, recent, selected, count = p[:4]
        if (count <= 8 and len(p) == 4 + count * SURVEY_ROW.size and mode <= 2 and recent <= 1
                and (selected < count if mode == 1 else selected == 255)):
            rows, keys = [], set()
            for addr, hops, age, samples in SURVEY_ROW.iter_unpack(memoryview(p)[4:]):
                key = addr + hops
                if len(set(hops)) != 4 or hops[0] != min(hops) or max(hops) > 125 or key in keys:
                    break
                keys.add(key)
                rows.append({"address": addr.hex(), "hops": list(hops), "ageMs": age, "samples": samples})
            else:
                return {"t": "nrfSurvey", "mode": mode, "recentEvidence": bool(recent),
                        "selectedIndex": selected, "rows": rows}
    if t == CMD_ACK:
        cmd, seq, res = struct.unpack_from("<BHB", p)
        return {"t": "ack", "cmd": cmd, "cmdSeq": seq, "result": res}
    return {"t": "unknown", "type": t, "payload": bytes(p).hex()}


def monitor(port, selftest=None):
    import serial  # pyserial, tools/requirements.txt

    s = serial.Serial()
    s.port, s.baudrate, s.timeout = port, link_baud(port), 0.1
    s.dtr = s.rts = False            # don't hold the ESP32 in reset / bootloader
    s.open()
    d, seq, got_hello, last = Deframer(), 0, False, 0.0
    t0 = time.monotonic()
    try:
        while True:
            now = time.monotonic()
            if not got_hello and now - last > 0.5:
                s.write(frame(HELLO, seq, b""))
                seq, last = seq + 1, now
            for t, sq, pl in d.feed(s.read(4096)):
                if t == HELLO_REPLY and not got_hello:
                    got_hello = True
                    if selftest:
                        s.write(frame(SELFTEST, seq, bytes([selftest])))
                        seq += 1
                if t == VIDEO_PART:
                    continue
                print("%9.3f #%-5d %s" % (now - t0, sq, parse(t, pl)), flush=True)
    except KeyboardInterrupt:
        print("crc_errors=%d cobs_errors=%d overflows=%d" % (d.crc_errors, d.cobs_errors, d.overflows))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("monitor")
    m.add_argument("port")
    m.add_argument("--selftest", type=int, metavar="CNT")
    a = ap.parse_args()
    monitor(a.port, a.selftest)


if __name__ == "__main__":
    main()
