"""Tests for jpegpatch (partial-frame patching) and esp32_sniff's partial snapshots.

Uses the real drone frame media/drone_frame.jpg (1184x656, 4:2:0, 74x41 MCUs)."""
import tempfile
import unittest
from pathlib import Path

import esp32_sniff as es
import jpegpatch as jp

FRAME = (Path(__file__).resolve().parent.parent / "media" / "drone_frame.jpg").read_bytes()
W, H = 1184, 656
INFO = bytes([0, 0, 1, 0xa1, 0, 0, 0, 0, 0, 0, 77]) + bytes(31) + b"\xff\xd9"
PKT = 1390


def blob_prefix(k):
    """'@@' payloads 0..k-1 of a frame made of INFO + FRAME."""
    return (INFO + FRAME)[:k * PKT]


class CountMcusTest(unittest.TestCase):
    def test_full_frame_has_all_mcus(self):
        n, mx, my, w, h, mw, mh = jp.count_mcus(FRAME)
        self.assertEqual((n, mx, my, w, h, mw, mh), (74 * 41, 74, 41, W, H, 16, 16))

    def test_prefix_counts_grow_and_stay_below_total(self):
        counts = [jp.count_mcus(FRAME[:cut])[0] for cut in (700, 5000, 20000, 40000)]
        self.assertEqual(counts, sorted(counts))
        self.assertGreater(counts[0], 0)
        self.assertLess(counts[-1], 74 * 41)

    def test_header_only_gives_zero(self):
        start = jp.parse_header(FRAME)["scan_start"]
        self.assertEqual(jp.count_mcus(FRAME[:start])[0], 0)

    def test_rejects_non_jpeg(self):
        with self.assertRaises(jp.JpegError):
            jp.count_mcus(b"not a jpeg")


@unittest.skipUnless(jp.available(), "ffmpeg not installed")
class PatcherTest(unittest.TestCase):
    def test_fresh_part_is_exact_and_rest_comes_from_base(self):
        prefix = FRAME[:20000]
        n = jp.count_mcus(prefix)[0]
        full = jp.decode_rgb(FRAME, W, H)
        trunc = jp.decode_rgb(prefix + b"\xff\xd9", W, H)
        rows = n // 74
        # the complete MCU rows decode identically from the prefix alone
        self.assertEqual(trunc[:rows * 16 * W * 3], full[:rows * 16 * W * 3])

        p = jp.Patcher()
        p.base = (b"\x00" * (W * H * 3), W, H)          # black "previous picture"
        out, frac = p.partial(prefix)
        self.assertAlmostEqual(frac, n / (74 * 41))
        rgb = jp.decode_rgb(out, W, H)
        top = rgb[:rows * 16 * W * 3]
        bottom = rgb[(rows + 1) * 16 * W * 3:]
        self.assertLess(sum(abs(a - b) for a, b in zip(top[::101], full[::101])) / len(top[::101]), 3)
        self.assertLess(max(bottom[::101]), 20)          # still (re-encoded) black

    def test_no_base_fills_grey(self):
        out, frac = jp.Patcher().partial(FRAME[:20000])
        rgb = jp.decode_rgb(out, W, H)
        self.assertTrue(0.3 < frac < 0.6)
        self.assertTrue(110 < rgb[-3] < 150)


class FakeClient:
    def __init__(self, jpeg):
        self.jpeg = jpeg

    def lookup(self, sha, fn):
        return "match"

    def lookup_prefix(self, prefix, fn):
        if fn != 77:
            return "unseen"
        return "prefix_match" if self.jpeg.startswith(prefix) else "prefix_mismatch"


@unittest.skipUnless(jp.available(), "ffmpeg not installed")
class SnapshotHandlerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.h = es.SnapshotHandler(self.dir, FakeClient(FRAME))

    def tearDown(self):
        self.tmp.cleanup()

    def test_full_then_partial(self):
        cnt = -(-len(INFO + FRAME) // PKT)
        name, shown, verdict, _ = self.h.handle({"ctr": 1, "cnt": cnt, "got": cnt}, INFO + FRAME)
        self.assertEqual((verdict, shown), ("match", FRAME))
        name, shown, verdict, note = self.h.handle({"ctr": 2, "cnt": cnt, "got": 15}, blob_prefix(15))
        self.assertEqual(verdict, "prefix_match")
        self.assertIn(f"part15of{cnt}", name)
        self.assertTrue(shown.startswith(b"\xff\xd8"))
        self.assertTrue((self.dir / name.replace("_prefix_match", "_raw")).exists())
        self.assertEqual(self.h.counts["partial"], 1)
        self.assertEqual(len(self.h.fresh), 1)

    def test_corrupted_prefix_is_flagged(self):
        bad = bytearray(blob_prefix(10))
        bad[5000] ^= 0xFF
        _, _, verdict, _ = self.h.handle({"ctr": 3, "cnt": 44, "got": 10}, bytes(bad))
        self.assertEqual(verdict, "prefix_mismatch")


if __name__ == "__main__":
    unittest.main()
