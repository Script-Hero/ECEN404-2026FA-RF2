"""
Radio housing - LAYOUT D rev 14 (door lugs: M4 through-screws with the nut hidden in a flat pocket under each lug; slim pole clamp, M5 through-bolts with nuts captured inside the back wall; door back on outside lugs, M4 screws into inserts; rev 12c had a flush door: M3 inserts in a wider flange, countersunk screws, no outside lugs; smaller clamp; shallower box-side clamp with captured M5 nuts, short screws; box-side pole clamp halves printed into the back wall; power-board top slider, plus D plug screwed to the floor per the IEC-EW-4 datasheet, no antenna holes, larger centred splitter hole,
small-board slide rails, snugger battery).  rev 9 had a power-board top slider:
formerly rev 8: battery centred left-right on the floor, power board on the BACK wall,
extra room behind the battery for a transformer up to T_MAX tall, no extension cord.
All dimensions in INCHES.  Parts H1-H4.

Real (installed) frame used for every internal feature:
  X = 0 at the inside of the LEFT wall -> IN_X at the DOOR
  Y = 0 at the inside of the FRONT wall -> IN_W at the BACK wall (pole side, clamp bosses)
  Z = 0 on the inside FLOOR -> IN_L at the inside of the TOP wall

  front column  radio board 8.5 x 2, vertical, slides in from the door edge-first on its two 2 in ends only;
                1.55 in clear between its door-facing edge and the door for the cables poking out there
  floor         battery 3 x 2 x 3.5 standing, centred left-right; small 3 x 2 power board flat on a shelf on top of it
  back wall     main power board 6.1 x 3.6, parts facing forward, own IEC-EW-4 inlet DOWN through the floor
  left strip    splitter in its own bay, input bulkhead DOWN through the floor; outputs up the left wall + ceiling
  top wall      2 SMA bulkhead holes for the antennas
  mount         4 M5 bosses on the back wall at the pole-clamp bolt pitch

Prints left wall down on the bed, door side up, no supports.  Print frame: x' = IN_L - Z, y' = Y, z' = X.
"""
import os, sys
import numpy as np
import manifold3d as m3d
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
from make_parts import box, cyl, hull_of
import make_parts as MP
import make_enclosure as A

MM = A.MM
PCB_T, SLOT, RIB_T = 0.062, 0.085, 0.10
M3_HOLE, SMA_HOLE = 0.126, 0.257
SPLIT_HOLE = 0.315                           # splitter bulkhead hole, 8 mm (rev 10, was 6.5 mm)
PLUG_SCREW_D, PLUG_SCREW_PITCH = 3.8 / 25.4, 40.0 / 25.4    # IEC-EW-4 panel cut-out: 2x dia 3.80 mm at 40 mm

T_MAX = 2.50                                 # tallest transformer the box makes room for (was 2.0)
IN_L = 8.75                                  # inside height
IN_X = 4.60                                  # inside, left wall -> door
IN_W = 7.20                                  # inside, front -> back (was 6.8; +0.4 for the taller transformer)
A.IN_L, A.IN_H, A.IN_W = IN_L, IN_X, IN_W
A.CX, A.CY = IN_L / 2, IN_W / 2
A.OUT_X1, A.OUT_Y1 = IN_L + A.WALL, IN_W + A.WALL
A.LUG_XS = (0.55, IN_L / 2, IN_L - 0.55)
A.LUG = 0.52                                 # rev 14: lugs reach 0.1 in further out so the hidden nut pocket has wall round it
LUG_NUT_AF, LUG_NUT_TOP = 0.284, IN_X - 0.20     # M4 nut 7 mm AF pocket; pocket roof 0.20 in below the door face
DOOR_STYLE = 'lugs'                          # rev 12d: back to outside lugs + M4 screws ('flush' = rev 12c countersunk M3 into the rim)
if DOOR_STYLE == 'flush':
    A.FL_OUT = 0.22                          # rev 12c: flange widened (was 0.16) so the door screws go straight into it - no outside lugs
DOOR_INS_D, DOOR_INS_DEPTH = A.M3_INSERT, 0.30   # M3 heat-set insert in the flange (4.0 mm hole)
DOOR_CLR, DOOR_CSK = 0.135, 0.26             # door: M3 clearance 3.4 mm, 90 deg countersink 6.6 mm (M3 flat head, flush)
WALL, FLOOR, EMB = A.WALL, A.FLOOR, A.EMB
FL_OUT, FL_H, LUG, LUG_W, LUG_XS = A.FL_OUT, A.FL_H, A.LUG, A.LUG_W, A.LUG_XS
_FM = (A.WALL + A.FL_OUT) / 2                # middle of the flange band, measured out from the inside face
DOOR_SCREWS = [(x, y) for x in (0.55, IN_L / 2, IN_L - 0.55) for y in (-_FM, IN_W + _FM)] + \
              [(-_FM, IN_W / 2), (IN_L + _FM, IN_W / 2)]
OUT_Y0, OUT_Y1 = A.OUT_Y0, A.OUT_Y1
GASKET_T, LID_T, LID_LIP = A.GASKET_T, A.LID_T, A.LID_LIP
LID_Z0 = IN_X + GASKET_T                     # real X of the door's inner face

P = np.array([[0, 0, -1, IN_L], [0, 1, 0, 0], [1, 0, 0, 0]], float)        # real -> print
TO_REAL = np.array([[0, 0, 1, 0], [0, 1, 0, 0], [-1, 0, 0, IN_L]], float)  # print -> real


def rb(x0, x1, y0, y1, z0, z1):
    return box(x1 - x0, y1 - y0, z1 - z0, cx=(x0 + x1) / 2, cy=(y0 + y1) / 2, cz=(z0 + z1) / 2)


def U(*ms):
    out = None
    for m in ms:
        out = m if out is None else out + m
    return out


# ---------------- contents ----------------
# radio board 8.5 x 2: vertical, plane parallel to the front wall, parts facing the back
R_Y = 0.30
R_X0, R_X1 = 1.05, 3.05
R_Z0, R_Z1 = 0.15, 8.65
RAIL_X0, RAIL_X1 = 0.95, 3.15
CABLE_CLEAR = round(IN_X - R_X1, 2)
R_PARTS = 0.70                               # GUESS tallest part incl. jumper plugs
ANT_HOLES = []                               # antenna bulkhead holes removed (rev 10)
TIE_LEFT_Y, TIE_LEFT_Z = 3.0, ()          # splitter now hangs from the top wall: no left-wall cable run
TIE_TOP = ((1.6, 1.55), (2.75, 1.55))

# main power board 6.1 x 3.6 flat on the BACK wall, parts facing the front, own inlet on the bottom edge pointing DOWN
P_SO = 0.28
P_YB = IN_W - P_SO
P_YF = P_YB - PCB_T
P_X0, P_X1 = (IN_X - 3.6) / 2, (IN_X + 3.6) / 2
P_Z0, P_Z1 = 0.02, 6.12
PLUG_X = P_X0 + 2.1                          # inlet centred 2.1 in from the board's left edge (earlier sketch)
PLUG_Y = P_YF - A.PLUG_AXIS_ABOVE_PCB
PLUG_FACE_Z = P_Z0 - A.PLUG_PROUD
PLUG_FLANGE_Z = round(PLUG_FACE_Z + 6.0 * MM, 4)  # underside of the inlet's mounting flange (datasheet: 6 mm above the face)
BUCK_Z = P_Z1 - 1.2                          # buck 1.2 in from the top short edge (GUESS: end away from the inlet)

# battery 3 x 2 x 3.5 standing on its 3 x 2 end: centred left-right, as far forward as the transformer room needs
B_X0, B_X1 = IN_X / 2 - 1.5, IN_X / 2 + 1.5
B_Y1 = round(P_YF - T_MAX - 0.06, 3)         # transformer face + 0.06 in clearance
B_Y0 = B_Y1 - 2.0
B_Z0, B_Z1 = 0.0, 3.5
CABLE_X = B_X0 + 1.66                        # cable 1.66 in from the battery's side, on its front long side
BW_T = 0.10
SNUG = 0.015                                 # battery clearance per side (was 0.03)
SH_Z0, SH_Z1 = B_Z1 + 0.02, B_Z1 + 0.17
G_PAD = 0.15                                 # small board sits this far above the shelf, in slide rails
G_X0, G_X1, G_Y0, G_Y1 = B_X0, B_X1, B_Y0, B_Y1

# splitter (GUESS body 1.9 x 1.65 x 0.55) in the strip left of the battery, input bulkhead DOWN through the floor
S_HX, S_HY = IN_X / 2, IN_W / 2              # splitter input bulkhead: middle of the top wall
S_X0, S_X1 = S_HX - 0.95, S_HX + 0.95
S_Y0, S_Y1 = S_HY - 0.275, S_HY + 0.275
S_Z1 = IN_L - 0.05
S_Z0 = S_Z1 - 1.65
PART_X0, PART_X1 = B_X0 - SNUG - 0.08, B_X0 - SNUG

BOSS_X = (IN_X / 2 - MP.POLE_TAB_PITCH / 2, IN_X / 2 + MP.POLE_TAB_PITCH / 2)
BOSS_Z = (1.75, 7.75)
POLE_YC = A.OUT_Y1 + MP.POLE_BORE / 2 + 0.08      # pole axis: rev 12b moved in close to the wall (clamp block 0.9 in deep, was 1.5)
NUT_AF, NUT_T = 0.335, 0.185                     # M5 hex nut 8 mm AF x 4 mm, with print clearance
NUT_DEPTH = 0.12                                 # (rev 12b nut slot, no longer used)
IN_BOSS_T, NUT_POCKET = 0.18, 0.165              # rev 13: inside nut boss on the back wall, hex pocket depth (M5 nut 4 mm)


def E_rb_y(d, y0, y1, x, z):
    return cyl(d, y1 - y0, x, (y0 + y1) / 2, z, axis='y')
CLAMP_GAP = 0.03                                 # half of the 0.06 in gap between the two clamp halves
OUT_X0_REAL = -A.WALL                            # outside face of the left wall = print bed

VENTS = [(1.20, 4), (5.60, 3), (IN_L - 0.20, 3)]      # front wall: (Z of top slot's top edge, slots)
BACK_VENTS = [(BUCK_Z + 0.45, 4)]                       # back wall, behind the buck


def louvres(z_top, n, back=False, slot_h=0.10, pitch=0.24, proj=0.16):
    x0, x1 = (0.45, IN_X - 0.45) if back else (0.30, IN_X - 0.35)
    cut = add = None
    for i in range(n):
        zt = z_top - i * pitch
        if back:
            c = rb(x0, x1, IN_W - 0.1, IN_W + WALL + 0.1, zt - slot_h, zt)
            y, s = OUT_Y1 - 0.01, 1
        else:
            c = rb(x0, x1, -WALL - 0.1, 0.1, zt - slot_h, zt)
            y, s = OUT_Y0 + 0.01, -1
        lip = A.yz_extrude([(y, zt + 0.02), (y + s * proj, zt + 0.02 + proj), (y + s * proj, zt + 0.08 + proj),
                            (y, zt + 0.12 + proj)], x0 - 0.05, x1 + 0.05)
        cut = c if cut is None else cut + c
        add = lip if add is None else add + lip
    return cut, add


def shell_print():
    zc = IN_X - FL_H - FL_OUT
    shell = A.loft([(0, -FLOOR), (0, zc), (FL_OUT, IN_X - FL_H), (FL_OUT, IN_X)])
    if DOOR_STYLE == 'lugs':                       # outside lugs on the door flange, 45 deg gusset under each (prints unsupported)
        for x in LUG_XS:
            for side in (-1, 1):
                wy = OUT_Y0 if side < 0 else OUT_Y1
                y_out = wy + side * (FL_OUT + LUG)
                wi = wy - side * 0.03
                lug = A.yz_extrude([(wi, IN_X - 0.001), (y_out, IN_X - 0.001), (y_out, IN_X - FL_H),
                                    (wi, IN_X - FL_H - abs(y_out - wi))], x - LUG_W / 2, x + LUG_W / 2)   # block + 45 deg gusset, one piece
                shell = shell + lug
    return shell


def lug_holes():
    return [(x, (OUT_Y0 if side < 0 else OUT_Y1) + side * (FL_OUT + A.LUG - 0.22)) for x in LUG_XS for side in (-1, 1)]


def base():
    shell = shell_print()
    cuts, lips = [], []
    for zt, n in VENTS:
        c, a = louvres(zt, n)
        cuts.append(c); lips.append(a)
    for zt, n in BACK_VENTS:
        c, a = louvres(zt, n, back=True)
        cuts.append(c); lips.append(a)
    shell = shell + U(*lips).transform(P)
    shell = shell - A.rrect(IN_L, IN_W, 0.12, 0.0, IN_X + 0.1, A.CX, A.CY)
    shell = shell - U(*cuts).transform(P)
    if DOOR_STYLE == 'lugs':
        for xs, ys in lug_holes():                 # rev 14: M4 clearance + hex nut pocket cut up into the lug from below
            shell = shell - cyl(A.M4_CLR, 2.0, xs, ys, IN_X)
            pk = m3d.CrossSection.circle(LUG_NUT_AF / 2 / 0.8660254, 6).extrude(1.0)   # corners along the lug, flats face out
            shell = shell - pk.translate([xs, ys, LUG_NUT_TOP - 1.0])
    else:
        for xs, ys in DOOR_SCREWS:                 # door screws: M3 heat-set inserts straight down into the flange
            shell = shell - cyl(DOOR_INS_D, 2 * DOOR_INS_DEPTH, xs, ys, IN_X)

    f = []
    # radio board slot: grooved rails under and over its 2 in ends only, seat bar, end stops at the far (left) end
    for s in (-1, 1):
        yr = R_Y + s * (SLOT / 2 + RIB_T / 2)
        f.append(rb(RAIL_X0 - 0.10, RAIL_X1, yr - RIB_T / 2, yr + RIB_T / 2, -EMB, R_Z0 + 0.30))
        f.append(rb(RAIL_X0 - 0.10, RAIL_X1, yr - RIB_T / 2, yr + RIB_T / 2, R_Z1 - 0.25, IN_L + EMB))
    gy0, gy1 = R_Y - SLOT / 2 - 0.01, R_Y + SLOT / 2 + 0.01
    f.append(rb(RAIL_X0 - 0.10, RAIL_X1, gy0, gy1, -EMB, R_Z0))
    f.append(rb(RAIL_X0 - 0.10, RAIL_X1, gy0, gy1, R_Z1 + 0.01, IN_L + EMB))
    f.append(rb(RAIL_X0 - 0.10, RAIL_X0, gy0, gy1, R_Z0 - 0.05, R_Z0 + 0.30))
    f.append(rb(RAIL_X0 - 0.10, RAIL_X0, gy0, gy1, R_Z1 - 0.25, R_Z1 + 0.05))
    # power board standoff strips on the back wall
    for xc in (P_X0 + 0.14, P_X1 - 0.14):
        f.append(rb(xc - 0.13, xc + 0.13, P_YB, IN_W + EMB, 0.35, P_Z1 - 0.10))
    # power board top slider (rev 11): grooved rail on the back wall along the board's top edge, open at the door end,
    # closed at the far (left) end. The groove is 0.30 in deep so the board can ride 0.25 in high over the D plug
    # bosses while sliding in, then drop onto them; the front lip keeps 0.12 in of the board's top edge captured.
    ps = rb(P_X0 - 0.10, P_X1, P_YF - 0.10, IN_W + EMB, P_Z1 - 0.12, P_Z1 + 0.42)
    ps = ps - rb(P_X0 - 0.02, IN_X, P_YF - 0.015, P_YB + 0.015, P_Z1 - 0.20, P_Z1 + 0.30)
    f.append(ps)
    # D plug: two screw bosses on the floor under the inlet's flange ears (datasheet panel holes, 40 mm apart);
    # the flange sits PLUG_FLANGE_Z above the floor, so the bosses fill that gap and the screws clamp flange -> boss -> floor
    for sx in (-1, 1):
        f.append(cyl(0.34, PLUG_FLANGE_Z + EMB, PLUG_X + sx * PLUG_SCREW_PITCH / 2, PLUG_Y, (PLUG_FLANGE_Z - EMB) / 2))
    # splitter: anti-rotation ribs either side of its body, hanging from the top wall
    for yr in (S_Y0 - 0.06, S_Y1 + 0.06):
        f.append(rb(S_HX - 0.5, S_HX + 0.5, yr - 0.04, yr + 0.04, IN_L - 0.55, IN_L + EMB))
    # battery: front wall (cable notch), low back stops, left partition (= splitter bay wall), shelf + small-board pad
    fw = rb(PART_X0, IN_X - 0.30, B_Y0 - SNUG - BW_T, B_Y0 - SNUG, -EMB, SH_Z1)
    fw = fw - rb(CABLE_X - 0.35, CABLE_X + 0.35, B_Y0 - 0.3, B_Y0 + 0.1, 0.9, 2.9)
    f.append(fw)
    f.append(rb(PART_X0, IN_X - 0.30, B_Y1 + SNUG, B_Y1 + SNUG + BW_T, -EMB, 1.2))
    f.append(rb(PART_X0, PART_X1, B_Y0 - 0.13, B_Y1 + 0.13, -EMB, SH_Z1))
    shelf = rb(PART_X0, IN_X - 0.30, B_Y0 - 0.13, B_Y1 + 0.03, SH_Z0, SH_Z1)     # stops short at the back: transformer passes under it
    # slide rails for the small board: grooved rails along its two long edges, closed at the far (left) end
    gz = SH_Z1 + G_PAD
    for ye, d in ((G_Y0, -1), (G_Y1, 1)):
        rail = rb(G_X0 - 0.12, IN_X - 0.30, min(ye + d * 0.17, ye - d * 0.10), max(ye + d * 0.17, ye - d * 0.10), SH_Z1 - EMB, gz + PCB_T + 0.20)
        rail = rail - rb(G_X0 - 0.02, IN_X, min(ye + d * 0.04, ye - d * 0.11), max(ye + d * 0.04, ye - d * 0.11), gz - 0.012, gz + PCB_T + 0.012)
        rail = rail - rb(G_X0 + 0.05, IN_X, min(ye - d * 0.11, ye - d * 0.2), max(ye - d * 0.11, ye - d * 0.2), gz + PCB_T + 0.012, gz + 1)
        if d < 0:
            rail = rail - rb(CABLE_X - 0.30, CABLE_X + 0.30, ye - 0.3, ye + 0.2, SH_Z1, gz + 1)        # battery cable passes here
        shelf = shelf + rail
    shelf = shelf - rb(CABLE_X - 0.30, CABLE_X + 0.30, B_Y0 - 0.25, B_Y0 + 0.25, SH_Z0 - 0.1, SH_Z1 + 0.5)
    f.append(shelf)
    # zip-tie mounts for the splitter -> radio coax: left wall + ceiling
    for zt in TIE_LEFT_Z:
        t = rb(-EMB, 0.28, TIE_LEFT_Y - 0.20, TIE_LEFT_Y + 0.20, zt - 0.22, zt + 0.22)
        f.append(t - rb(0.06, 0.20, TIE_LEFT_Y - 0.3, TIE_LEFT_Y + 0.3, zt - 0.10, zt + 0.10))
    for xt, yt in TIE_TOP:
        t = rb(xt - 0.22, xt + 0.22, yt - 0.20, yt + 0.20, IN_L - 0.28, IN_L + EMB)
        f.append(t - rb(xt - 0.10, xt + 0.10, yt - 0.3, yt + 0.3, IN_L - 0.20, IN_L - 0.06))
    # rev 12: the box-side pole clamp half (old part 06) is printed as part of the back wall, one per BOSS_Z.
    # Same clamp as part 06: 1 in tall, bore centred POLE_PLATE_Y off the back wall, M5 bolt line at +-POLE_EAR_X.
    # Below the bar (toward the left wall) it is filled solid down to the left wall's outside face so it is built
    # up from the print bed instead of hanging in the air.
    for zb in BOSS_Z:                         # rev 13: small inside bosses that hold the M5 nuts
        for xb in BOSS_X:
            f.append(rb(xb - 0.23, xb + 0.23, IN_W - IN_BOSS_T, IN_W + EMB, zb - 0.23, zb + 0.23))
    for zb in BOSS_Z:
        cw = MP.POLE_EAR_W
        ring = cyl(MP.POLE_OD, 1.0, IN_X / 2, POLE_YC, zb)
        bar = rb(IN_X / 2 - cw / 2, IN_X / 2 + cw / 2, OUT_Y1 - EMB, POLE_YC, zb - 0.5, zb + 0.5)
        half = (ring + bar) ^ rb(-5, 10, OUT_Y1 - EMB, POLE_YC - CLAMP_GAP, zb - 0.5, zb + 0.5)
        xl, yf = IN_X / 2 - cw / 2, POLE_YC - CLAMP_GAP        # rev 12c: 45 deg wedge under the clamp instead of a solid fill
        d = yf - OUT_Y1
        wedge = A._cs([(xl + EMB, OUT_Y1 - EMB), (xl + EMB, yf), (xl - d - EMB, OUT_Y1 - EMB)]).extrude(1.0).translate([0, 0, zb - 0.5])
        half = half + wedge
        f.append(half)
    shell = shell + U(*f).transform(P)

    h = []
    for zb in BOSS_Z:
        h.append(cyl(MP.POLE_BORE, 1.2, IN_X / 2, POLE_YC, zb))                                    # pole bore (TPU liner 12 goes in it)
        for xb in BOSS_X:                     # rev 13: M5 through-bolt from part 05, through the back wall, nut captured inside
            h.append(E_rb_y(MP.M5_CLR, IN_W - 0.5, POLE_YC + 0.1, xb, zb))
            hexp = m3d.CrossSection.circle(NUT_AF / 2 / 0.8660254, 6).extrude(NUT_POCKET).rotate([90, 0, 0])
            h.append(hexp.translate([xb, IN_W - IN_BOSS_T + NUT_POCKET, zb]))     # corner up in print -> self-supporting roof
    h.append(A.rrect(A.PLUG_CUT_W, A.PLUG_CUT_H, A.PLUG_CUT_R, -1.0, 1.5, PLUG_X, PLUG_Y))      # D plug, floor
    h.append(cyl(SPLIT_HOLE, 1.0, S_HX, S_HY, IN_L))                                           # splitter, top centre
    h.append(cyl(0.60, 0.04, S_HX, S_HY, IN_L))
    for sx in (-1, 1):                                                                        # D plug screws, floor
        h.append(cyl(PLUG_SCREW_D, 1.0, PLUG_X + sx * PLUG_SCREW_PITCH / 2, PLUG_Y, 0))
    h.append(cyl(0.12, 1.0, 3.90, 0.75, 0))                                                    # weep hole
    for xa, ya in ANT_HOLES:
        h.append(cyl(SMA_HOLE, 1.0, xa, ya, IN_L))
    shell = shell - U(*h).transform(P)
    return shell


def door():
    z0 = LID_Z0
    plate = A.rim_outline(FL_OUT + LID_LIP, z0, LID_T)
    if DOOR_STYLE == 'lugs':
        for x in LUG_XS:
            for side in (-1, 1):
                wy = OUT_Y0 if side < 0 else OUT_Y1
                y_out = wy + side * (FL_OUT + LUG)
                plate = plate + box(LUG_W, abs(y_out - wy), LID_T, cx=x, cy=(wy + y_out) / 2, cz=z0 + LID_T / 2)
    plate = plate + (A.rrect(IN_L - 0.04, IN_W - 0.04, 0.10, z0 - GASKET_T - 0.20, 0.20 + GASKET_T, A.CX, A.CY) -
                     A.rrect(IN_L - 0.24, IN_W - 0.24, 0.05, z0 - 1, 2, A.CX, A.CY))
    f = []
    for za, zb in ((R_Z0 - 0.10, R_Z0 + 0.30), (R_Z1 - 0.25, R_Z1 + 0.10)):     # close the radio slot ends
        f.append(rb(RAIL_X1 + 0.02, z0 + EMB, R_Y - 0.15, R_Y + 0.15, za, zb))
    f.append(rb(B_X1 + 0.05, z0 + EMB, B_Y0 + 0.4, B_Y1 - 0.4, 0.6, 2.9))        # battery pad boss (pad squeezes 0.01 in)
    plate = plate + U(*f).transform(P)
    zt = z0 + LID_T
    if DOOR_STYLE == 'lugs':
        for xs, ys in lug_holes():                 # door tabs over the lugs, M4 clearance
            plate = plate - cyl(A.M4_CLR, 1, xs, ys, z0)
    else:
        for xs, ys in DOOR_SCREWS:                 # clearance + 90 deg countersink: M3 flat heads sit flush
            plate = plate - cyl(DOOR_CLR, 1, xs, ys, z0)
            plate = plate - m3d.Manifold.cylinder(DOOR_CSK / 2 + 0.01, DOOR_CLR / 2, DOOR_CSK / 2 + 0.01, 48).translate(
                [xs, ys, zt - (DOOR_CSK - DOOR_CLR) / 2])
    return plate


def gasket():
    g = A.gasket()
    if DOOR_STYLE == 'flush':
        for xs, ys in DOOR_SCREWS:
            g = g - cyl(DOOR_CLR + 0.02, 1, xs, ys, IN_X)
    return g


def battery_pad():
    return rb(B_X1 - 0.01, B_X1 + 0.05, B_Y0 + 0.4, B_Y1 - 0.4, 0.6, 2.9).transform(P)


PARTS = {
    'H1_housing_base_PETG': base,
    'H2_door_PETG': door,
    'H3_door_gasket_TPU': gasket,
    'H4_battery_pad_TPU': battery_pad,
}


def components(t_h=T_MAX):
    c = {}
    c['pcb_radio'] = rb(R_X0, R_X1, R_Y - PCB_T / 2, R_Y + PCB_T / 2, R_Z0, R_Z1)
    yf = R_Y + PCB_T / 2
    c['chip_radio'] = U(rb(1.3, 2.4, yf, yf + 0.14, R_Z1 - 1.6, R_Z1 - 0.5),
                        rb(1.3, 2.4, yf, yf + 0.14, R_Z0 + 2.6, R_Z0 + 3.7),
                        rb(1.6, 2.1, yf, yf + R_PARTS, R_Z0 + 1.2, R_Z0 + 1.8),
                        rb(2.2, 2.6, yf, yf + 0.35, R_Z1 - 0.6, R_Z1 - 0.3))
    c['radio_cables'] = U(*[rb(R_X1, R_X1 + 1.3, R_Y - 0.15, R_Y + 0.25, z - 0.12, z + 0.12) for z in (2.0, 4.6, 7.3)])
    c['pcb_power'] = rb(P_X0, P_X1, P_YF, P_YB, P_Z0, P_Z1)
    c['chip_transformer'] = rb(P_X0 + 0.5, P_X1 - 0.9, P_YF - t_h, P_YF, P_Z0 + 1.35, P_Z0 + 3.35)
    c['chip_buck'] = rb(P_X0 + 0.6, P_X0 + 1.8, P_YF - 1.0, P_YF, BUCK_Z - 0.5, BUCK_Z + 0.5)
    c['chip_caps'] = rb(P_X1 - 1.6, P_X1 - 0.4, P_YF - 0.8, P_YF, P_Z0 + 3.6, P_Z0 + 4.6)
    fz = PLUG_FACE_Z
    shroud = A.rrect(A.PLUG_CUT_W - 0.03, A.PLUG_CUT_H - 0.03, A.PLUG_CUT_R, fz, 6.0 * MM, PLUG_X, PLUG_Y) - \
        A.rrect(24 * MM, 16 * MM, 2 * MM, fz - 0.01, 5 * MM, PLUG_X, PLUG_Y)
    flange = rb(PLUG_X - 25 * MM, PLUG_X + 25 * MM, P_YF - 27.8 * MM, P_YF, fz + 6 * MM, fz + 7.5 * MM)
    for sx in (-1, 1):
        flange = flange - cyl(3.4 * MM, 1, PLUG_X + sx * PLUG_SCREW_PITCH / 2, PLUG_Y, fz + 6.75 * MM)
    body = rb(PLUG_X - 15.25 * MM, PLUG_X + 15.25 * MM, P_YF - 22.5 * MM, P_YF, fz + 7.5 * MM, fz + 29.2 * MM)
    c['dplug'] = shroud + flange + body
    c['battery'] = rb(B_X0, B_X1, B_Y0, B_Y1, B_Z0, B_Z1)
    c['cable'] = cyl(0.22, 0.12, CABLE_X, B_Y0 - 0.06, 1.75, axis='y')
    gz = SH_Z1 + G_PAD
    c['pcb_small'] = rb(G_X0, G_X1, G_Y0, G_Y1, gz, gz + PCB_T)
    c['chip_small'] = U(*[rb(G_X0 + 0.3, G_X1 - 0.6, y - 0.3, y + 0.3, gz + PCB_T, gz + 0.5) for y in (G_Y0 + 0.6, G_Y1 - 0.6)])
    c['splitter'] = rb(S_X0, S_X1, S_Y0, S_Y1, S_Z0, S_Z1)
    con = [cyl(0.25, IN_L + 0.6 - S_Z1, S_HX, S_HY, (S_Z1 + IN_L + 0.6) / 2)]
    for xa, ya in ANT_HOLES:
        con.append(cyl(0.25, 1.0, xa, ya, IN_L + 0.05))
    c['connectors'] = U(*con)
    if ANT_HOLES:
        c['antenna'] = U(*[cyl(0.40, 4.2, xa, ya, IN_L + 0.55 + 2.1) for xa, ya in ANT_HOLES])
    return c


def print_orient(name, m):
    if 'door' in name:
        m = m.mirror([0, 0, 1])
    bb = m.bounding_box()
    return m.translate([-bb[0], -bb[1], -bb[2]])


if __name__ == '__main__':
    root = os.path.dirname(HERE)
    built = {k: f() for k, f in PARTS.items()}
    real = {k: m.transform(TO_REAL) for k, m in built.items()}
    comps = components()
    names = list(real)
    for i in range(len(names)):
        for j in range(i + 1, len(names)):
            v = (real[names[i]] ^ real[names[j]]).volume()
            if v > 1e-5:
                print('  PART OVERLAP', names[i], names[j], round(v, 5))
    for k, m in comps.items():
        for pn, pm in real.items():
            v = (m ^ pm).volume()
            if v > 1e-4:
                print(f'  CLASH {k} with {pn}: {v:.4f}')
    cn = list(comps)
    ok_pairs = ({'splitter', 'connectors'}, {'battery', 'H4'}, {'connectors', 'antenna'}, {'pcb_radio', 'chip_radio'}, {'pcb_small', 'chip_small'},
                {'battery', 'cable'}, {'pcb_radio', 'radio_cables'})
    for i in range(len(cn)):
        for j in range(i + 1, len(cn)):
            v = (comps[cn[i]] ^ comps[cn[j]]).volume()
            if v > 1e-5 and {cn[i], cn[j]} not in ok_pairs:
                print('  component overlap', cn[i], cn[j], round(v, 4))
    for k, m in built.items():
        tm = A.to_tm(print_orient(k, m)); t2 = tm.copy(); t2.merge_vertices()
        ext = tm.extents
        dens = 1.21 if 'TPU' in k else 1.27
        print(f'{k:24s} {ext[0]:.2f} x {ext[1]:.2f} x {ext[2]:.2f} in ({ext[0]*25.4:.0f} x {ext[1]*25.4:.0f} x {ext[2]*25.4:.0f} mm)'
              f'  {m.volume():.2f} in3 ~{m.volume()*16.387*dens:.0f} g solid  clean={t2.is_watertight}')
        tm.export(os.path.join(root, 'stl_inch', k + '.stl'))
        t3 = tm.copy(); t3.apply_scale(25.4); t3.export(os.path.join(root, 'stl_mm', k + '.stl'))
    os.makedirs(os.path.join(HERE, 'layout_d'), exist_ok=True)
    scene = trimesh.Scene()
    for k, m in real.items():
        scene.add_geometry(A.to_tm(m), geom_name=k, node_name=k)
    for k, m in comps.items():
        scene.add_geometry(A.to_tm(m), geom_name='comp_' + k, node_name='comp_' + k)
    scene.export(os.path.join(HERE, 'layout_d', 'housing.glb'), include_normals=False)
    bb = real['H1_housing_base_PETG'].bounding_box()
    print('base installed size (in): X %.2f  Y %.2f  Z %.2f' % (bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]))
    print('battery Y %.2f-%.2f (box centre %.2f), transformer room %.2f in' % (B_Y0, B_Y1, IN_W / 2, P_YF - B_Y1))
