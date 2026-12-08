"""
Horn antenna tripod mount - printed parts generator.
All dimensions in INCHES. Outputs STL files in inches (stl_inch/) and
scaled to millimetres (stl_mm/) for slicers that assume mm.

Coordinate convention for the assembly (inches):
  x = along the waveguide/horn axis, 0 at the horn flange face, + toward aperture
  y = across (horizontal, perpendicular to axis)
  z = vertical, 0 on the waveguide axis
Rail (2040 extrusion) top face sits at z = RAIL_TOP.
"""
import math, os
import numpy as np
import manifold3d as m3d
import trimesh

# ---------------- parameters (inches) ----------------
WG_W, WG_H = 3.560, 1.860          # WR340 outer
WG_LEN = 5.5                       # waveguide length incl. flanges
FL_W, FL_H, FL_T = 5.437, 3.752, 0.25   # flange outline (thickness assumed)
HORN_L, AP_W, AP_H = 15.3, 11.7, 11.3   # horn length, aperture (H-plane, E-plane)
SHEET = 0.04                       # horn sheet thickness (approx)

RAIL_TOP = -5.0                    # rail top face below axis
RAIL_W, RAIL_H, RAIL_LEN = 0.787, 1.575, 17.72  # 2040: 20 x 40 mm, 450 mm
RAIL_X0 = -6.2                     # rail rear end

LINER = 0.06                       # TPU liner thickness (1.5 mm)
CLR = 0.012                        # print clearance per side
WALL = 0.315                       # clamp wall (8 mm)
CLAMP_L = 2.0                      # clamp length along axis
SPLIT = 0.04                       # half of the split gap
EAR = 0.55                         # ear reach beyond clamp body
EAR_T = 0.40                       # ear thickness (each half)
SADDLE_X = -1.55                   # clamp centre: forward of the coax probe, behind the flange bolts

M5_CLR = 0.217                     # 5.5 mm clearance hole
M5_INSERT = 0.252                  # hole for M5 heat-set insert (6.4 mm)
INSERT_DEPTH = 0.35
M5_HEAD = 0.42                     # counterbore / washer clearance

FOOT_T = 0.315
FOOT_L = 3.6                       # along axis
FOOT_W = 2.36                      # across

PAD_W, PAD_L = 4.72, 1.97          # cradle pad (across, along)
PAD_TPU = 0.079                    # 2 mm TPU pad
CRADLE_X = 9.2                     # cradle centre position on axis

SPACER_L, SPACER_W = 3.15, 1.575
TRAY_LIP = 0.25                    # MEASURE YOUR TRAY LIP (assumed)
SPACER_H = TRAY_LIP + 0.079

POLE_D = 1.00                      # MEASURE YOUR CENTER POLE (assumed)
SEG = 96

# ---------------- derived geometry ----------------
BORE_W = WG_W + 2 * LINER + 2 * CLR
BORE_H = WG_H + 2 * LINER + 2 * CLR
BODY_W = BORE_W + 2 * WALL
BODY_H = BORE_H + 2 * WALL
E_SLOPE = math.atan((AP_H - 1.70) / (2 * HORN_L))          # horn bottom wall angle


def horn_bottom_z(x):
    """z of the outside of the horn's bottom wall at axial position x."""
    return -(0.85 + (AP_H / 2 - 0.85) * x / HORN_L) - SHEET


# ---------------- helpers ----------------
def box(sx, sy, sz, cx=0, cy=0, cz=0):
    return m3d.Manifold.cube([sx, sy, sz], center=True).translate([cx, cy, cz])


def cyl(d, h, cx=0, cy=0, cz=0, axis='z'):
    c = m3d.Manifold.cylinder(h, d / 2, d / 2, SEG, center=True)
    if axis == 'x':
        c = c.rotate([0, 90, 0])
    elif axis == 'y':
        c = c.rotate([90, 0, 0])
    return c.translate([cx, cy, cz])


def hull_of(*ms):
    pts = np.vstack([m.to_mesh().vert_properties[:, :3] for m in ms])
    return m3d.Manifold.hull_points(pts)


def to_trimesh(m):
    mesh = m.to_mesh()
    return trimesh.Trimesh(vertices=mesh.vert_properties[:, :3],
                           faces=mesh.tri_verts, process=False)


def foot_with_slots(length=FOOT_L, width=FOOT_W, slot_x=1.35, slot_half=0.25):
    """Rail foot, local frame: bottom at z=0, centred in x/y. Slotted M5 holes on centreline."""
    f = box(length, width, FOOT_T, cz=FOOT_T / 2)
    for sx in (-slot_x, slot_x):
        slot = hull_of(cyl(M5_CLR, 1, sx - slot_half, 0, 0),
                       cyl(M5_CLR, 1, sx + slot_half, 0, 0))
        f = f - slot
    return f


# ======================================================================
# Part 1+2: Saddle clamp (upper half, lower half with post & foot)
# Built in assembly-local frame: x along axis (centred on clamp), z=0 on axis.
# ======================================================================
def clamp_full_body(chamfer_below=True):
    body = box(CLAMP_L, BODY_W, BODY_H)
    ear_w = BODY_W + 2 * EAR
    ears = box(CLAMP_L, ear_w, 2 * EAR_T)
    body = body + ears
    if chamfer_below:
        # 45-degree support chamfer under the ears (lower half prints ears-up);
        # it reaches 0.2 in into the body so the union is clean (no touching edges)
        ch_lo = hull_of(box(CLAMP_L, ear_w, 0.05, cz=-EAR_T + 0.025),
                        box(CLAMP_L, BODY_W - 0.4, 0.05, cz=-EAR_T - EAR - 0.2 + 0.025))
        body = body + ch_lo
    body = body - box(CLAMP_L + 0.2, BORE_W, BORE_H)
    # small bore corner reliefs so the liner seats in the corners
    for sy in (-1, 1):
        for sz in (-1, 1):
            body = body - cyl(0.08, CLAMP_L + 0.2, 0, sy * BORE_W / 2, sz * BORE_H / 2, axis='x')
    return body


def bolt_positions():
    y = BODY_W / 2 + EAR / 2
    return [(bx, s * y) for bx in (-0.5, 0.5) for s in (-1, 1)]


def saddle_upper():
    u = clamp_full_body() ^ box(10, 20, 10, cz=5 + SPLIT)
    for bx, by in bolt_positions():
        u = u - cyl(M5_CLR, 5, bx, by, 0)
        # counterbore for screw head/washer on top of ear (ear top at z=EAR_T)
        u = u - cyl(M5_HEAD + 0.06, 3, bx, by, EAR_T + 1.5 - 0.02)
    # print orientation: split face down
    u = u.mirror([0, 0, 1])
    bb = u.bounding_box()
    return u.translate([0, 0, -bb[2]])


def saddle_lower():
    lo = clamp_full_body() ^ box(10, 20, 10, cz=-5 - SPLIT)
    for bx, by in bolt_positions():
        lo = lo - cyl(M5_INSERT, INSERT_DEPTH * 2, bx, by, -SPLIT)
    clamp_bottom = -BODY_H / 2
    foot_top = RAIL_TOP + FOOT_T
    post_h = clamp_bottom - foot_top + 0.01
    # hollow rectangular post with an internal cross rib (saves material)
    post_y = 1.575
    post = box(CLAMP_L, post_y, post_h, cz=foot_top + post_h / 2)
    inner = box(CLAMP_L - 0.5, post_y - 0.5, post_h - 0.3, cz=foot_top + post_h / 2 - 0.05)
    post = post - inner + box(0.2, post_y, post_h, cz=foot_top + post_h / 2)
    # side gussets (across direction)
    g = []
    for s in (-1, 1):
        tri = hull_of(box(CLAMP_L, 0.01, 0.01, 0, s * post_y / 2, foot_top),
                      box(CLAMP_L, 0.01, 0.01, 0, s * FOOT_W / 2, foot_top),
                      box(CLAMP_L, 0.01, 0.01, 0, s * post_y / 2, foot_top + 1.2))
        g.append(tri)
    foot = foot_with_slots().translate([0, 0, RAIL_TOP])
    part = lo + post + foot
    for gg in g:
        part = part + gg
    bb = part.bounding_box()
    return part.translate([0, 0, -bb[2]]), part


# ======================================================================
# Part 3: Horn cradle (foot + block + tilted pad face + strap slot)
# Local frame: x along axis centred on cradle position, z=0 at rail top.
# ======================================================================
def horn_cradle():
    zc = horn_bottom_z(CRADLE_X) - RAIL_TOP - PAD_TPU   # printed pad-top height at centre
    t = math.tan(E_SLOPE)
    big = 4.0
    block = box(PAD_L, PAD_W, big, cz=big / 2)
    # cutting half-space following the horn's bottom-wall slope (higher toward flange)
    cutter = box(PAD_L * 3, PAD_W + 1, big, cz=big / 2).rotate([0, math.degrees(E_SLOPE), 0]).translate([0, 0, zc])
    block = block - cutter
    # strap slot running across (y) under the pad
    slot_z = 0.45
    block = block - box(1.06, PAD_W + 1, 0.20, cz=slot_z)
    foot = foot_with_slots(width=PAD_W)
    part = block + foot
    # strap exit chamfer so the strap doesn't rub a sharp edge
    info = dict(pad_top_centre=zc, front=zc - t * PAD_L / 2, rear=zc + t * PAD_L / 2)
    return part, info


# ======================================================================
# Part 4: Tray spacer (x2)  - key on top engages the rail's 6 mm slot
# ======================================================================
def tray_spacer():
    s = box(SPACER_L, SPACER_W, SPACER_H, cz=SPACER_H / 2)
    s = s + box(SPACER_L, 0.22, 0.08, cz=SPACER_H + 0.04)   # slot key
    s = s - cyl(M5_CLR, 3, 0, 0, 0)
    return s


# ======================================================================
# Part 5: Pole clamp halves (x2 sets) - plain half and half with enclosure tab
# ======================================================================
POLE_LINER = 0.06                  # TPU grip liner in the pole clamp bore (1.5 mm)
POLE_BORE = POLE_D + 0.02 + 2 * POLE_LINER
POLE_OD = POLE_BORE + 0.47
POLE_EAR_X = POLE_OD / 2 + 0.15     # clamp-bolt axis (rev 13: was +0.20 / +0.275, pulled in to slim the clamp)
POLE_EAR_W = 2 * POLE_EAR_X + 0.36  # overall clamp width (rev 13, was +0.44 / +0.55)
POLE_TAB_PITCH = 2 * POLE_EAR_X     # housing boss spacing must match this
POLE_PLATE_Y = POLE_OD / 2 + 0.70   # tab face (bolts continue from here into the housing inserts)
POLE_CBORE_D, POLE_CBORE_T = 0.40, 0.26   # rev 13: deeper, 0.14 in flange under the head   # M5 socket head counterbore in the outer half's ears (head 8.5 mm)


def teardrop(d, L, cx, cy, cz, axis='y'):
    """Horizontal hole with a 45-degree peak on top (+z) so it prints without support."""
    c = cyl(d, L, cx, cy, cz, axis=axis)
    tip = box(0.002, L, 0.002, cx=cx, cy=cy, cz=cz + d / 2 * 1.4142) if axis == 'y' else \
        box(L, 0.002, 0.002, cx=cx, cy=cy, cz=cz + d / 2 * 1.4142)
    return hull_of(c, tip)


def pole_clamp(with_tab):
    """Half of a 1 in tall pole clamp, printed standing (pole axis vertical).
    with_tab: a solid bar runs from the ears to the housing tab, and the two M5 bolts that close the clamp
    go straight on through the bar into the housing inserts - one hole line per side, no second hole beside it."""
    h = 1.0
    ring = cyl(POLE_OD, h)
    ears = box(POLE_EAR_W, 0.40, h, cy=0.03 + 0.20)
    body = ring + ears
    if with_tab:
        body = body + box(POLE_EAR_W, POLE_PLATE_Y - 0.03, h, cy=(0.03 + POLE_PLATE_Y) / 2)
    body = body - cyl(POLE_BORE, h + 0.2)
    half = body ^ box(10, 10, 10, cy=5 + 0.03)   # y > gap
    for s in (-1, 1):                       # one plain round hole per side, straight through (no teardrop peak)
        half = half - cyl(M5_CLR, 6, s * POLE_EAR_X, 0, 0, axis='y')
        if not with_tab:                    # rev 12b: counterbore so the head sits 0.20 in deep -> M5 x 16 is long enough
            half = half - cyl(POLE_CBORE_D, 2 * POLE_CBORE_T, s * POLE_EAR_X, 0.43, 0, axis='y')
    # no lightening window: the bar is solid, so there is no thin flat web to print or clean up
    bb = half.bounding_box()
    return half.translate([0, 0, -bb[2]])


def pole_liner():
    """TPU half-sleeve that lines one clamp half and grips the pole; 8 small axial ribs on the inside."""
    h = 0.98
    r_in, r_out = (POLE_D + 0.02) / 2, POLE_BORE / 2 - 0.006
    sl = cyl(2 * r_out, h) - cyl(2 * r_in, h + 0.2)
    for k in range(8):
        a = math.radians(11 + k * 22.5)
        sl = sl + box(0.035, 0.035, h, cx=(r_in + 0.005) * math.cos(a), cy=(r_in + 0.005) * math.sin(a))
    sl = sl ^ box(10, 10, 10, cy=5 + 0.05)
    sl = sl - cyl(2 * r_in - 0.03, h + 0.2)
    bb = sl.bounding_box()
    return sl.translate([0, 0, -bb[2]])


# ======================================================================
# Part 3 (adjustable): horn cradle = base 03a + tilting pad 03b + thumbwheel 03c
#   Local frame: z = 0 on the tray, x along the horn axis (+ toward the aperture), x = 0 at the foot centre.
# ======================================================================
CR_X = 7.6
CR_FOOT_L, CR_FOOT_W = 3.6, 2.4
CR_HINGE_X, CR_HINGE_Z = 1.30, 0.45
CR_WHEEL_X = -1.30
CR_PAD_T = 0.30
CR_FIN_D = 0.49
CR_U0, CR_U1 = -3.3, 2.1
CR_BOSS_H = 0.60
CR_ROD_TOP = 1.70
M6_CLR = 0.256
M6_NUT_AF = 10.0 / 25.4
WHEEL_D, WHEEL_H = 1.25, 0.40
EMBP = 0.03


def _hex(af, h, cx=0, cy=0, cz=0):
    r = af / 2 / math.cos(math.pi / 6)
    return m3d.Manifold.cylinder(h, r, r, 6, center=True).translate([cx, cy, cz])


def cradle_base():
    f = box(CR_FOOT_L, CR_FOOT_W, FOOT_T, cz=FOOT_T / 2)
    for sy in (-0.75, 0.75):
        f = f - hull_of(cyl(M5_CLR, 1, -0.30, sy, 0), cyl(M5_CLR, 1, 0.30, sy, 0))
    f = f + box(0.44, 0.35, CR_HINGE_Z, cx=CR_HINGE_X, cz=CR_HINGE_Z / 2)
    f = f + cyl(0.44, 0.35, CR_HINGE_X, 0, CR_HINGE_Z, axis='y')
    for sx in (-1, 1):
        f = f + hull_of(box(0.01, 0.24, FOOT_T + 0.10, cx=CR_HINGE_X + sx * 0.22, cz=(FOOT_T + 0.10) / 2),
                        box(0.01, 0.24, FOOT_T, cx=CR_HINGE_X + sx * 0.55, cz=FOOT_T / 2))
    f = f - teardrop(M5_CLR, 1.0, CR_HINGE_X, 0, CR_HINGE_Z, axis='y')
    for sy in (-1, 1):
        f = f - box(0.70, 0.29, 0.30, cx=CR_HINGE_X, cy=sy * 0.32, cz=FOOT_T - 0.07 + 0.15)
    f = f + cyl(0.75, FOOT_T + 0.04, CR_WHEEL_X, 0, (FOOT_T + 0.04) / 2)
    f = f - cyl(M6_CLR, 2, CR_WHEEL_X, 0, 0)
    f = f - _hex(M6_NUT_AF + 0.012, 0.36, CR_WHEEL_X, 0, 0)
    return f


def cradle_pad():
    top = CR_FIN_D + CR_PAD_T
    plate = box(CR_U1 - CR_U0, PAD_W, CR_PAD_T, cx=(CR_U0 + CR_U1) / 2, cz=top - CR_PAD_T / 2)
    for sy in (-1.6, 1.6):
        rib = box(-0.4 - CR_U0, 0.15, 0.30 + EMBP, cx=(CR_U0 - 0.4) / 2, cy=sy, cz=CR_FIN_D - 0.15 + EMBP / 2)
        rib = rib - box(0.9, 0.3, 0.13, cx=-1.40, cy=sy, cz=CR_FIN_D - 0.065 + 0.001)
        plate = plate + rib
    for sy in (-1, 1):
        plate = plate + box(0.40, 0.25, CR_FIN_D + EMBP, cy=sy * 0.32, cz=(CR_FIN_D + EMBP) / 2) + \
            cyl(0.40, 0.25, 0, sy * 0.32, 0, axis='y')
    plate = plate - cyl(M5_CLR, 2, 0, 0, 0, axis='y')
    bu = CR_WHEEL_X - CR_HINGE_X
    boss = box(1.0, 0.9, CR_BOSS_H + EMBP, cx=bu, cz=CR_FIN_D - CR_BOSS_H / 2 + EMBP / 2)
    zc = CR_FIN_D - CR_BOSS_H + (CR_BOSS_H + 0.25) / 2 - 0.01
    pocket = hull_of(cyl(0.32, CR_BOSS_H + 0.25, bu - 0.22, 0, zc), cyl(0.32, CR_BOSS_H + 0.25, bu + 0.22, 0, zc))
    plate = plate + boss - pocket
    for sy in (-2.05, 2.05):
        plate = plate - box(0.9, 0.22, 1.0, cx=-1.40, cy=sy, cz=top)
    return plate


def cradle_pad_print():
    m = cradle_pad().mirror([0, 0, 1])
    bb = m.bounding_box()
    return m.translate([-bb[0] - (bb[3] - bb[0]) / 2, 0, -bb[2]])


def thumbwheel():
    w = cyl(WHEEL_D, WHEEL_H, cz=WHEEL_H / 2)
    for k in range(18):
        a = 2 * math.pi * k / 18
        w = w - cyl(0.14, WHEEL_H + 0.2, WHEEL_D / 2 * math.cos(a), WHEEL_D / 2 * math.sin(a), WHEEL_H / 2)
    w = w - cyl(M6_CLR, 2, 0, 0, 0)
    w = w - _hex(M6_NUT_AF + 0.012, 0.42, 0, 0, 0)
    return w


def cradle_pad_tpu_new():
    t = box(CR_U1 - CR_U0, PAD_W, PAD_TPU, cx=(CR_U1 + CR_U0) / 2, cz=PAD_TPU / 2)
    for sy in (-2.05, 2.05):
        t = t - box(0.9, 0.22, 1.0, cx=-1.40, cy=sy)
    bb = t.bounding_box()
    return t.translate([-(bb[0] + bb[3]) / 2, 0, 0])


# ======================================================================
# TPU parts: clamp liner halves, cradle pad; PETG shims
# ======================================================================
def liner_half():
    ow, oh = BORE_W - 2 * CLR, BORE_H - 2 * CLR
    sleeve = box(CLAMP_L, ow, oh) - box(CLAMP_L + 0.2, ow - 2 * LINER, oh - 2 * LINER)
    h = sleeve ^ box(10, 20, 10, cz=5 + 0.005)
    h = h.mirror([0, 0, 1])
    bb = h.bounding_box()
    return h.translate([0, 0, -bb[2]])


def cradle_pad_tpu():
    return box(PAD_L, PAD_W, PAD_TPU, cz=PAD_TPU / 2)


def shim(t):
    s = box(PAD_L, PAD_W, t, cz=t / 2)
    return s


# ---------------- reference (non-printed) geometry for the preview ----------------
def reference_parts():
    ref = {}
    wg = box(WG_LEN - 2 * FL_T, WG_W, WG_H, cx=-WG_LEN / 2)
    wg = wg - box(WG_LEN, 3.4, 1.7, cx=-WG_LEN / 2)
    fl1 = box(FL_T, FL_H if False else FL_W, FL_H, cx=-FL_T / 2)
    fl1 = box(FL_T, FL_W, FL_H, cx=-FL_T / 2) - box(1, 3.4, 1.7, cx=-FL_T / 2)
    fl2 = fl1.translate([-(WG_LEN - FL_T), 0, 0])
    ref['waveguide'] = wg + fl2
    ref['pla_flange'] = box(0.3, FL_W, FL_H, cx=0.15) - box(1, 3.4, 1.7, cx=0.15)
    # horn shell
    outer = hull_of(box(0.01, 3.4 + 2 * SHEET, 1.7 + 2 * SHEET, cx=0.3),
                    box(0.01, AP_W + 2 * SHEET, AP_H + 2 * SHEET, cx=HORN_L))
    inner = hull_of(box(0.01, 3.4, 1.7, cx=0.29),
                    box(0.01, AP_W, AP_H, cx=HORN_L + 0.02))
    ref['horn'] = outer - inner
    ref['rail'] = box(RAIL_LEN, RAIL_W, RAIL_H, cx=RAIL_X0 + RAIL_LEN / 2, cz=RAIL_TOP - RAIL_H / 2)
    return ref


def main():
    out = os.path.dirname(os.path.abspath(__file__))
    d_in = os.path.join(out, 'stl_inch'); d_mm = os.path.join(out, 'stl_mm')
    os.makedirs(d_in, exist_ok=True); os.makedirs(d_mm, exist_ok=True)

    up = saddle_upper()
    lo_print, lo_asm = saddle_lower()
    cradle, cinfo = horn_cradle()
    parts = {
        '01_saddle_clamp_upper_PETG': up,
        '02_saddle_clamp_lower_with_post_PETG': lo_print,
        '03a_cradle_base_PETG': cradle_base(),
        '03b_cradle_tilting_pad_PETG': cradle_pad_print(),
        '03c_cradle_thumbwheel_PETG': thumbwheel(),
        '05_pole_clamp_plain_half_PETG_print2': pole_clamp(False),
        # '06_pole_clamp_tab_half_PETG_print2': pole_clamp(True),   # rev 12: printed as part of housing H1
        '07_clamp_liner_half_TPU_print2': liner_half(),
        '08_cradle_pad_TPU': cradle_pad_tpu_new(),
        '12_pole_clamp_grip_liner_TPU_print4': pole_liner(),
    }
    report = []
    for name, m in parts.items():
        tm = to_trimesh(m)
        tm.export(os.path.join(d_in, name + '.stl'))
        tmm = tm.copy(); tmm.apply_scale(25.4)
        tmm.export(os.path.join(d_mm, name + '.stl'))
        ext = tm.extents
        report.append((name, ext, tm.volume, tm.is_watertight))

    # assembly meshes for preview
    asm = {}
    asm['saddle_upper'] = (clamp_full_body() ^ box(10, 20, 10, cz=5 + SPLIT)).translate([SADDLE_X, 0, 0])
    asm['saddle_lower'] = lo_asm.translate([SADDLE_X, 0, 0])
    asm['cradle'] = cradle.translate([CRADLE_X, 0, RAIL_TOP])
    sp = tray_spacer()
    for i, sx in enumerate((-4.0, 4.0)):
        asm[f'spacer{i}'] = sp.mirror([0, 0, 1]).translate([sx, 0, RAIL_TOP - RAIL_H])
    ref = reference_parts()
    return parts, report, cinfo, asm, ref


if __name__ == '__main__':
    parts, report, cinfo, asm, ref = main()
    print(f"E-plane slope: {math.degrees(E_SLOPE):.2f} deg")
    print("cradle:", {k: round(v, 3) for k, v in cinfo.items()})
    for name, ext, vol, wt in report:
        print(f"{name:45s} {ext[0]:6.2f} x {ext[1]:6.2f} x {ext[2]:6.2f} in  vol {vol:6.2f} in^3  watertight={wt}")
