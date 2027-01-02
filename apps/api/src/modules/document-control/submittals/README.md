# Submittals (M02-4a, design 02 DC-3)

Material approval (MAS) and shop drawing submittals, their revisions and their review steps, on the
chain `02.submittal_review`. This page is the plan of the slice; code follows it test by test.

## Tables (class GRT, written inside `withScope`)

| Table                    | Record type and grant                                                             | Holds                                                                                                                                                                                                                     |
| ------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `submittals`             | `submittal`, declared                                                             | What every holder may see at any time: number (`ref`, null until first submit), kind (`mas`, `shop_drawing`), owner, handler                                                                                              |
| `submittal_revisions`    | `submittal_revision`, declared, so a draft revision is readable by its owner only | Everything a draft can change: state, titles, specification section, country of origin (MAS), drawing reference (shop drawing), discipline, work package, location, subcontractor, engine instance and cycle, row version |
| `submittal_review_steps` | child of the revision (P-GRT2 `grt_declare_child_table`), not built yet           | Per step: key, organisation, state, code letter, due date, decided time                                                                                                                                                   |

A company reads a submittal as the latest revision it holds: state, fields and `ETag` are that
revision's, so a newer draft does not show to anyone else. No money column and no price field. The
`boq` kind and `pricing` arrive with their own slice.

The database keeps a revision with its submittal and owner, allows one draft per submittal, and
freezes a revision's content once it leaves draft. A recall returns it to draft and clears the
engine instance, cycle and time, so the next submit starts a new engine cycle. That no decision
exists yet is checked by the engine, not by the database. Starting a new revision (not built) sets
its row version above the previous one, so an old `ETag` never matches it.

## Routes (under `/v1/projects/{projectId}`)

| Route                             | Permission         | Who holds it                            | Extra rule                                                            |
| --------------------------------- | ------------------ | --------------------------------------- | --------------------------------------------------------------------- |
| `POST /submittals`                | `submittal:create` | Main contractor roles                   | Draft, private to the creator's company                               |
| `GET /submittals`                 | `submittal:view`   | Contractor, consultant and client roles | Only rows the company holds a grant on; keyset pages, 50, at most 200 |
| `GET /submittals/{id}`            | `submittal:view`   | Same                                    | 404 when hidden                                                       |
| `PATCH /submittals/{id}`          | `submittal:edit`   | Contractor roles                        | Draft revision only, `If-Match`                                       |
| `POST /submittals/{id}/revisions` | `submittal:create` | Contractor roles                        | After C, D or withdrawal, `If-Match`, idempotency key                 |
| `POST /submittals/{id}/submit`    | `submittal:submit` | Contractor roles                        | `If-Match`, idempotency key, guards below                             |
| `POST /submittals/{id}/recall`    | `submittal:submit` | Whoever sent it                         | No other company holds the revision, `If-Match`, idempotency key      |
| `POST /submittals/{id}/withdraw`  | `submittal:close`  | Project manager                         | Never once approved, `If-Match`, idempotency key                      |

Review decisions use the engine's decision route (P-ENG2 2a); this slice adds no route for them.

Not built yet: a new revision after A or B. It waits for the review actions (M02-5a), because a
draft opened after an approval can be neither withdrawn nor, without a discard, thrown away.

## States

`draft` → `submitted` → `in_review` → `approved` | `approved_with_comments` | `returned` (C) |
`rejected` (D). `in_review` → `draft` by recall, the same revision. `returned`, `rejected` and
`withdrawn` (once sent) → `draft` by a new revision. Anything not yet approved → `withdrawn`.

## After the answer

- **New revision.** A new draft with the fields of the one before and no files. Its row version is
  above the old one's. Only its own company holds it, so every other company's answer stays the
  same byte for byte until it is sent. After a return the submit calls `resubmit` (the next cycle
  of the same instance).
- **Readers** (design 02 section 2.4.8). From the first step outside the contractor, the companies of
  design 02 section 2.4.8 hold a `copy` grant, which reads and never writes: `SubmittalWorkflow.onStepOpened` gives it,
  `document-control.share-submittals-on-activation` gives it to a company that joins later. An
  office that does not see a submittal it should: check that its participant is `active` with a
  login, that the consultant's step has opened, then the failed jobs of that consumer.
- **Recall.** Only while no other company holds a grant on the revision, read from
  `record_party_grant`, so that no chain lets an outsider keep a grant on a draft. The engine closes
  the instance and the module returns the revision to draft. The next submit starts a new instance
  that follows the closed one. The number stays.
- **Withdrawal.** `submittals.withdrawn_at` marks the record: a revision made before it reads as
  `withdrawn`, also for a company that holds only an older one. A chain waiting for a resubmission
  is closed by its author as their own act; a review under way, or a colleague's withdrawal, goes
  through `systemWithdraw` (`cancelled`), with `submittal.withdraw` in the audit chain naming the
  person. A draft of a next revision is discarded.
- **Earlier revisions.** `GET /submittals/{id}/revisions/{revisionId}` gives whoever was given that
  revision its files, decisions and comments, with the state it reached.
- **Waiting.** `filter[waitingOn]=me` also lists the company's own submittal while the last revision
  it sent is sent back.
- **`actions`** lists exactly what the caller may do now (`domain/submittal-actions.ts`).

While any step of the chain is open the state stays `in_review` and nothing says work may proceed.
C and D need a comment.

## Dates (M23-4a, `dates/`)

`GET` and `POST /submittals/{id}/dates`. The dates on a revision stay as first given; the date in
force is the latest row of `submittal_date_events` that moves it (`dates/current-date.ts`), and
every reader of a due date uses that. The history is added to and never changed.

| Change              | Who                                   | Rule                                  |
| ------------------- | ------------------------------------- | ------------------------------------- |
| `requestExtension`  | The submitter, `submittal:create`     | Sent back, one request at a time      |
| `grantExtension`    | The consultant step's company         | The date that was asked for           |
| `refuseExtension`   | Same                                  | A reason                              |
| `setResubmitBy`     | Same                                  | A later date and a reason             |

A new date is a working day after today, within 180 days, and later than the one in force. A
closed project stage refuses every change. The route asks for `submittal:view`, so the service
checks the side and the stage. The date of an open review moves through the engine
(`POST /workflow/steps/{stepId}/redate`), for the lead consultant design manager alone.

The job `document-control.resubmissions-overdue` tells both companies on the first day a
resubmission is late and then once a week. It changes no state: a date that passes is never an
answer (`dates/no-deemed-answer.test.ts`). To see why a notice did not come: the job run's counts,
the log line `A late resubmission could not be told of`, and `submittal_date_notices`.

## Submit guards, in order

The submittal row and its revision are locked before the draft is read, so nothing an edit or a
file change does meanwhile goes to review unseen. Then: the fields of the kind (`400
VALIDATION_FAILED`, each one in `errors[]`; a shop drawing has exactly one primary file,
`files.primary`), all files scanned clean and named, a sheet of the register that already names
this revision carries its drawing number (`DRAWING_REFERENCE_MISMATCH`), every uploaded PDF has its
canonical copy (`SUBMITTAL_COPY_NOT_READY`, `SUBMITTAL_COPY_REFUSED`), and a reviewer for
every step (`SUBMITTAL_NO_REVIEWER`). In the same transaction: the number (first submit), the engine,
the step rows and grants, audit.

A `SUBMITTAL_COPY_NOT_READY` refusal asks for the copies: a file uploaded before copies were made
gets its job then, and a job that stayed queued is sent again (at most once in five minutes, ten
times per file).

The consultant's step is due 14 calendar days after it opens. It reminds at 80% and is then marked
overdue. Nothing is decided by a date.

## Who reviews

- **Contractor check:** the submitting company itself, so an enabling contractor checks its own work
  and the main contractor sees nothing of it.
- **Consultant review:** the lead consultant, until discipline scopes exist. The responsibility
  matrix is keyed by trade and zone, so it does not route submittals.
- **A person counts only if they could decide when signed in:** `eligible` builds each seat into a
  principal by the session's rule and asks the policy, with the revision's discipline and location.
  They need the right of at least one outcome of the step: `submittal:check` at the contractor,
  `submittal:approve` (A, B) or `submittal:reject` (C, D) at the consultant. `submittal:review` alone
  is for comments and makes nobody a reviewer.
- **Never whoever had a hand in it:** people who prepared, edited, uploaded or sent the revision are
  not offered a step of it.
- **A step nobody can take is never opened:** if the consultant is suspended or loses its last
  reviewer while the contractor checks, the check is refused with `SUBMITTAL_NO_REVIEWER`, naming
  the company and the right, and stays open. It can be decided once a reviewer is back.
- **Chain:** `ensureReviewChain` publishes the default `02.submittal_review` at the first submit of
  a tenant that has none, and a new version when the product default changes. Project set-up should
  call it once that exists. The consultant's step asks for a signature; the contractor's check does
  not. A tenant's own published chain is left as it is.

## Ports (each with a fake, so M02-2a and M02-3a can run beside this slice)

| Port                                             | Real owner                 | In this slice              |
| ------------------------------------------------ | -------------------------- | -------------------------- |
| `SubmittalFiles`                                 | attachments slice 2 (#226) | fake                       |
| `ResubmissionGate`                               | M02-5a (actions)           | nothing open               |
| `ReviewStamp`                                    | M02-3a                     | not required               |
| `DrawingApproval` (publish gate of the register) | M02-4a                     | approved (code A) only     |
| `WorkflowEngine`                                 | platform workflow          | the real service on `main` |

This slice gives the engine its `WorkflowModulePort` for record type `submittal` and the assignee
resolver for this chain.

A drawing revision names the shop drawing submittal it answers (`sourceSubmittalRevisionId`, set
at creation, the company's own only). The register publishes a shop or as-built sheet once that
revision is approved, its primary file is the sheet's file byte for byte, and its drawing
reference is the sheet's register number. The reference is typed text, compared without regard to
letter case and surrounding spaces; a different number answers `DRAWING_REFERENCE_MISMATCH` with
both numbers, and the sheet then needs a submittal that names it. Code B opens the gate when M02-5a can show that its actions are closed.

## Seed

`seedDemoSubmittals` raises 12 of the 16 story submittals of the seed file through the use cases
above (records marked `register_only` belong to the showcase loader), and `submittal-demo.integration.test.ts` compares the two. Left out until their features exist:
the method statement, the incomplete return, the developer's approval and the acknowledgement of
code B. Every record is a first revision and was sent when the seed ran. The answered reviews are
decided under a chain that asks no signature, published by the person seeding, so that none is ever
made up; the product's chain is published again before the open ones are sent.

## Changing the default review chain

`DEFAULT_SUBMITTAL_CHAIN` carries a `revision`. A tenant gets a changed chain at its next submit
only when the revision is higher than the one it holds, so that a rolled-back release cannot put an
older chain back. Raise it with every change and add the hash to `domain/review-chain.test.ts`, which
fails until you do. A chain the tenant published itself is never replaced.
