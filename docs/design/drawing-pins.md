# Design: pins on drawings (U-05), API

A pin puts a record (a blocker first; later a question, snag, observation or photo) at a point of a
drawing sheet, and follows it to the next revision. It builds on design 02 §2.9, spec 02 §5.6,
R-32 and R-33, and departs from them where this page says so.

## Who sees a pin

A pin is shown only to somebody who **holds the revision** and **may read the record**. Anybody else
gets exactly the answer for a pin that does not exist: it is not in a list, not counted, and its
address answers 404.

- The revision is judged by the database: a placement is a protected row of the revision
  (`grt_drawing_pin_placements`), read only with a grant on it.
- The record is judged by its own module through a port. A list is filtered **before** it is paged,
  so a cursor or a page length says nothing about hidden pins.
- A pin has **no number**. `PIN-<project>-<seq>` (design 02) would show by its gaps that hidden pins
  exist. No route returns a total.
- Placing a pin on a record the caller may not read answers like an unknown record.

## Data

| Table | Class | Columns |
| --- | --- | --- |
| `drawing_pins` | WSH | `drawing_id`, `record_type`, `record_id`, `owner_org_id` (who placed it), `created_by`, `removed_at`, `row_version`. One live pin for a record on a drawing. No position, no text |
| `grt_drawing_pin_placements` | GRT, by the revision | `pin_id`, `revision_id`, `page_no`, `x`, `y`, `status` (`placed`, `carried`, `needs_review`), `placed_by`, `row_version`. One per pin and revision |

`x` and `y` are fractions of the page as displayed, origin top left, as for review marks
(`markup-and-stamps.md` §3). The drawing file is never written. "Resolved" (design 02) is not
stored: the record's module says whether it is closed, and closed pins are left out unless asked for.

## The port

```text
PinRecordSource
  recordType
  read(tx, viewer, ids)  -> for the ids the viewer may read: reference, title, closed
  mayPin(tx, viewer, id) -> whether the viewer's company may place or move its pin
```

A module registers its source at start. A type with no source cannot be pinned, and pins of a
switched-off module are not returned. For blockers: `read` is the register's own visibility; only a
company that is a party to the blocker (raised it, is blocked, blocks, or answers for the blocker)
may pin it.

## Routes (under `/v1/projects/{projectId}`)

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /drawings/{drawingId}/revisions/{revisionId}/pins` | `drawing_pin:view` | Paged, `includeClosed` |
| `GET /pins?recordType=&recordId=` | `drawing_pin:view` | Where a record is pinned, on revisions the caller holds |
| `POST /drawings/{drawingId}/pins` | `drawing_pin:create` | On the current published revision only; `Idempotency-Key` |
| `PUT /drawings/{drawingId}/pins/{pinId}/placement` | `drawing_pin:edit` | Moves, or confirms the place; `If-Match` |
| `DELETE /drawings/{drawingId}/pins/{pinId}` | `drawing_pin:edit` | Removes; `If-Match` |

Editing is the placing company's (A2), with the drawing's discipline and location (A3, A4).

## A new revision

Inside the publish transaction, every live pin of the drawing gets a placement on the new revision
from its latest one: `carried` when both sheets of that page are known and their width and height
agree within 0.5 %, else `needs_review`. A pin that still waited for a person keeps waiting.

**Sheet sizes.** Nothing records them for drawing revisions today, and switching the canonical copy
on for drawing files would make the copy the revision's newest file. So carry asks a port,
`SheetSizes`. Step 2 fills it: a consumer measures the pages of a published file in the compositor's
sandbox and then turns `needs_review` into `carried` where the sizes agree and nobody has touched
the pin. Until then every carried pin says "check the place".

## Steps

1. Tables, routes, the blocker source, carry at publish.
2. Sheet sizes (consumer), and the page-count check on placing.
3. Later, not here: a work item and a notice for `needs_review`; RFI, snag, observation and photo
   sources; the screens; the pin count on the register.

## Questions

1. **Sheet sizes:** step 2 as above (recommended), or wait for the canonical copy of drawings?
2. **Who may move another company's pin:** only the placing company (recommended), or also the
   drawing's originator after a new revision?
3. **Pins on unpublished revisions:** not allowed (recommended): a site pin belongs to the sheet
   in use.
