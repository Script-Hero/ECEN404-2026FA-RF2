# Horn antenna mount + radio housing – printed parts (current set)

Designed in **inches**. `stl_mm/` = print files in mm (drop into any slicer).
`autocad_dxf/solid/` = one 3D solid per part (DXF 2000, inches).
`renders/` = overview, cradle assembly order, housing interior and back, pole-clamp and door-screw sections.
`system_overview.png` still shows two mesh antennas on the housing and the coax entering its floor; the final housing has neither (the splitter connector is on top).
In AutoCAD: OPEN the .dxf, then SAVEAS → DWG if you need DWG files.
Generators: `make_parts.py` (mount parts), `enclosure/make_enclosure_v7.py` (housing), `make_dxf.py` (AutoCAD files).
`pip install manifold3d trimesh numpy ezdxf`, then run them in that order; every size is a parameter at the top of the file.
The scripts also write inch STLs to `stl_inch/`, which `make_dxf.py` reads (`python3 make_dxf.py solid`).

## What to print

| # | Part | Qty | Material |
|---|---|---|---|
| 01 | Saddle clamp – upper half | 1 | PETG |
| 02 | Saddle clamp – lower half with post and foot | 1 | PETG |
| 03a | Adjustable cradle – base | 1 | PETG |
| 03b | Adjustable cradle – tilting pad (prints top-face down, as in the STL) | 1 | PETG |
| 03c | Adjustable cradle – thumbwheel | 1 | PETG |
| 05 | Pole clamp – plain half | 2 | PETG |
| 07 | Saddle clamp liner half | 2 | TPU |
| 08 | Cradle pad (on top of 03b) | 1 | TPU |
| 12 | Pole clamp grip liner | 4 | TPU |
| H1 | Housing base (the box-side pole clamp halves, formerly part 06, are printed into its back wall) | 1 | PETG |
| H2 | Side door | 1 | PETG |
| H3 | Door gasket | 1 | TPU |
| H4 | Battery pad (glue to the door boss) | 1 | TPU |

## Hardware to buy (not printed)
- Cradle: 1× M6 × 40 hex bolt + 1× M6 nut (pressed into the thumbwheel), 1× M5 × 30 + M5 nyloc nut (hinge),
  2× M5 × 25 + washers + nuts (base to tray), hook-and-loop strap.
- Saddle clamp: 4× M5 × 40 + 4× M5 heat-set inserts; 2× M5 × 25 + washers + nuts to the tray.
- Pole clamps: 4× M5 × 30 socket head + 4× M5 nuts (through part 05 and the back wall into nut pockets inside the housing).
- Housing: 6× M4 × 16 + M4 nuts (door, nuts sit in pockets under the lugs), 2× M3 screws + nuts (D plug to the floor),
  splitter bulkhead nut + washer, zip ties.

## Housing (enclosure/make_enclosure_v7.py)
Inside 4.6 W × 7.2 D × 8.75 H in; outside 4.7 × 8.8 × 9.35 in. Base 237 × 225 × 120 mm as printed (fits a Bambu X1C).
- Radio board 8.5 × 2 slides in through the door edge-first on its 2 in ends; 1.55 in clear for its cables.
- Battery 3 × 2 × 3.5 standing, centred left-right; small 3 × 2 power board flat on the shelf on top of it.
- Power board 6.1 × 3.6 on the back wall; its own D plug points down through the floor.
- Room behind the battery for a transformer up to 2.5 in tall (T_MAX at the top of the file).
- Splitter hangs from the middle of the top wall, input connector out the top; its outputs run along the ceiling on zip-tie mounts.
- Pole-clamp halves on the back wall; the bolt spacing matches part 05.
