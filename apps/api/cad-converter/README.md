# DXF to PDF

One DXF file to one PDF, with a list of everything that could not be drawn as it is
(`docs/design/cad-and-print.md` §3.1 and §4). The API calls it through
`src/platform/documents/cad/`; nothing else does yet.

| File             | Job                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `convert_dxf.py` | The program: reads, draws each paper layout, reports.                                      |
| `shaping.py`     | Arabic: HarfBuzz shaping and right-to-left order, which `ezdxf` lacks.                     |
| `sandbox.py`     | Before the file is read, takes sockets, new programs and all other files from the process. |

Libraries: `ezdxf` (MIT), Matplotlib (PSF), `uharfbuzz` (Apache-2.0). Fonts: those of
`@pm/doc-templates`, no other.

## Run and test

```sh
python3 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements.txt
.venv/bin/python convert_dxf.py in.dxf out.pdf report.json ../../../packages/doc-templates/fonts
.venv/bin/python -m unittest discover -s tests
pnpm --filter @pm/api exec vitest run dxf-converter  # uses .venv, or PM_CAD_PYTHON
```

## Limits

- 1 GiB of address space, two minutes, and no more than 300,000 drawn entities (every copy of a
  block counts) and 1,000,000 strokes (every dash and hatch line counts). Past one of them the file
  is refused as too large. Measured: 120,000 separate lines fit.
- A picture is drawn as its outline, and no file that a drawing names is opened: not a picture, not
  a plot style table, not a font outside ours.

## What it does not do

- A paragraph with Arabic is drawn on one line, not wrapped.
- AutoCAD's SHX fonts are not shipped: the text is drawn in our font, and the font is named.
- External drawings, pictures and underlays are not in a DXF: each is named, none is drawn.
- Plot style tables (`.ctb`, `.stb`) are not in the file: named, colours come from the layers.

## Before DWG: the check on real drawings

DWG is not part of the product. `tools/check_dwg.py` answers whether the free LibreDWG is good enough
to build on (`docs/design/cad-and-print.md` §3.2). Build LibreDWG's `dwg2dxf` and `dwgread` from the
[GNU release](https://ftp.gnu.org/gnu/libredwg/), check its signature, then:

```sh
.venv/bin/python tools/check_dwg.py path/to/libredwg/programs path/to/drawings path/to/output
```

Open each PDF in `output` beside its drawing. A client's drawings never go into this repository.
