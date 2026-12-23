# Web design: document control (R1)

**Status:** design for review. **Covers:** M02-11b, M02-12b, M02-13b (`docs/product/r1-build-plan.md` risk 7). **Rules it follows:** `docs/design/02-document-control.md` (states, API, errors), `docs/design/digital-signatures-basic.md`, `docs/design/brand-and-theme.md`, ledger L-051, L-061 to L-063. It adds no business rule; where the backend design is silent, section 8 says so. **Mock-ups:** `docs/design/mockups/document-control/` (its README lists the screens and switches).

## 1. What every screen does

- **One job first.** Each screen has one primary button. Lists are dense (36 px rows); forms and reading are not. No decorative charts, cards or icons.
- **Ball in court is the headline.** Every record says who holds it, since when, and how late, in words plus colour (under 50% of the time, 50% to 100%, overdue; design 02 section 2.5.2).
- **What is current is never a guess.** A drawing shows its published revision; anything else is labelled for what it is.
- **No money.** No screen here has an amount field, column, total or export. A price-bearing file is not listed for a consultant or client and no message hints that it exists (design 02 section 2.5.5).
- **The server decides.** A button shows only when the policy service would allow the action; the screen still handles the refusal. Portals change defaults and navigation, never access.

## 2. Screens

### 2.1 Registers (drawings, submittals, transmittals)

One `RegisterLayout`: page header with the primary button, filter bar, table, "load more" footer with the loaded count.

| Register | Columns, in order | Filters |
| --- | --- | --- |
| Drawings | Number, title, discipline, type, current revision, status, location, open RFIs, updated | Discipline, type, container, location, open RFI or pin count, text |
| Submittals | Reference, title, kind, revision, state and code, held by, due, then one compact chip per chain step | Kind, state, discipline, held by, overdue, text |
| Transmittals | Reference, purpose, from, to, trigger, issued, acknowledged | Origin, trigger, sender, purpose, submittal |

- **2,000 drawings.** Server filters and sort, keyset pages of 50 (maximum 200), no page numbers. Sticky header and sticky number column. Text search is by number first. Column choice and "compact / comfortable" are kept per viewer. No client-side filtering of a partial list.
- **Saved views.** The filter and sort state lives in the URL, so a view can be bookmarked and sent. "Save view" stores a name and that query string for this viewer. Built-in views per portal: *With us*, *Overdue*, *Current for construction*. Shared, named views are open point W-1.
- **Row.** The number is the link. Superseded revisions never appear as rows; they are inside the drawing.
- **Submittal register.** Three counts sit on top (*With us*, *Due this week*, *Overdue*) and filter on click. Overdue rows carry an edge mark and "n days late". From 1280 px a preview at the end side shows the selected sheet, holder and dates; there, selecting a row previews it and the number opens it.

### 2.2 One drawing

Two panes: the sheet (viewer) and a side panel with tabs **Revisions**, **Details**, **Linked** (submittals, RFIs, transmittals).

- The header shows the number, title and a **currency badge**: *Current (rev C02)*, *Not current*, *In progress (WIP, only your company)*, *Shared, not published*.
- Revisions list newest first: code, container, suitability code, reason for issue, issued by and date. The current one is pinned at the top.
- An old revision opens with a full-width warning, "Superseded by C02. Do not build from this.", a button to the current one, and only the watermarked download.
- Publishing is the contractor's or originator's primary action, with a confirm dialog naming what it supersedes and who receives it.

### 2.3 Submittal, from draft to stamped review

One page per submittal with a **step strip** on top (Draft, Contractor check, Consultant, further steps as configured, Closed): connected steps showing organisation, code, date and days used of allowed, the current one marked "you are here". On a phone it is one line that opens.

| State | Contractor sees | Primary action |
| --- | --- | --- |
| Draft | Form by kind: title, discipline, files, linked drawings; a "who will review" preview (`route-preview`); pre-check results | **Submit** |
| Open actions block it | The list of open actions with a justification box each (the `RESUBMISSION_ACTIONS_OPEN` answer, up to 50) | **Close action**, then Submit |
| With reviewer | Read only, step strip, "held by" line | Recall, while no decision exists |
| Returned (C) or rejected (D) | The comments and actions | **Start revision n+1** |
| Approved (A, B) | Stamped file first, original one click away; actions to acknowledge and close for B | Acknowledge, Close action |

**Once there is an answer** the page starts with it: the code in the project's letter and its words, the company, the date, the comment, and the stamped file and review sheet to open or save. The document follows, with the stamped file first and *As sent* and *Review sheet* one click away, and the step strip moves below them, so that on a laptop the returned sheet is on the first screen. A document still being prepared is read again by itself for about ten minutes and is called late after five. A company that is not told of a document sees nothing of it.

Submit is one dialog: files and their scan state, the company stamp to be applied, and the re-authentication the signature rules require (fresh within 5 minutes).

### 2.4 Reviewer's screen

The screen that must be best. The sheet is the hero: navigation narrows to an icon rail, the tools are compact groups over the sheet (names on hover and for screen readers, active state, my layer's colour, zoom, page), the review panel is on the end side and the **decision bar** is fixed at its bottom. A pin and its comment light up together.

- **Sheet:** zoom, fit width, page strip, rotate, compare with the previous revision, layer list (mine, then sealed layers by organisation, each with its colour and a text name). Markup tools: cloud, arrow, rectangle, pen, highlight, text, callout.
- **Panel tabs:** *Comments* (numbered, each tied to a pin on the sheet; "needs action" switch), *Previous* round (comment, the contractor's answer, **Verified** or **Reject closure**), *Files*, *History*.
- **Draft safety:** my layer and comments save as I work; the bar says *Saved*, *Saving* or *Not saved, retry*. They stay private to my company until I decide.
- **Decision:** the four codes are radio buttons with the project's letter and label (never hard-coded). B, C and D are disabled with the reason shown until one comment exists (RULINGS §18); B says how many actions it will create.
- **Stamp and decide** is one button and two calls (design 02 section 2.4.4a): place the review stamp, then record the decision with it. The dialog shows the stamp as it will print. If the second call fails, the screen says the stamp is not yet on the record and offers *Decide again*; a stamp older than 30 minutes is re-applied, not reused.
- **Someone else decided first:** the screen reloads the step, keeps my draft comments on screen for copying, and says who decided.

### 2.5 Transmittal

Most are automatic (submit, forward, return, publish), so the register and a read-only sheet come first: parties, purpose, items with revisions, and per recipient *sent, delivered, first viewed, acknowledged*. The recipient's primary action is **Acknowledge**. **New transmittal** is a three-step builder (items, recipients, check and send). A recipient who may not see an item is named at step 2, before sending. After issue nothing is editable; the action is "Correct with a new transmittal".

## 3. The main task per portal

| Screen | Contractor | Consultant | Client |
| --- | --- | --- | --- |
| Drawing register | Find and publish the current drawing | Check what is current and what was submitted | Look up a current drawing |
| Drawing | Publish a revision, send it | Read, compare, raise an RFI response | Read, download the current one |
| Submittal | Prepare, submit, answer comments | Review and code | Follow status; decide only where the chain has a client step |
| Reviewer's screen | The contractor check step | The main screen | Only for a client step |
| Transmittal | Send and prove receipt | Acknowledge | Acknowledge |

Landing list: contractor and consultant open on *With us*, sorted by due date; client opens on *Overdue* across the chain. Subcontractors have no login: the main contractor picks the subcontractor on the record, and it shows as a field and a filter.

## 4. States

| State | What shows |
| --- | --- |
| Loading | Skeleton rows or a sheet-shaped skeleton; filters stay usable. No full-page spinner |
| Empty, nothing yet | What this register holds and the one action that fills it, only for those who may |
| Empty, filtered | "Nothing matches these filters" with **Clear filters** |
| Error | What failed, **Retry**, and the request id to quote. Filters and typed text are kept |
| No permission or hidden record | One "not found or not available to you" page. It never says which |
| Superseded | Warning strip, watermarked rendition only, link to current |
| Stale edit (`409`) | "Changed by someone else" with reload; my input stays visible |
| Viewer cannot render | File name, size and **Download**; comments still work by page number |

## 5. Arabic, phone, keyboard

- **Arabic.** Layout mirrors through logical utilities: side panel moves to the other side, tables read right to left, back arrows flip. The drawing sheet, zoom controls' plus and minus, and codes never mirror. Numbers, references and revision codes are isolated left to right (`<bdi>`). Alexandria, with 1.7 line height; a 36 px row still fits.
- **Phone (390 px), for site use.** Registers become a list: number, current revision badge, title, held by. Search first, filters in a sheet. The sheet fills the first screen, opened on the marked area; the decision is a fixed bar at the bottom; revisions and details follow below. The stamp dialog opens zoomed on the stamp. A reviewer can read, comment on a page or pin, and decide; freehand markup and the transmittal builder are offered from 768 px up. The viewer's toolbar is one row there: previous, page, next and zoom, with the rest under a menu button. Touch targets 44 px.
- **Keyboard.** Every action is reachable by Tab with the one focus ring. In a focused table: arrows move, Enter opens. In a focused viewer: plus, minus, 0 (fit), Page Up and Down, arrows pan, Esc leaves. A comment or pin can be placed and moved without a mouse. No single-key shortcut works outside its focused region. The toolbar is one Tab stop with arrow keys inside it, and an open dialog holds the focus.

**Dates and days.** A date shows day, month name and year (`8 Dec 2026`, `8 ديسمبر 2026`), with Latin digits, through the app's formatter. Its `en-AE` medium style already does this; its `ar-AE` medium style prints `8‏/12‏/2026`, which a site with many nationalities can misread, so M02-11b changes the formatter to the long month name for Arabic. Step allowances follow design 02: the consultant, client and RFI-free review steps count **calendar days** (14 for shop drawings and materials, 7 for method statements and RAMS), and the contractor's check counts **working days**. *Days used* is today minus the day the step opened; *days left* is the due date minus today. The mock-ups take every figure from `mockups/document-control/data.py`, and `check.py` fails when a page disagrees with it.

**Arabic terms, for a native reader to check.** `GLOSSARY.md` has no Arabic. These are proposals.

| English | Arabic |
| --- | --- |
| Submittals / one submittal | التقديمات / التقديم |
| Drawing register | سجل المخططات |
| Shop drawing | مخطط تنفيذي |
| Method statement | أسلوب تنفيذ |
| Transmittal | خطاب الإرسال |
| RFI | طلب معلومات |
| Revision | الإصدار |
| Review code | رمز المراجعة |
| Approved with comments | معتمد مع ملاحظات |
| Superseded | ملغاة |

## 6. Components

Existing, used as they are: `AppShell`, `PageHeader`, `Button`, `IconButton`, `Badge`, `Dialog`, `Select`, `TextField`, `EmptyState`, `ErrorState`, `Skeleton`, `Card`, `Heading`.

| Missing or short | Needed by | Note |
| --- | --- | --- |
| `DataTable`: sticky header and first column, density, column choice, load more, phone list, arrow keys | M02-11b | Extend the one table; no second table |
| `FilterBar`, `SavedViewMenu`, `Tabs`, `SidePanel` / bottom sheet, inline notice | M02-11b | In `components/ui`, so other modules reuse them |
| `DocumentViewer` with markup layer, page strip, layer list | M02-11b | Lazy-loaded chunk with its own size budget |
| `StepStrip`, `CodePicker`, `CommentList`, stamp preview | M02-12b | In the feature; `StepStrip` moves to shared when a second module needs it |
| File upload, checkbox, textarea | M02-12b | Attachments API; in `components/ui` |

Reference page: none is complete (the register page is an empty state), so the shell, `PageHeader` and the theme set the pattern. New strings go in the `document-control` namespace in both languages.

## 7. Build order and checks

1. M02-11b: table and filter work, drawing register, drawing page with viewer (read only).
2. M02-12b: submittal register and page, reviewer's screen, markup, stamp and decide.
3. M02-13b: transmittals, then RFI screens.

Each slice: Playwright run of its demo story per portal in both languages at 1440 and 390 px, axe with no violations, the no-raw-colour and direction checks, and a test that a consultant or client sees no price-bearing file.

## 8. Page rendering (measured spike, W-2)

pdf.js 6.5.438 in Chromium 159, one page of A1 size made of random strokes plus small labels, single runs on a 4-core cloud container with software rendering. "Phone" is a 390 px, 3x viewport with the CPU slowed 4 times, not a real device. Memory is the growth of all browser processes, so read it as an order of size.

| Sheet (line segments, file) | Device | First paint | Zoom to 400 % | Pan at 400 % | Memory |
| --- | --- | --- | --- | --- | --- |
| 20,000, 0.3 MB | laptop | 0.4 s | 0.07 s | 0.06 s | 0.26 GB |
| 100,000, 1.3 MB | laptop | 1.2 s | 0.4 s | 0.3 s | 0.57 GB |
| 300,000, 3.9 MB | laptop | 3.2 s | 1.0 s | 1.0 s | 1.0 GB |
| 20,000 | phone | 1.1 s | 0.5 s | 0.4 s | 0.20 GB |
| 100,000 | phone | 3.4 s | 1.9 s | 1.4 s | 0.51 GB |
| 300,000 | phone | 9.1 s | 4.5 s | 4.3 s | 1.0 GB |

The library adds about 515 KB gzip (136 KB main, 379 KB worker), loaded only with the viewer. **Decision:** pdf.js for laptops. It is not enough on a phone for dense sheets, and random strokes are kinder than real CAD output (no hatches, images or fills). So the phone gets a server-rendered image of the page first (an ADR-0017 document job), with sharper tiles for the zoomed area; M02-11b measures the demo sheets on a real mid-range phone against a budget of 2 s to first paint.

**Pictures too large for the device.** The viewer draws no picture over 40 million pixels (an A0 scan at 300 dpi is 139 million), and the same limit holds for a picture's soft mask or mask. The library checks only the picture itself, so the web build adds the check on masks, and checks a JPEG 2000 picture against the size its own data states. The limit is there so that a real oversized scan does not exhaust a tablet. It is not a defence against a file built to do that: a check of the file at upload is the place for it. The checks are in `apps/web/vite-plugins/pdfjs-size-limits.ts`, and the build fails if an upgrade of the library no longer allows it. Such sheets get a server-made image later, with the same document jobs.

**A newer revision not given.** Where a newer published revision exists that the company has not been given, the page says so in one calm line and names the consultant to ask. It never then calls the drawing unpublished. The register list cannot say this yet: the list answer has no such field.

**Reading and saving are two rights.** The viewer asks for the file `inline`, which needs `drawing:view`, so whoever opens the register can read a sheet, a foreman included. Download asks for it as an `attachment`, which needs `drawing:download`; without it there is no button, and no sentence tells the reader to download. A sheet on the screen can still be copied off it: the second right is about the file, not about what was read.

**CMYK and spot colours** are converted through the profile that ships with the library (CC0; its licence is served beside it). If the profile does not load, the sheet is drawn with approximate colours, with no note and one log line. The same holds for any colour profile the library cannot use. **Today that is every installation:** the edge's policy (`script-src 'self'`) does not let the library's colour engine, which is WebAssembly, start. Allowing `'wasm-unsafe-eval'` would turn it on; that is a change to the security policy, not made here.

**What the sheet says when something may be missing.** The library leaves things out without telling its caller; it only warns, in words that change between releases. So every warning, from its worker or from the page's thread, puts a note on the sheet, except a short list of harmless ones, each with its reason (`sheet-dropped.ts`). A reworded or unknown warning then shows a note too many, never one too few. The note is about the file, not the page, and offers the file; where a decoder did not load, it offers to try again. The log gets the kind of each warning once per file, never its content.

Two limits. Some losses raise no warning at all: damage inside a fax-coded (JBIG2) picture, a compressed page stream that is cut short, a missing second content stream and a missing annotation appearance. The server's check at upload is the place to find these. A broken picture that draws as rubbish gets no note either: it is visibly wrong.

Measured in headless Chromium at 800 x 1280 and a pixel ratio of 2: resident memory of the page and graphics processes, peak while drawing one page-filling picture and zooming to 300%. It is not a measurement on a tablet, which is still to be done.

| Picture | Peak |
| --- | --- |
| 0.007 million pixels (the starting point) | 0.50 GB |
| 10 million, grey | 0.59 GB |
| 39 million, black and white | 0.93 GB |
| 39 million, grey | 0.98 GB |
| 39 million, colour | 1.03 GB |

The limit is for each picture. A page of many pictures can add up to more.

## 9. Open points

| Id | Point | Answer |
| --- | --- | --- |
| W-1 | No design holds saved views on the server | Decided: per viewer in the browser, shareable by URL |
| W-2 | How a PDF page becomes pixels | Section 8 |
| W-3 | Revision compare | Decided: side by side and overlay, no automatic difference marking |
| W-4 | `route-preview` needs `submittal:create` | Decided: keep |
| W-5 | Does ADR-0016 cover title search in Arabic and English? | **No, not as written.** Its pipeline handles both scripts in one text, but a search entry has one `title` and nothing says both `title_en` and `title_ar` go into it. Needed before M02-11b: the indexer writes both into `title`, with a test that each language finds the record |
