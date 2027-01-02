# CAD drawings to PDF, and printing on site

**Status:** proposal for the leader, 2026-12-23. **Basis:** `docs/design/02-document-control.md`
(R-19, R-20), ADR-0007, ADR-0012, ADR-0017, RULINGS §32, ledger L-059 and L-064.

Each client has an installation on its own server, possibly with no internet. A drawing does not
leave that server without the client's yes.

## 1. Words used for how sure we are

- **Read:** read on the maker's own page on 2026-12-23 (sources in §7).
- **Search:** only a web search summary of the maker's page; the page refused our fetch.
- **Measured:** run here.
- **Not confirmed:** nobody has checked it. Do not promise it to a client.

## 2. For the owner: what works at no cost, what costs what

| What the engineer wants | At no cost | What costs money |
| --- | --- | --- |
| Print a drawing on the site printer or plotter | Yes, through the browser's print window | Nothing |
| Print without the print window, to a chosen printer | No | A small program on a site computer that we would have to build, install and support |
| Turn a **DXF** into a PDF on the client's server | Yes. Lines, layouts and Latin text. Arabic needs extra work by us | Nothing |
| Turn a **DWG** into a PDF on the client's server | Partly: a free GPL reader that does not read every object. Quality on your drawings is **not confirmed** | The Open Design Alliance licence: USD 7,500 the first year, USD 4,500 each year after |
| Turn a **Revit (RVT)** file into a PDF | **No** | Autodesk's cloud (per file; the file leaves the server), or the Alliance licence above plus USD 6,250 for its Revit part |
| See an **IFC** model as drawings | No true drawing sheets. Rough floor plans only | Not a purchase problem: IFC holds a model, not sheets |

**What an engineer does today, at no cost and with full quality:** plots the PDF from AutoCAD or
exports it from Revit, and uploads that PDF. The DWG, RVT or IFC can be kept with it as the source
file. Revit exports PDF, DWG and IFC itself (**Search**).

**Recommendation:** ship R1 with PDF upload, DXF conversion and the controlled print. Before paying
for DWG, run the free reader over 20 real drawings of the first client. Buy the Alliance licence only
if they fail. Do not use a cloud converter unless the client agrees in writing.

## 3. Converters

### 3.1 DXF

| Engine | Licence | Fit |
| --- | --- | --- |
| **`ezdxf` 1.4.5 drawing add-on** with its Matplotlib backend | `ezdxf` MIT, Matplotlib PSF-style (**Read**) | **Chosen.** Free to install at clients |
| `ezdxf` with its PyMuPDF backend | PyMuPDF is **AGPL** or paid (**Read**) | Not used |
| LibreCAD (`dxf2pdf`) | GPLv2 (**Read**); command line not confirmed | A second program with a desktop toolkit for no gain |
| QCAD Community Edition | GPLv3; the batch tools are Professional only (**Read**) | No batch conversion |

Limits of `ezdxf` (**Read**, its documentation): no ACIS solids, no 3D engine (3D is flattened to the
top view), multi-line text close but not exact, OLE objects drawn as boxes, shapes inside line types
not supported, hatches and line weights approximate at small scales.

- **Arabic (Measured):** letters come out unjoined and left to right. Our job must shape each Arabic
  run itself (HarfBuzz, Apache-2.0) before it is drawn. Without this no Arabic drawing is faithful.
- **SHX fonts:** AutoCAD's own SHX fonts are Autodesk's and are **not** shipped by us (licence **not
  confirmed**, so assumed not allowed). A free font replaces them; text widths then differ. The job
  names every replaced font to the uploader. A client with its own licensed fonts can add them.
- **External references and images:** a DXF does not contain them. A single-file upload therefore
  cannot draw them. The job names each missing one; it never leaves it out in silence.
- **Layouts and plot styles:** every paper layout becomes a page, at its own paper size. A drawing
  with no layout gives one page from model space, and says that no scale is defined. A `.ctb` or
  `.stb` plot style table lives outside the file: without it colours and weights come from the layers.
- **Sheet sets** (`.dst`) are not read.

### 3.2 DWG

| Route | Licence for a product installed at clients | Price | Verdict |
| --- | --- | --- | --- |
| **LibreDWG** (`dwg2dxf`), then §3.1 | GPLv3 (**Search**). Run as a separate program; we must offer its source with it | Free | Candidate. The project says some newer objects fail to read (**Search**). Test on real files first |
| **ODA Drawings SDK** | Commercial: USD 3,000 then 2,250 a year, 100 copies, **no web use**. Sustaining: USD 7,500 then 4,500 a year, unlimited copies, web use (**Read**) | As left | The reliable route. We are a web product, so we expect to need **Sustaining**; confirm with the Alliance |
| **ODA File Converter** (free download) | Its agreement forbids distributing it as part of a commercial application and using it as a service for others (**Read**) | Free | **Not allowed** |
| **QCAD Professional** (`dwg2pdf`) | Proprietary. Shipping it needs one resold licence for each installation; a server licence covers our own web service only (**Read**) | Price not confirmed | Possible, poor fit |
| **Autodesk Platform Services** | Cloud only. The drawing leaves the server; no UAE region found (**Search**) | Free monthly allowance, then about USD 3 to 9 for a small pack of jobs (**Search**) | Only with the client's written yes; never on a closed server |

**Decided (leader, 23 December):** LibreDWG (`dwg2dxf`) as a separate program behind the same port as
DXF, in an image of its own, **off by default**. Before it is built, its licence and its list of
unsupported objects are read at the source, what we must hand to a client with it is written down, and
it is measured on public test files. An object that was not read reaches the uploader by name: a
drawing that silently lacks a wall is worse than no conversion. No paid licence is bought.

The port is the same for both: input file, output PDF, and a list of what could not be drawn.

**Measured, 23 December, LibreDWG 0.15** (the GNU release, signature verified, built from source)
over the 142 DWG files of its own tests, then our converter:

| Result | Files |
| --- | --- |
| A PDF, and every object of the DWG found in the DXF | 123 |
| A PDF, with objects lost between DWG and DXF | 10 |
| No PDF | 9 (a helix or an old block only, and one file of a newer object) |
| Crash or timeout | 0 |

- Lost without a word from LibreDWG: helixes, custom objects (25 in one file of a Chinese
  architecture add-on), and single lines in files older than AutoCAD 12. So the product must compare
  what the DWG lists with what the DXF holds, and name the difference.
- These are small sample files, not building drawings, and nothing independent says how they should
  look. **It does not answer whether it holds up.** Real drawings do:
  `apps/api/cad-converter/tools/check_dwg.py` runs a folder of them and says what each lost.
- **Read at the source:** GPL version 3 or later. The release notes of 0.15 list many memory faults
  fixed in that release, so it is run confined, as the DXF converter is, and kept current.
- **With a client:** an image that holds it holds a GPL program. We must give the source of exactly
  that version, with how it is built, or a written offer of it. A lawyer confirms this before the
  first client gets it.

### 3.3 RVT

No free or open program reads Revit files. The two routes are Autodesk's cloud and the Alliance's
BimRv extension (USD 6,250 on the Sustaining membership, **Read**). The fidelity of BimRv's sheets is
**not confirmed**.

**Decided:** no RVT conversion. The engineer uploads the PDF, the RVT, IFC or DWG is kept beside it as
the source file, and the upload screen says in one sentence how to export the PDF from Revit
(File, Export, PDF).

### 3.4 IFC

IFC is a building model, not a set of drawings. IfcOpenShell's `IfcConvert` (LGPL, **Read**) can cut
floor plans to SVG. They have no title block, dimensions or notes and are not a controlled drawing.
We keep the IFC as a file; a 3D viewer stays in R3 (design 02 §1.2).

## 4. The job that converts

- A job of the documents (`docs/design/document-jobs.md`), on the outbox, one file at a time.
- A process of its own for each file: empty environment, **no network** (the kernel refuses new
  sockets to it), a deadline, a memory limit, a limit on pages and on output size.
- The original is kept and never altered. The PDF is a generated file beside it.
- The result lists every missing reference, image and replaced font, and every kind of object not
  drawn. The uploader sees the list before the revision can go out.
- A converted PDF is **marked as converted**. The person who uploaded the drawing confirms that they
  compared the PDF with it before the revision can go out for review, and the consultant sees the mark.
- **Who takes the CAD file of a drawing under review:** the company that uploaded it, and the
  consultant with a review step on that revision, from the moment the step opens. A client and other
  contractors read the PDF.
- No client drawing goes into the repository, not even as a test file: the tests write their own.

The DXF converter is `apps/api/cad-converter`. The kernel filter refuses it sockets and new programs
before it reads the file. A paragraph that holds Arabic is drawn on one line and not wrapped.

## 5. Printing

### 5.1 What a browser can and cannot do

| Can | Cannot |
| --- | --- |
| Open the system's print window for a PDF | Choose the printer, or print without the window |
| Offer every printer and plotter the computer has a driver for, A3 to A0 | Force the paper size or the 100% scale. The person sets them |
| Keep the PDF's own page size | Tell whether the paper came out |

A PDF page carries its own size, so CSS `@page` does not apply to it. For **true scale** the person
picks the paper of the sheet's size and "actual size" (100%). The app says which paper, and every
copy carries a **100 mm check bar** that a tape measure proves. A plotter's unprintable edge can
cut a few millimetres at the very edge of a full-size sheet.

Printing without the window needs either a browser started in a kiosk printing mode, or a small
program on the site network that receives the PDF and sends it to a named printer (both **not
confirmed** here). That is one more thing to install, secure and update on every site.

**Recommendation for R1:** the browser's print window. Revisit only if a site asks for unattended
printing.

### 5.2 The controlled print copy (R-20)

- Made by the server for one person at one moment. It is never stored: the next print is a new copy.
- Composed on the **canonical copy** of the drawing (RULINGS: one canonical copy after upload), so
  that nothing in the upload can cover the mark.
- The mark: drawing number, revision, time (UAE), the person and company, "UNCONTROLLED WHEN
  PRINTED", a QR code, the 100 mm bar. A superseded or withdrawn revision says so in large letters.
- **The mark never covers anything drawn** (RULINGS §32). It takes an empty band along an edge of the
  sheet; the page keeps the sheet's size. Where no band is provably empty, a strip is added below the
  drawing and the drawing stays 1:1. The app then says that a cut sheet of the same size would print
  slightly reduced.
- **The QR** holds the address of this revision's page in the client's own installation. Scanning it
  asks for sign-in and then shows whether the revision is still current, to those who may see it
  (ledger: drawings open only for the right roles). The revocable random tokens of ADR-0010 D2 wait
  for the platform's QR resolver, which is not built.
- **Who:** `drawing:download`, on a revision the company was given.
- **Record:** one `drawing.printed` audit entry for each copy made. It records that the copy was
  given, not that paper came out.

## 6. Open points

| Point | Who |
| --- | --- |
| LibreDWG on real files (§3.2) with `check_dwg.py`, then the build; a paid licence would be the owner's yes | Leader |
| 20 real client drawings to test DWG and DXF fidelity | Owner |
| Ask the Alliance whether our web product needs Sustaining | Leader or owner |
| Controlled print of a superseded revision needs its file, which the register does not open today | Built with the print: the print is the marked copy that R-19 asks for |

## 7. Sources, read 2026-12-23

- `ezdxf` drawing add-on: <https://ezdxf.mozman.at/docs/addons/drawing.html>; licence:
  <https://github.com/mozman/ezdxf/blob/master/LICENSE>
- PyMuPDF licence: <https://pymupdf.readthedocs.io/en/latest/about.html>
- Matplotlib licence: <https://matplotlib.org/stable/project/license.html>
- ODA prices: <https://www.opendesign.com/pricing> and
  <https://www.opendesign.com/agreements/2026/en/ODA%20Membership%20&%20Extension%20pricing.pdf>
- ODA Community User Agreement:
  <https://www.opendesign.com/agreements/2025/en/ODA%20Community%20User%20Agreement%2009-2025.pdf>
- ODA File Converter: <https://www.opendesign.com/guestfiles/oda_file_converter>
- QCAD licence and tools: <https://www.qcad.org/en/license>,
  <https://www.qcad.org/en/command-line-tools/>
- LibreCAD: <https://librecad.org/>
- IfcOpenShell: <https://docs.ifcopenshell.org/ifcconvert/usage.html>
- CSS `@page` size: <https://developer.mozilla.org/en-US/docs/Web/CSS/@page/size>
- **Search only:** LibreDWG <https://github.com/LibreDWG/libredwg>; Autodesk prices
  <https://www.autodesk.com/buying/flex>, <https://aps.autodesk.com/pricing>; Autodesk regions
  <https://www.autodesk.com/trust/availability>; Revit PDF export
  <https://help.autodesk.com/cloudhelp/2025/ENU/Revit-DocumentPresent/files/GUID-773AD069-024B-425E-8B9A-05D5246BDD16.htm>
