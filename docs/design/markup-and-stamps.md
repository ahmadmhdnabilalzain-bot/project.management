# M02-3a: markup, review comments and stamps

**Basis:** design 02 §2.4.2 to §2.4.4a, digital-signatures design §9, RULINGS §2, §5, §14, §17.
This page fixes what those leave open for the slice. Where it departs from them it says so.

## 1. Tables

Class GRT and PRV only. A price-bearing file is refused (`PRICING_NOT_AVAILABLE`) until the `_con`
siblings of design 02 §2.5.6 exist.

| Table | Class | Holds |
| --- | --- | --- |
| `markup_drafts` | PRV | One reviewer's unsealed annotations on one file of a revision |
| `review_comment_drafts` | PRV | Unsealed comments |
| `review_stamp_drafts` | PRV | A stamp applied and not yet used by a decision |
| `markup_layers` | GRT child of the revision | A sealed layer: file, source hash, author, step, colour |
| `markup_annotations` | GRT child of the revision | One sealed annotation, with its layer id |
| `review_comments` | GRT child of the revision | A sealed comment |
| `submittal_stamp_events` | GRT child of the revision | A stamp on the record: kind `submission`, `forwarding` or `review` |

**Visibility (departs from design 02 §2.4.2 in how, not in who).** A child of the revision is read by
whoever reads the revision, so an unsealed layer there would show the submitter the reviewer's work in
progress. Design 02 §2.4.2 and §2.4.4a forbid that. Unsealed rows therefore live in PRV tables, owned
by the author's organisation. Sealing copies them into the child tables and deletes the draft. No
grant is written or widened by this slice.

**Sealed means insert-only.** The four child tables give `pm_app` `INSERT` and `SELECT` only, and
triggers refuse `UPDATE`, `DELETE` and `TRUNCATE` for every role. A change is a new row on a new
revision. Because a row in `submittal_stamp_events` exists only once it is used,
`submittal_stamp_consumptions` of design 02 is not needed: the event row carries the decision id and
the time it was used.

Each child table has `submittal_revision_id`, a foreign key on tenant, project and parent, the
restrictive policy on the revision's grant, and the P-GRT2 child declaration.

## 2. Routes

Under `/v1/projects/{projectId}/submittals/{submittalId}/revisions/{revisionNo}`. "Step holder" means
the assignee, or delegate, of the step that is open now; its permission is `submittal:check` at
`contractor_review` and `submittal:review` at a reviewing step.

| Method and path | Who may call | Notes |
| --- | --- | --- |
| `PUT /files/{fileId}/layers/me` | Step holder | Replaces the caller's draft; `If-Match` |
| `GET /files/{fileId}/layers` | `submittal:view` | Sealed layers, and the caller's company's draft |
| `POST /comments`, `PATCH` and `DELETE /comments/{commentId}` | Step holder | Draft only, money guard on the body |
| `GET /comments` | `submittal:view` | Sealed comments, and the caller's company's drafts |
| `POST /review-stamp` | Step holder with `stamp:apply`, a signatory of the stamp, fresh step-up | Body `{stepId, outcome}`; idempotency key |
| `GET /stamps` | `submittal:view` | Stamps on the record, and the caller's company's unused one |
| `GET /files/{fileId}/marked-up` | `submittal:view` | The flattened copy of what the caller may see |

Holders today: `submittal:check` contractor project manager and document controller;
`submittal:review` resident engineer, lead consultant design manager, HSE adviser, developer
representative; `stamp:apply` resident engineer, design manager, both document controllers, project
manager, site engineer. A hidden revision is 404.

The catalogue also has `markup:create` and `markup:view`. They are not used here: their holders leave
out the project manager at the contractor check and the developer representative. Who may write
follows from holding the open step, and who may read from reading the submittal.

## 2a. Layers and comments as built (M02-3a)

The contract is `packages/contracts/src/document-control/markup-api.ts`. The stamp routes and tables
are not built: the stamp follows the decision.

- **Who writes:** a candidate of the open step, of its organisation, with the step's permission, who
  neither prepared nor sent the revision. The words of a comment are changed only by their author.
  Any current writer of the same step and organisation may delete a colleague's draft (comment or
  layer), with an audit entry, so that the draft of somebody who lost the role cannot block the
  decision. The first save of a layer carries no `If-Match`; each later one does.
- **Sealing:** a decision with an outcome seals, in its own transaction, the drafts of **every**
  reviewer of the decided step, and never unseen: the request carries what its dialog showed
  (`reviewDrafts`: number of marks, number of comments, a digest of the drafts' ids and versions, as
  the read routes give them). If drafts exist and it is missing or differs, the answer is 409
  `REVIEW_DRAFTS_CHANGED` and nothing is sealed. A signed decision asks this before the signature is
  made. `requiresAction` left open becomes true for codes B and C. An approval is refused while a
  comment asks for an action. A trigger stamps the step's `sealed_at`; sealed rows are accepted only
  in that transaction and drafts only before it, for the organisation of the step.
- **Who reads a sealed row** is the predicate of the outcome and comment of a step (`mayReadResult`,
  RULINGS §26): its organisation; a later reviewer of the same round once its own step has opened;
  everybody else when the round has ended (a withdrawal counts only when a step had sent the
  submittal back); and never the contractor's internal check. Row security enforces it too.
- **Races:** every write holds the submittal, then the step, so a save that meets a recall or a
  decision waits and is refused.
- **A cancelled step** (recall, withdrawal, hand-over): its drafts are never sealed. They stay
  readable by their organisation, carry no row version and nobody can change them.
- **Words:** annotation text and comment bodies take the rule of the decision comment, and pass the
  money guard when a draft is saved.
- **Pages:** the canonical copy job stores the number of pages, and a mark or an anchor beyond the
  last one is refused at save. On a copy made before that, the flatten job must fail, not drop it.
- **Marked copy** (not built; after the stored review sheet and the stamped file): one for each
  round, composed when the round has ended, with the released layers only and without the
  contractor's internal check. Everybody who reads the revision may then see all of it, so it is a
  normal file of the revision. Before that there is none.
- **Notes on a drawing outside a review:** §2b.

## 2b. Notes on a drawing outside a review

The contract is `packages/contracts/src/document-control/drawing-notes.ts`. Format and layer shape
are those of §3, without a step.

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /drawings/{id}/revisions/{revisionId}/notes` | `drawing:view` | Shared copies, and the private layers of the caller's company |
| `PUT .../notes/me` | `drawing_note:create` | The first save of the caller's private layer |
| `PUT .../notes/{layerId}` | `drawing_note:create` | A later save of one's own layer; `If-Match` |
| `DELETE .../notes/{layerId}` | `drawing_note:create` | A private layer of the company; `If-Match` |
| `POST .../notes/{layerId}/share` | `drawing_note:create` | One's own layer; `If-Match` and `Idempotency-Key` |

- **A later save and a share name the layer.** A new layer starts again at version 1, so a version
  alone would let an old tab publish, for good, a newer draft it never showed.
- **Private** means the company that wrote it. Row security allows no other.
- **Who writes.** `drawing_note:create`, a permission of its own because a mark in a review is an
  official act and a note is not. Every role that opens drawings holds it, on every side, except
  the read-only auditor. The role's discipline and location limits apply to the drawing.
- **Refusals.** 404 to a person who may not see the drawing or whose company does not hold the
  revision; 403 to one who sees it and may not write.
- **Share** copies the layer into a row that every company holding the revision reads and that no
  role can change or remove, then clears the private layer.
- **The published revision only.** A file in work can still be replaced, and a note shared on an
  unissued revision would reach companies that are given it later. After the revision is superseded
  or withdrawn its notes stay, nothing new is written, and a private layer can still be deleted.
- **A note stays on its revision.** The next revision starts empty.
- **The file** is the one the register shows, pinned by its hash on each row. There is no canonical
  copy of a drawing, so the last page is not known and a mark is bounded by the schema only.
- **Words** pass the money guard.
- **Pages** are bounded at 2,000 by the schema.

**The screen** is the drawing page. It draws with the tools of a review, through `MarkHost`, so a
fix to drawing reaches both.

- The sheet shows the shared copies and the company's private layers. The card beside it lists them
  and holds share and delete, each after a question.
- Notes save by themselves. A kept copy holds the layer it came from, so marks of a layer that was
  shared or deleted elsewhere are never saved into its successor without a question.
- The words of the screen say who will see a note before it is shared, and that a shared copy
  stays.
- The markup engine still lives in `features/submittals/markup`. Moving it to a shared folder is
  open.

Next steps, not built:

- **Notice on share**, to people of the author's own company and to the companies that hold the
  drawing.
- **Superseded revisions:** serve their marked file, together with the web part.

## 3. Annotation format

One schema in `@pm/contracts` (`document-control/markup.ts`), read by the web canvas and the flatten
job.

- **Coordinates** are fractions of the page as displayed (crop box, after rotation), origin top left,
  stored as whole millionths (`0` to `1000000`). No floating point, so equal drawings are equal data.
- **Shape:** `{schema: 1, annotations: [{page, kind, geometry, text?}]}`. `page` starts at 1.

| Kind | Geometry | Text |
| --- | --- | --- |
| `pen` | `{points: [[x, y], …]}`, 2 to 2,000 | none |
| `highlight`, `rectangle`, `cloud` | `{rect: [x, y, width, height]}`, inside the page | none |
| `arrow` | `{from: [x, y], to: [x, y]}`, not the same point | none |
| `text` | `{rect}` | required |
| `callout` | `{rect, target: [x, y]}` | required |

Unknown keys are refused. **Bounds:** 500 annotations and 20,000 points in a layer, 500 characters of
text, page 1 to 2,000 and no higher than the file's page count. Line width, colour and cloud scallop
are not stored: both readers derive them from the kind, the page's shorter side and the layer's colour
token.

**Free text.** Other companies read the text of a `text` box and a `callout`, and a comment's body.
Every write of one passes the money guard, and each column is declared in `TEXT_COLUMN_DECLARATIONS`
with the migration that adds it.

**Empty layer.** `annotations: []` is a valid draft. Sealing writes no layer for it, so a file never
shows as marked up when nothing was drawn.

## 3a. The canonical copy (RULINGS §19)

A source file is read once. After the upload, a job makes its **canonical copy**
(`apps/api/src/platform/documents/overlay/`): qpdf follows the file's cross-reference and writes it
afresh, the annotations and form fields a viewer shows are drawn into the page, open graphics
states are closed, and everything interactive is removed.

- **The copy shows what a viewer shows on the screen.** Every annotation that is neither hidden nor
  marked as not for viewing is drawn, whether or not it is marked for printing. Left out and
  counted: a mark only for printing, a mark not for printing that has nothing to draw it with, and a
  link border that no appearance draws. A mark for printing without an appearance refuses the file.
  The job records the count beside the hidden layers, and the review screen tells the consultant.

- Layers are fixed as the file opens them by default: each is on or off and locked, so that screen
  and paper show the same. The job records how many are hidden, and the review screen tells the
  consultant.

- The viewer, the markup, the stamp and the signature all use the canonical copy. The reviewer never
  sees one file while another gets stamped. The upload is kept, and can be downloaded as it was.
- The review signs the hash of the canonical copy beside the hash of the original. The statement of
  §4 therefore needs `canonicalSha256` beside `sourceSha256`; M03-3a adds it to
  `@pm/signature-core` with the outcome letter.
- Coordinates of §3 are fractions of a page of the canonical copy.
- A file that cannot be made safe is refused with its own code and what to do about it. A revision
  whose canonical copy is not made yet, or was refused, cannot be marked up or stamped.

The job that makes the copy, and where its file and hash are stored, belong to step 4.

## 4. Stamp and signature

The sealed statement (`@pm/signature-core`, `kind = stamp_application`) holds: subject
`{documentVersionId, sourceSha256, revision, reviewStep}`; `stamp` block `{stampId, stampVersionId,
imageSha256, reviewStep, documentVersionId, sourceSha256, outcomeSemantic, outcomeCode}`; the signer
(user, organisation, role, HMAC of the name) and the server time. `documentVersionId` is the
attachment id of the file.

The statement does not hold the label wording or the line naming a pending approval. Both are stored on
the stamp row and printed, and the recorded rendition hash binds what was printed.

**Outcome code (leader, 2026-12-22).** The project's review code wins: the statement field is
`outcomeCode`, the printed code of 1 to 3 capitals or digits (`@pm/signature-core`, M03-3a).

Rules, the same as the review sheet's:

- C and D need a comment. B needs a comment. A with a comment that requires action is refused.
- While another approval of the chain is open, the stamp names the organisation still to approve and
  never says work may proceed.
- A decision needs an unused stamp of the same step, outcome and decider, at most 30 minutes old:
  `REVIEW_STAMP_REQUIRED`, `REVIEW_STAMP_CODE_MISMATCH`. A stamp dated after the decision is
  refused too.

## 5. Ports

| Port | Direction | Real owner | Until then |
| --- | --- | --- | --- |
| `ReviewedRevisions`: status, open step for the caller, chain after it, files | needs | M02-4a, engine | fake |
| `RevisionFiles`: attachment id, SHA-256, page count, scan state | needs | #226 and its GRT sibling | fake |
| `OrganisationStamps`: active stamp, signatory, seal, signature event id | needs | M03-3a, M03-5a | fake |
| `ReviewCodeLabels`: letter and labels per outcome | needs | M02-6a | spec defaults A to D |
| `MarkupFlattener`: overlay pages and the composed PDF | needs | this slice, step 4 | fake |
| `ReviewStamp`: submission stamp at submit; check, seal and record at a decision | provides | M02-4a calls it | |

Drawing revisions get the same format in their own tables with the drawing register; a drawing
under review is a submittal, which this slice covers.

## 6. Build order

| Step | Content | Waits for |
| --- | --- | --- |
| 1 | Format schema, stamp rules (pure) | nothing |
| 2 | Draft tables, draft routes | #268, P-GRT2 |
| 3 | Sealed tables, triggers, sealing at the decision, stamp route | engine step hooks (P-ENG2 2a) |
| 4 | Canonical copy and flatten jobs | #226, the consumer that may call the renderer (`document-jobs.md` §2.1) |

Step 4 has one unproven point. The renderer makes PDFs from templates and cannot draw on an existing
file. The plan is that it renders the overlay (so Arabic is shaped by the same engine as every other
document) and a PDF library lays each overlay page over its source page. That is a new dependency and
is proven before it is adopted: a real mixed Arabic and English drawing with rotated pages and
different crop boxes, with the anchor in the right place; a licence free for commercial use; and a
time and memory limit that stops a hostile or huge PDF. The result goes in that step's pull request.

`submittal_revisions` needs `UNIQUE (tenant_id, project_id, id)` for the child foreign keys (M02-4a).
