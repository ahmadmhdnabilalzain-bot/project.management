# Submittals (M02-4a, design 02 DC-3)

Material approval (MAS) and shop drawing submittals, their revisions and their review steps, on the
chain `02.submittal_review`. This page is the plan of the slice; code follows it test by test.

## Tables (class GRT, written inside `withScope`)

| Table                    | Record type and grant                                                             | Holds                                                                                                                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `submittals`             | `submittal`, declared                                                             | Identity and current state: number (`ref`, null until first submit), kind (`mas`, `shop_drawing`), `discipline_code`, WBS and location node, subcontractor named on the record, handler, state, current revision number, engine instance id |
| `submittal_revisions`    | `submittal_revision`, declared, so a draft revision is readable by its owner only | Title (EN, AR), specification section, country of origin (MAS), drawing reference (shop drawing), revision state, engine instance and cycle                                                                                                 |
| `submittal_review_steps` | child of the revision: policy keyed on `submittal_revision_id`                    | Per step: key, organisation, state, code letter, due date, decided time                                                                                                                                                                     |

No money column and no price field. The `boq` kind and `pricing` arrive with their own slice.

## Routes (under `/v1/projects/{projectId}`)

| Route                             | Permission         | Who holds it                            | Extra rule                                                            |
| --------------------------------- | ------------------ | --------------------------------------- | --------------------------------------------------------------------- |
| `POST /submittals`                | `submittal:create` | Main contractor roles                   | Draft, private to the creator's company                               |
| `GET /submittals`                 | `submittal:view`   | Contractor, consultant and client roles | Only rows the company holds a grant on; keyset pages, 50, at most 200 |
| `GET /submittals/{id}`            | `submittal:view`   | Same                                    | 404 when hidden                                                       |
| `PATCH /submittals/{id}`          | `submittal:edit`   | Contractor roles                        | Draft revision only, `If-Match`                                       |
| `POST /submittals/{id}/revisions` | `submittal:create` | Contractor roles                        | After A, B, C or D                                                    |
| `POST /submittals/{id}:submit`    | `submittal:submit` | Contractor roles                        | `If-Match`, idempotency key, guards below                             |
| `POST /submittals/{id}:recall`    | `submittal:submit` | The submitter                           | No decision recorded yet                                              |
| `POST /submittals/{id}:withdraw`  | `submittal:close`  | Contractor roles                        | Draft or returned or rejected                                         |

Review decisions use the engine's decision route (P-ENG2 2a); this slice adds no route for them.

Built so far: create, edit, read and the register, without revisions beyond the first. The
rest of the table above is not served yet.

## States

`draft` → `submitted` → `in_review` → `approved` | `approved_with_comments` | `returned` (C) |
`rejected` (D). `in_review` → `withdrawn` by recall. `returned`, `rejected` and both approved states
→ `draft` by a new revision. `draft`, `returned`, `rejected` → `withdrawn`.

While any step of the chain is open the state stays `in_review` and nothing says work may proceed.
C and D need a comment.

## Submit guards, in order

Fields of the kind; all files ready and scanned (`SubmittalFiles`); the resubmission gate
(`ResubmissionGate`); no revision already in review; the chain resolves to an organisation per step.
Then, in one transaction: lock the row, allocate the number (first submit only), call the engine
(`submit` or `resubmit`), write the step rows and grants, audit, outbox.

## Ports (each with a fake, so M02-2a and M02-3a can run beside this slice)

| Port                                              | Real owner                 | In this slice              |
| ------------------------------------------------- | -------------------------- | -------------------------- |
| `SubmittalFiles`                                  | attachments slice 2 (#226) | fake                       |
| `ResubmissionGate`                                | M02-5a (actions)           | nothing open               |
| `ReviewStamp`                                     | M02-3a                     | not required               |
| `DrawingLink` (approved shop drawing to register) | M02-2a                     | no-op                      |
| `WorkflowEngine`                                  | platform workflow          | the real service on `main` |

This slice gives the engine its `WorkflowModulePort` for record type `submittal` and the assignee
resolver for this chain.

## Seed

12 submittals that together show every state above, on the demo project.
