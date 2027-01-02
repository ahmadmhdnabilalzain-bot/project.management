# 3D model viewer

Design of the IFC viewer: BP-4.1.4, the row "IFC viewer, record links, clashes" of
`docs/product/later-releases-plan.md` (R3). Clash checking is not in it. The platform shows
and links models; it never authors them (`docs/product/VISION.md`).

## 1. Decisions

| # | Decision | Why |
| --- | --- | --- |
| V-1 | A model is an entry of the drawing register whose revision file is IFC. No new record, no new permission | Numbering, revisions, containers, grants, supersede and audit already work, and "who may see it" has one answer |
| V-2 | The server converts the IFC once into parts the browser can draw. The browser never reads IFC | A tablet cannot afford to parse a 100 MB text file, and the original never has to leave the server |
| V-3 | Conversion runs on the installation's own worker, in a confined process with no network, as the DXF converter does | Nothing paid, no outside service, and the file is somebody's upload |
| V-4 | Output is glTF binary (GLB), one file for each part, plus a manifest | An open standard that any viewer reads; no format of our own |
| V-5 | The viewer is a route of its own, loaded on demand | The first load stays under 200 KB |
| V-6 | A link names an element by its IFC `GlobalId` | It survives a new revision of the model |

## 2. Libraries

Read from the npm registry on 2 January 2027. Both are free for commercial use and have no
dependencies of their own.

| Library | Licence | Where | Use |
| --- | --- | --- | --- |
| `web-ifc` 0.0.81 | MPL-2.0 | worker only | Reads IFC 2x3 and IFC 4 and gives triangles. Used unmodified; a change to its own files would have to be published |
| `three` 0.188.0 | MIT | viewer chunk only | Draws, orbits (touch and mouse), cuts with clipping planes, picks |

Not taken:

- `@xeokit/xeokit-sdk`: AGPL-3.0, which a client copy cannot accept.
- `@thatopen/components` and `fragments`: MIT, but they bring their own file format and more
  code than the viewer needs.
- IfcOpenShell: LGPL-3.0, free to use, but a second, native toolchain in the worker for the same
  result. It is the fallback if `web-ifc` fails on real client files.

No real client model has been read yet. Every number below comes from synthetic files.

## 3. Who may see a model

Nothing new is decided here. A model follows the drawing register
(`docs/design/02-document-control.md`):

| What | Who |
| --- | --- |
| That the entry exists (number, title, discipline) | Every company on the project |
| A revision and its model | A company with a grant on the revision: the originator in work in progress, then whom it is shared with, then as published |
| The original IFC file | Nobody through the viewer. The register refuses general download |

- Every read of a manifest or a part passes the same revision check as the drawing page. A
  hidden or foreign id is `404`.
- A part is read through a signed link that lives at most 60 seconds (ADR-0007).
- The original IFC is linked only for the company that uploaded it: its property sets can hold
  rates and people's names. Others see the converted parts, which hold no property sets. They do keep element names, tags and
  storey names as the author typed them, so whoever uploads must not put rates or people there.
- A suspended company reads what it was given before; a removed company reads nothing.

### What the converted model leaves out

IFC files carry free property sets. They can hold rates, costs and people's names, and the money
walls must hold. The converter keeps, for each element, **only**: `GlobalId`, IFC class, name,
tag and storey. It copies no property set, quantity, cost entity, material layer, owner history
or header. Showing more properties is a later decision, made from an allow-list, never by
copying everything.

The geometry itself is the company's to share: the platform does not edit it.

## 4. Conversion

The same shape as the DXF conversion (`platform/documents/jobs`):

1. An IFC upload turns clean (virus scan). In the same transaction a job row and an event are
   written.
2. The consumer reads the file, checks its hash and starts `apps/api/model-converter` through
   `confine` and `prlimit`: one file, one folder, no network, limits on memory, output and time.
3. The converter writes the parts and a manifest. The consumer stores them under new keys and
   writes the manifest on the job, in the job's last transaction.
4. A failure is one of a fixed list of codes: `SOURCE_UNREADABLE`, `NOTHING_TO_DRAW`,
   `TOO_LARGE`, `TIME_LIMIT`, `INTERRUPTED`, `FAILED`. Only the last two are tried again.

The switch `MODEL_CONVERSION_ENABLED` (off by default, like `DRAWING_CONVERSION_ENABLED`) adds
`application/x-step` to the accepted uploads. Where the worker cannot confine a program, it
converts nothing and says so in its log.

### Data

One table, `grt_model_jobs` (class GRT, a satellite of the revision like
`grt_conversion_jobs`): the leased-job columns, the source attachment and its hash, and the
manifest. Row security: read with a grant on the revision, written by the company whose file it
is. The parts are objects in storage named by the manifest; they are not attachments, so they
never appear as files of the drawing.

### Format

- Coordinates are in metres, Y up, moved so that the model starts near zero. Large site
  coordinates would lose precision on a tablet's graphics chip; the manifest keeps the offset.
- One part for each storey, split again above 250 000 triangles. Elements with no storey form
  their own part.
- Inside a part, geometry is merged by colour, and every vertex carries the number of its
  element. This keeps the draw calls low and still allows picking.
- No normals are stored: the viewer shades faces flat.
- The manifest lists, for each part: storey name and elevation, triangles, bytes, bounding box.

## 5. Size limits

| Limit | First version | Measured |
| --- | --- | --- |
| IFC file | The upload limit of the installation, 100 MB by default | 108 MB read in 188 s with 551 MB of memory |
| Time | 10 minutes | 53 MB in 58 s, 17 MB in 8 s |
| Elements | 120 000 | 100 000 converted with 654 MB of memory |
| Triangles | 1 500 000 | 1 200 000 converted |
| Memory the converter may write | 1 280 MiB, enforced by the kernel | 150 000 elements are refused at 700 MB |
| All parts together | 128 MiB | 100 000 elements make 75 MB |

The measurements are on one cloud machine, with generated box columns, reading all geometry and
writing nothing. Real models have curved and cut shapes and will be slower. The time grows
faster than the file: before the upload limit is raised for models, measure again. The 2 GB of
spec 01 for BIM files is **not** offered by this design.

One conversion runs at a time.

## 6. Loading on tablets

1. The page loads the manifest and shows the list of storeys at once.
2. Parts load one at a time, lowest storey first, and appear as they arrive.
3. Above 2 000 000 triangles the viewer loads no more by itself: the person chooses storeys. The
   limit of section 5 keeps a model below this; it matters once that limit is raised.
4. Hiding a storey frees its graphics memory; the part stays loaded, so showing it is instant.
5. The picture is drawn only when something changes, to save the battery.

The triangle budget is an estimate. It has **not** been measured on a tablet.

## 7. What a person can do

| Action | Touch | Mouse | Slice |
| --- | --- | --- | --- |
| Turn, move, zoom | one finger, two fingers, pinch | drag, right drag, wheel; Shift and arrows, arrows, buttons | V1 |
| Show and hide storeys | list | list | V1 |
| Pick an element, read class, name, tag, storey | tap | click | V1 |
| Section: a cut at a height or along one of the three axes, moved by a slider | slider | slider | V2 |
| Measure between two points, snapped to corners, in metres | two taps | two clicks | V2 |
| Link an element to a record, see the links | card of the element | same | V3 |

A measurement is read off the model, is not stored and is marked "not a surveyed dimension".

### Links (V3)

`model_element_links`: drawing id, element `GlobalId`, target type (`drawing`,
`location_node`, `rfi`, and the quality record a snag is raised as), target id, company that
made it.

- A link is shown only to a company that may see **both** ends. Neither end's existence leaks
  through the other.
- "Raise a request for information" and "raise a snag" open the normal forms with the element
  named; the link is written when the record is.
- On a newer revision the link stays. If the element is gone, the link says so.

#### As built (V3, first part)

| Point | Built | Why |
| --- | --- | --- |
| Table | `model_element_links`: drawing, revision it was made on, element id, record type and id, company. Row security: read with a revision of the drawing, written under the own company on a revision it holds. A link is removed, never changed | Same shape as the pins on drawings |
| Targets | Any record type registered as one that can be pinned; the screen offers open blockers | One registry answers "may this company read it" for a sheet and a model |
| Rights | `drawing_pin:view`, `create` and `edit` | V-1: no new permission |
| Revisions | Shown on the revision it was made on and on later ones | A link must not appear on a revision older than it |
| Element id | Its format is checked, not that the model holds it | The ids are inside the parts in storage, not in the database |
| Element gone | The list of linked elements says so once every part has loaded | "The element is gone" cannot be said of a part not yet read |
| Not built yet | The two "raise" actions (request for information, snag); links to drawings and places | They need the forms to take an element |

## 8. Arabic and accessibility

- All words through the translation files, English and Arabic. The page is right to left in
  Arabic; the 3D picture is not mirrored. Element names are shown in their own direction
  (`bdi`).
- Numbers and units through the shared formatters.
- Everything the pointer does on the picture has a button or a list beside it: storeys,
  preset views (top, front, side, whole model), zoom. The list of elements of a storey can be
  searched, so that an element can be found without tapping it.
- Where the browser cannot draw 3D, the page says so.

## 9. The first load

`three` and the viewer are imported only by the viewer route. The bundle budget check
(`apps/web/scripts/check-bundle-budget.mjs`) stays as it is, and the lazy-parts browser test
proves that no other page fetches the viewer chunk. The converter's `web-ifc` never reaches the
web build. Nothing is fetched from another host.

## 10. Telling what went wrong

- The job row has status, attempts and failure code. The drawing page shows "preparing",
  "ready" or "could not be prepared" with the reason in words.
- The manifest counts the elements and triangles converted, in all and for each part. Skipped
  classes and the seconds taken are not recorded yet.
- The log has ids, codes, sizes and times, and no file name or element name.

## 11. Slices

| Slice | Delivers | Proven when |
| --- | --- | --- |
| V1 | Upload of IFC, conversion, the viewer with storeys and picking | A model uploaded by a consultant is walked by a second company that has a grant, and refused to one that has none |
| V2 | Sections and measuring | Walked on a tablet size by touch |
| V3 | Element links and the two "raise" actions | A link is invisible to a company that misses one end |
| Later | Comparing two revisions, clashes, federated view of several models, instanced geometry | Each has its own design |

## 12. Open points and risks

| Point | Effect | Next step |
| --- | --- | --- |
| No real client IFC has been converted | Curved geometry, unusual units or very large coordinates may fail | Ask the owner for two real models with the drawings of owner action 2; they never enter the repository |
| Object storage must allow the web origin to read parts by script | Without it the viewer shows nothing | Check the storage CORS settings in V1 |
| The sweep of orphaned objects must not take the parts | Models would disappear after a while | V1 registers the parts' keys with the sweep, with a test |
| A backup and a hand-over of a leaving company must include the parts | A restored model would be missing | They can be made again from the IFC; V1 offers "prepare again" to the originator |
