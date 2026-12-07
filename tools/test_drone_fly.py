"""Tests for drone_fly (headless pygame). Run from the project root:

    .venv/bin/python -m unittest discover -s tools -p "test_*.py" -v
"""
import os
import tempfile
import time
from pathlib import Path
import unittest

os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
os.environ.setdefault("SDL_AUDIODRIVER", "dummy")

import pygame  # noqa: E402

import dronelink as dl  # noqa: E402
import drone_fly as fly  # noqa: E402
from fake_drone import FakeDrone  # noqa: E402


def key(k, down=True):
    return pygame.event.Event(pygame.KEYDOWN if down else pygame.KEYUP, key=k, mod=0, unicode="")


class StickModelTest(unittest.TestCase):
    def test_ramps_to_full_in_0_3_s(self):
        m = fly.StickModel()
        out = m.update(0.15, {"throttle": 1})
        self.assertTrue(128 < out["throttle"] < 255)
        out = m.update(0.15, {"throttle": 1})
        self.assertEqual(out["throttle"], 255)
        out = m.update(1.0, {"throttle": 1})
        self.assertEqual(out["throttle"], 255)

    def test_springs_back_to_centre(self):
        m = fly.StickModel()
        m.update(0.3, {"roll": -1})
        self.assertEqual(m.update(0.0, {})["roll"], 1)
        self.assertEqual(m.update(0.3, {})["roll"], 128)

    def test_other_axes_stay_centred(self):
        m = fly.StickModel()
        out = m.update(0.3, {"yaw": 1})
        self.assertEqual((out["roll"], out["pitch"], out["throttle"]), (128, 128, 128))

    def test_reset(self):
        m = fly.StickModel()
        m.update(0.3, {"pitch": 1})
        m.reset()
        self.assertEqual(m.update(0.0, {})["pitch"], 128)


class BatteryLevelTest(unittest.TestCase):
    def test_levels(self):
        self.assertEqual(fly.battery_level(None), "unknown")
        self.assertEqual(fly.battery_level(41), "ok")
        self.assertEqual(fly.battery_level(34), "ok")
        self.assertEqual(fly.battery_level(33), "low")
        self.assertEqual(fly.battery_level(32), "low")
        self.assertEqual(fly.battery_level(31), "critical")
        self.assertEqual(fly.battery_level(30), "critical")

    def test_bar_fraction(self):
        self.assertEqual(fly.battery_fraction(42), 1.0)
        self.assertEqual(fly.battery_fraction(30), 0.0)
        self.assertAlmostEqual(fly.battery_fraction(36), 0.5)


class AppTest(unittest.TestCase):
    """App against FakeDrone, driven by synthetic events (no real window)."""

    def setUp(self):
        self.fake = FakeDrone().start()
        self.link = dl.DroneLink("127.0.0.1")
        self.link.start()
        self.tmp = tempfile.TemporaryDirectory()
        self.app = fly.App(self.link, log_dir=Path(self.tmp.name),
                           trim_path=Path(self.tmp.name) / "trim.json")

    def tearDown(self):
        self.app.quit_now()
        self.tmp.cleanup()
        self.fake.stop()
        self.assertEqual(self.fake.violations, [])

    def wait_link(self):
        end = time.monotonic() + 3
        while time.monotonic() < end and not self.link.state().link_up:
            time.sleep(0.05)
        self.assertTrue(self.link.state().link_up)

    def test_opposing_keys_cancel(self):
        self.app.handle_event(key(pygame.K_w))
        self.app.handle_event(key(pygame.K_s))
        self.app.step(0.5)
        self.assertEqual(self.link.state().sticks["throttle"], 128)

    def test_held_key_moves_stick_and_release_returns(self):
        self.app.handle_event(key(pygame.K_UP))
        self.app.step(0.5)
        self.assertEqual(self.link.state().sticks["pitch"], 255)
        self.app.handle_event(key(pygame.K_UP, down=False))
        self.app.step(0.5)
        self.assertEqual(self.link.state().sticks["pitch"], 128)

    def test_focus_loss_centres_sticks(self):
        self.app.handle_event(key(pygame.K_d))
        self.app.step(0.5)
        self.assertEqual(self.link.state().sticks["yaw"], 255)
        self.app.handle_event(pygame.event.Event(pygame.WINDOWFOCUSLOST))
        self.app.step(0.0)
        self.assertEqual(self.link.state().sticks["yaw"], 128)
        self.app.step(0.5)  # key was "released" by the focus loss
        self.assertEqual(self.link.state().sticks["yaw"], 128)

    def test_takeoff_ignored_without_link(self):
        link = dl.DroneLink("127.0.0.1")  # never started: no acks
        app = fly.App(link, log_dir=None, trim_path=Path(self.tmp.name) / "t2.json")
        app.handle_event(key(pygame.K_t))
        self.assertIsNone(link.state().flags_active)

    def test_speed_and_headless_keys(self):
        self.app.handle_event(key(pygame.K_3))
        self.app.handle_event(key(pygame.K_h))
        st = self.link.state()
        self.assertEqual((st.speed, st.headless), (2, True))

    def test_trim_keys_and_persistence(self):
        for k in (pygame.K_l, pygame.K_l, pygame.K_i, pygame.K_u):
            self.app.handle_event(key(k))
        self.assertEqual(self.link.state().trim, (2, 1, -1))
        saved = fly.load_trim(self.app.trim_path)
        self.assertEqual(saved, (2, 1, -1))
        self.app.handle_event(key(pygame.K_0))
        self.assertEqual(self.link.state().trim, (0, 0, 0))
        link2 = dl.DroneLink("127.0.0.1")
        app2 = fly.App(link2, log_dir=None, trim_path=self.app.trim_path)
        self.assertEqual(link2.state().trim, (0, 0, 0))
        del app2

    def test_calibrate_key_refused_while_flying(self):
        self.wait_link()
        self.app.handle_event(key(pygame.K_t))
        end = time.monotonic() + 3
        while time.monotonic() < end and self.link.state().is_fly != 1:
            time.sleep(0.05)
        self.app.handle_event(key(pygame.K_c))
        self.assertNotEqual(self.link.state().flags_active, "calibrate")
        self.assertIn("calibrate", self.app.notice[0])

    def test_esc_needs_double_press_when_flying(self):
        self.wait_link()
        self.app.handle_event(key(pygame.K_t))
        end = time.monotonic() + 3
        while time.monotonic() < end and self.link.state().is_fly != 1:
            time.sleep(0.05)
        self.assertEqual(self.link.state().is_fly, 1)
        self.app.handle_event(key(pygame.K_ESCAPE))
        self.assertTrue(self.app.running)
        self.app.handle_event(key(pygame.K_ESCAPE))
        self.assertFalse(self.app.running)

    def test_esc_quits_at_once_when_landed(self):
        self.wait_link()
        end = time.monotonic() + 2
        while time.monotonic() < end and self.link.state().is_fly is None:
            time.sleep(0.05)
        self.app.handle_event(key(pygame.K_ESCAPE))
        self.assertFalse(self.app.running)

    def test_scripted_flight_smoke(self):
        """Full loop with drawing: takeoff, throttle up, stop, quit."""
        script = [
            (1.0, key(pygame.K_t)), (1.1, key(pygame.K_t, False)),
            (3.2, key(pygame.K_w)), (3.8, key(pygame.K_w, False)),
            (4.0, key(pygame.K_r)),
            (4.6, key(pygame.K_SPACE)),
            (6.4, key(pygame.K_ESCAPE)),
        ]
        self.app.run(max_seconds=9, script=script)
        self.assertFalse(self.app.running)
        flags = [f for _, f in self.fake.flag_log]
        self.assertIn(dl.TAKEOFF, flags)
        self.assertIn(dl.STOP, flags)
        self.assertGreater(self.fake.max_throttle, 128)
        self.assertGreater(self.app.frames_drawn, 30)
        videos = list(Path(self.tmp.name).glob("video_*.mjpeg"))
        self.assertEqual(len(videos), 1)
        self.assertGreater(videos[0].stat().st_size, 0)


if __name__ == "__main__":
    unittest.main()
