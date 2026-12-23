# DXF to PDF

One DXF file to one PDF, with a list of everything that could not be drawn as it is
(`docs/design/cad-and-print.md` §3.1 and §4). The API calls it through
`src/platform/documents/cad/`; nothing else does yet.

| File | Job |
| --- | --- |
| `convert_dxf.py` | The program: reads, draws each paper layout, reports. |
| `shaping.py` | Arabic: HarfBuzz shaping and right-to-left order, which `ezdxf` lacks. |
| `sandbox.py` | Refuses sockets and new programs to the process before the file is read. |

Libraries: `ezdxf` (MIT), Matplotlib (PSF), `uharfbuzz` (Apache-2.0). Fonts: those of
`@pm/doc-templates`, no other.

## Run and test

```sh
python3 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements.txt
.venv/bin/python convert_dxf.py in.dxf out.pdf report.json ../../../packages/doc-templates/fonts
.venv/bin/python -m unittest discover -s tests
PM_CAD_PYTHON=$PWD/.venv/bin/python pnpm --filter @pm/api exec vitest run dxf-converter
```

## What it does not do

- A paragraph with Arabic is drawn on one line, not wrapped.
- AutoCAD's SHX fonts are not shipped: the text is drawn in our font, and the font is named.
- External drawings, pictures and underlays are not in a DXF: each is named, none is drawn.
- Plot style tables (`.ctb`, `.stb`) are not in the file: named, colours come from the layers.
