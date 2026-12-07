"""Tests for dronelink (and fake_drone). Run from the project root:

    .venv/bin/python -m unittest discover -s tools -p "test_*.py" -v

The integration tests bind the real ports (8081, 8888) on this machine, so
don't run them while drone_view.py / drone_fly.py are open.
"""
import struct
import time
import unittest

import dronelink as dl


def video_packet(counter, count, idx, payload):
    body = struct.pack("<H", len(payload) + 10)
    return b"@@" + bytes([counter, 0, count, idx]) + body + payload + b"##"


class BuildControlTest(unittest.TestCase):
    def test_verified_packets(self):
        self.assertEqual(dl.build_control(128, 128, 128, 128).hex(" "),
                         "66 14 80 80 80 80 40 02 00 00 00 00 00 00 00 00 00 00 42 99")
        self.assertEqual(dl.build_control(128, 128, 128, 128, flags=dl.TAKEOFF).hex(" "),
                         "66 14 80 80 80 80 41 02 00 00 00 00 00 00 00 00 00 00 43 99")
        self.assertEqual(dl.build_control(128, 128, 128, 128, flags=dl.STOP).hex(" "),
                         "66 14 80 80 80 80 42 02 00 00 00 00 00 00 00 00 00 00 40 99")

    def test_speed_scaling_roll_pitch_yaw_only(self):
        p = dl.build_control(255, 0, 255, 255, speed=0)
        self.assertEqual((p[2], p[3], p[4], p[5]), (191, 64, 255, 191))
        p = dl.build_control(255, 128, 0, 128, speed=2)
        self.assertEqual((p[2], p[4]), (242, 0))
        self.assertEqual(p[6], 0xC0)

    def test_stop_centres_sticks(self):
        p = dl.build_control(255, 0, 255, 0, flags=dl.STOP)
        self.assertEqual(p[2:6], b"\x80" * 4)

    def test_headless(self):
        self.assertEqual(dl.build_control(128, 128, 128, 128, headless=True)[7], 0x03)

    def test_checksum(self):
        p = dl.build_control(200, 60, 180, 90, speed=1, headless=True)
        x = 0
        for b in p[2:18]:
            x ^= b
        self.assertEqual(p[18], x)
        self.assertEqual(p[19], 0x99)

    def test_calibrate_flag(self):
        self.assertEqual(dl.build_control(128, 128, 128, 128, flags=dl.CALIBRATE).hex(" "),
                         "66 14 80 80 80 80 44 02 00 00 00 00 00 00 00 00 00 00 46 99")

    def test_trim_added_after_scaling(self):
        p = dl.build_control(128, 128, 128, 128, trim=(3, -2, 1))
        self.assertEqual((p[2], p[3], p[4], p[5]), (134, 124, 128, 130))
        p = dl.build_control(255, 128, 128, 128, speed=0, trim=(16, 0, 0))
        self.assertEqual(p[2], 223)          # 191 + 32
        p = dl.build_control(255, 0, 128, 128, speed=2, trim=(16, -16, 0))
        self.assertEqual((p[2], p[3]), (255, 0))  # clamped

    def test_stop_ignores_trim(self):
        p = dl.build_control(128, 128, 128, 128, flags=dl.STOP, trim=(5, 5, 5))
        self.assertEqual(p[2:6], b"\x80" * 4)

    def test_rejects_bad_input(self):
        for kwargs in ({"flags": 8}, {"flags": 0x10}, {"speed": 3}, {"trim": (17, 0, 0)},
                       {"flags": dl.TAKEOFF | dl.CALIBRATE}):
            with self.assertRaises(ValueError):
                dl.build_control(128, 128, 128, 128, **kwargs)
        with self.assertRaises(ValueError):
            dl.build_control(256, 128, 128, 128)
        with self.assertRaises(ValueError):
            dl.build_control(128, -1, 128, 128)


class ParseTest(unittest.TestCase):
    def test_status(self):
        self.assertEqual(dl.parse_status(bytes.fromhex("66290000000000000029")), (41, 0))
        self.assertEqual(dl.parse_status(bytes.fromhex("66281000000000000038")), (40, 0x10))
        self.assertIsNone(dl.parse_status(b"\x66\x29"))
        self.assertIsNone(dl.parse_status(bytes.fromhex("ff535408550000000000")))

    def test_ack(self):
        self.assertEqual(dl.parse_ack(bytes.fromhex("ff53540855")), 0x55)
        self.assertIsNone(dl.parse_ack(bytes.fromhex("ff5354331600")))
        self.assertIsNone(dl.parse_ack(b"V4.4.5"))


class FrameAssemblerTest(unittest.TestCase):
    INFO = bytes(44)
    JPEG = b"\xff\xd8\xff" + bytes(range(256)) * 10 + b"\xff\xd9"

    def packets(self, counter):
        blob = self.INFO + self.JPEG
        chunks = [blob[i:i + 1000] for i in range(0, len(blob), 1000)]
        return [video_packet(counter, len(chunks), i, c) for i, c in enumerate(chunks)]

    def test_assembles_frame(self):
        fa = dl.FrameAssembler()
        pk = self.packets(7)
        self.assertEqual(len(pk), 3)
        out = [fa.feed(p) for p in pk]
        self.assertEqual(out[:2], [None, None])
        jpeg, info = out[2]
        self.assertEqual(jpeg, self.JPEG)
        self.assertEqual(info, self.INFO)

    def test_drops_frame_with_missing_packet(self):
        fa = dl.FrameAssembler()
        pk = self.packets(1)
        self.assertIsNone(fa.feed(pk[0]))
        self.assertIsNone(fa.feed(pk[2]))  # packet 1 lost
        self.assertEqual(fa.dropped, 1)
        out = [fa.feed(p) for p in self.packets(2)]
        self.assertIsNotNone(out[-1])

    def test_counter_wraps(self):
        fa = dl.FrameAssembler()
        frames = [fa.feed(p) for c in (254, 255, 0, 1) for p in self.packets(c)]
        self.assertEqual(sum(f is not None for f in frames), 4)
        self.assertEqual(fa.dropped, 0)

    def test_ignores_junk(self):
        fa = dl.FrameAssembler()
        self.assertIsNone(fa.feed(b"hello"))
        self.assertIsNone(fa.feed(b""))


def wait_for(pred, timeout):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if pred():
            return True
        time.sleep(0.05)
    return False


class LinkIntegrationTest(unittest.TestCase):
    """DroneLink against FakeDrone on 127.0.0.1 (uses the real fixed ports)."""

    def setUp(self):
        from fake_drone import FakeDrone
        self.fake = FakeDrone().start()
        self.link = dl.DroneLink("127.0.0.1")
        self.link.start()

    def tearDown(self):
        self.link.close()
        self.fake.stop()
        self.assertEqual(self.fake.violations, [])

    def test_video_and_link_come_up(self):
        self.assertTrue(wait_for(lambda: self.link.latest_frame()[0] is not None, 2.0))
        self.assertTrue(wait_for(lambda: self.link.state().battery_raw is not None, 1.0))
        jpeg, seq = self.link.latest_frame()
        self.assertTrue(jpeg.startswith(b"\xff\xd8\xff") and jpeg.endswith(b"\xff\xd9"))
        st = self.link.state()
        self.assertTrue(st.link_up)
        self.assertIsNotNone(st.connected_since)
        self.assertEqual(st.battery_raw, 41)
        self.assertEqual(st.is_fly, 0)

    def test_control_rate(self):
        time.sleep(0.3)
        before = self.fake.control_count
        time.sleep(2.0)
        self.assertTrue(36 <= self.fake.control_count - before <= 44, self.fake.control_count - before)

    def test_takeoff_then_stop(self):
        self.assertTrue(wait_for(lambda: self.link.state().is_fly == 0, 2.0))
        self.assertTrue(self.link.takeoff_land())
        self.assertFalse(self.link.takeoff_land())  # pulse already running
        self.assertTrue(wait_for(lambda: self.link.state().is_fly == 1, 3.0))
        self.link.set_sticks(128, 128, 200, 128)
        self.link.emergency_stop()
        self.assertEqual(self.link.state().sticks["throttle"], 128)
        self.assertTrue(wait_for(lambda: self.link.state().is_fly == 0, 1.0))
        self.assertEqual(self.link.state().flags_active, "stop")

    def test_close_sends_stop_when_flying(self):
        self.link.takeoff_land()
        self.assertTrue(wait_for(lambda: self.link.state().is_fly == 1, 3.0))
        self.link.close()
        self.assertEqual(self.fake.flag_log[-1][1], dl.STOP)
        self.assertEqual(self.fake.is_fly, 0)
        self.link = _Closed()

    def test_calibrate_only_when_landed(self):
        self.assertFalse(self.link.calibrate())            # no status yet
        self.assertTrue(wait_for(lambda: self.link.state().is_fly == 0, 2.0))
        self.assertTrue(self.link.calibrate())
        self.assertEqual(self.link.state().flags_active, "calibrate")
        self.assertFalse(self.link.takeoff_land())         # busy
        self.assertTrue(wait_for(lambda: self.link.state().flags_active is None, 1.5))
        self.assertEqual(self.fake.calibrations, 1)
        self.link.takeoff_land()
        self.assertTrue(wait_for(lambda: self.link.state().is_fly == 1, 3.0))
        self.assertFalse(self.link.calibrate())            # flying

    def test_trim_is_sent(self):
        self.link.set_trim(2, -1, 0)
        self.assertEqual(self.link.state().trim, (2, -1, 0))
        self.assertTrue(wait_for(lambda: self.fake.last_sticks == (132, 126, 128, 128), 1.0))

    def test_recording(self):
        import tempfile, os
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "v.mjpeg")
            self.link.set_recording(path)
            self.assertTrue(wait_for(lambda: self.link.state().frames >= 5, 3.0))
            self.link.set_recording(None)
            with open(path, "rb") as f:
                data = f.read()
            self.assertGreaterEqual(data.count(b"\xff\xd8\xff"), 1)


class _Closed:
    def close(self):
        pass


if __name__ == "__main__":
    unittest.main()
