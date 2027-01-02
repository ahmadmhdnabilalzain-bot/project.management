# Proof of main

What the tester of `main` has walked in the running product (ledger L-107, playbook §11). One row
for each slice of release 1 that `docs/product/pending-builds.md` counts as on `main`. Nothing here
passes on the strength of reading the code.

**Proven: 36 of the 174 slices of release 1.**

**Rows:** 38 passed, 1 failed, 54 not proven.

## How the product is run

`python3 scripts/proof/run.py up` makes a new installation on one machine, from an empty database:
the production profile, the production web build, the role script of a client installation, the
migration job, the key store and its ceremony, the virus scanner (ClamAV), the object store with
its five identities, and a sign-in realm without users. Then, as the runbooks say: the first
administrator, the installation lists, and everything else through the product with real sessions.

Differences from a client's installation: one machine and the host network; PostgreSQL and Valkey
without TLS (the documented opt-out); MinIO as the object store; the identity provider in
development mode; no signature updates for the scanner; not the Helm chart, which is **not proven**.

To repeat the proof from nothing (`Proof of main` does the same in CI):

```sh
python3 scripts/proof/run.py up     # the empty installation; the images are built first
python3 scripts/proof/run.py seed   # the companies and people below, through the product
python3 scripts/proof/run.py test   # the RFI and submittal stories in a real browser
```

Both stories passed after `up` and `seed` from an empty database at `6c61d5f`.

## The installation that is walked

| Company | Kind | People (role) |
| --- | --- | --- |
| Marina Developments (host) | developer | Huda Karim (administrator, no seat), Karim Zayed (developer representative) |
| Gulf Design Consultants | lead consultant | Mariam Saleh (administrator, resident engineer), Yusuf Amin (document controller) |
| Gulf Build Contracting | main contractor | Omar Haddad (administrator, no seat), Adel Nabil (project manager), Sara Nasser (document controller), Lina Farouk (site engineer), Rami Aziz (quantity surveyor) |
| Al Noor Electrical | nominated subcontractor | on record, no login |

One project, `MT1` Marina Tower, with a structure of ten rows imported by the operator command.

## Slices

| Slice | Story, and what was seen | Result | Head | One of the 174 |
| --- | --- | --- | --- | --- |
| P-HOT | Module registry and boundary tests pass; every module of the walked installation loads through it | not proven | `6c61d5f` | - |
| P-MIG | The installation was built by migrating an empty database; the migration runner tests pass. On `2b20d87c`: a set-up from empty, and an installation of `e616fd82` with data upgraded (migrations 104 to 109; 158 tables keep their row counts, 13 new and empty; the records still open) | passed | `2b20d87c` | yes |
| P-CAT | Policy package tests pass (1538), which hold the permission and role catalogue; refusals seen per party in the walk | not proven | `6c61d5f` | - |
| P-WEB2 | Nine people sign in through the identity provider, English and Arabic, 390 and 1440. The project picker moves between two projects. Sign-out works; a second open tab is told the session ended and offers to carry on where it was; a signed-out visit goes to the sign-in page. Expiry by time was not waited for | passed | `2b20d87c` | yes |
| P-NUM | The contractor's document controller sets patterns; the next request takes the new one, the earlier keeps its number, the sequence goes on. Preview shows the next number without taking it, also per discipline. The counter's scope cannot change once a number is issued, a pattern without its scope's tokens or with codes the record cannot supply is refused, and so is a stale version. Client, consultant, other contractor roles and a site engineer are refused | passed | 2b20d87c | yes |
| P-NTF1 | The submittal story puts notices on the right people; the bell shows the unread count, mark one and mark all lower it; another person marking a notice gets not found; client and outsider have none; English and Arabic | passed | `2b20d87c` | yes |
| P-NTF2 | My work shows what waits, what is coming up with its date, and opens the record; English and Arabic at 390. Submittals are the only source seen in it; other modules are covered in their own rows | passed | `2b20d87c` | yes |
| P-DOC1 | Stamped files and review sheets are made by the renderer and open. veraPDF on the downloaded files: both review sheets pass PDF/A-2u. The two stamped files claim no PDF/A and fail 1b, as the overlay's README says (the contractor's source usually is not PDF/A) | passed | 2b20d87c | yes |
| P-GRT | Grant service and architecture tests pass; the walk reads records through grants (submittals, claims, meetings) | not proven | `6c61d5f` | - |
| P-CON | Client's finance role writes a main contract and a consultancy, the contractor's project manager a subcontract. Over the register and every record, EN at 1440 and AR at 390: client sees its two sums, contractor project manager and quantity surveyor their two, consultant, document controller and site engineer none, a company not on the project finds nothing. The value route answers the same parties and refuses the others (403). The completion date, set by the client, is read by all six; contractor and site engineer are refused. Parties show as set at creation; adding or removing one afterwards not tried | passed | 2b20d87c | yes |
| P-PTY | The host's administrator creates consultant, contractor and subcontractor and appoints them on a fresh installation. A second appointment of the same kind and an unknown party type are refused; contractor, consultant, client and site people may neither create nor appoint. Removing a participant not tried | passed | 2b20d87c | yes |
| P-MG | The contract money wall holds (see P-CON). Amounts typed into text are refused (MONEY_IN_TEXT or validation), in English and Arabic: blocker title, description, edit, acknowledge, re-date, clear, escalate, reassign and cancel texts, contract title, completion date reason, minutes; the record is unchanged. '50k lux' is accepted. Text fields of other modules not tried one by one | passed | 2b20d87c | yes |
| P-CAL | An operator adds a holiday with the command of the runbook (dry run, then execute) and removes it again; the meeting generated on that date is marked to move. Calendar unit tests pass | passed | `2b20d87c` | yes |
| P-SCAN | Clean files become Ready; a PDF carrying the standard scanner test string is refused by the virus check (ClamAV). Left: the rescan job and signature updates (the scanner here has old signatures) | not proven | `6c61d5f` | - |
| P-KEY | Key ceremony, canary, signing, public keys and person-data encryption work on the key store (production profile); a second seal key was made and used (see M03-2) | passed | 2b20d87c | yes |
| L62-PAY-a | Whole round through the routes on a fresh installation: submit, due date moved by the claimant (consultant and client refused), taken back, return (refused without a reason or with money in it), revise, accept, certify, client query, answer, certify, certification corrected (client refused), approve, paid; late days 12, 8, 0. The amount is answered to the contractor's quantity surveyor only; no record, list or notice carries it. Step notices reach who must act. Left: the hourly due-date reminder, not yet seen. Walked on package 3, not on main: the reminder job sent the late-claim notice to the contractor's project manager and quantity surveyor and to the consultant's quantity surveyor, with no amount in it. | not proven | `571ba342a`, 2 January 2027 (reminder); the rest as first walked | - |
| L61-PEOPLE | Through the routes, every person answering. The contractor HR officer adds workers of the record-only subcontractor, reads the named list, changes a trade and ends an assignment; all eight others are answered not found on the list and the add. Headcount for the client and others carries no name; the host administrator and the contractor administrator, without a seat, are answered not found. No screen. | passed | `d43ff81`, 1 January 2027 18:09 UTC (build also holds #564 and #572, which do not touch this) | yes |
| L59-ONE | A fresh installation holds one client. The first-administrator command run again with another company is refused and changes nothing; the database refuses a second tenant even to its owner, and the app's role may not write the table. Start-up guard tests pass | passed | 2b20d87c | yes |
| L59-SWITCH | Blockers and payment claims switched off and on again on the running installation: routes answer MODULE_DISABLED, the menu entry goes, the page says the part is not on, the module's job is not scheduled and the worker says why, the records are there after switching back and the job is scheduled again. A name that is no module, or a core one, stops the API with the list of those that can be off | passed | 2b20d87c | yes |
| L59-VERSION | Every log line carries client, version and commit; public health says nothing of them. `GET /api/health/details` answers the host administrator; another company's administrator and an engineer get 404, signed out 401. State page seen in English at 1440 and Arabic at 390 | passed | `e616fd82`, 1 January 2027 19:16 UTC | yes |
| M02-1 | Skeleton of the module: boundary and registry tests pass; drawings and submittals of the walk run on it | not proven | `6c61d5f` | - |
| M02-2a | Numbering; P01 then P02; before sending only the author's company opens the file, after sending the chosen companies; an outsider is told not found. A replaced revision prints only with "SUPERSEDED BY P02" and the person's name. Open: F-11, no contract revision (C01) can be made | not proven | `2b20d87c` | - |
| M02-3a | Rectangle and pen marks drawn on a submitted sheet stay private to the author until the decision is signed, then the contractor and the client see them; a signed layer cannot be changed; the file "with the marks of the review" is made. Comment points: see M02-5a | passed | `2b20d87c` | yes |
| M02-4a | Material submittals through the screens: create, two files, submit, contractor check, codes A, B, C and D with signature and stamped file, new revision, recall, withdraw (route). A shop drawing is created and listed. Register: waiting, all, search by title and number (nothing was late). Every read and write route refused to those who may not, six people. Record, register and signing in Arabic at 390 | passed | `2b20d87c` | yes |
| M02-5a | The consultant writes a comment on the sheet and returns with C; sending the new revision is refused until the point is answered; the contractor answers (the person is named to their own company only); the consultant closes the point and approves. Outsiders are told not found; the verdict route refuses others. Reopening a point was not walked | passed | `2b20d87c` | yes |
| M02-9a | Request for information: issue, clarification and reply, answer, reopen with a new round, close, withdraw of an open one; nine routes refused to those who may not, draft and open. The clarification pause is not built (pending builds, P-ENG2) and an overdue request was not walked | not proven | `2b20d87c` | - |
| M02-11b | Drawing register with search and discipline filter, viewer, English and Arabic at 390; submittal review workspace with the mark-up canvas. Notes on drawings (#449) are not on `main` and are not part of this row | passed | `2b20d87c` | yes |
| M02-12b | Register with per-party status, submit and review dialogs, all four codes, signing with a new sign-in, comment points and the resubmission gate, English and Arabic. Stamp placement by a person was not found on screen. Placing the stamp by hand is not built | not proven | `2b20d87c` | - |
| M03-1 | On a fresh installation two decisions were signed and show Valid to consultant and contractor. The app's database role may not change or delete a signature; the database owner is stopped by an append-only rule, and a changed statement by two digest rules. With the rule off on the test installation, one bit of the seal flipped: both parties are shown 'Does not check out'; restored: Valid | passed | 2b20d87c | yes |
| M03-2 | The production installation signs through the key store. `keys:rotate-seal` without a flag does nothing for a young key; with `--now` it retires key 1 and makes key 2, both in the audit log. A signature made before and one made after both check out for the signer and the contractor. The command is in no runbook | passed | 2b20d87c | yes |
| M03-3a | Two decisions signed after a sign-in, shown Valid to consultant and contractor. Refused to sign: contractor, client and site people (403), the host and the consultant's document controller (not found), a decision sent without a signature (SIGNATURE_REQUIRED), and the reviewer whose sign-in is older than 5 minutes (STEP_UP_REQUIRED); the submittal stays in review. Signature rows cannot be changed or deleted by the app, and an append-only rule stops the database owner | passed | 2b20d87c | yes |
| M04-1 | A library: package tests pass (171, with the golden vectors); claim and verify in the app use it | passed | `6c61d5f` | yes |
| M04-2a | Site engineer claims 40 %, the resident engineer verifies 35 %; contractor roles may not verify. With active weights both roll up to the work package (16 % claimed, 14 % certified) and the project (4 %, 3.5 %), as the weights give | passed | `2b20d87c` | yes |
| M04-3a | Through the routes, no screen: the project manager imports a programme file; the planner submits; the consultant's design manager returns it with a comment (refused without one, and to client and contractor); lock is refused before a no objection; resubmit, no objection on the hash shown, lock; client and resident engineer acknowledge; weights activate. A revised programme follows the same steps, needs a reason to lock, and the planned curve reads. Parties without the right find no plan. The weekly import is not part of this slice and was not walked | passed | 2b20d87c | yes |
| M05-1a | Raised on a phone without a signal with two photos, kept on the device and sent when the signal returned; a draft survives a reload. Seen, dated, cleared, sent back, cleared again and confirmed; escalated; handed to another company. Each party opens it as its role allows; outsiders are told it is not found. English, and Arabic at 390. Open: F-10; a person without the right to see blockers reads "could not be loaded" on the record (corrected in #578) | passed | `2b20d87c` | yes |
| M05-3a | No route or screen writes the responsibility rows; the blocker walk ran the resolver with none. Not proven | not proven | `6c61d5f` | - |
| M06-1a | Contractor project manager changes the settings (others read only; a write by the site engineer is refused); site engineer types a weather day with its reason; the limit marks it; client and consultant read it in Arabic at 390; an outsider has no menu entry. The day is typed by hand: the weather feed is not set up | passed | `2b20d87c` | yes |
| M06-2a | Weekly series made on screen and numbered; agenda item added and agenda issued; meeting moved with a reason; calendar file downloaded with the new time; cancelling makes the next meeting with the next number; a meeting on a new holiday says it falls on a day off. Invited companies read it and may not cancel; a company not invited gets not found. English, and Arabic at 390 | passed | `2b20d87c` | yes |
| M07-1 | Through the routes: site engineer raises, answers the checklist, sends with a time; consultant accepts, answers their items and approves. A draft is read by the contractor alone; the client reads status and result with no free text; document controllers and quantity surveyor are refused. No screen yet. Left: rejection and new attempt, comment actions, cancel, proposed times. Screens walked draft to result on the package `572b9ebf`. Stays not proven until the follow-up (W2) of the automatic reviewer's faults on #559 is merged. Arabic 390: register, new request and record | not proven | `6c61d5f` | - |
| M09-1 | A library: widget definitions and catalogue lint. Package tests pass (93); no screen or route of the running app uses it yet | not proven | `6c61d5f` | - |
| M09-2 | A library of charts and widget states. Package tests pass (142); no screen of the running app uses it yet | not proven | `6c61d5f` | - |
| M10-1 | Through the routes: the contractor HR officer registers a reader (secret shown once, never listed), the project manager approves; signed events accepted once, a repeat answers "duplicate"; wrong signature, extra field, unapproved and suspended refused; the one who suspended may not resume, another does; revoked as lost: refused everywhere; revoked as decommissioned: sent to the quarantine route, whose events are not listed as attendance. Everyone else finds no registry. No screen. | passed | `d43ff81`, 1 January 2027 18:09 UTC (build also holds #564 and #572, which do not touch this) | yes |
| M10-2a | Through the routes: a timekeeper types an entry (unverified), may not co-sign it, the project manager co-signs (verified); rejects another; a correction of the first is typed and co-signed. Consultant, client, site engineer and host administrator are answered not found. No screen. | passed | `d43ff81`, 1 January 2027 18:09 UTC (build also holds #564 and #572, which do not touch this) | yes |
| M11-1a | Seeded catalogue read: 49 types, 26 staff roles, 50 requirements. The host's administrator creates and renames a type (a stale version is refused, a fixed field is locked) and creates, switches off and deletes a requirement. Everybody else is refused each write; staff roles and requirements are refused to the client and to a company not on the project. Document types are readable by every signed-in company | passed | 2b20d87c | yes |
| M11-2a | Not built in part (pending builds): revealing a number, attaching a scan, offboarding and deleting a draft have no route. Walked earlier: company document and person document created and submitted by HR, number masked, refused to all others | not proven | `6c61d5f` | - |
| M11-4a | The contractor's HR officer, given the role by its administrator, adds a person with a staff role and edits them; a stale version is refused. The company administrator without the role, the host, consultant, client, other contractor staff and an outsider are told not found on list, read, edit and add | passed | 2b20d87c | yes |
| M11-6a | Seat added by the contractor project manager, filled, shown to consultant and client, holding ended, seat removed; consultant and client refused removing it, an outsider and an administrator without a seat get not found; chart and table, English and Arabic at 390 | passed | `2b20d87c` | yes |
| M12-1a | Rules and a generator job with no route or screen in this build, so nothing to walk in the app. Not run | not proven | - | - |
| M18-1 | The definition language runs in the app through the form library: lint names what is wrong in English and Arabic, publish refuses it. Package tests: 709 passed. Left: every field type published and filled | not proven | `6c61d5f` | - |
| M18-2 | A standalone template is created and published by a company administrator; a critical form needs a second person. Others find no library. Left: fill a published form (no route yet), export, versions of the same key | not proven | `6c61d5f` | - |
| M23-4b | The record shows submitted, review due with the days left, answered and, after code C, the resubmission date; the Late tab lists an overdue submittal with its days late, for contractor, consultant and client, and refuses a quantity surveyor. English, and Arabic 390. The overdue case was made by moving one review date in the test database, which refuses that change until its guard is switched off | passed | 2b20d87c | yes |
| M23-6b | Contact added and confirmed by a second person (own confirmation and a wrong address refused). The button shows to the contractor's document controller and project manager only, EN 1440 and AR 390. Sent: two files and one line; an amount in the line is refused; with mail off the record says Not sent and why; consultant, client and site people see neither button nor record. NOT reachable by a user: no screen can name the subcontractor of a submittal (F-12); it was set through the API | not proven | 2b20d87c | - |
| M14-1a | Through the routes (no screen): the consultant's tender runner drafts the owner's main-contract tender with an Arabic and an English title; the runner and the employer's representative see it. Contractor roles, consultant administrator without the role and representative are refused a draft; others are answered 403 or 404. A price in a title is refused | passed | `e616fd82`, 1 January 2027 19:16 UTC | yes |
| Discipline key (#559) | An engineer limited to MEP raises a request typed `mep`: stored `MEP` and listed. `STR` and `str` are refused. The dialog offers MEP alone (seen in Arabic; the English dialog was not opened) | passed | `e616fd82`, 1 January 2027 19:16 UTC | no |
| M06-3a, M06-4a | Through the routes: meeting held, minutes written, issued; read by the invited companies alone; money in the text refused. Arabic item text was sent but not read back. Held until the follow-up (W3) is merged | not proven | `e616fd82`, 1 January 2027 19:16 UTC | - |
| Set-up screens (#559) | From an empty database: companies, project, appointments, invitations, people; contractor sees its own company and is refused more; Arabic 390 on lists, project, participant and dialogs. Held until the follow-up (W1) is merged | not proven | `e616fd82`, 1 January 2027 19:16 UTC | - |
| Pins on screen (gap G4) | A site engineer pins a blocker, moves it and removes it; the contractor, the consultant and the client see it, English 1440 and Arabic 390; a company not on the project is told the page is not found, on screen and through the routes. A new revision of the same sheet size carries the pin; another size marks it "Check the place" until a person confirms it; Move and Remove work. F-9 is open on `main` (#657) | passed | `2b20d87c` | no |
| M04-4a | A 40 % claim and a 35 % certification roll up to the project page (client, consultant, contractor, English and Arabic) and to the curve of the package; a Saturday certification is not counted in the week that ended on Friday; others are told it is not found. The planned figure of the whole project is empty while packages have no dates. The nightly reconcile was not seen run. The curve itself has no screen | not proven | `2b20d87c` | - |
| P-SEARCH | Walked on package 4, not on main. With scanned-page reading switched on as the runbook says: text inside a PDF and English text of a scanned page are found, by the companies that hold the file and by nobody else. Arabic of a scanned page is read and found. On one of five Arabic test pages only the first of three lines was read (the same with the reading program run by itself); four others were read whole. Not walked: records other than drawings. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| M19-1a | API only. The assistant is off; only the host administrator reads or changes it; on a government client it cannot be switched on. Gate, budget and the model adapter have no route to walk | not proven | `2b20d87c` | - |
| M21-1a | Walked on package 3, not on main. Membership holds: a direct message is read by its two people only, and a third person of either company is answered not found. The rest of the tables and rules was not walked. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M15-1a | Through the routes, no screen: the contractor's project manager creates the 8 standard items, uploads a file and submits it (refused without the price-free declaration, without files, and to consultant, client and another contractor); consultant and client read the round. A project director of the client marks an item as not applying with a reason, restores it, records and revokes an attestation and changes the settings; everyone else is refused, and weights not adding to 100% are refused. The review of a submission is M15-2a, not on main | passed | 2b20d87c | yes |
| M03-4a | Walked on package 3, not on main. Verify a signature, check a stamped file by its digest and take the evidence bundle, as each party. Both keys verify after the upgrade; an altered file matches nothing; only the signer's company takes the bundle. A key marked compromised turns later signatures invalid. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M07-4a | Walked on package 3, not on main. Non-conformance report from draft through issue, acknowledgement, root cause, accepted action and reported rectified. Drafts are hidden from others; money in text is refused. Re-inspection, closing and the effectiveness check were not walked. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M07-7a | Walked on package 3, not on main. Estimated cost stated by the client side; read by the client and the contractor's project manager; the consultant and the subcontractor's foreman are answered not found; no record or list carries the amount. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M09-3a | Walked on package 3, not on main. Default dashboard and widget data as each party; company administrator without a project seat and the host administrator are answered not found. Only My Work and Ball in court have data; every other widget says it is not built. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M09-4a | Walked on package 3, not on main. Each party is offered a different list of widgets. Landing rule, preferences and project picker were not walked. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M10-3a | Walked on package 3, not on main. One worker added, an entry typed by hand: unconfirmed at muster, then present and counted in manpower once the project manager co-signs. Consultant, client and host administrator are answered not found. Device events, late, absent with data and the muster export were not walked. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M13-1a | Walked on package 3, not on main. Variation raised and priced by the contractor's quantity surveyor; others refused. Consultant is refused the price; no record or list carries it; money in text is refused. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M13-2a | Walked on package 3, not on main. Consultant assessment moves it to the owner; the owner's step refuses an unsigned decision. Signing was not done: it asks for a second factor, which these people do not have, and the module says the step cannot be completed yet. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M13-3a | Walked on package 3, not on main. Deviation raised by the parties to the contract only; cost read by contractor and client alone; raiser withdraws, another company cannot. Owner decision, conversion and closing are not built. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M14-2a | Walked on package 3, not on main. The lead consultant drafts an owner's MEP tender, sets criteria, quantities and deadlines, invites a company, adds a drawing issued for tender and issues it; frozen afterwards; the contractor reads nothing. The drawing's "issued for tender" code can be set through the API only: no screen offers it. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M21-2a | Walked on package 3, not on main. Direct message: reach rules, send, a retry with the same key posts once, edit and delete by the sender only, outsiders answered not found. Hash chain and rate limits were not walked. No screen. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| M21-3a | Walked on package 3, not on main. The other person of a direct message gets a notice with no message text; the sender gets none. Channels and record threads were not walked. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| P-DOC2 | Walked on package 3, not on main. Payment claims as XLSX and PDF, requests for information as PDF, English and Arabic; each party as its role allows; no amount in any file; nobody fetches another person's export. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| Drawing notes (#449) | Walked on package 3, not on main. On a published drawing: a private layer is read by its company only, a shared copy by everyone who reads the revision and can be deleted by nobody. No screen walked. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| DXF drawings (#502) | Walked on package 3, not on main. Refused in plain words where conversion is off. With it switched on as the runbook says: title block read, converted, not sent before the PDF is confirmed. The uploading company and the reviewing consultant may take the CAD file; the client is answered not found. Drawing page walked in English and in Arabic at 390 px; the upload form in English only. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| Pin offer by discipline (F-9, #657) | Walked on package 3, not on main. A foreman limited to structure is not offered "Add a pin" on an architecture drawing, English and Arabic, and saving is refused. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| Upgrade to package 3 | Walked on package 3, not on main. Backup, role script and migrations on the installation with data: 171 to 194 tables, no row count changed, no error in the API log. | not proven | `571ba342a`, 2 January 2027 (package 3 on an upgraded installation) | - |
| Upgrade to package 4 | Walked on package 4, not on main. main's backup restored, then the package's role script and migrations: 171 to 205 tables, 109 to 129 migrations, 1,393 rows unchanged, no new table holds a row. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| M11-7b | Walked on package 4, not on main. HR adds a person and a paper; only HR and the timekeeper see the list, the paper and the expiry watch; the number appears only on a reveal with a reason; offboarding and its refusals hold; screens EN and AR for HR. **Fault:** the timekeeper_hr company role is refused the list of jobs, so the people, person, expiry and papers screens say they could not be loaded, in both languages. | failed | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| M04-5a | Walked on package 4, not on main. Only the project manager creates a milestone; money in a name, a second code and a second handover are refused; missed and at-risk alerts; only the consultant certifies; handover countdown 180 calendar and 129 working days. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| M04-6b | Walked on package 4, not on main. Progress, import, responsibility and claim pages at 1440 px in English and 390 px in Arabic: no overflow, no page error; only the planner or project manager is offered the import. Not walked: charts filled with claimed progress on this installation. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| L61-PORTAL | Walked on package 4, not on main. The sign-in page asks which side one is, in both languages; signing in lands on the asked page; a foreign return address stays on the application; picking a side that is not yours shows your own with a note. Not walked: the choice at 390 px by eye, and the dashboard widgets of each portal. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| L62-PAY-b | Walked on package 4, not on main. A claim made and submitted by the quantity surveyor; list in both languages for the client, consultant, project manager and surveyor, detail for the client and the surveyor; only the surveyor is shown the amount; a site engineer is refused. Not walked: certification, approval and payment, and a late claim. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| M19-2a | Walked on package 4, not on main. No AI is set up: every member reads status "not enabled" and an empty list of conversations, people outside the project get not found. Not walked: a conversation, which needs a model. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| M12-2a | Walked on package 4, not on main. Profile saved by a project director of the client; others refused (403) and companies outside get not found; four stage gates read as open. A production installation loads no rule pack, so no requirement exists: documents, acceptance and waiver are not walked. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| Who answers for what (#563, #690) | Walked on package 4, not on main. The resident engineer adds a row naming the electrical subcontractor; a second active row for the same trade and two scopes at once are refused; every member resolves it; outsiders get not found; others are refused the edit; a stale change is refused. Not walked: change and retire by an editor. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| Site settings, two main contractors (#588) | Walked on package 4, not on main. A second main contractor added and accepted: the client saves; the consultant and the contractor are refused with the reason, and the screen says so in English and Arabic without a change button. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| Who receives minutes (#671) | Walked on package 4, not on main. A meeting held, minutes written (money refused) and issued: the client, the consultant chair and the invited contractor read them; drafts are not shown before issue; people and companies not invited get not found. Not walked: a company holding two places, which is the corrected case. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| Blocker steps (#678) | Walked on package 4, not on main. A site engineer raises a blocker offline on a 390 px phone and it is sent on reconnect; only the holder acknowledges and resolves, the held-up side confirms; others are refused or get not found. Seen: after the later send the form is empty and no "sent" message is visible 15 seconds on. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| Ended membership (#703) | Walked on package 4, not on main. A person with the HR company role is removed by the company administrator: no company role stays on the membership and the session ends. Another company's person cannot remove them. | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |
| Only the owner rejects a priced variation (#688) | Walked on package 4, not on main. The consultant's rejection of a priced variation is refused with the reason; passing it on works and it waits for the owner. Package 4 has no variation screen. Not walked: the deviation decision (#584). | not proven | `03a0113c5`, 2 January 2027 (package 4, not on main) | - |

## Screen sweep

`6c61d5f`, nine people, fourteen screens and the two story records, English and Arabic, 390 and
1440 px: no screen runs off sideways, Arabic screens are right to left and show no English interface
text, and no screen threw a script error. A screen reached by address without the right to it says
"not found" or "could not be loaded". This proves no slice by itself.

## Set-up steps the runbooks got wrong

All corrected in `docs/runbooks/first-administrator.md` on this branch.

| Number | Found | Correction |
| --- | --- | --- |
| R-1 | No step planted the key canary. | A step for it. A test holds the runbook to every command the proof runner sends. |
| R-2 | Locations came after seating, but a role limited by location needs them first. | Said, with the order. |
| R-3 | The host is refused a role that opens money for another company's person. | Said, with who gives it. |
| R-4 | "In the product" read as screens; there are none for these steps. | Said. The screens are in #490. |
| R-5 | No step moved a new project to its stage. | The request, as it works today. Sent from the runbook's own text at 1 January 2027, about 18:30 UTC, on a build of this branch: the representative 200, the contractor 403, the tenant administrator 404. A screen is with the worker of the set-up screens. |

## Faults

| Number | Seen | State |
| --- | --- | --- |
| F-1 | At stage design the contractor is offered "New submittal", and Save is refused. | Corrected in #564, waiting for review. Seen working in the running app. |
| F-2 | A reviewer limited to a location can decide no submittal: the form has no location field. | Decided: a submittal gets an optional location. Open until it is seen working. |
| F-3 | A person who may not raise a blocker is told the page needs a signal. | Corrected in #558, waiting for review. |
| F-4 | A drawing whose file the virus check refused stayed numbered, with no file and no reason. | Corrected in #572, waiting for review. Seen working in the running app. |
| F-5 | No screen gives a company role (HR officer, timekeeper). | With the worker of the set-up screens. |
| F-6 | `GET /api/health/details` refused every real sign-in. | Corrected in #554, waiting for review. |
| F-7 | A person who may not see a page is told it "could not be loaded" and to contact support, in place of "Page not found": an inspection request, the meetings page, the two set-up pages. The refusal itself is right. | Corrected in #578 at `d39dc27e`: seen on that build in English at 1440 and Arabic at 390, tab title included. Seen first on the package `572b9ebf`. |
| F-8 | Recorded: English free text on an Arabic page shows its full stop on the left. | Withdrawn: not a fault. On the live page the text is isolated and reads left to right, full stop at its end. |
| F-9 | On a drawing outside a person's discipline, "Add a pin" is offered; saving is then refused with "does not exist, or you cannot see it". The refusal is the role's limit. | Fix in #657, not yet walked again. Seen on the package `5e973734`, now `main` `2b20d87c`. |
| F-10 | A blocker can be raised against, or handed to, the client's company, whose people then read "Your company has to clear this" and have no button: no role of the client side holds the right to acknowledge or clear one (`docs/design/blocker-register.md`, BR-2). Both routes answer 403 to the client's representative. Only a hand-over or a withdrawal moves it on. | Decided by the leader: the holding company can always acknowledge and clear. Correction #678, not merged. |
| F-11 | A drawing stays preliminary for ever: every revision is numbered `P01`, `P02`, also for a drawing of kind "issued for construction". `C01` (R-15, AC-16) cannot be reached: nothing on `main` sets the revision phase (`drawing-rules.ts`). | Decided by the leader: "issued for construction" drawings count C01, C02; other design drawings turn contract by an action "issue for construction"; shop and as-built drawings stay in the P series. With its worker; M02-2a stays not proven until it is on `main` and walked. |
| F-12 | No screen can name the subcontractor of a submittal: the form has no such field and the record shows none. So **Send to a subcontractor** never appears for a user, although the send, its contacts and its record work. Seen on `2b20d87c`; the API accepts the field. | Open, not assigned. It needs a list of companies on record for who drafts a submittal, on the form #691 is rewriting. |

## Walk of the package `572b9ebf`

Walked on 1 January 2027, before its merge: production images built from `claude/nifty-galileo-ulmd49`.
`main` at `e616fd82` (#559) has the same content.

| Walk | Result |
| --- | --- |
| Upgrade of an installation with data (migrations 0102, 0103) | Passed: all 151 tables kept their row counts, the new tables are empty. |
| Set-up from an empty database: operator steps, then companies, project, appointments, invitations and people on the screens | Passed. Arabic at 390 px: right to left, no sideways scroll. |
| Inspection request from draft to its result | Passed on the screens. A company without a part in it sees no content. |
| Minutes from the meeting to their issue | Passed through the routes (their screens are not in the package). Money in the text is refused. |
| Owner's tender draft | Passed through the routes. Only the consultant's tender runner and the employer see it. |
| State page and `GET /api/health/details` | Passed: details answer the host administrator and nobody else. |
| Seen, not a product fault as far as checked | The worker job `attachments.rescan` fails with old scanner signatures: this machine runs in 2027 and gets no new signatures. The package does not change that code. |

The automatic reviewer found faults in #559 that these walks did not. Inspection requests (follow-up with W2),
set-up (W1) and minutes (W3) count as not proven until those follow-ups are merged and walked.

## Seen once, not reproduced

- A second command on a blocker answered "This blocker changed while you were writing" right after a
  first one. Three later tries, with the same steps, went through.

## Walk of the second package `5e973734` (#592)

Merged to `main` as `2b20d87c`; its code under `apps`, `packages` and `infra` is the code walked.

Walked on 1 January 2027 between 20:05 and 20:40 UTC. Nothing serious was found.

| Story | Seen | Result |
| --- | --- | --- |
| Upgrade with data, `0103` to `0108` | Without the role script the migration fails, names `pm_chat`, and applies nothing. With the chart README's order (role script, then migration) it passes: the 158 tables keep their row counts, 13 new tables are empty. | Passed |
| Search as six people | One record of five kinds (inspection, blocker, request for information, drawing, submittal). For each person a record is named by result, count or snippet exactly when the person can open it. Short, long and NUL queries and another project are refused; signed out is 401. Routes only: there is no screen. | Passed |
| Pins on a drawing | An engineer limited to MEP pins a blocker on a published MEP drawing; the consultant sees it in Arabic at 390; a person who cannot open the blocker is not shown it; a person who cannot open the drawing is told it is not found. | Passed, with F-9 |
| Progress curves | The consultant reads an empty overview and curve; the other four people are refused. No baseline was imported. | Figures not proven |
| Assistant switch | Off by default. Only the host administrator reads it; another company's administrator is refused the change. On this installation (a government client) it cannot be switched on, and data of class S3 is refused. | Passed for off; switching on not proven |
| A submittal at a stage that takes none (#564) | Refused by the server; the page says why, English 1440 and Arabic 390. | Passed |
| Handover items (M15-1a) | A contractor's project manager (role given by the company's administrator) creates the 8 standard items; the consultant reads them and cannot change them; the client's and the contractor's users without a handover role are refused, people outside the project are told it is not found. Submitting files, "does not apply" and attestations by an approver were not walked. Routes only. | Passed for create and read; the rest not proven |
| Chat tables | No route yet. | Not proven |

## Walk of `main` `2b20d87c`

Walked on 1 January 2027 between 22:52 and 23:10 UTC on two fresh installations: one of `e616fd82` with data, upgraded; one set up from empty. Nothing serious was found, and no new fault. A submittal on a project at appointment is refused, and the page says why, English 1440 and Arabic 390.

The proof installation does not come back by itself after the machine restarts: the key store starts sealed, as its runbook says, and the proof set-up keeps no unseal shares, so it is installed again.

A second walk on the same commit, the same day, covered pins on a new revision, the blocker page, submittals and requests for information.
