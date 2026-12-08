# hardware/

Design files for the physical subsystems: PCB and CAD only. Each folder holds the native project files, plus Gerbers for boards and STEP/STL for mechanical parts. Simulation projects and measurement sweeps are not included; the report shows their results.

## Present

| Path | Owner | Contents |
|---|---|---|
| `console_pcb/` | Luke Bollenbacher | Dual-ESP32 receiver board (MCU & mesh board): KiCad 10 project (`KiCad_Capstone.kicad_pro`, `.kicad_sch`, `.kicad_pcb`; file format 20260206, KiCad 7 can't open it). Symbols and footprints, including the non-stock J1 socket footprint `SULLINS_PPTC042LFBN-RC`, are embedded in the design files, so no project libraries are needed to open them. |
| `console_pcb/gerbers/` | Luke Bollenbacher | Gerbers and Excellon drill files plotted from this layout on 2026-09-17 (2 layers, `.gbrjob` included) |
| `rf_splitter/gerbers/` | Luke Bollenbacher | Wilkinson splitter v2 on 60 mil (1.524 mm) RO4350B, exported from ADS: conductor layers `cond.gbr` / `cond2.gbr`, drill `cond_cond2.drl`, `mask_top.gbr` / `mask_bot.gbr`, `outline.gbr` |
| `rf_403/` | Luke Bollenbacher | ECEN 403 transmit-chain board (superseded): Altium project `RFII_PCB.PrjPcb` with schematic `SKT1.SchDoc`, symbol library `NRF.SchLib` and layout `PCB1.PcbDoc`. The project also lists `NRF.PcbLib`, `SMA132384.SchLib`/`.PcbLib` and `RFII_PCB.BomDoc`, which weren't provided. Footprints and 3D models are embedded in the `.PcbDoc`, so the board still opens. |
| `antenna/` | Luisa Garza Valdes | 3D-printed horn mount (saddle clamp, adjustable tilt cradle, pole clamps) and radio housing: parametric Python sources, STL in mm, AutoCAD DXF solids, renders, print list and hardware list |
| `ACDCConverterNew/` | Joseph Stefanski | AC/DC charging board: Altium project, schematic, layout, Gerbers and drill files |
| `PowerBuckPCB/` | Joseph Stefanski | Twin-rail 3.3 V / 5 V buck board: Altium project, schematic, layout; Gerbers and drill file in `Project Outputs for PowerBuckPCB/` |

## Still needed from the subsystem owners

| Folder | Owner | Files |
|---|---|---|
| `antenna/` | Luisa Garza Valdes | Horn panel outlines (`.dwg`/`.dxf`) and the 3D-printed WR-340 flange |
| `ACDCConverterNew/`, `PowerBuckPCB/` | Joseph Stefanski | Schematic PDFs and BOMs; ECEN 403 Altium power board |
