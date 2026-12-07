"""Tests for the console serial protocol reference codec (docs/console_protocol.md)."""
import unittest

import console_proto as cp


class CrcTest(unittest.TestCase):
    def test_check_value(self):
        # CRC-16/CCITT-FALSE check value
        self.assertEqual(cp.crc16(b"123456789"), 0x29B1)


class CobsTest(unittest.TestCase):
    def test_known_vectors(self):
        self.assertEqual(cp.cobs_encode(b""), b"\x01")
        self.assertEqual(cp.cobs_encode(b"\x00"), b"\x01\x01")
        self.assertEqual(cp.cobs_encode(b"\x11\x22\x00\x33"), b"\x03\x11\x22\x02\x33")
        self.assertEqual(cp.cobs_encode(b"\x01" * 254), b"\xff" + b"\x01" * 254 + b"\x01")

    def test_round_trip(self):
        for data in (b"", b"\x00\x00", bytes(range(256)) * 3, b"\x05" * 1000):
            enc = cp.cobs_encode(data)
            self.assertNotIn(0, enc)
            self.assertEqual(cp.cobs_decode(enc), data)

    def test_decode_rejects_overrun(self):
        with self.assertRaises(ValueError):
            cp.cobs_decode(b"\x05\x11")


class FrameTest(unittest.TestCase):
    def test_round_trip(self):
        wire = cp.frame(cp.LOG, 513, b"\x00hi")
        self.assertEqual(wire[-1], 0)
        self.assertNotIn(0, wire[:-1])
        self.assertEqual(cp.unframe(wire[:-1]), (cp.LOG, 513, b"\x00hi"))

    def test_bad_crc(self):
        body = bytearray(cp.cobs_decode(cp.frame(cp.LOG, 1, b"abc")[:-1]))
        body[-1] ^= 0xFF
        with self.assertRaises(cp.CrcError):
            cp.unframe(cp.cobs_encode(bytes(body)))

    def test_deframer_resyncs_after_garbage_and_splits(self):
        garbage = b"ets Jun  8 2016 00:22:57\r\nrst:0x1 (POWERON_RESET)\r\n\xff\xfe"
        wire = garbage + b"\x00" + cp.frame(cp.HELLO_REPLY, 0, b"\x01") + cp.frame(cp.LOG, 1, b"\x00x")
        d = cp.Deframer()
        out = []
        for i in range(0, len(wire), 7):
            out += d.feed(wire[i:i + 7])
        self.assertEqual([(t, s) for t, s, _ in out], [(cp.HELLO_REPLY, 0), (cp.LOG, 1)])
        self.assertEqual(d.crc_errors + d.cobs_errors, 1)

    def test_deframer_overflow_skips_to_next_delimiter(self):
        d = cp.Deframer()
        out = d.feed(b"\x07" * (cp.MAX_BODY + 50) + b"\x00" + cp.frame(cp.LOG, 9, b"\x00ok"))
        self.assertEqual([(t, s) for t, s, _ in out], [(cp.LOG, 9)])
        self.assertEqual(d.overflows, 1)


class MessageTest(unittest.TestCase):
    def test_stats_layout(self):
        pl = cp.pack_stats(uptimeS=5, ch=2, lock=1, rssi=-52, heap=123456, videoSent=3)
        self.assertEqual(len(pl), 60)
        m = cp.parse(cp.STATS, pl)
        self.assertEqual((m["t"], m["uptimeS"], m["ch"], m["rssi"], m["heap"], m["videoSent"]),
                         ("stats", 5, 2, -52, 123456, 3))
        self.assertEqual(pl[52:56], (123456).to_bytes(4, "little"))

    def test_wifi_layout(self):
        pl = cp.pack_wifi(tMs=1000, ch=2, rssi=-40, flags=2, ds=1, seq=77,
                          addr1="78:53:d9:7a:d1:29", addr2="aa:bb:cc:dd:ee:ff", addr3="78:53:d9:7a:d1:29",
                          srcIp="172.16.10.2", dstIp="172.16.10.1", sport=50000, dport=8080,
                          payload=bytes.fromhex("0fac100a02"))
        self.assertEqual(len(pl), 45)
        self.assertEqual(pl[36:40], bytes([0x50, 0xC3, 0x90, 0x1F]))
        m = cp.parse(cp.WIFI_PKT, pl)
        self.assertEqual((m["dstIp"], m["dport"], m["payload"], m["addr2"]),
                         ("172.16.10.1", 8080, "0fac100a02", "aa:bb:cc:dd:ee:ff"))

    def test_other_layouts(self):
        self.assertEqual(len(cp.pack_source(mac="78:53:d9:7a:d1:29", ch=2, flags=3, rssi=-60)), 25)   # 21 + tsfS u32
        old = cp.parse(cp.SOURCE, cp.pack_source(mac="78:53:d9:7a:d1:29", ch=2, tsfS=99)[:21])
        self.assertEqual(old["tsfS"], 0)                       # firmware < 1.2 sends 21 bytes
        self.assertEqual(cp.parse(cp.SOURCE, cp.pack_source(mac="78:53:d9:7a:d1:29", tsfS=99))["tsfS"], 99)
        self.assertEqual(len(cp.pack_vend(frameId=1, src="78:53:d9:7a:d1:29", ctr=5, cnt=43, got=43,
                                          flags=0, len=60000, sum=1)), 20)
        self.assertEqual(len(cp.pack_nrf(1, 54, 1, bytes(32))), 38)
        m = cp.parse(cp.HELLO_REPLY, cp.pack_hello_reply(1, 1, "24:0a:c4:00:00:01", "drone_console 1.0.0"))
        self.assertEqual((m["proto"], m["caps"], m["mac"], m["fw"]), (1, 1, "24:0a:c4:00:00:01", "drone_console 1.0.0"))
        self.assertEqual(cp.parse(cp.CMD_ACK, cp.pack_ack(cp.SET_CHANNEL, 300, 2)),
                         {"t": "ack", "cmd": cp.SET_CHANNEL, "cmdSeq": 300, "result": 2})

    def test_scan_round_trip(self):
        pl = cp.pack_scan(mac="02:aa:bb:cc:dd:ee", ch=11, rssi=-61, idleMs=70000, vid=310, flags=1,
                          ssid="WE FONE FPV-emu", tsfS=1234)
        want = {"t": "scan", "mac": "02:aa:bb:cc:dd:ee", "ch": 11, "rssi": -61, "idleMs": 65535,
                "vid": 310, "flags": 1, "ssid": "WE FONE FPV-emu", "tsfS": 1234}
        self.assertEqual(cp.parse(cp.SCAN, pl), want)
        want["tsfS"] = 0                                       # scanner firmware < 1.1: no timestamp
        self.assertEqual(cp.parse(cp.SCAN, pl[:-4]), want)

    def test_controller_lock_uses_key_not_position(self):
        # Same address, two distinguishable cycles. Counts and ages exceed 16 bits.
        row_a = bytes.fromhex("ccddeedd 363d413f 03020100 18171615")
        row_b = bytes.fromhex("ccddeedd 3233413f 01000000 25000000")
        m = cp.parse(cp.NRF_SURVEY, b"\x01\x01\x01\x02" + row_a + row_b)
        self.assertEqual(m["rows"][0]["ageMs"], 0x010203)
        self.assertEqual(m["rows"][0]["samples"], 0x15161718)
        locked = m["rows"][m["selectedIndex"]]
        self.assertEqual(bytes.fromhex(locked["address"]) + bytes(locked["hops"]), row_b[:8])
        for broken in (b"\x01\x00\x01\x01" + row_a, b"\x00\x00\xff\x02" + row_a,
                       b"\x00\x00\xff\x02" + row_b * 2,
                       b"\x00\x00\xff\x01" + row_b[:4] + bytes([52, 61, 61, 58]) + row_b[8:]):
            self.assertEqual(cp.parse(cp.NRF_SURVEY, broken)["t"], "unknown")

    def test_select_payload(self):
        self.assertEqual(cp.SELECT_SOURCE, 0x8C)
        self.assertEqual(cp.pack_select("78:53:d9:7a:d1:29", 2).hex(), "7853d97ad12902")

    def test_no_transmit_message_ids(self):
        # Receive-only: the codec must not define any flight-control / association messages.
        for name in ("CTRL_STATE", "JOIN", "LEAVE", "SETPOINT", "PULSE", "ESTOP", "QUERY", "pack_ctrl"):
            self.assertFalse(hasattr(cp, name), name)


if __name__ == "__main__":
    unittest.main()
