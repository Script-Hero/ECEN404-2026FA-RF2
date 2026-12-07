#!/usr/bin/env python3
"""Live bench test: does the console PCB detect the drone the way the devkit did?

Needs two ESP32s on USB:
  --pcb  the receiver under test, running firmware/drone_console (default: the FTDI port)
  --emu  a devkit running firmware/drone_emulator (default: the CP2102 port), which
         transmits real captured drone video + status UDP over Wi-Fi and XN297
         remote/drone/bind frames on its nRF24, like the real drone and remote.

    .venv/bin/python tools/pcb_rx_test.py [--quick] [--only wifi_video,nrf_hop]

Every test drives the emulator into a known state and checks what the PCB reports over
the console protocol (docs/console_protocol.md), including that replayed video frames
arrive byte for byte. nRF tests are skipped if the PCB reports no nRF24 chip (caps bit0).
scan_* / select_follow_channel need U3 running pcb_scan (caps bit1) and U2 running
pcb_lock; select_* also run on U2 alone. --only scan,select runs just those.
--no-scanner (U3 held in reset or IO33 unplugged) runs scanner_absent.
Results go to captures/pcb_rx_test_<timestamp>/ (results.json, events.log, jpegs).
The PCB is never told to transmit anything; only the emulator transmits.
"""
import argparse
import collections
import json
import os
import struct
import sys
import threading
import time

import serial

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import console_proto as cp  # noqa: E402
import emu_frames  # noqa: E402
import nrf_decode  # noqa: E402

PCB_PORT = "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A50285BI-if00-port0"
EMU_PORT = "/dev/serial/by-id/usb-Silicon_Labs_CP2102_USB_to_UART_Bridge_Controller_0001-if00-port0"
PHONE_MAC = "02:00:00:00:00:02"
HOPS = (54, 61, 65, 63)
NEXT_HOP = {HOPS[i]: HOPS[(i + 1) % 4] for i in range(4)}
LOST_MS = 5.0          # drone_console wifi.cpp: lock is dropped after 5 s without video
DEVKIT_SEQ_CAPTURE = 93.8   # % of 802.11 seqs the devkit caught from the real drone
                            # (captures/esp32sniff_20260928_013942/summary.txt)


class Fail(Exception):
    pass


class Skip(Exception):
    pass


def check(cond, msg):
    if not cond:
        raise Fail(msg)


# --------------------------------------------------------------------------- devices
class Pcb:
    """drone_console over serial. A reader thread decodes everything into self.events."""

    def __init__(self, port, log):
        self.s = serial.Serial()
        self.s.port, self.s.baudrate, self.s.timeout = port, cp.link_baud(port), 0.05
        self.s.dtr = self.s.rts = False
        self.s.open()
        self.log = log
        self.lock = threading.Lock()
        self.events = []                      # dicts: ts, type, seq, m
        self.frames = []                      # reassembled VIDEO_ENDs
        self.parts = collections.defaultdict(dict)
        self.seq = 0
        self.dev_seq = None
        self.seq_gaps = 0
        self.d = cp.Deframer()
        self.stop = False
        self.th = threading.Thread(target=self._run, daemon=True)
        self.th.start()

    def _run(self):
        while not self.stop:
            data = self.s.read(8192)
            if not data:
                continue
            now = time.monotonic()
            for t, sq, pl in self.d.feed(data):
                with self.lock:
                    if self.dev_seq is not None and sq != (self.dev_seq + 1) & 0xFFFF:
                        self.seq_gaps += 1
                    self.dev_seq = sq
                    if t == cp.VIDEO_PART:
                        fid, idx = struct.unpack_from("<HB", pl)
                        self.parts[fid][idx] = bytes(pl[3:])
                        continue
                    m = cp.parse(t, pl)
                    ev = {"ts": now, "type": t, "seq": sq, "m": m}
                    self.events.append(ev)
                    if t == cp.VIDEO_END:
                        got = self.parts.pop(m["frameId"], {})
                        data_ = b"".join(got.get(i, b"") for i in range(m["got"]))
                        missing = [i for i in range(m["got"]) if i not in got]
                        self.frames.append({"ts": now, "vend": m, "data": data_, "missing": missing})
                    if t not in (cp.STATS, cp.NRF_PKT, cp.WIFI_PKT):
                        self.log("pcb %s" % str(m)[:200])

    def close(self):
        self.stop = True
        self.th.join(1)
        self.s.close()

    def send(self, type_, payload=b""):
        seq = self.seq
        self.seq += 1
        self.s.write(cp.frame(type_, seq, payload))
        return seq

    def command(self, type_, payload=b"", timeout=2.0):
        t0 = time.monotonic()
        seq = self.send(type_, payload)
        ev = self.wait(lambda e: e["type"] == cp.CMD_ACK and e["m"]["cmd"] == type_ and e["m"]["cmdSeq"] == seq,
                       timeout, since=t0)
        check(ev is not None, "no CMD_ACK for command 0x%02x" % type_)
        return ev["m"]["result"]

    def since(self, t0, type_=None):
        with self.lock:
            return [e for e in self.events if e["ts"] >= t0 and (type_ is None or e["type"] == type_)]

    def frames_since(self, t0):
        with self.lock:
            return [f for f in self.frames if f["ts"] >= t0]

    def wait(self, pred, timeout, since=None):
        t0 = time.monotonic() if since is None else since
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            for e in self.since(t0):
                if pred(e):
                    return e
            time.sleep(0.05)
        return None

    def stats(self, t0, t1=None):
        return [e["m"] for e in self.since(t0, cp.STATS) if t1 is None or e["ts"] <= t1]

    def wait_stats(self, pred, timeout):
        e = self.wait(lambda e: e["type"] == cp.STATS and pred(e["m"]), timeout)
        return e["m"] if e else None


class Emu:
    """drone_emulator: one text command per line, one OK/ERR line back."""

    def __init__(self, port, log):
        self.s = serial.Serial()
        self.s.port, self.s.baudrate, self.s.timeout = port, 115200, 0.1
        self.s.dtr = self.s.rts = False
        self.s.open()
        self.log = log
        time.sleep(0.3)
        self.s.reset_input_buffer()

    def cmd(self, line, timeout=3.0):
        self.s.reset_input_buffer()
        self.s.write((line + "\n").encode())
        end = time.monotonic() + timeout
        buf = b""
        while time.monotonic() < end:
            buf += self.s.read(512)
            for ln in buf.decode("latin1").splitlines():
                if ln.startswith("OK") or ln.startswith("ERR"):
                    self.log("emu> %s | %s" % (line, ln))
                    if ln.startswith("ERR"):
                        raise Fail("emulator refused %r: %s" % (line, ln))
                    return ln
        raise Fail("emulator did not answer %r" % line)

    def info(self):
        ln = self.cmd("info")
        out = {}
        for tok in ln.split()[2:]:
            if "=" in tok:
                k, v = tok.split("=", 1)
                out[k] = int(v) if v.lstrip("-").isdigit() else v
        # the SSID has a space; rebuild it
        out["ssid"] = ln.split("ssid=")[1].split(" ch=")[0]
        return out

    def close(self):
        self.s.close()


# --------------------------------------------------------------------------- suite
class Suite:
    def __init__(self, pcb, emu, outdir, quick, log):
        self.pcb, self.emu, self.out, self.quick, self.log = pcb, emu, outdir, quick, log
        self.expect = [emu_frames.frame_payload(f) for f in emu_frames.frames()]
        self.expect_pkts = emu_frames.frames()
        self.emu_mac = None
        self.caps = 0
        self.metrics = {}

    # ---- helpers
    def emu_reset(self, ch=6):
        for c in ("video off", "status off", "nrf off", "loss -1", "fps 10", "dst bcast", "retry 0", "ch %d" % ch):
            self.emu.cmd(c)

    def wait_lock(self, ch, timeout=25):
        t0 = time.monotonic()
        m = self.pcb.wait_stats(lambda m: m["lock"] == 1 and m["ch"] == ch, timeout)
        check(m is not None, "PCB did not lock onto channel %d within %ds" % (ch, timeout))
        return time.monotonic() - t0

    def source(self, t0, timeout=6):
        e = self.pcb.wait(lambda e: e["type"] == cp.SOURCE and e["m"]["mac"] == self.emu_mac, timeout, since=t0)
        return e["m"] if e else None

    def nrf_frames(self, t0, t1=None):
        out = []
        for e in self.pcb.since(t0, cp.NRF_PKT):
            if t1 is not None and e["ts"] > t1:
                continue
            m = e["m"]
            d = nrf_decode.xn297(bytes.fromhex(m["raw"]), aw=4)
            ok = d is not None and d["mode"] == "enh" and d["addr"] == "ccddeedd"
            out.append({"ts": e["ts"], "ch": m["ch"], "flags": m["flags"],
                        "pl": bytes.fromhex(d["payload"]) if ok else None})
        return out

    def need_scanner(self):
        if not self.caps & 2:
            raise Skip("PCB reports no U3 scanner (caps bit1 = 0); flash pcb_scan to U3 and pcb_lock to U2")

    def need_nrf(self, *, follow=True):
        if not self.caps & 1:
            raise Skip("PCB reports no nRF24 chip (caps bit0 = 0); fit the module in J1")
        if follow:
            check(self.pcb.command(cp.NRF_MODE, b"\x01") == 0, "legacy hop follow refused")

    # ---- PCB link
    def t_hello(self):
        t0 = time.monotonic()
        e = None
        for _ in range(3):                   # the first write after opening the port can be lost
            self.pcb.send(cp.HELLO)
            e = self.pcb.wait(lambda e: e["type"] == cp.HELLO_REPLY, 1.5, since=t0)
            if e:
                break
        check(e is not None, "no HELLO_REPLY")
        m = e["m"]
        check(m["proto"] == 2, "proto %s (expected 2: drone_console 1.1)" % m["proto"])
        check("drone_console" in m["fw"], "fw %r" % m["fw"])
        self.caps = m["caps"]
        return "fw=%r mac=%s caps=%d (nRF %s, scanner %s)" % (
            m["fw"], m["mac"], m["caps"], "ok" if m["caps"] & 1 else "absent", "ok" if m["caps"] & 2 else "absent")

    def t_commands(self):
        check(self.pcb.command(cp.SET_CHANNEL, bytes([14])) == 2, "SET_CHANNEL 14 not rejected as bad argument")
        check(self.pcb.command(0x84, b"") == 1, "reserved opcode 0x84 not refused")
        check(self.pcb.command(cp.SET_CHANNEL, bytes([0])) == 0, "SET_CHANNEL 0 (auto) not accepted")
        check(self.pcb.command(cp.SNAPS, bytes([1])) == 0, "SNAPS 1 not accepted")
        check(self.pcb.command(cp.NRF_MODE, bytes([1])) == 0, "NRF_MODE follow not accepted")
        return "acks: badarg=2, reserved=1, config cmds=0"

    def t_stats_stream(self):
        t0 = time.monotonic()
        gaps0, crc0 = self.pcb.seq_gaps, self.pcb.d.crc_errors
        time.sleep(5.2)
        st = self.pcb.stats(t0)
        check(4 <= len(st) <= 7, "%d STATS in 5 s (want ~5)" % len(st))
        up = [m["uptimeS"] for m in st]
        check(all(b >= a for a, b in zip(up, up[1:])), "uptime not monotonic: %s" % up)
        check(self.pcb.seq_gaps == gaps0, "serial seq gaps: %d" % (self.pcb.seq_gaps - gaps0))
        check(self.pcb.d.crc_errors == crc0, "CRC errors on the serial link")
        heap = min(m["heap"] for m in st)
        check(heap > 40000, "free heap low: %d" % heap)
        return "%d stats, uptime %ds, heap %d, no seq gaps/CRC errors" % (len(st), up[-1], heap)

    def t_selftest(self):
        t0 = time.monotonic()
        self.pcb.command(cp.SELFTEST, bytes([44]))
        e = self.pcb.wait(lambda e: e["type"] == cp.VIDEO_END and e["m"]["ctr"] == 200, 10, since=t0)
        check(e is not None, "no self-test VIDEO_END")
        f = [f for f in self.pcb.frames_since(t0) if f["vend"]["ctr"] == 200][0]
        want = bytes(((k * 31 + 7) & 0xFF) for k in range(44 * 1390))
        check(not f["missing"], "missing parts %s" % f["missing"])
        check(f["data"] == want, "self-test bytes differ")
        check(f["vend"]["len"] == len(want) and f["vend"]["sum"] == sum(want) & 0xFFFFFFFF, "len/sum mismatch")
        return "44 x 1390 B synthetic frame byte-exact over serial (%.1fs)" % (f["ts"] - t0)

    # ---- emulator
    def t_emulator(self):
        self.emu_reset()
        i = self.emu.info()
        self.emu_mac = i["mac"]
        check(i["nrfok"] == 1, "emulator has no working nRF24, nRF tests can't run")
        return "%s mac=%s ssid=%r nrf=%s" % (i["fw"], i["mac"], i["ssid"], "ok" if i["nrfok"] else "missing")

    # ---- Wi-Fi
    def t_wifi_lock(self):
        self.pcb.command(cp.SET_CHANNEL, bytes([0]))
        self.emu.cmd("video on")
        dt = self.wait_lock(6)
        self.metrics["time_to_lock_s"] = round(dt, 2)
        return "locked on ch 6 in %.1fs (payload-only detection)" % dt

    def t_wifi_source(self):
        t0 = time.monotonic()
        m = self.pcb.wait(lambda e: e["type"] == cp.SOURCE and e["m"]["mac"] == self.emu_mac
                          and e["m"]["flags"] & 0x02, 8, since=t0)
        check(m is not None, "no confirmed SOURCE for the emulator's MAC %s" % self.emu_mac)
        time.sleep(2.5)                      # the SSID label needs a beacon (every ~1 s)
        m = [e["m"] for e in self.pcb.since(t0, cp.SOURCE) if e["m"]["mac"] == self.emu_mac][-1]
        label = "SSID label set" if m["flags"] & 1 else \
            "SSID label NOT set (labels cleared since the PCB booted? power-cycle it)"
        check(m["ch"] == 6, "SOURCE ch %d" % m["ch"])
        check(-95 < m["rssi"] < 0, "rssi %d" % m["rssi"])
        return "source %s confirmed, %s, ch %d, rssi %d dBm" % (m["mac"], label, m["ch"], m["rssi"])

    def t_wifi_video(self):
        secs = 8 if self.quick else 15
        self.emu.cmd("retry 1")              # like the drone, which retransmits until ACKed
        time.sleep(1)
        t0 = time.monotonic()
        time.sleep(secs)
        fr = [f for f in self.pcb.frames_since(t0) if f["vend"]["ctr"] != 200]
        check(len(fr) >= secs, "only %d frames in %ds" % (len(fr), secs))
        full = [f for f in fr if not f["vend"]["flags"] & 1]
        bad = []
        for f in full:
            v = f["vend"]
            want = self.expect[v["ctr"] % emu_frames.EMU_NFRAMES]
            if f["missing"] or f["data"] != want or v["len"] != len(want) or v["sum"] != sum(want) & 0xFFFFFFFF \
                    or v["src"] != self.emu_mac or v["cnt"] != 44 or v["got"] != 44:
                bad.append(v["frameId"])
        check(full, "no complete frames (all %d partial)" % len(fr))
        check(not bad, "%d of %d complete frames differ from the transmitted capture: ids %s"
              % (len(bad), len(full), bad[:8]))
        # JPEG sanity on one frame: info block + SOI ... EOI, length field matches
        d = full[-1]["data"]
        jl = struct.unpack_from("<I", d, 16)[0]
        check(d[:4] == b"\x00\x00\x01\xa1" and d[44:47] == b"\xff\xd8\xff" and d.endswith(b"\xff\xd9"),
              "frame isn't info block + JPEG")
        check(jl == len(d) - 44, "info-block JPEG length %d vs %d" % (jl, len(d) - 44))
        for k, f in enumerate(full[:3]):
            open(os.path.join(self.out, "frame_%d_ctr%d.jpg" % (k, f["vend"]["ctr"])), "wb").write(f["data"][44:])
        fps = len(fr) / secs
        self.emu.cmd("retry 0")
        self.metrics["serial_video_fps"] = round(fps, 2)
        self.metrics["complete_frames_pct_retry1"] = round(100 * len(full) / len(fr), 1)
        check(len(full) >= 0.3 * len(fr), "only %d of %d frames complete with retries on" % (len(full), len(fr)))
        return "%d frames sent over serial (%.2f fps), %d complete, all byte-identical to the capture" % (
            len(fr), fps, len(full))

    def t_wifi_reception(self):
        a = self.emu.info()
        t0 = time.monotonic()
        time.sleep(10.5)
        b = self.emu.info()
        st = self.pcb.stats(t0 + 1.0)
        sent = (b["pkts"] - a["pkts"]) * len(st) / 10.0
        got = sum(m["vidPkts"] for m in st)
        rate = got / sent if sent else 0
        rssi = [m["rssi"] for m in st if m["vidPkts"]]
        gap = sum(m["seqGap"] for m in st)
        fd = sum(m["fdone"] for m in st)
        fa = sum(m["fabandon"] for m in st)
        self.metrics.update(reception_pct=round(100 * rate, 1), frames_done=fd, frames_abandoned=fa)
        check(100 * rate >= DEVKIT_SEQ_CAPTURE - 6, "PCB heard %.1f%% of video packets (%d of ~%d); the devkit "
              "caught %.1f%% from the real drone" % (100 * rate, got, sent, DEVKIT_SEQ_CAPTURE))
        check(all(m["lock"] == 1 for m in st), "lock dropped during the window")
        return ("first-attempt capture %.1f%% of %d pkts (devkit vs real drone: %.1f%%), no retries: "
                "%d frames complete / %d abandoned, rssi %s..%s dBm, seqGap %d") % (
            100 * rate, sent, DEVKIT_SEQ_CAPTURE, fd, fa, min(rssi), max(rssi), gap)

    def t_wifi_udp(self):
        self.emu.cmd("status on")
        t0 = time.monotonic()
        time.sleep(6)
        self.emu.cmd("status off")
        w = [e["m"] for e in self.pcb.since(t0, cp.WIFI_PKT)]
        st = [m for m in w if m["payload"].startswith("66")]
        ack = [m for m in w if m["payload"].startswith("ff535408")]
        hb = [m for m in w if m["payload"] in ("09ac100a02", "08ac100a02")]
        check(len(st) >= 20, "only %d of ~30 0x66 status packets forwarded" % len(st))
        check(len(ack) >= 8, "only %d of ~12 acks forwarded" % len(ack))
        check(len(hb) >= 16, "only %d of ~24 phone heartbeats forwarded" % len(hb))
        s = st[0]
        check(bytes.fromhex(s["payload"]) == bytes([0x66, 37, 0, 0, 0, 0, 0, 0, 0, 37]), "status payload %s" % s["payload"])
        check((s["srcIp"], s["dstIp"], s["sport"], s["dport"], s["ds"]) == ("172.16.10.1", "172.16.10.2", 63922, 8081, 2),
              "status header %s" % s)
        check(s["addr2"] == self.emu_mac, "status addr2 %s" % s["addr2"])
        h = hb[0]
        check((h["ds"], h["addr2"], h["dport"], h["dstIp"]) == (1, PHONE_MAC, 8080, "172.16.10.1"), "heartbeat header %s" % h)
        xx = [int(m["payload"][8:10], 16) for m in ack]
        check(all((b - a) & 0xFF in (1, 2) for a, b in zip(xx, xx[1:])), "ack counter jumps: %s" % xx)
        check(not any(m["payload"].startswith("4040") for m in w), "video leaked into WIFI_PKT")
        return "forwarded %d status (66 25 ..), %d acks, %d heartbeats (ToDS from %s); headers exact" % (
            len(st), len(ack), len(hb), PHONE_MAC)

    def t_wifi_partial(self):
        self.emu.cmd("retry 1")
        self.emu.cmd("loss 30")
        t0 = time.monotonic()
        e = self.pcb.wait(lambda e: e["type"] == cp.VIDEO_END and e["m"]["flags"] & 1, 8, since=t0)
        time.sleep(4)
        self.emu.cmd("loss -1")
        self.emu.cmd("retry 0")
        check(e is not None, "no partial frame reported with packet 30 always missing")
        parts = [f for f in self.pcb.frames_since(t0) if f["vend"]["flags"] & 1]
        full = [f for f in self.pcb.frames_since(t0) if not f["vend"]["flags"] & 1 and f["vend"]["ctr"] != 200]
        check(not full, "%d frames reported complete although packet 30 was never sent" % len(full))
        for f in parts:
            v = f["vend"]
            want = emu_frames.frame_payload(self.expect_pkts[v["ctr"] % emu_frames.EMU_NFRAMES], v["got"])
            check(0 < v["got"] <= 30 and v["cnt"] == 44, "partial got=%d cnt=%d (want <=30/44)" % (v["got"], v["cnt"]))
            check(f["data"] == want, "partial prefix bytes differ (frame %d)" % v["frameId"])
        st = self.pcb.stats(t0 + 1)
        check(sum(m["fabandon"] for m in st) > 0, "fabandon counter didn't move")
        return "packet 30 withheld: %d partial frames (got %s of 44), prefixes byte-exact, none marked complete" % (
            len(parts), sorted({f["vend"]["got"] for f in parts}))

    def t_wifi_snaps(self):
        self.pcb.command(cp.SNAPS, bytes([0]))
        time.sleep(1.0)
        t0 = time.monotonic()
        time.sleep(3)
        ends = [e for e in self.pcb.since(t0, cp.VIDEO_END)]
        vid = sum(m["vidPkts"] for m in self.pcb.stats(t0))
        self.pcb.command(cp.SNAPS, bytes([1]))
        check(not ends, "%d frames sent with SNAPS off" % len(ends))
        check(vid > 0, "no video counted with SNAPS off")
        t1 = time.monotonic()
        check(self.pcb.wait(lambda e: e["type"] == cp.VIDEO_END, 6, since=t1), "video didn't resume after SNAPS on")
        return "SNAPS off: 0 frames, %d pkts still counted; resumed after SNAPS on" % vid

    def t_wifi_manual(self):
        self.pcb.command(cp.SET_CHANNEL, bytes([1]))
        time.sleep(1.2)
        t0 = time.monotonic()
        time.sleep(3)
        st = self.pcb.stats(t0)
        check(all(m["lock"] == 2 and m["ch"] == 1 for m in st), "manual ch 1: %s" % [(m["lock"], m["ch"]) for m in st])
        wrong = sum(m["vidPkts"] for m in st)
        self.pcb.command(cp.SET_CHANNEL, bytes([6]))
        time.sleep(1.2)
        t1 = time.monotonic()
        time.sleep(3)
        right = sum(m["vidPkts"] for m in self.pcb.stats(t1))
        self.pcb.command(cp.SET_CHANNEL, bytes([0]))
        check(wrong == 0, "%d video pkts heard on the wrong channel" % wrong)
        check(right > 100, "only %d video pkts on manual ch 6" % right)
        self.wait_lock(6)
        return "manual ch 1: lock=2, 0 pkts; manual ch 6: %d pkts; auto relocked" % right

    def t_wifi_lost(self):
        if not self.caps & 2:
            return self.wifi_lost_unpinned()
        # With U3 up, drone_console 1.1 pins the first drone: losing it means waiting on
        # its channel (lock 4), never rescanning for another one.
        self.emu.cmd("video off")
        t0 = time.monotonic()
        e = self.pcb.wait(lambda e: e["type"] == cp.LOG and "selected source lost" in e["m"]["text"],
                          LOST_MS + 4, since=t0)
        check(e is not None, "no 'selected source lost' LOG within %.0fs" % (LOST_MS + 4))
        dt = e["ts"] - t0
        time.sleep(2.5)
        st = self.pcb.stats(e["ts"] + 0.5)
        chs = {m["ch"] for m in st}
        check(chs == {6}, "left the selected drone's channel after loss (channels %s)" % chs)
        check(all(m["lock"] == 4 for m in st), "STATS.lock not 4 while lost: %s" % sorted({m["lock"] for m in st}))
        src = self.source(e["ts"])
        check(src is not None and src["flags"] & 0x30 == 0x30, "SOURCE not marked selected+lost: %s" % src)
        self.emu.cmd("video on")
        relock = self.wait_lock(6)
        return "video off -> lost after %.1fs, stayed on ch 6 with lock 4, resumed %.1fs after video on" % (dt, relock)

    def wifi_lost_unpinned(self):
        # Single chip (no U3): nothing is pinned, so loss means rescanning, as before 1.1.
        self.emu.cmd("video off")
        t0 = time.monotonic()
        e = self.pcb.wait(lambda e: e["type"] == cp.LOG and "video lost" in e["m"]["text"], LOST_MS + 4, since=t0)
        check(e is not None, "no 'video lost' LOG within %.0fs" % (LOST_MS + 4))
        dt = e["ts"] - t0
        time.sleep(2.5)
        chs = {m["ch"] for m in self.pcb.stats(e["ts"] + 0.5)}
        check(len(chs) >= 2, "not rescanning after loss (channels %s)" % chs)
        self.emu.cmd("video on")
        relock = self.wait_lock(6)
        return "no scanner: video off -> 'video lost' after %.1fs, rescanned %s, relocked %.1fs after video on" % (
            dt, sorted(chs), relock)

    # ---- scanner (U3) + selection
    def emu_streaming(self, ch=6):
        """Emulator streaming video on ch, PCB on auto channel, nothing pinned."""
        self.emu.cmd("ch %d" % ch)
        self.emu.cmd("video on")
        self.pcb.command(cp.SET_CHANNEL, bytes([0]))
        # Pin the emulator explicitly: another drone in range (e.g. the real one) may be
        # the first U3 reports, and U2 auto-pins only while U3 is up anyway.
        check(self.pcb.command(cp.SELECT_SOURCE, cp.pack_select(self.emu_mac, ch)) == 0, "SELECT_SOURCE not acked")
        self.wait_lock(ch, timeout=LOST_MS + 20)

    def scan(self, t0, pred, timeout):
        e = self.pcb.wait(lambda e: e["type"] == cp.SCAN and e["m"]["mac"] == self.emu_mac and pred(e["m"]),
                          timeout, since=t0)
        return e["m"] if e else None

    def t_scan_present(self):
        self.need_scanner()
        self.emu_streaming()
        self.emu.cmd("ch 11")
        self.emu.cmd("video on")
        t0 = time.monotonic()
        m = self.scan(t0, lambda m: m["ch"] == 11, 6)
        check(m is not None, "no SCAN for the emulator on ch 11 within 6s")
        dt = time.monotonic() - t0
        self.wait_lock(11, timeout=LOST_MS + 20)
        self.emu.cmd("ch 6")
        self.wait_lock(6, timeout=LOST_MS + 20)
        return "SCAN %s ch 11 rssi %d ssid %r after %.1fs" % (m["mac"], m["rssi"], m["ssid"], dt)

    def t_scan_channel_follow(self):
        self.need_scanner()
        self.emu_streaming()
        self.emu.cmd("ch 3")
        t0 = time.monotonic()
        m = self.scan(t0, lambda m: m["ch"] == 3, 6)
        check(m is not None, "SCAN channel didn't follow the emulator to ch 3 within 6s")
        dt = time.monotonic() - t0
        self.emu.cmd("ch 6")
        self.wait_lock(6, timeout=LOST_MS + 20)
        return "SCAN reported ch 3 %.1fs after the move" % dt

    def t_select_lost_resume(self):
        self.emu_streaming()
        self.emu.cmd("video off")
        lost = self.pcb.wait_stats(lambda m: m["lock"] == 4, LOST_MS + 2)
        check(lost is not None, "STATS.lock never became 4 after video off")
        t0 = time.monotonic()
        self.emu.cmd("video on")
        m = self.pcb.wait_stats(lambda m: m["lock"] == 1 and m["ch"] == 6, 6)
        check(m is not None, "didn't resume within 6s of video on (no command sent)")
        fr = self.pcb.wait(lambda e: e["type"] == cp.VIDEO_END and e["m"]["src"] == self.emu_mac, 6, since=t0)
        check(fr is not None, "no video frames after resume")
        return "lost (lock 4) then resumed %.1fs after video on, without a command" % (fr["ts"] - t0)

    def t_select_follow_channel(self):
        self.need_scanner()
        self.emu_streaming()
        self.emu.cmd("video off")
        check(self.pcb.wait_stats(lambda m: m["lock"] == 4, LOST_MS + 2) is not None, "not lost after video off")
        t0 = time.monotonic()
        self.emu.cmd("ch 9")
        self.emu.cmd("video on")
        m = self.pcb.wait_stats(lambda m: m["ch"] == 9 and m["lock"] == 1, 8)
        check(m is not None, "U2 didn't follow the lost drone to ch 9 within 8s")
        dt = time.monotonic() - t0
        self.emu.cmd("ch 6")
        self.wait_lock(6, timeout=LOST_MS + 20)
        return "lost on ch 6, U3 found it on ch 9, U2 retuned and resumed in %.1fs" % dt

    def t_select_other_mac(self):
        self.emu_streaming()
        fake = "02:00:00:00:00:99"
        check(self.pcb.command(cp.SELECT_SOURCE, cp.pack_select(fake, 6)) == 0, "SELECT_SOURCE not acked")
        check(self.pcb.command(cp.SELECT_SOURCE, b"\x01\x02") == 2, "short SELECT_SOURCE not rejected as BADARG")
        t0 = time.monotonic()
        time.sleep(6.5)
        vend = [e for e in self.pcb.since(t0 + 0.5, cp.VIDEO_END) if e["m"]["src"] == self.emu_mac]
        wifi = [e for e in self.pcb.since(t0 + 0.5, cp.WIFI_PKT)
                if self.emu_mac in (e["m"]["addr1"], e["m"]["addr2"], e["m"]["addr3"])]
        lock = [m["lock"] for m in self.pcb.stats(t0 + 5.5)]
        check(not vend, "%d frames from the emulator while another MAC was selected" % len(vend))
        check(not wifi, "%d WIFI_PKTs from the emulator while another MAC was selected" % len(wifi))
        check(lock and all(l == 4 for l in lock), "STATS.lock %s, expected 4 (selected source lost)" % lock)
        src = self.pcb.wait(lambda e: e["type"] == cp.SOURCE and e["m"]["mac"] == fake and e["m"]["flags"] & 0x30 == 0x30,
                            2, since=t0)
        check(src is not None, "no selected+lost SOURCE for the absent MAC")
        check(self.pcb.command(cp.SELECT_SOURCE, cp.pack_select(self.emu_mac, 6)) == 0, "re-select not acked")
        t1 = time.monotonic()
        fr = self.pcb.wait(lambda e: e["type"] == cp.VIDEO_END and e["m"]["src"] == self.emu_mac, 6, since=t1)
        check(fr is not None, "no video within 6s of selecting the emulator again")
        return "other MAC: 0 frames, 0 Wi-Fi pkts, lock 4; emulator video back %.1fs after re-select" % (fr["ts"] - t1)

    def t_select_clear(self):
        self.need_scanner()                  # auto-pin after clearing needs U3
        check(self.pcb.command(cp.SELECT_SOURCE, bytes(7)) == 0, "clearing SELECT_SOURCE not acked")
        t0 = time.monotonic()
        # Some drone (the emulator, or another one in range) is pinned again automatically.
        e = self.pcb.wait(lambda e: e["type"] == cp.SOURCE and e["m"]["flags"] & 0x10, 6, since=t0)
        check(e is not None, "nothing auto-selected within 6s of clearing")
        return "cleared; %s auto-selected again after %.1fs" % (e["m"]["mac"], e["ts"] - t0)

    def t_scanner_absent(self):
        check(not self.caps & 2, "caps bit1 set: hold U3 in reset (SW2 + EN) or disconnect IO33 for this test")
        return "caps bit1 clear; " + self.t_wifi_lock()

    def t_wifi_channels(self):
        chans = (1, 13, 6) if self.quick else (1, 11, 13, 3, 6)
        times = {}
        for ch in chans:
            self.emu.cmd("ch %d" % ch)
            times[ch] = round(self.wait_lock(ch, timeout=LOST_MS + 20), 1)
        self.metrics["relock_s"] = times
        return "followed the drone to each channel; relock (incl. 5s loss timeout): %s" % times

    def t_wifi_clear_labels(self):
        check(self.pcb.command(cp.CLEAR_LABELS) == 0, "CLEAR_LABELS not acked")
        time.sleep(1.2)
        t0 = time.monotonic()
        m = self.source(t0)
        check(m is not None, "source lost after CLEAR_LABELS")
        check(not m["flags"] & 1, "SSID label still set")
        check(m["flags"] & 2, "source no longer confirmed")
        return "label cleared, source still detected by payload alone (labels return on PCB reboot)"

    # ---- nRF
    def t_nrf_bind(self):
        self.need_nrf()
        self.emu.cmd("ch 1")
        self.emu.cmd("nrf bind")
        t0 = time.monotonic()
        time.sleep(3)
        self.emu.cmd("nrf off")
        fr = [f for f in self.nrf_frames(t0) if f["pl"] is not None]
        want = bytearray([0x00, 40, 0x00, 0, 54, 61, 65, 63, 0, 0, 0x40, 0, 0xa5, 0, 0xa4, 0xad])
        s = want[1] + sum(want[4:13])
        want[3], want[13] = 4 * (s >> 8), s & 0xFF
        check(len(fr) >= 50, "only %d valid bind frames" % len(fr))
        check(all(f["ch"] == 40 for f in fr), "bind heard off ch 40")
        check(all(f["pl"] == bytes(want) for f in fr), "bind payload differs: %s" % fr[0]["pl"].hex())
        return "%d bind packets on ch 40, payload %s (hop list 54,61,65,63)" % (len(fr), bytes(want).hex())

    def t_nrf_hop(self):
        self.need_nrf()
        self.emu.cmd("nrf remote")
        time.sleep(1)
        t0 = time.monotonic()
        time.sleep(4)
        allf = self.nrf_frames(t0)
        fr = [f for f in allf if f["pl"] and f["pl"][0] == 0xE2]
        hops = sum(1 for f in allf if f["flags"] & 2)
        st = self.pcb.stats(t0 + 1)
        valid = sum(m["nrfValid"] for m in st) / max(1, len(st))
        check(len(fr) >= 200, "only %d e2 frames in 4 s" % len(fr))
        check({f["ch"] for f in fr} == set(HOPS), "channels heard %s" % sorted({f["ch"] for f in fr}))
        bad = [f for f in fr if f["pl"][1] != NEXT_HOP[f["ch"]]]
        check(not bad, "%d frames whose next-hop byte doesn't follow the channel" % len(bad))
        check(len(allf) - len([f for f in allf if f["pl"]]) <= len(allf) * 0.05, "too many undecodable frames")
        self.metrics["nrf_valid_per_s"] = round(valid, 1)
        return "%d e2 frames on %s, next-hop bytes consistent, %.0f valid/s, %d hop retunes" % (
            len(fr), list(HOPS), valid, hops)

    def t_nrf_telemetry(self):
        self.need_nrf()
        tele = bytearray.fromhex("a0170000000006001fe271002000a4ad")    # flying (b6=06), takeoff event (b11=20)
        self.emu.cmd("a0 " + tele.hex())
        self.emu.cmd("nrf both")
        time.sleep(1)
        t0 = time.monotonic()
        time.sleep(3)
        fr = self.nrf_frames(t0)
        a0 = [f for f in fr if f["pl"] and f["pl"][0] == 0xA0]
        empty = [f for f in fr if f["pl"] is not None and len(f["pl"]) == 0]
        tele[13] = (tele[1] + sum(tele[4:13])) & 0xFF
        check(len(a0) >= 50, "only %d a0 frames" % len(a0))
        check(all(f["pl"] == bytes(tele) for f in a0), "a0 payload differs: %s" % a0[0]["pl"].hex())
        check(empty, "no empty drone acks decoded")
        self.emu.cmd("a0 a017000000000400" + "1fe27100008da4ad")
        return "%d a0 telemetry (flight state 06, takeoff flag) + %d empty acks, byte-exact" % (len(a0), len(empty))

    def t_nrf_controls(self):
        self.need_nrf()
        rest = "808080800000400000"
        cases = [("throttle up", "ff8080800000400000"), ("throttle down", "018080800000400000"),
                 ("yaw left", "804180800000400000"), ("pitch fwd", "8080c1800000400000"),
                 ("roll right", "808080c10000400000"), ("headless", "808080804000400000"),
                 ("photo", "808080800040400000"), ("record", "808080800080400000"),
                 ("gyro calibrate", "8080808000 00c00000".replace(" ", "")), ("flip armed", "808080800000400100"),
                 ("high speed rot", "808080800000408000"), ("speed 2", "808080800000400001"),
                 ("speed 3", "808080800000400002"), ("takeoff/land", "80808080000040000c"),
                 ("tilt down", "808080800000400040"), ("tilt up", "808080800000400020"),
                 ("circle fly", "808080800000400080"), ("emergency stop", "808080800000400010"),
                 ("checksum hi 0c", "ffffffff00004000c0")]
        self.emu.cmd("nrf remote")
        res = []
        for name, hx in cases:
            self.emu.cmd("e2 " + hx)
            time.sleep(0.25)
            t0 = time.monotonic()
            time.sleep(0.3)
            fr = [f for f in self.nrf_frames(t0) if f["pl"] and f["pl"][0] == 0xE2]
            ctrl = bytes.fromhex(hx)
            ok = fr and all(f["pl"][4:13] == ctrl and f["pl"][13] == nrf_decode.checksum(f["pl"])
                            and f["pl"][3] == 4 * ((f["pl"][1] + sum(f["pl"][4:13])) >> 8) for f in fr)
            res.append((name, len(fr), bool(ok)))
        self.emu.cmd("e2 " + rest)
        self.emu.cmd("nrf off")
        bad = [r for r in res if not r[2]]
        check(not bad, "controls not decoded: %s" % bad)
        return "all %d controls decoded with valid checksums (%s frames each)" % (
            len(res), "/".join(str(r[1]) for r in res))

    def t_nrf_loss(self):
        self.need_nrf()
        self.emu.cmd("nrf off")
        time.sleep(1.5)
        t0 = time.monotonic()
        time.sleep(3)
        st = self.pcb.stats(t0)
        check(sum(m["nrfPkts"] for m in st) == 0, "packets with the remote off")
        chs = {m["nrfCh"] for m in st}
        check(len(chs) >= 2, "not searching after link loss (nrfCh %s)" % chs)
        return "remote off: 0 pkts, searching channels %s" % sorted(chs)

    def t_coexist(self):
        self.need_nrf()
        self.emu.cmd("ch 1")
        self.emu.cmd("video on")
        self.wait_lock(1)
        self.emu.cmd("nrf both")
        time.sleep(1)
        t0 = time.monotonic()
        time.sleep(5)
        st = self.pcb.stats(t0)
        fr = self.pcb.frames_since(t0)
        self.emu.cmd("nrf off")
        vid, nv = sum(m["vidPkts"] for m in st), sum(m["nrfValid"] for m in st)
        check(vid > 500 and nv > 200 and fr, "vid=%d nrfValid=%d frames=%d" % (vid, nv, len(fr)))
        return "Wi-Fi video + nRF together: %d video pkts, %d frames, %d valid nRF" % (vid, len(fr), nv)

    def t_controller_survey(self):
        self.need_nrf(follow=False)
        if not self.caps & 4:
            raise Skip("requires controller discovery firmware on U2 (caps bit2)")

        key = bytes.fromhex("ccddeedd") + bytes(HOPS)

        def emulator_row(row):
            return bytes.fromhex(row["address"]) + bytes(row["hops"]) == key

        def wait_snapshot(mode, pred, timeout):
            def matches(e):
                m = e["m"]
                return (m["t"] == "nrfSurvey" and m["mode"] == mode and pred(m))
            return self.pcb.wait(matches, timeout)

        # Start in mid-stream. No bind packet is needed or requested.
        self.emu.cmd("nrf remote")
        try:
            check(self.pcb.command(cp.SELECT_CONTROLLER) == 0, "resume survey refused")
            found = wait_snapshot(0, lambda m: any(emulator_row(r) and r["ageMs"] < 1000
                                                   for r in m["rows"]), 15)
            check(found, "no fresh row for already-hopping emulator in 15s")
            check(self.pcb.command(cp.SELECT_CONTROLLER, key) == 0, "lock refused")
            selected = lambda m: emulator_row(m["rows"][m["selectedIndex"]])
            check(wait_snapshot(1, selected, 3), "snapshot did not confirm emulator lock")
            check(self.pcb.wait(lambda e: e["type"] == cp.NRF_PKT and e["m"]["flags"] & 0x0c == 0x0c, 3),
                  "no packet attributed to the lock")
            self.emu.cmd("nrf off")
            check(wait_snapshot(1, lambda m: selected(m) and m["rows"][m["selectedIndex"]]["ageMs"] >= 1000, 5),
                  "silence did not age the selected link in place")
        finally:
            self.emu.cmd("nrf off")
            check(self.pcb.command(cp.SELECT_CONTROLLER) == 0, "unlock refused")
        check(wait_snapshot(0, lambda m: m["selectedIndex"] == 255, 3), "survey did not resume")
        return "discovered already-bound emulator; locked, aged in place on loss, resumed survey"

    TESTS = [
        ("pcb_hello", t_hello), ("pcb_commands", t_commands), ("pcb_stats_stream", t_stats_stream),
        ("pcb_selftest", t_selftest), ("emulator", t_emulator),
        ("wifi_lock", t_wifi_lock), ("wifi_source", t_wifi_source), ("wifi_video", t_wifi_video),
        ("wifi_reception", t_wifi_reception), ("wifi_udp_forward", t_wifi_udp), ("wifi_partial", t_wifi_partial),
        ("wifi_snaps", t_wifi_snaps), ("wifi_manual_channel", t_wifi_manual), ("wifi_video_lost", t_wifi_lost),
        ("wifi_channels", t_wifi_channels),
        ("scan_present", t_scan_present), ("scan_channel_follow", t_scan_channel_follow),
        ("select_lost_resume", t_select_lost_resume), ("select_follow_channel", t_select_follow_channel),
        ("select_other_mac", t_select_other_mac), ("select_clear", t_select_clear),
        ("scanner_absent", t_scanner_absent),            # only with --no-scanner
        ("nrf_bind", t_nrf_bind), ("nrf_hop_follow", t_nrf_hop), ("nrf_telemetry", t_nrf_telemetry),
        ("nrf_controls", t_nrf_controls), ("nrf_link_loss", t_nrf_loss), ("nrf_wifi_coexist", t_coexist),
        ("controller_survey", t_controller_survey),
        ("wifi_clear_labels", t_wifi_clear_labels),      # last: labels only come back on a PCB reboot
    ]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pcb", default=PCB_PORT)
    ap.add_argument("--emu", default=EMU_PORT)
    ap.add_argument("--quick", action="store_true", help="shorter windows, fewer channels")
    ap.add_argument("--only", help="comma-separated test names or name prefixes, e.g. scan,select "
                                   "(pcb_hello and emulator always run)")
    ap.add_argument("--no-scanner", action="store_true",
                    help="U3 is held in reset / IO33 disconnected: run scanner_absent")
    ap.add_argument("--clear-labels", action="store_true",
                    help="also run wifi_clear_labels (the PCB keeps no SSID label until it is power-cycled)")
    a = ap.parse_args()

    out = os.path.join(emu_frames.ROOT, "captures", time.strftime("pcb_rx_test_%Y%m%d_%H%M%S"))
    os.makedirs(out)
    logf = open(os.path.join(out, "events.log"), "w")
    t_start = time.monotonic()

    def log(msg):
        logf.write("%8.3f %s\n" % (time.monotonic() - t_start, msg))
        logf.flush()

    pcb, emu = Pcb(a.pcb, log), Emu(a.emu, log)
    suite = Suite(pcb, emu, out, a.quick, log)
    only = set(a.only.split(",")) | {"pcb_hello", "emulator"} if a.only else None
    wanted = lambda name: not only or any(name.startswith(o) for o in only)  # noqa: E731
    results = []
    try:
        for name, fn in Suite.TESTS:
            if not wanted(name):
                continue
            if name == "scanner_absent" and not a.no_scanner:
                continue
            if name == "wifi_clear_labels" and not a.clear_labels:
                continue
            t0 = time.monotonic()
            log("=== %s" % name)
            try:
                detail, status = fn(suite), "PASS"
            except Skip as e:
                detail, status = str(e), "SKIP"
            except Fail as e:
                detail, status = str(e), "FAIL"
            except Exception as e:  # noqa: BLE001 - report and keep going
                detail, status = "%s: %s" % (type(e).__name__, e), "ERROR"
            dt = time.monotonic() - t0
            results.append({"test": name, "status": status, "secs": round(dt, 1), "detail": detail})
            log("%s %s: %s" % (status, name, detail))
            print("%-5s %-20s %5.1fs  %s" % (status, name, dt, detail), flush=True)
    finally:
        try:
            suite.emu_reset()
        except Exception:  # noqa: BLE001
            pass
        pcb.close()
        emu.close()
    n = collections.Counter(r["status"] for r in results)
    summary = {"pcb": a.pcb, "emu": a.emu, "caps": suite.caps, "emu_mac": suite.emu_mac,
               "counts": n, "metrics": suite.metrics, "results": results,
               "serial": {"seq_gaps": pcb.seq_gaps, "crc_errors": pcb.d.crc_errors, "cobs_errors": pcb.d.cobs_errors}}
    json.dump(summary, open(os.path.join(out, "results.json"), "w"), indent=2)
    print("\n%d passed, %d failed, %d errors, %d skipped  ->  %s" % (
        n["PASS"], n["FAIL"], n["ERROR"], n["SKIP"], os.path.relpath(out, emu_frames.ROOT)))
    print("metrics:", json.dumps(suite.metrics))
    sys.exit(1 if n["FAIL"] or n["ERROR"] else 0)


if __name__ == "__main__":
    main()
