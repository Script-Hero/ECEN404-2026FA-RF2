"""
Shared shell helpers for the radio housing generators (all dimensions in INCHES).
Rebuilt helper module: the side-door shell (lofted walls + flange + gasket ring) used by make_enclosure_v7.py.
Print frame: x' along the housing length, y' depth, z' from the bed (left wall) up to the door.
The generators overwrite IN_L / IN_W / IN_H / CX / CY / OUT_* / LUG_XS before calling these functions.
"""
import math, os, sys
import numpy as np
import manifold3d as m3d
import trimesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from make_parts import box, cyl, hull_of

S = 64
MM = 1 / 25.4

ENV_L, ENV_W, ENV_H = 8.5, 5.5, 3.5
CLR = 0.125
IN_L, IN_W, IN_H = ENV_L + 2 * CLR, ENV_W + 2 * CLR, ENV_H + 0.10

# D plug: Adam Tech IEC-EW-4 (datasheet)
PLUG_PROUD = 3 * MM
PLUG_CUT_W, PLUG_CUT_H, PLUG_CUT_R = 30.8 * MM, 22.8 * MM, 3.0 * MM
PLUG_AXIS_ABOVE_PCB = 15.55 * MM

WALL, FLOOR = 0.14, 0.14
FL_OUT, FL_H = 0.16, 0.35
LUG, LUG_W = 0.42, 0.55
LUG_XS = (0.55, IN_L / 2, IN_L - 0.55)
M4_INSERT, M4_CLR, M5_INSERT, M3_INSERT = 0.22, 0.177, 0.252, 0.158
GASKET_T, LID_T, LID_LIP = 0.06, 0.16, 0.06
OUT_Y0, OUT_Y1 = -WALL, IN_W + WALL
OUT_X0, OUT_X1 = -WALL, IN_L + WALL
CX, CY = IN_L / 2, IN_W / 2
EMB = 0.04


def rrect(lx, ly, r, z0, h, cx=0.0, cy=0.0):
    r = min(r, lx / 2 - 1e-3, ly / 2 - 1e-3)
    cs = m3d.CrossSection.square([lx - 2 * r, ly - 2 * r], center=True).offset(r, m3d.JoinType.Round, 2.0, S)
    return cs.extrude(h).translate([cx, cy, z0])


def _cs(pts):
    a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(pts, pts[1:] + pts[:1]))
    return m3d.CrossSection([pts if a > 0 else pts[::-1]])


def yz_extrude(pts, x0, x1):          # polygon in (Y, Z), extruded along X
    T = np.array([[0, 0, 1, x0], [1, 0, 0, 0], [0, 1, 0, 0]], float)
    return _cs(pts).extrude(x1 - x0).transform(T)


def outline(off):
    r = 0.25 + off
    lx, ly = IN_L + 2 * (WALL + off), IN_W + 2 * (WALL + off)
    pts, n = [], 16
    for cxs, cys, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        ccx, ccy = CX + cxs * (lx / 2 - r), CY + cys * (ly / 2 - r)
        for k in range(n + 1):
            a = math.radians(a0 + 90 * k / n)
            pts.append((ccx + r * math.cos(a), ccy + r * math.sin(a)))
    return pts


def loft(levels):
    """Single watertight solid through outline rings [(offset, z), ...]."""
    rings = [outline(o) for o, _ in levels]
    m = len(rings[0])
    V = [(x, y, z) for (o, z), ring in zip(levels, rings) for x, y in ring]
    F = []
    for i in range(len(levels) - 1):
        for k in range(m):
            a, b = i * m + k, i * m + (k + 1) % m
            c, d = (i + 1) * m + k, (i + 1) * m + (k + 1) % m
            F += [[a, b, d], [a, d, c]]
    bc, tc = len(V), len(V) + 1
    V += [(CX, CY, levels[0][1]), (CX, CY, levels[-1][1])]
    top0 = (len(levels) - 1) * m
    for k in range(m):
        F.append([bc, (k + 1) % m, k])
        F.append([tc, top0 + k, top0 + (k + 1) % m])
    out = m3d.Manifold(m3d.Mesh(vert_properties=np.array(V, np.float32), tri_verts=np.array(F, np.uint32)))
    assert out.status() == m3d.Error.NoError, out.status()
    return out


def rim_outline(offset, z0, h):
    return rrect(IN_L + 2 * (WALL + offset), IN_W + 2 * (WALL + offset), 0.25 + offset, z0, h, CX, CY)


def gasket():
    return rim_outline(FL_OUT - 0.02, IN_H, GASKET_T) - rrect(IN_L + 0.04, IN_W + 0.04, 0.14, IN_H - 1, 2, CX, CY)


def to_tm(m):
    mesh = m.to_mesh()
    return trimesh.Trimesh(mesh.vert_properties[:, :3], mesh.tri_verts, process=False)
