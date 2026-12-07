"""Tests for nrf_decode against raw frames captured from the WE FONE remote link (2026-09-28)."""
import unittest

import nrf_decode as d

# Raw 32-byte nRF24 captures (sniffer address = XN297 preamble), captures/nrf_rx_*_controls.
ACK = "3E5F9626840AFB6BFFFF55ABB688ED5B6E2E36D549670A164EAAD0FA8FCAA255"
REMOTE_CENTRED = "3E5F9626A5AD1A4589AECCC85229EE1F4742979C663B38940FAE9BACFCFE772F"
REMOTE_STICKS = "3E5F9626A5AD1A4589AECCF813A9EE1F4742A65C663B19940BBE5356F5AAAAFF"
DRONE = "3E5F9626A4BD9F660DAE8C801257FFFC4762BB9C66069E54000071C5BA413A90"


class Xn297Test(unittest.TestCase):
    def test_remote_packet(self):
        r = d.xn297(bytes.fromhex(REMOTE_CENTRED), 4)
        self.assertEqual((r["mode"], r["scr"], r["addr"]), ("enh", True, "ccddeedd"))
        self.assertEqual(r["payload"], "e23f710880808080000040000180a4ad")

    def test_sticks_and_checksum(self):
        pl = bytes.fromhex(d.xn297(bytes.fromhex(REMOTE_STICKS), 4)["payload"])
        self.assertEqual(pl[4:8], bytes([0x80, 0x80, 0x03, 0xE0]))
        self.assertEqual(d.checksum(pl), pl[13])
        self.assertIn("next_ch=63", d.describe(pl))

    def test_buttons(self):
        takeoff = bytes.fromhex("e23671088080808000004000" "0d83a4ad")
        self.assertIn("speed=2 TAKEOFF/LAND", d.describe(takeoff))
        bind = bytes.fromhex("00280008363d413f00004000a500a4ad")
        self.assertEqual(d.checksum(bind), bind[13])
        self.assertIn("hop=[54, 61, 65, 63]", d.describe(bind))

    def test_checksum_high_bits_in_b3(self):
        # Circle Fly with next hop 65 (captures/nrf_rx_20260929_043017_runC2_circle_estop_guided):
        # sum = 0x41 + 4*0x80 + 0x40 + 0x80 = 0x301, so b13 = 01 and b3 = 4 * 3 = 0c.
        circle = bytes.fromhex("e241710c80808080000040008001a4ad")
        self.assertEqual(d.checksum_hi(circle), 0x0C)
        self.assertIn("CIRCLE", d.describe(circle))
        self.assertIn("csum=ok", d.describe(circle))
        wrong_b3 = bytes.fromhex("e241710880808080000040008001a4ad")
        self.assertIn("csum=BAD", d.describe(wrong_b3))

    def test_button_names_2026_09_29(self):
        base = bytearray.fromhex("e23f710880808080000040000080a4ad")

        def with_bits(i, bits):
            pl = bytearray(base)
            pl[i] |= bits
            s = pl[1] + sum(pl[4:13])
            pl[13], pl[3] = s & 0xFF, 4 * (s >> 8)
            return d.describe(bytes(pl))
        self.assertIn("HEADLESS", with_bits(8, 0x40))
        self.assertIn("PHOTO", with_bits(9, 0x40))
        self.assertIn("RECORD", with_bits(9, 0x80))
        self.assertIn("CALIBRATE", with_bits(10, 0x80))
        self.assertIn("FLIP_ARMED", with_bits(11, 0x01))
        self.assertIn("HS_ROTATE", with_bits(11, 0x80))
        self.assertIn("ESTOP", with_bits(12, 0x10))
        self.assertIn("TILT_UP", with_bits(12, 0x20))
        self.assertIn("TILT_DOWN", with_bits(12, 0x40))
        self.assertIn("csum=ok", with_bits(12, 0x40))

    def test_drone_packet_and_ack(self):
        pl = bytes.fromhex(d.xn297(bytes.fromhex(DRONE), 4)["payload"])
        self.assertEqual(pl[0], 0xA0)
        self.assertEqual(d.checksum(pl), pl[13])
        self.assertEqual(d.xn297(bytes.fromhex(ACK), 4)["payload"], "")

    def test_noise_rejected(self):
        self.assertIsNone(d.xn297(bytes(range(32)), 4))


class EsbTest(unittest.TestCase):
    def test_finds_shifted_esb_packet(self):
        bits = d._bits(b"\xe7" * 5) + "000100" + "01" + "0" + d._bits(b"\x01\x02\x03\x04")
        bits += "{:016b}".format(d._crc_bits(bits))
        raw = d._bytes(("10110" + bits).ljust(256, "0"))
        r = d.esb(raw)
        self.assertEqual((r["shift"], r["aw"], r["payload"]), (5, 5, "01020304"))


if __name__ == "__main__":
    unittest.main()
