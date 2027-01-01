# Document jobs: storing a review sheet

**Status:** decided by the leader, 2026-12-22 (§4). **Basis:** ADR-0017 (D3, D6, D7), ADR-0013 (events),
ADR-0007 (attachments), RULINGS §2 and §17. This note adds only what those leave open. It names
no new rule where one of them already decides.

## 1. What exists and what does not

| Needed | State on `main` |
| --- | --- |
| Renderer port, adapter, `review-sheet` v1 | Built (#196, #256) |
| Outbox, relay, worker, retries, dead letters | Built |
| A consumer that may call the network | **Missing**: a handler runs inside its transaction |
| Somewhere to file a generated PDF on a GRT record | **Missing**: `attachments` is TEN only |
| Submittals and review actions | **Missing** (M02-4a, M02-5a) |
| Renderer in Helm | **Missing**: compose only |

## 2. Open points and decisions

### 2.1 Rendering outside a transaction

ADR-0017 D6 puts renderer and storage calls outside any transaction. `runConsumerDelivery` opens
one around the whole handler, and ADR-0013 forbids network calls there.

**Decided:** a second consumer kind in the event platform, for an effect outside the database:

1. A short transaction claims the job: `queued` or an expired lease becomes `running`, with a
   new lease. A finished job is acknowledged. A live lease delays the delivery until it can have
   run out, and a job that is not visible is dead-lettered (ADR-0013 Amendment 2).
2. Render and upload with no transaction open.
3. A short transaction records the file, the hash, `succeeded`, the audit event and
   `document.generated`, only if the lease is still this delivery's.

The job row gives idempotency, so these consumers write no inbox row. (`document-control.issue-on-activation` is the exception: it has no job row, so its inbox row says that the run is finished.) A crash leaves an expired
lease, which the next delivery takes. The finish must be safe when the outside effect happened but
the finish did not: a render is repeated and the unrecorded object is left to the orphan sweep; an
email may be sent twice, so P-NTF3 passes a stable message id. The lease is longer than the longest
allowed render plus upload. Email (P-NTF3) needs the same shape, so it belongs to
`platform/events`, not to documents.

Rejected: rendering inside the handler (breaks the standard and holds a connection for up to
60 seconds); a second queue filled by the handler (a network call inside the transaction too).

### 2.2 Who asks for a sheet

A review sheet is not requested by a user: it follows from a recorded review. The module that
records the review calls a port in the same transaction:

```ts
documentJobs.request(tx, {
  template: 'review-sheet',
  version: 1,
  subject: { recordType: 'submittal', recordId },
  cause: reviewActionId, // unique with template and subject: asking twice gives one job
  locale,
  data, // parsed by the template in the worker, so bad data fails the document, not the review
});
```

`data` is the render snapshot of D3, taken in the review's own transaction, so a later change to
the submittal cannot alter the sheet. The caller assembles it under the lowest grantee view (D7)
and states `review.chain` (RULINGS §17). There is **no `POST` route** for this template. The
submittal routes return the job's status and, when done, the file.

When a later step of the chain completes, that is a new `cause` and so a new sheet. The earlier
one stays.

`locale`: one sheet, in the project's document language. Until projects hold that setting, the
caller passes `en`.

### 2.3 Tables in the first slice

Only what a GRT subject needs, of the seven in D7: `document_job` (PRV) and
`grt_document_render_snapshot` (GRT). The others arrive with the first template that needs them.

D7 says snapshots are readable by the worker role only. There is no such role: the worker logs
in as `pm_app`. **Decided:** no new role yet. The GRT policy limits rows to grantees, who may
see everything on the sheet anyway, no route returns a snapshot, and an architecture test keeps
the table inside the jobs module. ADR-0017 D7 is amended to say so.

**The job table of canonical copies is GRT, not PRV** (leader, 22 December; M02-3a).
`grt_document_jobs` is matched on the parent record like the file, because the reviewer must read
how many layers the copy keeps hidden. A company reads it through the attachment only.

### 2.4 Filing the PDF

D7 files a GRT record's output through an attachments `grt_` sibling, never the TEN table, and
RULINGS already requires that sibling before any GRT module attaches files. It does not exist yet.
**For a generated file** the sibling holds the parent record, storage key, size, SHA-256
and `origin = generated`, and the job inserts it only in the finishing transaction.

`grtRestrictiveUsing` matches a grant on the row's own `id`. The sibling must match on the
parent's `record_id`, so the helper needs that column as a parameter, with its mutation test.

A generated file is **not** virus-scanned (the open point of ADR-0017's follow-ups): our renderer
makes it from parsed text and a validated PNG, and the renderer refuses anything that is not
PDF/A.

### 2.5 Failure, limits and the signature

- `DocumentRenderError.retryable` decides retry or `failed`. A retryable failure never ends the job,
  also on the last attempt: it stays `queued` and replaying the dead letter resumes it (ADR-0013
  Amendment 2). The job keeps the code. A content error keeps its field and code point, never the
  text (ADR-0017 D8 amendment).
- A sweeper for stuck jobs joins the scheduler of the background services.
- The per-tenant quotas of D6 are left out: an installation has one tenant, and these jobs follow
  one per review. The page limit stays.
- Until M03-5a the signature place prints empty. Then the request moves from the review to its
  last signature (D3).

### 2.6 Deployment

The worker alone needs the renderer's address and credentials. Helm needs the renderer as a
workload with no egress, reachable only from the worker. No release ships this job without it.

## 3. Slices

| # | Slice | Owns | Proof |
| --- | --- | --- | --- |
| J1 | The outside-effect consumer kind | `platform/events` | Two deliveries, a crash between steps, an expired lease |
| J2 | Job and snapshot tables, request port | `platform/documents/jobs` | Cross-company and non-grantee tests; asking twice |
| J3 | `grt_attachments` (being built by the attachments owner) | `modules/attachments` | Grant match on the parent; no update; mutation test |
| J4 | Render consumer, worker settings | `platform/documents/jobs` | Real renderer: queued to a stored file with its hash |
| J5 | Renderer in Helm | `infra/helm` | Chart checks: no egress, worker only |

J1 to J3 and J5 do not depend on each other. J4 needs J1 to J3. M02-5a then calls the port and
adds the download to the submittal routes, with the end-to-end test of the demo story.

## 4. Decisions (leader, 2026-12-22)

1. **The consumer kind: yes** (§2.1), in `platform/events`. J1 is its own job and also serves
   P-NTF3.
2. **No worker database role for now** (§2.3), with its three limits, recorded as an amendment of
   ADR-0017 D7.
3. **The attachments sibling** is a table of its own, `grt_attachments`, built by the attachments
   owner before drawings, since submittals and drawings need it too. J3 is its requirement. It holds
   the parent, the uploading company and `origin` (`uploaded` or `generated`), matches the grant on
   the parent's record id (with a mutation test) and is never updated. A generated file is inserted
   only in the finishing transaction and is not virus-scanned.

## 5. The stored review sheet as built (J2, J4)

- **Who asks.** `SubmittalWorkflow.onStepDecided`, in the decision's own transaction, so a plain
  and a signed decision ask alike. Only a step whose outcome leaves the deciding company asks (the
  contractor's internal check does not), and only for a person's decision.
- **Tables.** `grt_document_render_jobs` and `grt_document_render_snapshots`, both GRT on the
  revision. The job is GRT, not PRV (unlike §2.3): the submitter has to read whether the sheet is
  there, as with the job of a canonical copy. One job for a template, record and decision.
- **Who is told.** A sheet is shown only to who may read the result of its step (RULINGS §26):
  the deciding company at once, the others when the round has ended. The submittal detail applies
  it to the state and the file, and the attachment download applies it to the file.
- **Failure.** Nothing that is wrong only for the sheet stops a decision: the template reads the
  data in the worker, and what it refuses ends the job as failed with its reason. A content error
  keeps its field and code points on the job, never the text.
- **Record numbers.** Up to 160 characters, never cut. A number over 40 wraps, in the footer too.
- **Ask again.** A document that failed, or is still being prepared five minutes after it was asked
  for (`isLate`), may be asked for again by whoever may read it:
  `POST .../submittals/{submittalId}/steps/{stepId}/documents/ask-again`. Only the company the job
  acts as may write the job, so the route records the asking and emits an event, and the consumer
  `documents.render-again` puts the job back as that company. Five times at most, audited. If that
  company was suspended or removed, the job stays as it is.
- **The renderer (J5).** The Helm chart runs it
  ([runbook](../runbooks/renderer.md)), and the production worker does not start without it while
  document control is on. Elsewhere, without its settings, the jobs stay queued.
- **Not built.** The sweeper for stuck jobs.

## 6. The stamped file as built

- **Which files.** The drawings (`primary`) of the revision, or the data sheet of a material
  submittal, which has no drawing. Only a PDF with a canonical copy. One job for each.
- **How it is drawn.** The `review-stamp` template prints one transparent page as wide as the
  first sheet and taller by a strip, with the stamp in the strip. The compositor grows the visible
  box of a copy of the canonical copy by the same strip and lays that page over it. The upload and
  the canonical copy are not changed. The stamped file is generated, has its own hash and belongs
  to the revision. Only the first page is stamped (design 02 §2.4.4).
- **Where on the sheet.** On the strip, under the lower edge of the sheet as the reader sees it,
  whatever its turn or crop. Nothing drawn is covered (RULINGS §32): the drawing keeps its place
  and its scale, and what lies outside the old crop box stays hidden. The stamp is at the right
  (at the left in Arabic), 540 points wide on A4 and larger by the square root of the sheet's
  size, so twice on A0. The page gets taller, so a print "to fit the paper" shrinks the sheet a
  little. Placing the stamp in the first empty place of the sheet instead is not built.

  Pictures on the demo sheet: `mockups/submittals/review-stamp-en.png` and `review-stamp-ar.png`.
- **What it shows.** The reviewing company at the head, the four codes with the one decided
  marked, what may proceed (or who is still to approve), the reviewer, the record and the hash of
  the reviewed copy.
- **What it claims.** A signature only when the decision carries one: the signer, the time and the
  start of the hash of the sealed evidence are read from the signature row in the decision's
  transaction, with the signer's position, and the review sheet records the same in its signature
  place. Without one the stamp
  says that it is not an electronic signature. The port `OrganisationStamps` gives the seal; the
  signatory list of M03-5a joins the same template.
- **One compositor run at a time** in a worker, whichever job asks.
- **Not built.** `submittal_stamp_events` and the separate stamp step before the decision
  (design 02 §2.4.4a): the stamp is made after the decision, from the decision.
