# Payment claim tracker (L62-PAY-a)

Spec 05 section 5.0 is the rule and prevails. R1 records steps and dates; certifying and paying an
amount happens outside the product.

## 1. Tables

| Table | Class | Holds | Reads it |
| --- | --- | --- | --- |
| `payment_claim` | GRT `payment_claim` | contract, claimant company, claim number, period, stage, due date, date paid | the companies granted below |
| `payment_claim_step` | GRT child | one row for each step: from, to, who, company, when, note | as its claim |
| `payment_claim_notice` | GRT child | which notice was sent for which due date, so that it is sent once | as its claim |
| `payment_claim_amount` | PRV, owner = claimant | amount in minor units, currency, its own row version | the claimant only |

- A claim hangs under a `main` contract whose `contractor` is the claimant. Never a subcontract.
- **Grants.** The claimant is `originator` from the start, and **a draft stays inside the
  contractor**. At the submit, the client-side companies are granted as `addressee` and the
  consultants as `reviewer`. A grant lets a company read; whether it may take a step is its place
  on the contract, so a change of engineer needs no grant. A consumer of `participant_activated`
  grants the submitted claims to a company that joins later, and, when a contractor that was
  suspended is active again, its claims to whoever joined meanwhile. No other contractor holds a
  grant.
- A step tells the person's name to their own company only; everybody else reads the company
  (RULINGS §32).
- The list holds 200, unpaid first, and says `truncated` when there are more.
- Claim numbers count per contract. The claimant may name one, for a project already under way.

## 2. Steps and who may take them

A step needs the permission **and** the company's place on the contract.

| Action | From → to | Permission | Company |
| --- | --- | --- | --- |
| create | → `draft` | `ipc:create` | claimant |
| submit (names the due date) | `draft` → `submitted` | `ipc:submit` | claimant |
| accept | `submitted` → `under_review` | `ipc:certify` | engineer |
| return (reason) | `submitted`, `under_review` → `returned` | `ipc:certify` | engineer |
| certify | `under_review` → `certified` | `ipc:certify` | engineer |
| approve | `certified` → `client_approved` | `ipc:approve` | employer |
| query (reason) | `certified` → `client_query` | `ipc:approve` | employer |
| answer | `client_query` → `under_review` | `ipc:certify` | engineer |
| revise | `returned` → `draft` | `ipc:submit` | claimant |
| record payment (date) | `certified`, `client_approved` → `paid` | `ipc:submit` | claimant |
| correct (reason) | back to the stage before the last step | that step's | the company that took it |

- **Holder:** claimant in `draft` and `returned`; engineer in `submitted`, `under_review`,
  `client_query`; employer in `certified` and `client_approved`; nobody once `paid`.
- **Correcting a wrong step** appends a `correct` row that names the step it undoes. Only the
  latest step, only by the company that took it, and nothing is ever deleted. A correction cannot
  be corrected: the step is taken again.
- **Two people at once:** every command locks the claim row and compares the version the caller
  saw (`If-Match`). The second is told `STALE_VERSION`.

## 3. Due date and lateness

- The contractor enters the date at submit and may correct it, with a reason, until paid
  (spec 05: by hand in R1; the contract holds no payment term until R2).
- A date on a day off moves to the next working day of the project's calendar.
- `daysLate` = calendar days from the due date to today in the UAE, while not `paid`. Never stored.
- A job asks each hour for claims that are due within 7 days, or a day past due, and have no
  notice for that date. As `pm_timer` it reads only id, tenant, project, claimant, due date and
  stage, and which notices were sent; then it acts inside the claimant's own scope, or the
  employer's while the claimant is suspended and may write nothing. A moved date gives new notices.
  It pages to the end, so a claim nobody can act for holds up none behind it. With
  `WORKFLOW_TIMERS=off` no claim reminder is sent either.
- Notices go to the people with `ipc:view`: a step to the company that must act next, the two due
  notices to every granted company. The title names no record; opening it shows the claim.

## 4. No amount for anybody else

The database holds the line: the amount is in a PRV row. The other ways it could leak are closed
by construction.

| Way out | Rule |
| --- | --- |
| The shared claim | Setting the amount never writes `payment_claim`: no version, time or flag moves |
| Audit | The entry of an amount holds the project and the seat only: the log keeps hashes of values, and an amount can be guessed from a hash. That an amount was entered does show in the log |
| Idempotency store | The amount is set with `PUT` and a row version, answered `204`: nothing is stored |
| Events and notices | Ids only. No event is sent for an amount |
| Errors and logs | A refusal names the field, never the value. The body is not logged |
| Free text on shared rows | Notes pass the money guard |
| Lists | No sort, filter, total or count reads the amount table |
| Files | A claim takes no file in this slice, so no name or size can tell anything |

`ipc:view_amount` and the claimant's own company open the amount. A client that owns its
contractor gets no exception (L-091 is open).

## 5. Not in this slice

Screens (L62-PAY-b), claim lines, files, certificates, export, a setting for the 7 days.
