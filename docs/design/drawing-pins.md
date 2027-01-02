# Design: pins on drawings (U-05), API

A pin puts a record (a blocker first; later a question, snag, observation or photo) at a point of a
drawing sheet, and follows it to the next revision. It builds on design 02 §2.9, spec 02 §5.6,
R-32 and R-33, and departs from them where this page says so.

## Who sees a pin

A pin is shown only to somebody who **holds the revision** and **may read the record**. Anybody else
gets exactly the answer for a pin that does not exist: it is not in a list, not counted, and its
address answers 404.

- The revision is judged by the database: a placement is a protected row of the revision
  (`drawing_pin_placements`), read only with a grant on it.
- The record is judged by its own module through a port. A list is filtered **before** it is paged,
  so a cursor or a page length says nothing about hidden pins.
- A pin has **no number**. `PIN-<project>-<seq>` (design 02) would show by its gaps that hidden pins
  exist. No route returns a total.
- Placing a pin on a record the caller may not read answers like an unknown record.

## Data

| Table                     | Class                | Columns                                                                                                                                                                             |
| ------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `drawing_pins`            | WSH                  | `drawing_id`, `subject_type`, `subject_id`, `owner_org_id` (who placed it), `created_by`, `removed_at`, `row_version`. One live pin for a record on a drawing. No position, no text |
| `drawing_pin_placements`  | GRT, by the revision | `pin_id`, `revision_id`, `page_no`, `x`, `y`, `status` (`placed`, `carried`, `needs_review`), `placed_by`, `placed_at`. One per pin and revision                                    |
| `drawing_revision_sheets` | GRT, by the revision | `revision_id`, `file_sha256`, `page_no`, `width`, `height` in points. Insert only                                                                                                   |

`x` and `y` are fractions of the page as displayed, origin top left, as for review marks
(`markup-and-stamps.md` §3). The drawing file is never written. "Resolved" (design 02) is not
stored: the record's module says whether it is closed, and closed pins are left out unless asked for.

The database refuses a pin in another company's name. Who may move one is the application's rule.
A pin row is read only by a company that holds some revision of its drawing. Such a company can
read, below the application, the columns `subject_type`, `subject_id`, `drawing_id`, `owner_org_id`,
`created_by`, the two dates of creation and removal and `removed_by`, also for a record it may not
read: an ID, who pinned it and when, with no place and no text. That is accepted, because whether a
record may be read is its own module's rule, which row security cannot ask. So a record of class CON
must never be pinned through this table: it would need a sibling table (R9).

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

| Route                                                   | Permission           | Notes                                                     |
| ------------------------------------------------------- | -------------------- | --------------------------------------------------------- |
| `GET /drawings/{drawingId}/revisions/{revisionId}/pins` | `drawing_pin:view`   | Paged, `includeClosed`                                    |
| `GET /pins?recordType=&recordId=`                       | `drawing_pin:view`   | Where a record is pinned, on revisions the caller holds   |
| `POST /drawings/{drawingId}/pins`                       | `drawing_pin:create` | On the current published revision only; `Idempotency-Key` |
| `PUT /drawings/{drawingId}/pins/{pinId}/placement`      | `drawing_pin:edit`   | Moves, or confirms the place; `If-Match`                  |
| `DELETE /drawings/{drawingId}/pins/{pinId}`             | `drawing_pin:edit`   | Removes; `If-Match`                                       |

Editing is the placing company's, with the drawing's discipline and location (A3, A4). The role
catalogue gives some site roles `drawing_pin:create` without `drawing_pin:edit` (a foreman): they
place a pin, and cannot move or confirm it.

The screen offers nothing the guard would refuse: the sheet's list says `mayAdd`, and each pin
`mayChange`, from the caller's roles on that drawing's discipline and location (`pins.access.ts`).

## A new revision

Inside the publish transaction, every live pin of the drawing gets a placement on the new revision
from its latest one: `carried` when both sheets of that page are known and their width and height
agree within 0.5 %, else `needs_review`. A pin that still waited for a person keeps waiting.

**Sheet sizes.** Carry asks a port, `SheetSizes`. A revision's file is fixed when it is shared, so
that is when it is measured: the share emits `drawing.revision_shared.v1`, and a job reads the file
in the compositor's sandbox (`pageFrames`, sizes as displayed) and keeps them in
`drawing_revision_sheets` (GRT, part of the revision) under the file's hash. Publishing then finds
them and carries at once. A job that finishes after the publish turns `needs_review` into `carried`
where the sizes agree and no person has answered. The job also measures the revision in use, so
drawings published before this release are covered at their next revision. A file that is not a PDF
or cannot be read leaves "check the place". The job shares the worker's single compositor run.

## Steps

1. Tables, routes, the blocker source, carry at publish. Built.
2. Sheet sizes, and the page-count check on placing. Built.
3. The drawing page: the pins on the sheet and in a list beside it, placing a blocker by tap or
   keyboard, opening its record, moving, confirming and removing. Built.
4. Later, not here: a work item and a notice for `needs_review`; RFI, snag, observation and photo
   sources; the pin count on the register.

## Decided

By the leader (RULINGS, "Site blockers and pins", and 23 December): only the placing company moves a
pin, a pin stands only on a published revision, and sheet sizes come from step 2 through the port.
