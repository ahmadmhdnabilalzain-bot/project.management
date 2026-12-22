# Web design: the site side of R1

**Status:** design for review. **Covers:** M06-8b (daily report on the phone) and M07-6b (inspection and NCR screens). **Rules it follows:** `docs/design/03-meetings-and-daily-logs.md`, `docs/design/04-quality.md`, `docs/design/RULINGS.md` section 14. It uses the visual language, date rule and components of `docs/design/document-control-web.md`. **Mock-ups:** `docs/design/mockups/site/`. Where this page and a module design differ, the module design wins.

## 1. Principles

- The phone is the first screen: one column, 44 px targets, numbers with the numeric keypad.
- One decision per screen, in a bar fixed to the bottom of a phone and at the end side on a desktop.
- A screen says what it cannot do and why, beside the control (no signal, hold point).
- No amount appears on any site screen.

## 2. Screens

### 2.1 Daily report

Order follows the day on site: site status, weather, labour, work done with photos, equipment, hindrances, visitors. Labour is one number per company and trade, with a subtotal per company and a total; companies sit side by side on a desktop so a number stays next to its trade. *Copy yesterday* fills the numbers, marks each one *from yesterday* until it is edited or confirmed (one by one or *Confirm all*), and *Submit* stays disabled, saying how many are left. Equipment lines can be edited, added and removed. Text actions are in the accent colour with an icon and a 44 px target. R1 has only the manual weather adapter (design 03 section 3.2.1): the author types the values with a mandatory reason, and the report carries a *Manual weather* flag wherever it is read. A provider would later fill the same card. *Partly* and *Stopped* show a mandatory reason field (`stop_reason`); *Working* shows none.

Each work line takes a quantity and the progress added. When the progress gate refuses (an unreleased hold point), the line says which point and who releases it, and *Submit* waits (design 03 section 3.2.4). Each photo shows where and when it was taken, and flags the exceptions: outside the site area, or waiting to upload with the device's time. Tapping *Outside site area* says what it means: taken outside the project's site boundary, kept, and visible to every reader. Earlier reports and their state sit beside the form on a desktop, and a day the site was closed is named.

**Without a signal** (design 03 section 3.2.5): a notice says changes are kept on the phone and can be lost if browser data is cleared, a list shows what is waiting to upload, *Copy yesterday* is disabled and says it needs a connection, and *Submit* is disabled with the reason as its label. A line that changed on the server meanwhile opens the conflict screen; nothing is overwritten silently. A report locked meanwhile offers the unsent edits as an amendment.

**Client and consultant** read the same report with totals on top and labour as counts by company and trade. They see no worker names, documents or permits (RULINGS section 14). Visitor names are not listed here; design 03 decides who may open them. Photos are the evidence, so they are large here and each opens in a dialog with its work item, place, company, date, previous, next and close.

**The consultant's decision** (design 03 section 3.2) is one bar on the same page: *Counter-sign*, which is signed and states that it is not agreement to any claim, or *Return*, which shows a mandatory reason and is signed. The client never gets the bar. Returned, Locked and amendments are listed in section 6.

### 2.2 Inspection request

One page with a step line (Request, Booked, Result) and a **hold point** banner that stays on screen until the consultant releases it. The request shows the drawing revision, the inspection plan, the slot and the notice it gives against the notice required. Nothing is answered or chosen in advance: the screen counts the answers and the button says what is missing. Checklist answers are Yes, No or N/A, and N/A shows a mandatory reason field (R-7). Concrete and waterproofing need a photo taken on site.

The consultant sees the contractor's answer under each of their own, can add a comment to any item, and then chooses one of four:

- *Approved*: signed, releases the hold point.
- *Approved with comments*: at least one action with its text, owner and due date (`wir_comment_actions`, design 04). Signed, releases the hold point.
- *Rejected*: a mandatory reason, signed, and the hold point stays.
- *Return as incomplete*: a mandatory reason; the request goes back to the contractor and the clock pauses.

The person who asked for the inspection cannot record its result. **Inspections need a connection in R1** (design 04 section 1): there is no offline queue on this screen.

### 2.3 Non-conformance report

The step line shows Issued, Acknowledged, Cause and action, Accepted, Fixed and re-inspected, with organisation and date. The responsible party writes the cause category, the proposed disposition (required before acceptance, R-14), root cause, corrective action, preventive action and finish date, and sends them. The consultant reads them beside the finding and first chooses *Accept* or *Send back*; only *Send back* shows the reason field, which is required. *Back-charge* shows only its state (not decided, none, recorded), never an amount.

### 2.4 Registers

One layout for daily reports, inspections and NCRs: title and the create button (only for someone who may create), quick views, search, the filters, then a table on a desktop and one card per record on a phone. On a phone the filters sit behind a *Filters* button that shows how many fields are set. Rows are fetched by cursor, so the foot says how many are shown and offers *Load more*; it never claims a total. Filtering happens on the server.

| Register | Columns | Quick views | Filters |
| --- | --- | --- | --- |
| Daily reports | Date, reference, company, on site, status, late entry | All, not counter-signed (`status=submitted`) | Date range, company, status, late entry (design 03 section 5.2; location is left out of the mock-up) |
| Inspections | Reference, title, location, slot, status, hold point | All, rejected | Status, location, slot dates |
| NCRs | Reference, title, severity, responsible, status, due | All, overdue | Status, severity, responsible company, due date |

An overdue NCR has a red edge **and** the word *Overdue*. Two empty states differ: no record yet says what the register is for and offers the first one; filters that match nothing say the records are still there and offer *Clear filters*.

### 2.5 Offline conflict

Shown when an upload answers `409 STALE_VERSION` (design 03 section 3.2.5). The screen reads the line again and shows both versions side by side: the one on this phone with the time it was saved, and the one on the server with who changed it and when (`updated_by`, `updated_at`). Neither is chosen in advance, and the button names what it will keep. The queue is replayed in order, so it waits; the screen says so and counts the differences. A line is kept or replaced as a whole. After the last one, a summary lists what was kept and what is not in the report. *Decide later* leaves the queue and the phone's version as they are; the report cannot be submitted until the choice is made.

## 3. Data, routes and states

`P/` is the project's API prefix. Routes are those of designs 03 (section 5.2) and 04 (section 5.2).

| Screen | Data | Reads | Writes |
| --- | --- | --- | --- |
| Daily report entry | Report, weather, sections, lines, photos, earlier reports | `GET P/daily-reports`, `GET P/daily-reports/{reportId}` | `PUT P/daily-reports/by-key/{reportDate}`, `PATCH` report, `PUT .../weather`, the line routes, `:copy-previous`, `photo-captures`, `:submit` |
| Report, client and consultant | The same report, filtered and masked by the server | `GET P/daily-reports/{reportId}`, `GET P/photo-captures/{photoCaptureId}` | Consultant only: `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` |
| Inspection request | Request, current attempt, checklist, slot, ITP point, drawing revision, photos | `GET P/inspection-requests/{id}` | `PUT .../attempts/{n}/checklist`, `POST .../slots`, `POST .../submit` |
| Inspection result | The same, with the contractor's answers | As above | Checklist route, the workflow step decision, `.../comment-actions` |
| Registers | One page of records | `GET P/daily-reports`, `GET P/inspection-requests`, `GET P/ncrs` | None |
| Offline conflict | The phone's queued line and the server's line | The line's section, re-read | The line route with the new `If-Match`, or nothing when the server's version is kept |
| NCR, both parties | NCR, photos, response and CAPA | `GET P/ncrs/{id}` | `POST P/ncrs/{id}/acknowledge`, `/response`; the consultant decides on the workflow step |

| Screen | Loading | Empty | Error | Offline | No permission |
| --- | --- | --- | --- | --- | --- |
| Daily report entry | Card skeletons | No lines yet: *Add work* or *Copy yesterday* | The server's reason beside the control; a stale line shows both values | Edits queue (section 2.1) | Not found; a subcontractor sees only its own section |
| Report, client and consultant | Skeleton | *No report submitted for this day* | Message with *Try again* | Needs a connection | Not found. No decision bar without `dsr:approve` |
| Inspection request | Skeleton | A new request starts unanswered | Refusal codes in plain words beside *Send*; typed text stays | Says it needs a connection; typed text stays | Not found. Read only without `wir:edit` |
| Inspection result | Skeleton | Nothing answered | As above; separation of duties is explained | As above | No result bar without `wir:inspect` |
| NCR | Skeleton | No response yet: the form, for the responsible party | As above | As above | Not found. No form or decision without `ncr:respond` or `ncr:accept_capa` |
| Registers | Row skeletons | Two kinds (section 2.4) | Message with *Try again*; filters stay | Needs a connection | Not found. No create button without the create permission |
| Offline conflict | The phone's version at once, a skeleton for the server's | Not reached: no conflict, no screen | Stays on the screen with both versions; nothing is dropped | Choosing the server's version works; keeping the phone's waits for a signal | The server refuses the write; both versions stay on the phone |

## 4. Arabic and accessibility

Layout mirrors; codes, dates and numbers keep their own direction. Radios are real radios, the step line is an ordered list with the current step marked, and status is words as well as colour. Every comment field has a visible label. Text meets 4.5:1 contrast and controls 3:1 in both themes. Focus is always visible; when a choice reveals a required field, the field follows the choice in tab order, and a dialog holds focus until closed. Terms proposed, for a native reader: التقرير اليومي (daily report), طلب فحص (inspection request), نقطة إيقاف (hold point), تقرير عدم مطابقة (NCR), الإجراء التصحيحي (corrective action), الإجراء الوقائي (preventive action), الخصم على الجهة المسؤولة (back-charge).

## 5. Open points

| # | Question | Recommendation, used in the mock-ups |
| --- | --- | --- |
| S-1 | May the client read a report before it is countersigned? | Yes, once submitted, with the state shown |
| S-2 | Does the client see subcontractor company names beside the counts? | Yes: RULINGS section 14 says counts by trade and company |
| S-3 | Is *Copy from yesterday* wanted? It saves time and can carry a wrong number forward | Keep it, and mark copied numbers until someone edits or confirms them (M06-8b) |
| S-4 | The site works Saturdays, but the tenant calendar's default weekend is Saturday and Sunday | Reports exist for every day worked; deadlines in working days follow the tenant calendar, which each client sets |
| S-5 | Should the version not kept in a conflict be recorded on the server? | Yes, in the line's change history, so a wrong choice can be traced. The mock-up promises nothing about it |
| S-6 | Should a conflict merge field by field? | No. One line, one choice: mixing a quantity from one person with a progress from another can produce a value nobody entered |
| S-7 | The list routes of design 04 allow "allow-listed filters and sorts" without naming them | The filters in section 2.4 |
| S-8 | How do the registers search by reference or title? | A `q` parameter on each list route, or the platform search of design 04 section 7; to be settled by the owning slice |

## 6. Not designed here

| Flow | Owning slice |
| --- | --- |
| Returned report, resubmission, Locked report and amendment | M06-8b (screens), M06-6a (states) |
| Booking a slot: request, accept, propose, confirm | M07-6b |
| Creating a WIR, comment actions marked done and accepted, closing the WIR | M07-6b |
| NCR acknowledge, report rectified, re-inspection, close | M07-6b |
| Back-charge entry (contract parties only) | M07-6b, with M07-7a for the data |
| Snag register and snag screens | A later design pull request (M07-6b) |
| Client's and contractor's landing widgets | The dashboards design |
