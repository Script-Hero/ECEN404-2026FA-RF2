#!/usr/bin/env python3
"""Offline decoders for nRF24-sniffed 2.4 GHz toy-remote packets (used by nrf_sniff.py).

xn297(): the raw 32 bytes received after the XN297 preamble 71 0F 55 (sniffer
address 550F71, aw=3, no CRC). Tries standard and enhanced XN297 framing, with
and without scrambling, by finding where the CRC-16 matches (same method as
DIY-Multiprotocol-TX-Module's XN297Dump; tables copied from its XN297_EMU.ino).

esb(): the raw bytes received with the 2-byte noise-address trick. Searches bit
shifts, address widths 3-5 and payload lengths for a valid nRF24 CRC-16, both
plain ShockBurst and Enhanced ShockBurst (9-bit packet control field).

    python3 tools/nrf_decode.py captures/nrf_rx_.../packets.txt
"""
import collections
import sys

SCRAMBLE = bytes([
    0xE3, 0xB1, 0x4B, 0xEA, 0x85, 0xBC, 0xE5, 0x66, 0x0D, 0xAE, 0x8C, 0x88, 0x12, 0x69, 0xEE, 0x1F,
    0xC7, 0x62, 0x97, 0xD5, 0x0B, 0x79, 0xCA, 0xCC, 0x1B, 0x5D, 0x19, 0x10, 0x24, 0xD3, 0xDC, 0x3F,
    0x8E, 0xC5, 0x2F, 0xAA, 0x16, 0xF3, 0x95])
XOR_SCR = [
    0x0000, 0x3448, 0x9BA7, 0x8BBB, 0x85E1, 0x3E8C, 0x451E, 0x18E6, 0x6B24, 0xE7AB, 0x3828, 0x814B,
    0xD461, 0xF494, 0x2503, 0x691D, 0xFE8B, 0x9BA7, 0x8B17, 0x2920, 0x8B5F, 0x61B1, 0xD391, 0x7401,
    0x2138, 0x129F, 0xB3A0, 0x2988, 0x23CA, 0xC0CB, 0x0C6C, 0xB329, 0xA0A1, 0x0A16, 0xA9D0]
XOR_UNSCR = [
    0x0000, 0x3D5F, 0xA6F1, 0x3A23, 0xAA16, 0x1CAF, 0x62B2, 0xE0EB, 0x0821, 0xBE07, 0x5F1A, 0xAF15,
    0x4F0A, 0xAD24, 0x5E48, 0xED34, 0x068C, 0xF2C9, 0x1852, 0xDF36, 0x129D, 0xB17C, 0xD5F5, 0x70D7,
    0xB798, 0x5133, 0x67DB, 0xD94E, 0x0A5B, 0xE445, 0xE6A5, 0x26E7, 0xBDAB, 0xC379, 0x8E20]
XOR_SCR_ENH = [
    0x0000, 0x7EBF, 0x3ECE, 0x07A4, 0xCA52, 0x343B, 0x53F8, 0x8CD0, 0x9EAC, 0xD0C0, 0x150D, 0x5186,
    0xD251, 0xA46F, 0x8435, 0xFA2E, 0x7EBD, 0x3C7D, 0x94E0, 0x3D5F, 0xA685, 0x4E47, 0xF045, 0xB483,
    0x7A1F, 0xDEA2, 0x9642, 0xBF4B, 0x032F, 0x01D2, 0xDC86, 0x92A5, 0x183A, 0xB760, 0xA953]
XOR_UNSCR_ENH = [
    0x0000, 0x8BE6, 0xD8EC, 0xB87A, 0x42DC, 0xAA89, 0x83AF, 0x10E4, 0xE83E, 0x5C29, 0xAC76, 0x1C69,
    0xA4B2, 0x5961, 0xB4D3, 0x2A50, 0xCB27, 0x5128, 0x7CDB, 0x7A14, 0xD5D2, 0x57D7, 0xE31D, 0xCE42,
    0x648D, 0xBF2D, 0x653B, 0x190C, 0x9117, 0x9A97, 0xABFC, 0xE68E, 0x0DE7, 0x28A2, 0x1965]


def crc16_update(crc, byte, bits=8):
    """CRC-16/CCITT (poly 0x1021), MSB first, over the top `bits` bits of byte."""
    crc ^= byte << 8
    for _ in range(bits):
        crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else (crc << 1)
        crc &= 0xFFFF
    return crc


def bitrev(b):
    return int("{:08b}".format(b)[::-1], 2)


def xn297(raw, aw=5):
    """Decode one 32-byte XN297 capture. Returns dict or None.

    Standard: [addr aw][payload n][crc 2]. Enhanced: [addr][9-bit PCF][payload][crc].
    Address is shown MSByte first (as XN297 firmware writes it); payload bit-reversed
    back to how the MCU wrote it."""
    crc = 0xB5D2
    for i in range(len(raw) - 2):
        crc = crc16_update(crc, raw[i])
        n = i + 1  # bytes covered so far
        if n < 4 or n - 3 >= len(XOR_UNSCR):
            continue
        got = (raw[i + 1] << 8) | raw[i + 2]
        for scr, table in ((False, XOR_UNSCR), (True, XOR_SCR)):
            if crc ^ table[n - 3] == got:
                un = bytes(raw[k] ^ (SCRAMBLE[k] if scr else 0) for k in range(n))
                a = min(aw, n - 1)
                return {"mode": "std", "scr": scr, "len": n, "addr": un[:a][::-1].hex(),
                        "payload": bytes(bitrev(b) for b in un[a:n]).hex()}
    # enhanced: CRC covers addr + 9-bit PCF + payload, so it ends 2 bits into a byte
    crc = 0xB5D2
    for i in range(len(raw) - 3):
        crc = crc16_update(crc, raw[i])
        c2 = crc16_update(crc, raw[i + 1] & 0xC0, 2)
        got = ((raw[i + 1] << 10) | (raw[i + 2] << 2) | (raw[i + 3] >> 6)) & 0xFFFF
        if i < 3 or i - 3 >= len(XOR_UNSCR_ENH):
            continue
        for scr, table in ((True, XOR_SCR_ENH), (False, XOR_UNSCR_ENH)):
            if c2 ^ table[i - 3] == got:
                n = i  # addr + PCF-first-byte boundary, as in XN297Dump
                un = bytes(raw[k] ^ (SCRAMBLE[k] if scr else 0) for k in range(min(len(raw), n + 2)))
                a = next((l for l in (aw, 3, 4, 5) if (un[l] >> 1) == n - l), aw)
                pid = ((un[a] & 1) << 1) | (un[a + 1] >> 7)
                ack = (un[a + 1] >> 6) & 1
                pl = bytes(bitrev(((un[k + 1] << 2) | (un[k + 2] >> 6)) & 0xFF) for k in range(a, n))
                return {"mode": "enh", "scr": scr, "len": n, "addr": un[:a][::-1].hex(),
                        "pid": pid, "ack": ack, "payload": pl.hex()}
    return None


def _bits(raw):
    return "".join("{:08b}".format(b) for b in raw)


def _bytes(bits):
    return bytes(int(bits[k:k + 8], 2) for k in range(0, len(bits) - 7, 8))


def _crc_bits(bits):
    crc = 0xFFFF
    for b in bits:
        top = (crc >> 15) ^ (b == "1")
        crc = ((crc << 1) & 0xFFFF) ^ (0x1021 if top else 0)
    return crc


def esb(raw, max_payload=32):
    """Find an nRF24 packet (CRC-16, init 0xFFFF) inside a noise-trick capture."""
    bits = _bits(raw)
    for shift in range(0, 17):
        for aw in (5, 4, 3):
            for pcf in (9, 0):
                start = shift
                hdr = aw * 8 + pcf
                if pcf:
                    if start + hdr > len(bits):
                        continue
                    plen = int(bits[start + aw * 8:start + aw * 8 + 6], 2)
                    lens = [plen] if 0 < plen <= max_payload else []
                else:
                    lens = range(1, max_payload + 1)
                for plen in lens:
                    end = start + hdr + plen * 8
                    if end + 16 > len(bits):
                        break
                    if _crc_bits(bits[start:end]) == int(bits[end:end + 16], 2):
                        addr = _bytes(bits[start:start + aw * 8])
                        return {"shift": shift, "aw": aw, "pcf": pcf, "addr": addr.hex(),
                                "payload": _bytes(bits[start + hdr:end]).hex()}
    return None


def checksum(pl):
    """Byte 13 of both packet types: (b1 + b4 + ... + b12) & 0xFF."""
    return (pl[1] + sum(pl[4:13])) & 0xFF


def checksum_hi(pl):
    """Byte 3 of remote (e2) packets carries the sum's high bits: 4 * (sum >> 8).
    Checked against all 21,383 e2 packets of 2026-09-28/29. The drone's a0 packets keep b3 = 00."""
    return 4 * ((pl[1] + sum(pl[4:13])) >> 8)


E2_FLAGS = ((8, 0x40, "HEADLESS"), (9, 0x40, "PHOTO"), (9, 0x80, "RECORD"), (10, 0x80, "CALIBRATE"),
            (11, 0x01, "FLIP_ARMED"), (11, 0x80, "HS_ROTATE"), (12, 0x0C, "TAKEOFF/LAND"), (12, 0x10, "ESTOP"),
            (12, 0x20, "TILT_UP"), (12, 0x40, "TILT_DOWN"), (12, 0x80, "CIRCLE"))


def is_remote(pl):
    """A remote stick packet. The type byte differs per remote (e2 on remote #1, 0d on
    remote #2, 2026-11-23), so only bind (00) and drone (a0) are excluded."""
    return len(pl) == 16 and pl[0] not in (0x00, 0xA0)


def describe(pl):
    """Human-readable view of a 16-byte payload from the WE FONE remote link (KNOWLEDGE.md §4)."""
    if not pl:
        return "ack (empty)"
    if len(pl) != 16:
        return "?? len=%d %s" % (len(pl), pl.hex())
    ok = "ok" if checksum(pl) == pl[13] else "BAD(%02x)" % checksum(pl)
    if is_remote(pl):
        if checksum_hi(pl) != pl[3]:
            ok = "BAD(b3 %02x)" % checksum_hi(pl)
        flags = [n for i, bits, n in E2_FLAGS if pl[i] & bits]
        return "remote %snext_ch=%d thr=%3d yaw=%3d pitch=%3d roll=%3d speed=%d %s b8-12=%s id=%s csum=%s" % (
            "" if pl[0] == 0xE2 else "type=%02x " % pl[0], pl[1], pl[4], pl[5], pl[6], pl[7], (pl[12] & 3) + 1, ",".join(flags) or "-", pl[8:13].hex(),
            (pl[2:4] + pl[14:16]).hex(), ok)
    if pl[0] == 0xA0:
        state = {0x00: "starting", 0x04: "landed", 0x05: "spin-up", 0x06: "flying"}.get(pl[6], "?%02x" % pl[6])
        return "drone  state=%s events=%02x b1=%02x b2-12=%s csum=%s" % (state, pl[11], pl[1], pl[2:13].hex(), ok)
    if pl[0] == 0x00:
        return "bind   ch=%d hop=%s b12=%02x csum=%s" % (pl[1], list(pl[4:8]), pl[12], ok)
    return "?? %s csum=%s" % (pl.hex(), ok)


class Decoder:
    def __init__(self, aw=4):
        self.aw = aw

    def decode(self, raw):
        r = xn297(raw, self.aw)
        if not r:
            return None
        if r["mode"] == "enh" and r["scr"] and r["addr"] == "ccddeedd":
            return describe(bytes.fromhex(r["payload"]))
        extra = " pid=%d ack=%d" % (r["pid"], r["ack"]) if r["mode"] == "enh" else ""
        return "%s scr=%d len=%d addr=%s%s  %s" % (r["mode"], r["scr"], r["len"], r["addr"], extra, r["payload"])


def main_file(path, aw=4):
    """Summarise a packets.txt capture ("P <us> <ch> <hex>" lines)."""
    by_payload = collections.Counter()
    chans = collections.Counter()
    kinds = collections.Counter()
    n = 0
    for line in open(path):
        f = line.split()
        if len(f) != 4 or f[0] != "P":
            continue
        n += 1
        raw = bytes.fromhex(f[3])
        r = xn297(raw, aw)
        if r:
            kinds["xn297 " + r["mode"] + (" scr" if r["scr"] else "")] += 1
            chans[int(f[2])] += 1
            by_payload[(r["addr"], r["payload"])] += 1
            continue
        e = esb(raw)
        if e:
            kinds["nrf aw=%d pcf=%d" % (e["aw"], e["pcf"])] += 1
            chans[int(f[2])] += 1
            by_payload[(e["addr"], e["payload"])] += 1
    print("%d raw packets, %d valid" % (n, sum(kinds.values())))
    print("framing:", dict(kinds))
    print("channels:", dict(sorted(chans.items())))
    for (addr, pl), c in by_payload.most_common(40):
        print("%5d  addr=%s  %-32s  %s" % (c, addr, pl, describe(bytes.fromhex(pl))))


if __name__ == "__main__":
    main_file(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 4)
