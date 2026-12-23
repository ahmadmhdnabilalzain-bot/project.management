# Example drawings of the demo project

A1 sheets of the fictional Larkspur Heights Tower, in `apps/api/demo-files/drawings`: a PDF
and, beside it, the DXF it was plotted from. They cover architecture, structure, electrical, low
current, plumbing, air conditioning and fire fighting. Everything on them is invented and each
title block says it is a demo. `manifest.json` lists them.

## Make them again

```sh
python3 -m pip install -r scripts/demo_drawings/requirements.txt
python3 scripts/demo_drawings/generate.py            # all sheets
python3 scripts/demo_drawings/generate.py STR-SL-301-B
```

Needs the Liberation fonts (SIL Open Font License; `--fonts` names their directory). Two runs
in one environment give the same bytes (`scripts/tests/test_demo_drawings.py` checks it where
ezdxf is installed); another Python, library or font version may give other bytes. `*.dxf` and `*.pdf` are stored as they are.

## How a sheet is built

| File | What it holds |
| --- | --- |
| `cad.py` | Layers, line types, line weights, hatches, dimension styles, symbols, viewports |
| `building.py` | The floor plate that the plans of all disciplines share, so that they line up |
| `symbols.py` | Sanitary blocks, doors, walls, columns |
| `frame.py` | Border, title block, review stamp box, key plan, revision table |
| `kit.py` | Title data, legends, schematic parts and device symbols of the sheets of all systems |
| `loads.py` | The electrical loads, so that every sheet quotes the same sums |
| `sheets/` | The sheets, by system; `__init__.py` lists them and their seed records |
| `plot.py` | Reads a saved DXF and plots its A1 layout to PDF |

Model space is at true size in millimetres; each view is a viewport of the paper layout `A1`.

The sheets of `kit.py` are schematic or coordination drawings for a demonstration. Their sizes
and loads are consistent with each other; no engineer has checked them.

## The planted mistakes

- **ARC-SD-501 revision A:** the accessible toilet door D3 is an 800 mm leaf (750 mm clear,
  under the 815 mm of the Dubai Building Code table B.7) and it swings into the 1500 mm
  wheelchair turning circle. Revision B makes it a 1000 mm sliding door.
- **STR-SD-101 revision C:** the plinth and parapet bars are lapped 300 mm; the note of the same
  sheet asks 600 mm for T12. It is the comment of submittal `sub-010`.

## After a change

Open each changed page as a picture and look at it. Then run
`pnpm --filter @pm/api exec vitest run test/documents/demo-sheets.integration.test.ts`
(needs `qpdf` and the Node version of `.nvmrc`).
