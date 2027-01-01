# Proof of main

What the tester of `main` has walked in the running product (ledger L-107, playbook §11). One row
for each slice of release 1 that `docs/product/pending-builds.md` counts as on `main`. Nothing here
passes on the strength of reading the code.

**Rows:** 2 passed, 0 failed, 50 not proven.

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

| Slice | Story, and what was seen | Result | Head |
| --- | --- | --- | --- |
| P-HOT | Module registry and boundary tests pass; every module of the walked installation loads through it | not proven | `6c61d5f` |
| P-MIG | The installation was built by migrating an empty database; the migration runner tests pass | passed | `6c61d5f` |
| P-CAT | Policy package tests pass (1538), which hold the permission and role catalogue; refusals seen per party in the walk | not proven | `6c61d5f` |
| P-WEB2 | Nine people sign in through the identity provider and reach their project routes, EN and AR, 390 and 1440. Left: session expiry, sign-out | not proven | `6c61d5f` |
| P-NUM | The main contractor document controller sets the inspection number pattern; the next request takes it, the earlier keeps its number, the sequence goes on. Client, consultant and other contractor roles are refused. Left: preview, scopes | not proven | `6c61d5f` |
| P-NTF1 | The bell and My work show the notices of the submittal story to the right person. Left: unread counts, other parties | not proven | `6c61d5f` |
| P-NTF2 | My work lists the waiting review and the waiting answer. Left: every other source | not proven | `6c61d5f` |
| P-DOC1 | The stamped file and the review sheet are made by the renderer and open. Left: PDF/A check of the two files | not proven | `6c61d5f` |
| P-GRT | Grant service and architecture tests pass; the walk reads records through grants (submittals, claims, meetings) | not proven | `6c61d5f` |
| P-CON | Client writes a main contract and a consultancy, the contractor a subcontract. What each party is sent, over the register and every record: client its two sums, contractor project manager and quantity surveyor their two, consultants, document controllers and site engineer none, a person without a seat sees no register. EN 1440. Left: AR and 390 with contracts on screen, contract parties and dates | not proven | `6c61d5f` |
| P-PTY | Party catalogue and appointment tests pass; client, consultant, contractor and subcontractor created through the product | not proven | `6c61d5f` |
| P-MG | The contract money wall holds in the answers of the routes (see P-CON). Left: money typed into free text | not proven | `6c61d5f` |
| P-CAL | Calendar unit tests pass; meetings and reply dates of the walk use it. Left: a holiday moved in the running app | not proven | `6c61d5f` |
| P-SCAN | Clean files become Ready; a PDF carrying the standard scanner test string is refused by the virus check (ClamAV). Left: the rescan job and signature updates (the scanner here has old signatures) | not proven | `6c61d5f` |
| P-KEY | Key ceremony, canary, signing and person-data encryption work on the key store (production profile). Left: rotation | not proven | `6c61d5f` |
| L62-PAY-a | Through the routes: draft, amount, submit, accept, certify, client query, answer, certify again, approve, payment recorded. Refused: create by consultant, client and document controller; submit before an engineer is named. The amount is answered to the contractor quantity surveyor only; client, consultant and the contractor project manager get 403, and no list or record answer carries it. Names of people are told to their own company only. Left: return and revise, correct, due date change, reminders, late days | not proven | `6c61d5f` |
| L61-PEOPLE | The contractor HR officer adds workers of the record-only subcontractor and reads the named list; every other party and role is answered not found. Headcount for the client and others carries no name and holds back counts under five. Left: change, end, headcount with five or more | not proven | `6c61d5f` |
| L59-ONE | Start-up guard tests against a real database pass; the walked installation starts with one tenant. Not tried: a second tenant on the running stack | not proven | `6c61d5f` |
| L59-SWITCH | Blockers switched off and on again on the running installation: routes answer MODULE_DISABLED, the menu entry goes, the page says the part is not on, the records are there after switching back. A name that is no module, or a core one, stops the API with the list of those that can be off. Left: jobs of the module while off | not proven | `6c61d5f` |
| L59-VERSION | Every log line carries client, version and commit; public health says nothing of them. Left: the details route as an administrator of the host | not proven | `6c61d5f` |
| M02-1 | Skeleton of the module: boundary and registry tests pass; drawings and submittals of the walk run on it | not proven | `6c61d5f` |
| M02-2a | Two drawings uploaded, numbered and listed as not published for contractor, consultant and client (register open to the project, RULINGS). Left: send, publish, watermark, who may open the files | not proven | `6c61d5f` |
| M02-3a | Review marks and the stamped file were produced in the submittal story. Left: layers, review comments, flatten after sealing, who sees a draft mark | not proven | `6c61d5f` |
| M02-4a | Submittal story: create, two files, submit, contractor check, consultant returns with C, contractor sends revision 2, approved A (controller, project manager, resident engineer; EN 1440). Register and record open in EN and AR at 390 and 1440. Left: recall, withdraw, register filters, refused parties on each route | not proven | `6c61d5f` |
| M02-5a | Not walked: no route lists review actions in this build apart from the inspection comment actions | not proven | `6c61d5f` |
| M02-9a | RFI story: raised, sent, answered by the consultant, closed by the contractor, reached from My work (EN 1440). Left: overdue, clarification pause, refused parties | not proven | `6c61d5f` |
| M02-11b | A submitted PDF opens in the viewer. Left: drawing register with drawings, markup | not proven | `6c61d5f` |
| M02-12b | Same story through the screens; code A, code C with reason, signature dialog, re-sign-in. Left: codes B and D, comment actions and the gate screen, AR and 390 during the acts | not proven | `6c61d5f` |
| M03-1 | Signatures of the story verify as Valid in the app. Left: a changed statement | not proven | `6c61d5f` |
| M03-2 | The production installation signs through the key store. Left: rotation | not proven | `6c61d5f` |
| M03-3a | Decisions signed after a fresh sign-in; each signature shows Valid to the contractor. Left: append-only and refusal cases | not proven | `6c61d5f` |
| M04-1 | A library: package tests pass (171, with the golden vectors); claim and verify in the app use it | passed | `6c61d5f` |
| M04-2a | Site engineer claims 40 %, the resident engineer verifies 35 %; contractor roles may not verify. Left: weights and roll-up (no active weight set, so the totals are empty), corrections | not proven | `6c61d5f` |
| M04-3a | Through the routes: the project manager imports a programme file, weights activate, the contractor planner submits, the consultant design manager gives no objection on the hash shown, the planner locks, client and resident engineer acknowledge. Others find no plan. No screen. Left: weekly import, return, revised baseline, planned curve after the start date | not proven | `6c61d5f` |
| M05-1a | Contractor raises a blocker against the consultant; seen, dated, marked cleared, confirmed, closed; client and quantity surveyor read it; a person without the right is refused. EN 1440. Left: photos, offline queue, escalate, hand to another company | not proven | `6c61d5f` |
| M05-3a | No route or screen writes the responsibility rows; the blocker walk ran the resolver with none. Not proven | not proven | `6c61d5f` |
| M06-1a | Site settings changed and read back; the weather month shows. Left: saving a weather day, AR with saved values | not proven | `6c61d5f` |
| M06-2a | Consultant makes a weekly series; the meeting is numbered; invited client and contractor managers see it; document controllers without the right see none. EN 1440. Left: agenda, move, cancel, holiday shift, .ics file | not proven | `6c61d5f` |
| M07-1 | Through the routes: site engineer raises, answers the checklist, sends with a time; consultant accepts, answers their items and approves. A draft is read by the contractor alone; the client reads status and result with no free text; document controllers and quantity surveyor are refused. No screen yet. Left: rejection and new attempt, comment actions, cancel, proposed times | not proven | `6c61d5f` |
| M09-1 | A library: widget definitions and catalogue lint. Package tests pass (93); no screen or route of the running app uses it yet | not proven | `6c61d5f` |
| M09-2 | A library of charts and widget states. Package tests pass (142); no screen of the running app uses it yet | not proven | `6c61d5f` |
| M10-1 | Through the routes: the contractor document controller registers a reader (secret shown once), the project manager approves it, signed events are accepted once and a repeat answers "duplicate"; wrong signature, extra field, unapproved and suspended device refused; other parties find no registry. No screen. Left: revoke, quarantine upload, resume | not proven | `6c61d5f` |
| M10-2a | A timekeeper types an entry (unverified), may not co-sign their own, the project manager co-signs it (verified); the consultant cannot reach it; a foreman reaches no crew (crews are a later release). Left: rejection, correction, screens | not proven | `6c61d5f` |
| M11-1a | Catalogue of document types and staff roles is read; requirements are refused to client and roles without the right. Left: changing types and requirements | not proven | `6c61d5f` |
| M11-2a | HR role given in the company by its administrator; company document created by HR, refused to the administrator without that role, and not found for every other party. Left: submit, renew, archive | not proven | `6c61d5f` |
| M11-4a | HR adds a person and a document and submits it; the number is answered masked; nobody else, client and consultant included, reaches the person or the document. Left: health documents, renewals, archive | not proven | `6c61d5f` |
| M11-6a | Organisation chart answered to every party on the project; not found for a company administrator without a seat. Screens swept. Left: seats added and filled | not proven | `6c61d5f` |
| M12-1a | Rules and a generator job with no route or screen in this build, so nothing to walk in the app. Not run | not proven | - |
| M18-1 | The definition language runs in the app through the form library: lint names what is wrong in English and Arabic, publish refuses it. Package tests: 709 passed. Left: every field type published and filled | not proven | `6c61d5f` |
| M18-2 | A standalone template is created and published by a company administrator; a critical form needs a second person. Others find no library. Left: fill a published form (no route yet), export, versions of the same key | not proven | `6c61d5f` |
| M23-4b | Not walked: needs a submittal with required documents and dates | not proven | `6c61d5f` |
| M23-6b | Partly: contact routes walked. The send button shows only on an answered submittal of a subcontractor, which the walk has not made. Left: send and contact screens | not proven | `6c61d5f` |

## Screen sweep

`6c61d5f`, nine people, fourteen screens and the two story records, English and Arabic, 390 and
1440 px: no screen runs off sideways, Arabic screens are right to left and show no English interface
text, and no screen threw a script error. A screen reached by address without the right to it says
"not found" or "could not be loaded". This proves no slice by itself.

## Set-up steps the runbooks get wrong

| Number | Found | Where |
| --- | --- | --- |
| R-1 | No step plants the key canary; the first-administrator command then warns "No key canary is planted". | `docs/runbooks/first-administrator.md` |
| R-2 | The work packages and locations are listed after seating, but a role limited by location (resident engineer, site engineer) cannot be given before they exist. | `docs/runbooks/first-administrator.md` |
| R-3 | The host's administrator is said to seat and give roles to another company's administrator, but is refused for a role that opens money (project manager). A second administrator of that company has to give it. The runbook does not say so. | `docs/runbooks/first-administrator.md` |
| R-4 | "In the product" has no screens on `main`: projects, companies, invitations and seats exist as routes only (screens: #490, open). | `docs/runbooks/first-administrator.md` |
| R-5 | A new project is at stage design, where submittals and requests for information are refused. No runbook says how to move it and there is no screen. The tenant administrator may not: the client's representative needs the role `tender_employer_representative` (or, on a project without a developer side, the lead consultant's design manager), then `POST .../stage/open`. | none |

## Faults

| Number | Seen | State |
| --- | --- | --- |
| F-1 | At stage design the contractor is offered "New submittal"; the dialog says the work packages could not be shown and to contact support, and Save is refused. | recorded |
| F-2 | A reviewer limited to a location can decide no submittal: the form has no location field, so the record has none, and the sender is told nobody can review it. | question for the leader |
| F-3 | A company member who may not raise a blocker opens the page and is told it "needs a signal once to get ready", as if offline; the server had answered not found. | recorded |
| F-4 | A drawing whose file the virus check refuses stays in the register, numbered and with no file, for every party. | recorded |
| F-5 | No screen gives a company role (HR officer, timekeeper); a project seat with the same role name does not open the staff records. Routes only. | recorded |
| F-6 | `GET /api/health/details` refuses every real sign-in, the host administrator included: the route has no project and is not declared a company route. Its test passes with an injected principal. | corrected in #554, waiting for review |

## Seen once, not reproduced

- A second command on a blocker answered "This blocker changed while you were writing" right after a
  first one. Three later tries, with the same steps, went through.
