# hardware/

Design files for the physical subsystems: PCB and CAD only. Each folder holds the native project files plus exports that open without the design tool: Gerbers, a schematic PDF and a BOM CSV for boards, STEP/STL for mechanical parts. Simulation projects and measurement sweeps are not included; the report shows their results.

## Present

| Path | Contents |
|---|---|
| `console_pcb/KiCad_Capstone.kicad_pcb` | Dual-ESP32 receiver board layout (file format 20260206; needs a current KiCad, KiCad 7 can't open it) |

## Still needed from the subsystem owners

| Folder | Owner | Files |
|---|---|---|
| `console_pcb/` | Luke Bollenbacher | `.kicad_sch`, `.kicad_pro` (plus any custom symbol/footprint libraries), `gerbers.zip`, `schematic.pdf`, `bom.csv` |
| `rf_splitter/` | Luke Bollenbacher | Wilkinson splitter (v2, RO4350B) layout and the Gerbers sent to fab |
| `rf_403/` | Luke Bollenbacher | ECEN 403 transmit-chain board: Altium project (`.PrjPcb`, `.SchDoc`, `.PcbDoc`) |
| `antenna/` | Luisa Garza Valdes | Horn panel outlines (`.dwg`/`.dxf`), WR-340 flange, tripod (10 parts), horn tilter and radio housing; native + STEP/STL |
| `power/` | Joseph Stefanski | AC/DC charging board and twin-rail buck board (native project, Gerbers, schematic PDF, BOM); ECEN 403 Altium power board |
