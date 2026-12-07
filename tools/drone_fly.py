#!/usr/bin/env python3
"""Keyboard flight controller for the WE FONE FPV drone: live video + HUD.

    .venv/bin/python tools/drone_fly.py                 # real drone
    .venv/bin/python tools/drone_fly.py --host 127.0.0.1  # with tools/fake_drone.py

Keys:  W/S throttle   A/D yaw   Up/Down pitch   Left/Right roll
       T takeoff/land   SPACE emergency stop   1/2/3 speed   H headless
       C calibrate (landed only: keep the drone on a flat surface)
       I/K pitch trim   J/L roll trim   U/O yaw trim   0 reset trims
       R record video   Esc quit (twice while flying: sends STOP)

Trims (2 units per step, max 16 steps, like the app) are saved in
.drone_trim.json in the project folder and loaded at start.

Holding a key moves that stick to full deflection over 0.3 s. Releasing it
springs the stick back to centre (throttle too: the drone holds altitude).
Losing window focus centres every stick. Quitting while the drone is (or
might be) flying sends an emergency stop first. Everything is logged to
captures/flight_<timestamp>/.
"""
import argparse
import io
import json
import time
from pathlib import Path

import pygame

import dronelink as dl

VIDEO_W, VIDEO_H = 1184, 656
PANEL_H = 200
RAMP_S = 0.3
TIMER_WARN, TIMER_ALERT = 240, 285  # s since power-on; drone auto-offs at ~300 s
ESC_CONFIRM_S = 2.0
DEFAULT_TRIM_PATH = Path(__file__).resolve().parent.parent / ".drone_trim.json"
TRIM_KEYS = {  # key: (axis index in (roll, pitch, yaw), step)
    pygame.K_j: (0, -1), pygame.K_l: (0, +1),
    pygame.K_k: (1, -1), pygame.K_i: (1, +1),
    pygame.K_u: (2, -1), pygame.K_o: (2, +1),
}

AXIS_KEYS = {  # axis: (key for -1, key for +1)
    "throttle": (pygame.K_s, pygame.K_w),
    "yaw": (pygame.K_a, pygame.K_d),
    "pitch": (pygame.K_DOWN, pygame.K_UP),
    "roll": (pygame.K_LEFT, pygame.K_RIGHT),
}

WHITE = (235, 238, 242)
DIM = (150, 156, 166)
GREEN = (60, 200, 110)
ORANGE = (255, 160, 40)
RED = (230, 55, 55)
BG = (18, 20, 24)
PANEL = (28, 31, 37)
BOX = (0, 0, 0, 150)


class StickModel:
    """Keyboard -> smooth stick values. Values are -1..1, output 0..255."""

    AXES = ("roll", "pitch", "throttle", "yaw")

    def __init__(self):
        self.v = dict.fromkeys(self.AXES, 0.0)

    def reset(self):
        self.v = dict.fromkeys(self.AXES, 0.0)

    def update(self, dt, targets):
        step = dt / RAMP_S
        out = {}
        for a in self.AXES:
            t = targets.get(a, 0)
            cur = self.v[a]
            cur = min(t, cur + step) if cur < t else max(t, cur - step)
            self.v[a] = cur
            out[a] = max(0, min(255, round(128 + 127 * cur)))
        return out


BATT_EMPTY, BATT_FULL = 30, 42   # 0x66 byte 1 (V x10); the drone auto-landed at 30
BATT_LOW, BATT_CRITICAL = 33, 31


def battery_level(raw):
    if raw is None:
        return "unknown"
    if raw <= BATT_CRITICAL:
        return "critical"
    if raw <= BATT_LOW:
        return "low"
    return "ok"


def battery_fraction(raw):
    return max(0.0, min(1.0, (raw - BATT_EMPTY) / (BATT_FULL - BATT_EMPTY)))


def load_trim(path):
    try:
        t = json.loads(Path(path).read_text())
        return (int(t["roll"]), int(t["pitch"]), int(t["yaw"]))
    except (OSError, ValueError, KeyError, TypeError):
        return (0, 0, 0)


def save_trim(path, trim):
    Path(path).write_text(json.dumps(dict(zip(("roll", "pitch", "yaw"), trim))) + "\n")


class App:
    def __init__(self, link, log_dir=None, trim_path=DEFAULT_TRIM_PATH):
        self.link = link
        self.log_dir = log_dir
        self.trim_path = trim_path
        trim = load_trim(trim_path)
        link.set_trim(*trim)
        if any(trim):
            link.event(f"trim loaded: roll {trim[0]:+d} pitch {trim[1]:+d} yaw {trim[2]:+d}")
        self.sticks = StickModel()
        self.held = set()
        self.running = True
        self.esc_until = 0.0
        self.notice = ("", 0.0)      # transient message, shown until time
        self.frames_drawn = 0
        self._last_seq = 0
        self._video_surf = None
        self._screen = None
        self._closed = False

    # --- input ---------------------------------------------------------------
    def handle_event(self, ev):
        if ev.type == pygame.QUIT:
            self.link.event("window closed")
            self.running = False
        elif ev.type in (pygame.WINDOWFOCUSLOST, pygame.WINDOWMINIMIZED):
            self.held.clear()
            self.sticks.reset()
            self.link.set_sticks(128, 128, 128, 128)
            self.link.event("window lost focus: sticks centred")
        elif ev.type == pygame.KEYUP:
            self.held.discard(ev.key)
        elif ev.type == pygame.KEYDOWN:
            self.held.add(ev.key)
            self._on_key(ev.key)

    def _on_key(self, k):
        st = self.link.state()
        if k == pygame.K_SPACE:
            self.held.clear()
            self.sticks.reset()
            self.link.emergency_stop()
        elif k == pygame.K_t:
            if not st.link_up:
                self.flash("no link: takeoff/land ignored")
            elif not self.link.takeoff_land():
                self.flash("pulse already running")
        elif k == pygame.K_c:
            if not st.link_up:
                self.flash("no link: calibrate ignored")
            elif st.is_fly != 0:
                self.flash("calibrate only works while LANDED")
            elif not self.link.calibrate():
                self.flash("calibrate refused: another pulse is running")
        elif k in TRIM_KEYS or k == pygame.K_0:
            if k == pygame.K_0:
                trim = self.link.set_trim(0, 0, 0)
            else:
                i, step = TRIM_KEYS[k]
                t = list(st.trim)
                t[i] += step
                trim = self.link.set_trim(*t)
            try:
                save_trim(self.trim_path, trim)
            except OSError as e:
                self.flash(f"could not save trim: {e}")
            self.link.event(f"trim roll {trim[0]:+d} pitch {trim[1]:+d} yaw {trim[2]:+d}")
        elif k in (pygame.K_1, pygame.K_2, pygame.K_3):
            self.link.set_speed(k - pygame.K_1)
        elif k == pygame.K_h:
            self.link.set_headless(not st.headless)
        elif k == pygame.K_r:
            if st.recording:
                self.link.set_recording(None)
            else:
                base = self.log_dir or dl.new_log_dir()
                self.link.set_recording(base / f"video_{time.strftime('%H%M%S')}.mjpeg")
        elif k == pygame.K_ESCAPE:
            now = time.monotonic()
            if st.is_fly != 1 or now < self.esc_until:
                self.link.event("quit requested")
                self.running = False
            else:
                self.esc_until = now + ESC_CONFIRM_S

    def flash(self, msg, secs=2.0):
        self.notice = (msg, time.monotonic() + secs)
        self.link.event(msg)

    def step(self, dt):
        targets = {}
        for axis, (neg, pos) in AXIS_KEYS.items():
            targets[axis] = (pos in self.held) - (neg in self.held)
        s = self.sticks.update(dt, targets)
        self.link.set_sticks(s["roll"], s["pitch"], s["throttle"], s["yaw"])
        return s

    # --- main loop -----------------------------------------------------------
    def run(self, max_seconds=None, script=None):
        pygame.init()
        pygame.display.set_caption("WE FONE FPV - flight controller (fly in a clear area)")
        self._screen = pygame.display.set_mode((VIDEO_W, VIDEO_H + PANEL_H), pygame.RESIZABLE)
        self._fonts = {n: pygame.font.Font(None, n) for n in (20, 24, 30, 44)}
        self.flash("fly in a clear area. SPACE = emergency stop", 5.0)
        clock = pygame.time.Clock()
        t0 = time.monotonic()
        script = sorted(script or [], key=lambda x: x[0])
        try:
            while self.running:
                dt = clock.tick(60) / 1000.0
                elapsed = time.monotonic() - t0
                while script and script[0][0] <= elapsed:
                    pygame.event.post(script.pop(0)[1])
                for ev in pygame.event.get():
                    self.handle_event(ev)
                    if not self.running:
                        break
                sticks = self.step(dt)
                self.draw(sticks)
                if max_seconds and elapsed > max_seconds:
                    self.running = False
        finally:
            self.quit_now()

    def quit_now(self):
        if self._closed:
            return
        self._closed = True
        self.running = False
        self.link.close()        # sends a stop pulse first if flying / unknown
        pygame.quit()

    # --- drawing -------------------------------------------------------------
    def text(self, s, size, color, pos, anchor="topleft"):
        img = self._fonts[size].render(s, True, color)
        r = img.get_rect(**{anchor: pos})
        self._screen.blit(img, r)
        return r

    def box(self, rect):
        surf = pygame.Surface(rect.size, pygame.SRCALPHA)
        surf.fill(BOX)
        self._screen.blit(surf, rect)

    def banner(self, msg, color, y):
        w = self._screen.get_width()
        r = pygame.Rect(0, y, w, 46)
        surf = pygame.Surface(r.size, pygame.SRCALPHA)
        surf.fill((*color, 210))
        self._screen.blit(surf, r)
        self.text(msg, 30, WHITE, r.center, "center")

    def draw(self, sticks):
        scr = self._screen
        W, H = scr.get_size()
        vh = max(100, H - PANEL_H)
        scr.fill(BG)
        st = self.link.state()
        now = time.monotonic()

        # video, scaled to fit the area above the panel
        jpeg, seq = self.link.latest_frame()
        if jpeg is not None and seq != self._last_seq:
            try:
                self._video_surf = pygame.image.load(io.BytesIO(jpeg), "frame.jpg").convert()
                self._last_seq = seq
            except pygame.error:
                pass
        vrect = pygame.Rect(0, 0, W, vh)
        if self._video_surf:
            sw, sh = self._video_surf.get_size()
            scale = min(W / sw, vh / sh)
            size = (int(sw * scale), int(sh * scale))
            vrect = pygame.Rect(0, 0, *size)
            vrect.center = (W // 2, vh // 2)
            scr.blit(pygame.transform.smoothscale(self._video_surf, size), vrect)
        else:
            self.text("waiting for video...", 30, DIM, (W // 2, vh // 2), "center")

        self.draw_link_box(st)
        self.draw_battery(st, W)
        self.draw_centre(st, W, now)

        # banners (most important last = on top)
        y = vh - 50
        if not st.link_up:
            self.banner("LINK DOWN - drone is not getting commands (" +
                        (st.send_error or "no acks") + ")", RED, y)
            y -= 50
        level = battery_level(st.battery_raw)
        if st.is_fly == 1 and level == "critical":
            self.banner("BATTERY CRITICAL - drone will land itself soon", RED, y)
            y -= 50
        elif st.is_fly == 1 and level == "low":
            self.banner("BATTERY LOW - land soon (T)", ORANGE, y)
            y -= 50
        if st.flags_active == "takeoff":
            self.banner("TAKEOFF / LAND pulse", ORANGE, y)
            y -= 50
        if st.flags_active == "calibrate":
            self.banner("CALIBRATING - keep the drone still and level", ORANGE, y)
            y -= 50
        if st.flags_active == "stop":
            self.banner("EMERGENCY STOP", RED, y)
            y -= 50
        if now < self.esc_until:
            self.banner("FLYING: press Esc again to STOP and quit", ORANGE, y)
            y -= 50
        if now < self.notice[1]:
            self.banner(self.notice[0], (60, 70, 90), y)

        self.draw_panel(st, sticks, W, H, vh)
        pygame.display.flip()
        self.frames_drawn += 1

    def draw_link_box(self, st):
        r = pygame.Rect(12, 12, 250, 82)
        self.box(r)
        ok = st.link_up
        self.text("LINK OK" if ok else "LINK DOWN", 30, GREEN if ok else RED, (r.x + 10, r.y + 8))
        self.text(f"video {st.video_fps:4.1f} fps   dropped {st.dropped}", 20, WHITE, (r.x + 10, r.y + 38))
        xx = "-" if st.ack_value is None else st.ack_value
        self.text(f"acks {st.acks_per_s:4.1f}/s   XX {xx}", 20, WHITE, (r.x + 10, r.y + 58))

    def draw_battery(self, st, W):
        r = pygame.Rect(W - 232, 12, 220, 82)
        self.box(r)
        if st.battery_raw is None:
            self.text("battery ?", 30, DIM, (r.x + 10, r.y + 8))
            return
        v = st.battery_raw / 10
        frac = battery_fraction(st.battery_raw)
        color = {"ok": GREEN, "low": ORANGE, "critical": RED}[battery_level(st.battery_raw)]
        self.text(f"{v:.1f} V", 30, color, (r.x + 10, r.y + 8))
        bar = pygame.Rect(r.x + 10, r.y + 40, r.w - 20, 14)
        pygame.draw.rect(self._screen, DIM, bar, 1)
        pygame.draw.rect(self._screen, color, (bar.x + 2, bar.y + 2, int((bar.w - 4) * frac), bar.h - 4))
        self.text("auto-lands at ~3.0 V", 20, DIM, (r.x + 10, r.y + 60))

    def draw_centre(self, st, W, now):
        if st.is_fly == 1:
            label, color = "FLYING", GREEN
        elif st.is_fly == 0:
            label, color = "LANDED", DIM
        else:
            label, color = "NO STATUS", ORANGE
        r = pygame.Rect(0, 12, 300, 92)
        r.centerx = W // 2
        self.box(r)
        self.text(label, 44, color, (r.centerx, r.y + 6), "midtop")
        tags = f"SPEED {st.speed + 1}" + ("   HEADLESS" if st.headless else "")
        tr = self.text(tags, 20, WHITE, (r.centerx - (28 if st.recording else 0), r.y + 44), "midtop")
        if st.recording:
            pygame.draw.circle(self._screen, RED, (tr.right + 18, tr.centery), 5)
            self.text("REC", 20, RED, (tr.right + 26, tr.y))
        if st.connected_since and st.link_up:
            on = now - st.connected_since
            c = RED if on >= TIMER_ALERT else ORANGE if on >= TIMER_WARN else WHITE
            self.text(f"on {int(on) // 60}:{int(on) % 60:02d}  (auto-off ~5:00)", 20, c,
                      (r.centerx, r.y + 66), "midtop")

    def draw_panel(self, st, sticks, W, H, vh):
        scr = self._screen
        pygame.draw.rect(scr, PANEL, (0, vh, W, H - vh))
        size = PANEL_H - 50
        left = pygame.Rect(20, vh + 30, size, size)
        right = pygame.Rect(40 + size, vh + 30, size, size)
        self.gauge(left, sticks["yaw"], sticks["throttle"], "yaw / throttle  (A D / W S)")
        self.gauge(right, sticks["roll"], sticks["pitch"], "roll / pitch  (arrows)")

        x = right.right + 40
        takeoff = "T  land" if st.is_fly == 1 else "T  takeoff"
        lines = [takeoff + "    C  calibrate", "SPACE  EMERGENCY STOP",
                 "1 2 3  speed   H  headless   R  rec", "trim  I K pitch  J L roll  U O yaw",
                 "0  reset trim    Esc  quit"]
        for i, s in enumerate(lines):
            self.text(s, 24, RED if "STOP" in s else WHITE, (x, vh + 12 + i * 26))
        tr = st.trim
        self.text(f"trim  roll {tr[0]:+d}   pitch {tr[1]:+d}   yaw {tr[2]:+d}", 24,
                  ORANGE if any(tr) else DIM, (x, vh + 12 + 5 * 26 + 6))

        ex = x + 370
        self.text("events", 20, DIM, (ex, vh + 12))
        for i, e in enumerate(self.link.recent_events(6)):
            self.text(e[:70], 20, WHITE, (ex, vh + 34 + i * 22))

    def gauge(self, r, xv, yv, label):
        scr = self._screen
        pygame.draw.rect(scr, (45, 49, 58), r, border_radius=10)
        pygame.draw.line(scr, (70, 75, 86), r.midtop, r.midbottom)
        pygame.draw.line(scr, (70, 75, 86), r.midleft, r.midright)
        px = r.x + xv / 255 * r.w
        py = r.bottom - yv / 255 * r.h
        centred = xv == 128 and yv == 128
        pygame.draw.circle(scr, DIM if centred else ORANGE, (int(px), int(py)), 9)
        self.text(label, 20, DIM, (r.centerx, r.y - 20), "midtop")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--host", default="172.16.10.1")
    ap.add_argument("--no-log", action="store_true", help="don't write captures/flight_*")
    args = ap.parse_args()
    log_dir = None if args.no_log else dl.new_log_dir()
    link = dl.DroneLink(args.host, log_dir=log_dir)
    link.start()
    App(link, log_dir).run()
    if log_dir:
        print(f"log: {log_dir}")


if __name__ == "__main__":
    main()
