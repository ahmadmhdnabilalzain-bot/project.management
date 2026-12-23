# Web design: the people side of R1

**Status:** design for review. **Covers:** My Work, staff documents and site attendance on the web. **Rules it follows:** `docs/decisions/0014-approval-workflow-engine.md`, `docs/decisions/0015-notification-and-work-queue.md`, `docs/design/staff-and-company-documents.md`, `docs/design/06-site-attendance.md`, `docs/design/RULINGS.md` section 14. It uses the visual language, date rule and components of `docs/design/document-control-web.md` and `docs/design/site-web.md`. **Mock-ups:** `docs/design/mockups/people/`. Where this page and a module design differ, the module design wins.

## 1. Principles

- **Who sees a person is decided by the server.** A screen for a party without that right is a different screen with counts, never the same screen with fields hidden.
- **No personal data in a work item or an update.** Their titles are non-personal (ADR-0014): *Renew an expired work permit*, with the company. The name appears on the record, after it opens and is checked again.
- **Ask only for what the task needs.** No screen shows a nationality or a photo of a person. Document numbers are hidden until someone asks for one and gives a reason.
- **Status is words as well as colour**, and a screen says what it cannot show or count, and why.
- The phone is designed, not shrunk: lists become cards with the date under the text, the matrix becomes one list per role, and the one decision of a form stays at the bottom.

## 2. Screens

### 2.1 My Work

The landing page for most people. Items are grouped *Overdue*, *Today*, *Coming up* and *No due date*, in that order (ADR-0015 D2). Each row says what to do in a verb, then the module, the record number and one short fact. Tabs separate *For me* from *Waiting on others*, which names who holds each item and since when. *Delegated to me* is a filter. Updates are a second column, below the list on a phone, with unread ones marked; reading one does not finish any work. With nothing open, the screen says so and offers *Waiting on others*.

The client side and the consultant have the same screen with their own items. It never holds a person's name.

### 2.2 Staff documents

Three tabs: **People**, **Renewals**, **Required documents**.

- **People.** Quick views *All*, *Blocked*, *Conditional* and *Cleared* carry their counts. Rows that need action come first, with the reason and the date. The main contractor also keeps the people of its subcontractors, and the screen says so.
- **One person.** A blocked person has one plain sentence at the top, in the red of the status: everything that has to be fixed before entry, and nothing else. Then every document the matrix asks of the role, with its state and one action (*Open*, *Upload* or *Upload renewal*). Health documents are marked, and open only with the health permission. Beside them: what the status is made of (the four categories), *Share with PRO*, and *Show a number*, which needs a reason from the closed list and shows it for 60 seconds.
- **Upload.** The scan and the fields. *Submit* counts at once (L-057). The automatic check writes a note: what the scan reads, what was entered, and how to correct it with a renewal. It never blocks, never changes a status and never disables a button. A check that could not run says so.
- **Renewals.** Five bands (expired, 7, 30, 60 and 90 days) above a month-by-month view. Each due item has its own *Upload renewal*. People's and companies' documents share the calendar.
- **Required documents.** Documents against roles: *Blocks*, *Condition* or *Advice*, each with its basis (law, practice, not verified). Only the tenant administrator edits it, and a legal requirement cannot be relaxed. Site induction is a state of its own, not a document.

### 2.3 Attendance

- **Who is on site now.** *On site*, *Present today*, *Possibly on site, not confirmed* and *Card or code only*, then the named list with how each was verified, and counts by company and trade. A device that is offline is announced above the numbers, because they may be short.
- **Review.** Grouped by reason, each with a sentence on what it means. *Confirm all* exists only for old-list scans (design 06 section 6). A rejection needs a reason. A reviewer's own entry shows *Your entry* and no buttons.
- **Add an entry.** Person, direction, date, time, gate and a required reason. The screen says before saving that it counts only after a second person confirms it.
- **Muster list.** Made for a phone in an emergency. The first line answers how many to find, how many are accounted for and how many in all. Then the people to look for (unconfirmed), then those present by card only, with a line asking to check they are really there, then each company with its count and *Call supervisor*. *Export PDF* before the signal is lost. *Found* is a mark on one phone and is not recorded (R1); the screen says so, because several people search at once.
- **A blocked person who got in.** The gate can accept someone it should not: an old list, a manual entry, or a status that changed after they entered. If a blocked person has a counted entry and no exit, a red line stands above the list with the name, what blocks them and since when. Only the main contractor, which holds the named status, sees it. A client or consultant sees their counts and nothing about it.

### 2.4 As built: the company's own papers

`/company/people`, `/company/people/{personId}`, `/company/papers` and `/company/expiry`, in
`apps/web/src/features/company-papers`. They belong to the chosen company, not to a project: the
menu and each page ask the session's company permissions, and a project role opens none of them.
A client or consultant company sees only papers it holds itself, so another company's workers
never reach it.

Not built yet, each for want of its server side: scanned copies and check notes, revealing a
number, *Share with PRO*, *Blocked / Conditional / Cleared* and what a role requires, the
month view of renewals, and *Staff compliance* counts for the client and the consultant.

## 3. What the client side and the consultant see

| Screen | Their version | What is missing there |
| --- | --- | --- |
| My Work | Their own items and updates | Nothing is removed; no row names a person |
| People list and one person | Not found. **Staff compliance** instead: blocked, conditional, cleared and total, exact per company | Every name, role, document, date, number, scan, check note and the upload |
| Renewals | Company documents this project asks for: type, company, valid or not, and until when | People's documents, files, numbers, *Upload renewal* |
| Required documents | The same matrix, read only | Any edit |
| Attendance | *On site now*, *Present today*, counts by company and trade | Names, times, gates, verification, devices, review, manual entry, muster list and export |
| Review, add an entry, muster | Not found | The whole screen |

A company with 5 or more people shows its exact count. Companies under 5 have no row of their own: they are counted together as *Other employers*, shown only when that holds 5 or more (spec 06, AC-56). **A total on these screens is the sum of the rows shown there.** When that leaves people out, one line says so and does not give the number, because the difference would reveal it. Within a company, a trade with fewer than 5 people deployed is counted in *other trades*, which takes the next smallest trades until it holds 5 (`docs/design/named-people-privacy.md`, sections 4 and 5). The threshold counts people deployed, so a figure for who is on site now may be smaller than 5. A count that is being recalculated shows *updating*, never an older figure as current. A link to a screen they may not open answers *This page is not here*, and does not say which of the two is true.

## 4. Data, routes and states

`P/` is the project's API prefix and `O/` is `/v1/organisations/{organisationId}/`.

| Screen | Reads | Writes |
| --- | --- | --- |
| My Work | `GET /v1/me/work-items`, `/counts`, `GET /v1/me/notifications`, `/unread-count` | `POST /v1/me/work-items/acknowledge` |
| People, one person | `GET O/people`, `O/people/{personId}`, `.../documents`, `.../compliance` | `POST O/people`, `POST .../documents/{documentId}/reveal`, `.../share-with-pro` |
| Upload | `GET .../documents/{documentId}/check-notes` | `POST .../documents`, `.../submit`, `.../renewals`, the ADR-0007 upload |
| Renewals | `GET O/expiry-watch`, `/summary` | None |
| Required documents | `GET /v1/compliance/requirements`, `/staff-roles` | `POST`, `PATCH`, `DELETE /v1/compliance/requirements` |
| Staff compliance | `GET P/compliance/summary`, `P/compliance/organisations` | None |
| Attendance | `GET P/attendance/presence`, `/manpower`, `/devices` | None |
| Review | `GET P/attendance/review-queue` | `POST .../review-queue/decisions` |
| Add an entry | The roster, gates | `POST P/attendance/events`, `.../{eventId}/cosign` |
| Muster | `GET P/attendance/muster` | `POST P/attendance/muster/export` |
| Attendance, counts only | `GET P/attendance/headcount` | None |

| Screen | Loading | Empty | Error | No permission |
| --- | --- | --- | --- | --- |
| My Work | Row skeletons | *Nothing waits for you* | Message with *Try again*; the two halves fail on their own | A row the reader may no longer see is left out of the list and the count |
| People | Row skeletons | No people yet: *Add a person*. No match: *Clear filters* | Message with *Try again*; filters stay | Not found |
| Upload | Progress, then the virus scan | Not applicable | The server's reason beside the field; typed values stay. A failed check is a note, not an error | Not found |
| Staff compliance | Card skeletons | Under the threshold: *Too few people to show* | Message with *Try again* | Not found |
| Attendance | Card skeletons | *Nobody is on site* | Message with the time of the last good figures | Not found |
| Review | Row skeletons | *Nothing waits for review* | The refusal in plain words beside the row (own event, supervisor rule) | Not found; consultants and clients cannot hold the role |

Attendance writes need a connection. The gate device's offline queue is design 06 section 8, not these screens.

## 5. Arabic and accessibility

Layout mirrors; codes, times and numbers keep their own direction, and names are isolated so mixed text does not reorder. The matrix is a real table with row and column headings, and a repeated button names its person for a screen reader. Text meets 4.5:1 contrast, targets are 44 px on a phone, and focus is visible. Terms proposed, for a native reader: مهامي (My Work), وثائق العاملين (staff documents), امتثال العاملين (staff compliance), قائمة التجمّع (muster list), ربما في الموقع، غير مؤكد (possibly on site, not confirmed).

## 6. Decisions

Ruled by the leader on review.

| # | Question | Ruling |
| --- | --- | --- |
| P-1 | The threshold of 5 is set for companies, not for trades | A trade with fewer than 5 people deployed is not shown. It goes into *other trades*, which takes the next smallest trades until it holds 5, so no cell can be worked out by subtraction |
| P-2 | A manual entry needs a reason, and `attendance_events` in design 06 has no column for it | Add a required `manual_reason` to the event, declared as free text, never logged |
| P-3 | *Waiting on others* needs a list of steps the reader raised and someone else holds | A second view of `GET /v1/me/work-items`, read from the workflow steps under the reader's grants |
| P-4 | *Call supervisor* needs a number | The company's position holder from the organisation chart, under its contact visibility |
| P-5 | Is *Found* on the muster list recorded? | Not in R1, and the muster screen says the marks stay on that phone |

## 7. Not designed here

| Flow | Owning design |
| --- | --- |
| Gate device enrolment and the kiosk screens | Design 06 sections 3 and 8 |
| Adding and editing a person, offboarding, erasure | Staff documents, sections 3 and 6 |
| PRO case inbox and case | Staff documents, section 7 |
| Organisation chart | Staff documents, section 8 |
| Device list, worker mapping, CSV import | Design 06 sections 5 and 7 |
| Notification preferences | ADR-0015 |
