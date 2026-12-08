"""Write AutoCAD-ready DXF files for every printed part (inch units).

  autocad_dxf/mesh/<part>.dxf    DXF 2013, one MESH entity per part.  In AutoCAD: CONVTOSOLID -> editable solid.
  autocad_dxf/solid/<part>.dxf   DXF 2000, one 3DSOLID (ACIS) per part - opens as a solid straight away.
  autocad_dxf/mesh/00_all_parts.dxf   every part laid out side by side.

Open the .dxf in AutoCAD and SAVEAS -> DWG if you need DWG files.
usage: python3 make_dxf.py [mesh|solid] [name-filter ...]
"""
import os, sys, glob, time
import numpy as np, trimesh, ezdxf
from ezdxf.render import MeshBuilder
from ezdxf.acis import api as acis

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'stl_inch')
OUT = os.path.join(HERE, 'autocad_dxf')


def load(path):
    t = trimesh.load(path, process=False)
    t.merge_vertices()
    return t


def new_doc(version):
    doc = ezdxf.new(version, setup=True)
    doc.units = ezdxf.units.IN
    doc.header['$INSUNITS'] = 1          # inches
    doc.header['$MEASUREMENT'] = 0       # imperial
    doc.header['$LUNITS'] = 2
    for name, color in (('PETG', 3), ('TPU', 1), ('LABELS', 7)):
        doc.layers.add(name, color=color)
    return doc


def layer_of(name):
    return 'TPU' if 'TPU' in name else 'PETG'


def add_mesh(msp, t, layer, offset=(0, 0, 0)):
    m = msp.add_mesh(dxfattribs={'layer': layer})
    with m.edit_data() as d:
        d.vertices = [tuple(map(float, v)) for v in (t.vertices + np.array(offset))]
        d.faces = [tuple(int(i) for i in f) for f in t.faces]
    return m


def check(path, n_faces_expected, kind):
    doc = ezdxf.readfile(path)
    auditor = doc.audit()
    ents = list(doc.modelspace())
    ok = (len(auditor.errors) == 0 and doc.header.get('$INSUNITS') == 1)
    if kind == 'mesh':
        meshes = [e for e in ents if e.dxftype() == 'MESH']
        ok = ok and len(meshes) >= 1 and sum(len(m.faces) for m in meshes) >= n_faces_expected
    else:
        ok = ok and any(e.dxftype() == '3DSOLID' for e in ents)
    return ok, len(auditor.errors), len(auditor.fixes)


def run(kind, filters):
    d = os.path.join(OUT, kind)
    os.makedirs(d, exist_ok=True)
    files = sorted(glob.glob(os.path.join(SRC, '*.stl')))
    if filters:
        files = [f for f in files if any(x in os.path.basename(f) for x in filters)]
    combo, x = (new_doc('R2013'), 0.0) if (kind == 'mesh' and not filters) else (None, 0.0)
    for f in files:
        name = os.path.basename(f)[:-4]
        t = load(f)
        t0 = time.time()
        if kind == 'mesh':
            doc = new_doc('R2013')
            add_mesh(doc.modelspace(), t, layer_of(name))
        else:
            doc = new_doc('R2000')
            mb = MeshBuilder()
            mb.vertices = [tuple(map(float, v)) for v in t.vertices]
            mb.faces = [tuple(int(i) for i in fc) for fc in t.faces]
            solid = doc.modelspace().add_3dsolid(dxfattribs={'layer': layer_of(name)})
            acis.export_dxf(solid, [acis.body_from_mesh(mb)])
        path = os.path.join(d, name + '.dxf')
        doc.saveas(path)
        ok, errs, fixes = check(path, len(t.faces), kind)
        print(f'{kind:5s} {name:40s} faces={len(t.faces):6d} ok={ok} audit_errors={errs} fixes={fixes} '
              f'{os.path.getsize(path)/1e6:.1f} MB {time.time()-t0:.1f}s', flush=True)
        if combo is not None:
            bb = t.bounds
            add_mesh(combo.modelspace(), t, layer_of(name), (x - bb[0][0], -bb[0][1], -bb[0][2]))
            combo.modelspace().add_text(name, height=0.15, dxfattribs={'layer': 'LABELS'}).set_placement((x, -0.5))
            x += t.extents[0] + 1.0
    if combo is not None:
        p = os.path.join(d, '00_all_parts.dxf')
        combo.saveas(p)
        print('combined', check(p, 1, 'mesh'))


if __name__ == '__main__':
    kind = sys.argv[1] if len(sys.argv) > 1 else 'mesh'
    run(kind, sys.argv[2:])
