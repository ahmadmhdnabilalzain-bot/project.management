# Specified against submitted, submittal dates, sends to a subcontractor and checked actions

**Status:** accepted by the leader, 23 December 2026, with the decisions of section 10. It covers gaps U-101 to U-105 of `docs/product/gap-analysis-dubai-flow.md`. It is for the product, not only the demo.

**Builds on, and does not redefine:** `02-document-control.md` (submittals, `spec_sections`, `baseline_sets`, transmittals, external links), ADR-0014 (engine), ADR-0015 (notifications), `03-meetings-and-daily-logs.md` (actions), `variations-and-deviations.md` (`DeviationRegister`), RULINGS §2 (table classes) and §14 (record-only subcontractors), and the package `@pm/spec-compare` (branch `claude/p4-showcase-systems`, read at `0b3e6ce7`, not on `main`).

## 1. Scope

| In | Out |
| --- | --- |
| Requirements and accepted makers of a system as data, entered or imported by the consultant, frozen with the tender set, changed only on a recorded basis | Reading requirements out of a specification file |
| Offered values on a submittal revision, and a comparison by rule | Reading values out of a data sheet by AI (section 2.6, later) |
| Review due date, resubmission date, extensions, the submission schedule | Acceptance by silence, in any form |
| Email with attachments and a print pack for a record-only subcontractor | Email to any other outside party. A subcontractor login (L-061) |
| A check day, a checker, a recorded check and a flag on meeting actions | A new task module. Money in actions |

## 2. Requirements against offers

### 2.1 Tables

All tables carry the standard columns of `02-document-control.md` section 2.1. Published requirement rows are **insert-only**: there is no `UPDATE` or `DELETE` grant.

| Table | Class | Content |
| --- | --- | --- |
| `requirement_drafts` | PRV (the consultant that edits) | One open draft per system: `system_code`, names, `spec_section_id`, `discipline_id`, `body jsonb` checked by a Zod schema that equals the `Specification` type of `@pm/spec-compare` |
| `requirement_systems` | WSH | `system_code` (unique per project), `name_en`, `name_ar`, `discipline_id`, `spec_section_id` |
| `requirement_revisions` | WSH | `system_id`, `revision_no`, `or_equal boolean`, `basis` (`initial`, `addendum`, `variation`, `accepted_equal`, `correction`), `basis_record_id`, `reason`, `issued_by`, `issued_at`, `content_sha256` |
| `requirement_clauses` | WSH | Child of a revision: `clause`, `text_en`, `text_ar`, `mandatory`, `kind` (the seven kinds of the package), `value`, `min`, `max` (`numeric`), `unit`, `options text[]`, `standards text[]`, `match`. A `CHECK` per kind |
| `requirement_makers` | WSH | Child of a revision: `maker_name`, `maker_key` (upper case, single spaces), `origin`, `note` |
| `requirement_certificates` | WSH | Child of a revision: certificate kinds a product needs (`civil_defence`, `municipality_product`, `other`), bilingual label |
| `submittal_offers` | GRT child of a submittal revision | `system_id`, `requirement_revision_id` (pinned at submit), `maker`, `model`, `origin`, `supplier_name` |
| `submittal_offer_values` | GRT child | `clause`, `number`, `unit`, `text`, `yes`, `standards`, `page`, `claims_equivalence`, `source` (`entered`, `suggested`), `confirmed_by`, `confirmed_at` |
| `submittal_offer_certificates` | GRT child | `kind`, `number`, `expires_on`, `document_version_id` |
| `submittal_comparison_snapshots` | GRT child, insert-only | Written in the decision transaction: `step_id`, the `Comparison` as `jsonb`, the package version, the reviewer's reasons (section 2.4) |
| `accepted_equals` | WSH, insert-only | `system_id`, `maker`, `model`, `submittal_revision_id`, `accepted_by`, `accepted_at` |

A draft is private because the consultant's unfinished requirements are not for the contractor or the client. The pattern is the same as `meeting_agenda_drafts`. No table holds a price; every free text passes the `MONEY_IN_TEXT` guard.

### 2.2 Entry, import, issue and change

1. The consultant writes a draft in the screen, or imports two CSV files (clauses; makers) keyed by `system_code`. The import is all or nothing and reports each bad row and column.
2. **Issue** turns the draft into revision 1 (`basis = initial`) in one transaction, with a canonical hash.
3. A later change is a new revision and needs a basis: an `addendum` of the tender, an accepted `variation`, an `accepted_equal`, or a `correction` with a reason. The first three carry the id of that record, checked through its owner's port. The client and the main contractor are notified, and the review page shows what changed between two revisions.
4. A change never alters a submitted revision: the offer keeps the requirement revision pinned at its submit.
5. Requirements are written from the design stage onwards. The stage gate matrix (section 2.3 of `tender.md`) needs a row for them: the consultant writes in every stage from design to construction, although contractors submit only from award.

### 2.3 How it joins the specification index and the baseline

- A system points to one `spec_sections` row (section 2.5.1b of `02`). The specification register gains the column "requirements issued".
- **Freeze with the tender set.** `baseline_set_items.item_kind` gains `requirements`, with `requirement_revision_id` as a third alternative of the existing "exactly one" check, and the revision's hash as `file_sha256`. Freezing a `tender` set therefore freezes what was tendered. The tender package carries a rendered PDF of the revision, so a bidder needs no new grant.
- A submittal's `submittal_baseline_links` row may point to that item with `relation = 'develops'`, so `BASELINE_LINK_REQUIRED` is met. The review page shows **as tendered** (the baseline item) and **in force** (the pinned revision), and the differences between them.
- **Deviations.** The comparison raises nothing by itself. The reviewer flags a comment as today (`review_comments.is_deviation`, section 2.13.2), and `DeviationRegister.raise` records it. The panel offers "flag as deviation" on a clause and fills in the clause number.

### 2.4 Comparison and decision

1. The contractor picks the system on a `mas` submittal and fills a form with one row per clause. For a record-only subcontractor the main contractor fills it (L-061).
2. Submit is not blocked by a deviation: the contractor may propose one. The pre-submission checks (section 2.4.7 of `02`) warn on a missing mandatory clause, a maker that is not listed, or a required certificate that is missing or expired.
3. The review page calls `compareOffer` on read and shows deviations first (`byAttention`), the maker's standing, the page of the data sheet, and for a resubmission `compareRevisions` (resolved, broken, still open). The result **never decides a review**.
4. To approve (code A or B) while a mandatory clause deviates or is missing, the reviewer writes one reason for each such clause. To approve a maker that is `not_listed` (the list allows no equal), the reviewer must also flag a deviation, so that the owner's approval rule applies. Without these: `422 COMPARISON_REASON_REQUIRED` or `422 DEVIATION_REQUIRED`.
5. An **accepted equal** is recorded only when the reviewer ticks it on an approval of an `equal_proposed` maker. It is never derived. It does not change the requirement until a new revision with basis `accepted_equal` is issued.
6. The snapshot of step 3 and the reasons of step 4 are stored with the decision and printed on the review sheet.

### 2.5 Fit with the package

The `Specification`, `Offer`, `OfferedValue` and `VendorList` types map one to one to the tables. `SpecCompareError` maps to `422 SPEC_DATA_INVALID`, and the same validation runs at issue, so that a reviewer never meets it. The package takes JavaScript numbers: the schema limits a requirement value to 15 significant digits.

### 2.6 Later: AI reading of a data sheet

It writes offer values with `source = 'suggested'`. An unconfirmed value is left out of the comparison and shown as a suggestion. A person confirms each one. The AI rules of the project apply, and AI stays off where the client's rules need it (RULINGS §8). Nothing else changes.

## 3. Submission schedule and dates

### 3.1 The schedule (U-102)

**`submission_plan_items`** (WSH): `system_id` NULL, `kind`, `title_en`, `title_ar`, `responsible_org_id` (the main contractor), `subcontractor_org_id` NULL, `planned_submit_date`, `review_days`, `lead_time_days`, `required_on_site_date`, `submittal_id` NULL, `status` (`planned`, `withdrawn`). Imported from CSV or entered by the main contractor; the consultant and the client read it. Derived, never stored: `submitted`, `due_soon` (7 days), `late`, and `latest_submit_date` = required on site, less lead time, less two review periods (one resubmission). The schedule warns when the planned date is after the latest one.

### 3.2 Review due (U-103)

- Each open review step has `due_at` from the engine, computed from the project calendar. The default is 14 calendar days for materials and shop drawings and 7 for method statements and RAMS, a project setting, as `02` section 2.5.1 says. They are calendar days, and a due date on a non-working day of the project's calendar moves to its next working day (decision D-3). This needs a calendar-day rule in the calendar service beside `addBusinessTime`.
- Reminders 3 working days before and on the day; then an overdue mark and escalation to the consultant's lead, then to the client's representative, by E-02 `workflow.sla_breached`.
- **Silence accepts nothing.** A submittal template has no deemed outcome. A fitness test fails if a submittal step carries one.
- **Extension.** The consultant's lead may move a review due date later, with a reason. The first due date stays visible and both parties are notified. The engine needs one command for it, `redateStep` (engine request E-1): audit, `If-Match`, timers replaced.

### 3.3 Resubmission date and required on site

**`submittal_date_events`** (GRT child, insert-only, because a submitted revision is evidence): `kind` (`resubmit_by_set`, `extension_requested`, `extension_granted`, `extension_refused`, `required_on_site_set`), `date_before`, `date_after`, `reason`, `by_user_id`, `at`. The current value is the latest row.

- On `revise_and_resubmit` or `rejected` the decision command takes `resubmitBy`. The form proposes the decision date plus 14 days (setting); it cannot be in the past. It warns when it is after the required-on-site date.
- The submitter may ask for more time, with a reason and a date. The reviewer grants or refuses.
- When the date passes: the revision is marked overdue (derived), the handler has a work item, reminders go weekly, the consultant sees it, and the client's register shows it. **No state changes by itself.**
- `required_on_site_date` exists on the submittal (R-27). A change is recorded as an event. The submittal register and the dashboards sort by the days left.

## 4. Send to a subcontractor (U-104)

### 4.1 The contact

**`subcontractor_contacts`** (PRV, the main contractor): `participant_id` (a record-only participant that this contractor appointed), `name`, `email_enc`, `email_hmac`, `state` (`unconfirmed`, `confirmed`, `retired`), `added_by`, `confirmed_by`, `confirmed_at`. One confirmed address per participant and purpose.

Safeguards against a wrong or changed address:

- there is no free-text recipient field anywhere in the send;
- a new or changed address needs a **second person** of the contractor to type it again before it is usable (`422 CONTACT_UNCONFIRMED` until then), and the change needs step-up;
- the old address gets a one-line notice that it was replaced, with no document and no link;
- the send dialog shows the company, the person and the whole address, and asks to confirm;
- an address that another company of the project already has is refused (`422 CONTACT_ADDRESS_IN_USE`).

### 4.2 What may be sent

The command `POST .../submittals/{submittalId}/revisions/{revisionNo}:send-to-subcontractor` takes the contact id, the file ids and an optional note (500 characters, `MONEY_IN_TEXT`). The server checks every one of these and refuses the whole send otherwise:

| Rule | Refusal |
| --- | --- |
| The sender holds `submittal:send_subcontractor`, for the main contractor | `403 FORBIDDEN` |
| The revision's `subcontractor_org_id` is the contact's organisation: only its own work | `422 NOT_SUBCONTRACTOR_WORK` |
| The decision is sealed and returned to the contractor | `422 ANSWER_NOT_RETURNED` |
| Each file is the review sheet, the stamped file or a submitted file of this revision, with a clean scan | `422 FILE_NOT_SENDABLE` |
| No price-bearing file and no CON row. In this version no priced file at all, even of the subcontractor's own contract | `422 FILE_NOT_SENDABLE` |
| No party-internal note and no unsealed comment: they are not part of the three file kinds | (by construction) |
| Total size at most 15 MB (setting). Above it, the sender chooses a secure link (`external_links` of `02` section 2.8: 14 days, watermark) | `422 ATTACHMENTS_TOO_LARGE` |

### 4.3 Record, sending and failures

- In one transaction: a transmittal (`origin = from_list`, `kind = external`, `purpose = for_information`) with one item per file and its `file_sha256`, one recipient with the participant and the encrypted address, the audit entry and the outbox event. The transmittal number is in the subject.
- A worker job sends through the `EmailTransport` of ADR-0015. It checks again, at send time, that the sender is active, that the contact is still confirmed and unchanged, and that each file has the recorded hash. Otherwise the delivery is `suppressed` and the sender is told.
- Delivery states: `queued`, `accepted` (the mail server took it), `failed`, `suppressed`. The screen says "handed to the mail server", never "received".
- A permanent refusal (`5yz`) marks the delivery `failed`, adds the address to `email_suppression` and raises a work item for the sender. Temporary refusals follow the retries of ADR-0015 D7. A bounce that arrives later needs a bounce mailbox, which this version does not have; it comes with the production mail provider (decision D-7). The sender may mark "did not arrive", and `Reply-To` is the sender's work address.
- A retry never sends twice: the delivery row is the idempotency key.

### 4.4 Print for the subcontractor

One button makes one PDF through the renderer: a cover sheet (transmittal number, project, subcontractor, list of files), the review sheet, the stamped file and the comment list. It runs under the same rules as section 4.2, except size and contact, and writes a transmittal with the recipient marked "handed over on paper".

### 4.5 Amendment of ADR-0015

ADR-0015 D6 lets an email carry a type label, a reference, the project name, a due date, a status and a link. A send of documents breaks that on purpose. The leader accepted this text (decision D-2); it is added to the ADR with slice SAS-6a:

> **Amendment: a send of documents to a record-only subcontractor.** D6 binds every **notification** email and is unchanged. A **document send** is a different thing: an act of a named person who holds `submittal:send_subcontractor`, to one registered and confirmed contact of a record-only participant that the sender's organisation appointed. It may attach the review sheet, the stamped file and the submitted files of that subcontractor's own work, after the sealed answer. It never attaches a price-bearing file, an internal note or a file without a clean scan. Its body is a fixed template and one optional note. It carries no login token. It is recorded as a transmittal with the hash of every file, and it uses the `EmailTransport` of this ADR with its suppression list and rate limits (at most 60 sends an hour for each organisation). There is no other way to send a file by email, and no send without a person. The threat this adds, a document that leaves the system to a wrong or forwarded mailbox, is accepted by the owner's request and limited by the confirmed contact, the second person on a change, the transmittal record and the audit entry.

The STRIDE line "No send API" of ADR-0015 changes to "No send API for notifications". It changes with the same amendment.

## 5. Actions out of the weekly meeting (U-105)

### 5.1 What already exists

Spec 03 section 5.3 and design 03 sections 2.8, 3.8 to 3.10 give: an action from a minutes line or ad hoc, assigned to an organisation and optionally a person, a due date, My Work, evidence on completion, verification by the raiser or the chair, return with a reason, re-dating with a count, carry-forward, and a filtered list across series. None of that is repeated here.

### 5.2 What is missing

| Missing | Addition |
| --- | --- |
| "I will check it on Tuesday" | `meeting_actions.check_on date NULL`, `checker_user_id NULL`. The checker belongs to the raiser's or the chair's organisation and defaults to the person who raised it. Both are fields of a minutes line of kind `action` |
| A recorded check | **`action_checks`** (family child, insert-only): `action_id`, `meeting_id` NULL, `check_date`, `result` (`done`, `not_done`, `partly`), `note`, attachments, `next_check_on`, `by_user_id`, `at` |
| Flag when not done, while the assignee has not said "done" | `flagged` is derived: the latest check is `not_done` or `partly` and the action is not closed. The status machine does not change |
| The check closes the loop | `done` on an action in `done` runs the existing verify decision; `not_done` on it runs the existing return. `done` on `open` or `in_progress` closes it with the note (new transition, by the checker). The `verify` step's assignees include the checker |
| The named subcontractor | `on_behalf_of_participant_id` NULL: the action stays with the main contractor and names the subcontractor |
| The check day before the minutes are issued | An action may go live in the running meeting (decision D-4). The chair has "assign now": an ad hoc action with `origin_meeting_id`, which relaxes the `CHECK` on the origin columns. The minutes line then refers to it instead of making a second one, and issuing the minutes confirms it. When the issued minutes change its text, assignee, due date or check day, the action takes the change, an `action_updates` row records before and after, and the owner of the action is shown the difference and notified. A line removed from the minutes cancels the action with that reason, shown in the same way |
| Seeing it | On `check_on` the checker has a work item (`site.action_check`). `GET P/meeting-actions` gains `checkDueBefore`, `flagged`, `checkerUserId`. One "Actions" page lists all series, with tabs: mine, to check, flagged |

A flag notifies the assignee and the chair. The carried-forward agenda item shows the checks. The client sees a flag only for an action it can already see.

## 6. Permissions, API and events

### 6.1 Permissions (catalogue change)

| String | Ceilings | Default roles |
| --- | --- | --- |
| `requirement:view` | developer, consultant, contractor | all who hold `submittal:view` |
| `requirement:manage`, `requirement:issue` | consultant | lead consultant, design manager; `manage` also the consultant document controller |
| `submission_plan:view` | developer, consultant, contractor | all who hold `submittal:view` |
| `submission_plan:edit` | contractor | contractor document controller, project manager |
| `subcontractor_contact:manage` | contractor | project manager, contractor document controller |
| `submittal:send_subcontractor` | contractor | project manager, contractor document controller |

Dates use `submittal:review` (set and grant) and `submittal:create` (ask). A review extension uses `submittal:review` with the consultant lead's role. A check uses `meeting_action:close`, held by the named checker.

### 6.2 API (all under `/v1/projects/{projectId}`)

| Route | Notes |
| --- | --- |
| `GET/PUT requirement-drafts/{systemCode}`, `POST requirement-drafts:import`, `POST requirement-drafts/{systemCode}:issue` | Consultant only |
| `GET requirement-systems`, `GET requirement-systems/{id}/revisions/{n}` | With the difference from the earlier revision |
| `PUT submittals/{id}/revisions/{n}/offer` | Draft revision only |
| `GET submittals/{id}/revisions/{n}/comparison` | Computed; the stored snapshot after a decision |
| decision command of the submittal step | New optional fields `resubmitBy`, `clauseReasons[]`, `acceptEqual` |
| `POST submittals/{id}/dates`, `POST workflow/steps/{stepId}:redate` | Section 3 |
| `GET/POST submission-plan`, `POST submission-plan:import`, `PATCH submission-plan/{id}` | Section 3.1 |
| `GET/POST subcontractor-contacts`, `POST subcontractor-contacts/{id}:confirm` | Section 4.1 |
| `POST submittals/{id}/revisions/{n}:send-to-subcontractor`, `:print-for-subcontractor` | `Idempotency-Key` required |
| `POST meeting-actions/{id}/checks` | Section 5 |

A hidden or foreign id in a body is `422 REFERENCE_INVALID`, in a path `404 NOT_FOUND`.

### 6.3 Events and notifications

`requirement.issued.v1`, `submittal.resubmit_date_set.v1`, `submittal.resubmit_overdue.v1` (published by the daily job, once), `document_send.requested.v1`, `document_send.failed.v1`, `meeting_action.check_due.v1`, `meeting_action.flagged.v1`. Payloads are ids, dates and codes, with no text and no address. Notification classes: deadline for the dates and checks, activity for a new requirement revision, mandatory for a failed send.

## 7. Tests

- **Isolation.** A second contractor cannot read an offer, a contact or a date event of the first. The client and the consultant cannot read a contact or an address. A draft of requirements is invisible to everyone but its organisation, a definer route included. Every new table is in the table-class fitness rules.
- **Real sessions.** Each new route has one test through `SessionPrincipalSource`.
- **Immutability.** Update and delete of an issued revision, a snapshot, a date event and a check fail in the database.
- **Comparison.** The package's tests, plus one round trip per kind: stored rows give the same `Comparison` as the input object. Approval without reasons is refused; approval of an unlisted maker without a deviation is refused.
- **Silence.** After the review due date and after the resubmission date, the state is unchanged and no decision row exists.
- **Send.** Each row of the table in section 4.2; a changed address between command and job; a changed file hash; a retried job sends once; no price-bearing file reaches the transport, tested with a classified priced file; the log and the event hold no address.
- **Actions.** Each check result from each status; one work item per check day; a flag disappears on a later `done`.
- **End to end.** Consultant issues fire alarm requirements; contractor offers a detector that deviates; consultant sees it first, returns it with a date; contractor prints and sends it to the subcontractor; resubmits; the revision comparison shows the clause resolved.

## 8. Slices

Sizes as in the build plan: S about 500 lines, M about 1000, L about 1500.

| Id | Delivers | Needs | Size |
| --- | --- | --- | --- |
| SAS-1a | Requirement tables, draft, import, issue, read API, catalogue strings | M02-6a (`spec_sections`) | M |
| SAS-1b | Screens: import, edit, issue, read | SAS-1a | M |
| SAS-2a | Offer, pin at submit, comparison, reasons, snapshot, accepted equal | SAS-1a, `@pm/spec-compare` on `main` | M |
| SAS-2b | Offer form and comparison panel on the review page, revision differences | SAS-2a | M |
| SAS-3 | `requirements` baseline item, change bases, tender PDF | SAS-1a, M02-7a | S |
| SAS-4a | Review due on submittal steps, `redateStep`, resubmission date, extensions, overdue job | Engine timers (on `main`), P-CAL | M |
| SAS-4b | Screens for the dates and the overdue lists | SAS-4a | S |
| SAS-5 | Submission schedule: table, import, views, screen | SAS-1a, SAS-4a | M |
| SAS-6a | Contacts, send, print pack, transmittal, job | M02-8a, P-NTF3, P-DOC2, the ADR amendment | L |
| SAS-6b | Contact and send screens | SAS-6a | S |
| SAS-7a | Check day, checker, checks, flag, assign now, filters | M06-4a | S |
| SAS-7b | Actions page and check dialog | SAS-7a, M06-5b | S |

Suggested order: SAS-4a first (small, and the review dates of `02` are not set yet), then SAS-1a, SAS-2a, SAS-2b, SAS-7a, then the rest.

## 9. Seed

Synthetic, on the demo tower: requirements for fire alarm and voice evacuation, chilled water pumps and porcelain floor tiles, with two or three invented makers each; one material submittal that complies, one with two deviating clauses returned with a resubmission date already passed, one with a maker proposed as equal; ten schedule rows, two late; one record-only subcontractor with a confirmed contact on an `example.test` address; three actions, one flagged. The demo profile never sends mail: a send is recorded and shown as "not sent in a demonstration".

## 10. Decisions of the leader, 23 December 2026

| # | Decision |
| --- | --- |
| D-1 | U-101 to U-106 join R1. U-106 is the record and the decision only |
| D-2 | The amendment of ADR-0015 in section 4.5 is accepted |
| D-3 | Review periods are calendar days, rolled to the next working day of the project's calendar |
| D-4 | An action may go live in the running meeting. The minutes confirm it, and a change in them is shown to its owner |
| D-5 | Approving a maker that is not listed raises a deviation |
| D-6 | A new or changed subcontractor address needs a second person and step-up |
| D-7 | No bounce mailbox now. It comes with the production mail provider |

Still to be requested of their owners: `redateStep` in ADR-0014 (engine request E-1) and the catalogue strings of section 6.1.

## 11. The submittals a specification book asks for (M23-9, U-113)

A reader proposes, line by line, what a book asks to be submitted. A person accepts each line. Nothing is sent to any model or outside service.

### 11.1 Source

The book is a file the caller can already open on a **drawing** of the register or on a **submittal**, and whose words have been read (`grt_document_pages`). There is no new upload. The request names the drawing or submittal, and the server picks the files exactly as search does for that person: the register permission and the shown file for a drawing, the viewable revisions for a submittal, and row security underneath. A record the person may not open answers `404`.

### 11.2 Reading

A pure function over the extracted text, which has no line breaks. It reads books laid out in sections and numbered articles in English:

- `SECTION 09 30 13` (or five digits) starts a section;
- an article whose heading in capitals ends in `SUBMITTALS` (`1.3 ACTION SUBMITTALS`) holds the items;
- items are taken in order `A.`, `B.`, `C.`, so a stray initial inside a sentence splits nothing;
- the article ends at the next numbered heading, `PART n`, `END OF SECTION` or the next section.

The kind is proposed only where the item's first words say it (samples, shop drawings, product data, method statement, risk assessment). Otherwise it is empty and the person chooses. Scanned pages are read by OCR like any file; a book in Arabic or in another layout gives no lines, and the screen says so rather than guess. A reading gives at most 500 lines and says when it stopped.

### 11.3 Accept and withdraw

Proposals are not stored. Accepting a line sends its key; the server reads the book again and refuses a key it does not find, so clause and page are never the client's word. The person may correct the title and must give the kind and the discipline; the discipline must be one their role reaches.

`required_submittals` (class WSH, written by consultants only): section number and index section, clause, kind, title, discipline, source record and file, page, line key, state `accepted` or `withdrawn`. One accepted row per line key in a project, so the same line of a later issue of the book is not accepted twice. The excerpt is shown while proposing and is **not** stored: it stays behind the file's own permissions. Accepting publishes the title to the project, and the title passes the money guard. A row is withdrawn, never deleted, and only by the company that accepted it.

Reading and accepting need `requirement:manage`; the list needs `requirement:view`. The submission schedule (M23-5a) takes its lines from this list.
