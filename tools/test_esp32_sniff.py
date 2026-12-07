"""Tests for esp32_sniff's serial protocol handling (no hardware needed)."""
import hashlib
import io
import time
import unittest

import esp32_sniff as es

JPEG = b"\xff\xd8\xff\xe0" + bytes(range(256)) * 3 + b"\xff\xd9"
INFO = bytes([0, 0, 1, 0xa1, 0, 0, 0, 0, 0, 0, 77]) + bytes(31) + b"\xff\xd9"   # 44 bytes, frame no 77


class ParseTest(unittest.TestCase):
    def test_parse_kv(self):
        d = es.parse_kv("S t=3 ch=2 lock=1 mcs=0,0,0,0,0,0,0,590 rssi=-41 x=abc")
        self.assertEqual(d["ch"], 2)
        self.assertEqual(d["mcs"][7], 590)
        self.assertEqual(d["rssi"], -41)
        self.assertEqual(d["x"], "abc")

    def test_jpeg_from_blob_skips_info_block_stray_ffd9(self):
        jpeg, info = es.jpeg_from_blob(INFO + JPEG)
        self.assertEqual(jpeg, JPEG)
        self.assertEqual(es.info_frame_no(info), 77)
        self.assertEqual(es.jpeg_from_blob(b"garbage"), (None, None))


def stream(*parts):
    return io.BytesIO(b"".join(parts))


def take(gen, n):
    out = []
    for kind, msg in gen:
        if kind is None:
            break
        out.append((kind, msg))
        if len(out) == n:
            break
    return out


class ReadMessagesTest(unittest.TestCase):
    def test_mixed_text_and_binary(self):
        blob = INFO + JPEG
        s = stream(b"\x80\x00boot junk\n",
                   b"I ready esp32_sniffer v1\n",
                   b"S t=0 ch=2 lock=1 vid=5\n",
                   f"J ctr=9 cnt=1 len={len(blob)} sum={es.byte_sum(blob)}\n".encode(), blob,
                   b"S t=1 ch=2 lock=1 vid=6\n")
        msgs = take(es.read_messages(s), 5)
        self.assertEqual([k for k, _ in msgs], ["?", "I", "S", "J", "S"])
        hdr, got = msgs[3][1]
        self.assertEqual((hdr["ctr"], got), (9, blob))
        self.assertEqual(msgs[4][1]["vid"], 6)       # stream stays in sync after binary

    def test_ready_glued_to_boot_junk(self):
        s = stream(b"\xef\xbf\xbd\x00\x00I ready esp32_sniffer v2 detect=video-signature\n")
        msgs = take(es.read_messages(s), 2)
        self.assertEqual(msgs[1], ("I", "ready esp32_sniffer v2 detect=video-signature"))

    def test_bad_checksum_gives_none(self):
        blob = INFO + JPEG
        s = stream(f"J ctr=1 cnt=1 len={len(blob)} sum=1\n".encode(), blob, b"S t=0\n")
        msgs = take(es.read_messages(s), 2)
        self.assertIsNone(msgs[0][1][1])
        self.assertEqual(msgs[1][0], "S")

    def test_short_binary_gives_none(self):
        s = stream(b"J ctr=1 cnt=1 len=5000 sum=0\n", b"abc")
        (kind, (hdr, blob)), = take(es.read_messages(s), 1)
        self.assertEqual(kind, "J")
        self.assertIsNone(blob)


class SourceTest(unittest.TestCase):
    def test_source_line_parsed(self):
        s = stream(b"D src=78:53:d9:7a:d1:29 ch=2 known=1 conf=1 vid=600 rssi=-45\n",
                   b"J src=02:00:00:00:00:01 ctr=1 cnt=1 len=0 sum=0\n")
        (k1, d), (k2, (hdr, _)) = take(es.read_messages(s), 2)
        self.assertEqual((k1, d["src"], d["ch"], d["known"], d["vid"]), ("D", "78:53:d9:7a:d1:29", 2, 1, 600))
        self.assertEqual((k2, hdr["src"], hdr["ctr"]), ("J", "02:00:00:00:00:01", 1))

    def test_source_lines(self):
        srcs = {"aa:bb:cc:dd:ee:ff": dict(first=1.0, last=9.0, chans={6}, rssi=[-60, -50], vid=10,
                                          fdone=2, fabandon=1, seq_new=99, seq_gap=1, conf=1, known=0),
                "11:22:33:44:55:66": dict(first=2.0, last=3.0, chans={6}, rssi=[], vid=1, conf=0, known=0)}
        a, b = es.source_lines(srcs)
        self.assertIn("aa:bb:cc:dd:ee:ff: confirmed, unknown device, ch 6", a)
        self.assertIn("seq capture 99.0%, rssi -60..-50 dBm", a)
        self.assertIn("unconfirmed", b)
        self.assertIn("seq capture -", b)


class PortTest(unittest.TestCase):
    def test_port_in_use(self):
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)   # like dronelink's listener
        s.bind(("", 0))
        port = s.getsockname()[1]
        try:
            self.assertTrue(es.port_in_use(port))
        finally:
            s.close()
        self.assertFalse(es.port_in_use(port))


class LookupTest(unittest.TestCase):
    def test_match_corrupt_unseen(self):
        c = es.DirectClient("127.0.0.1")
        sha = hashlib.sha1(JPEG).hexdigest()
        now = time.monotonic()
        c.recent[sha] = (now, 77)
        c.by_fn[77] = (now, sha)
        self.assertEqual(c.lookup(sha, 77), "match")
        self.assertEqual(c.lookup("0" * 40, 77), "corrupt")
        self.assertEqual(c.lookup("0" * 40, 12), "unseen")

    def test_stale_frame_number_is_unseen_not_corrupt(self):
        # frame numbers wrap every ~18.6 s; an old frame with the same number (direct
        # feed stalled) is a different frame, not evidence of corruption
        c = es.DirectClient("127.0.0.1")
        old = time.monotonic() - 19
        c.by_fn[77] = (old, "1" * 40)
        c.jpegs[77] = (old, JPEG)
        self.assertEqual(c.lookup("0" * 40, 77), "unseen")
        self.assertEqual(c.lookup_prefix(JPEG[:100], 77), "unseen")
        c.jpegs[77] = (time.monotonic(), JPEG)
        self.assertEqual(c.lookup_prefix(JPEG[:100], 77), "prefix_match")
        self.assertEqual(c.lookup_prefix(b"x" + JPEG[1:100], 77), "prefix_mismatch")


if __name__ == "__main__":
    unittest.main()
