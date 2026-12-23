# Plan: contract register routes (P-CON-2)

- **Status:** Steps 1 to 4 are built. The leader's answers are below.
- **Builds on:** `contracts-minimal.md` (sections 5, 8, 9, 10 and 10a) and P-CON-1.
  Where this page and that design differ, the questions below say so.

## Money rules for every route

1. No route, event, log line, error or audit entry carries an amount, except the body of
   `GET` and `PUT .../commercial`.
2. Those two routes, and `GET` and `PUT .../authority/{participantId}` (the approval limit is
   an amount), need `contract:view_value` as well as `contract:view` or `contract:edit`, from
   the employer or the contractor of that contract. A caller who sees the header and not the
   money gets `403 CONTRACT_VALUE_NOT_SHOWN`, whether or not anything was entered. Each read is
   audited, never with the amount.
3. No route returns or adds up a payment claim amount. The register holds none.
4. No route returns a total over contracts, so no consultant sees a contract total.
5. `reference` and `title` go through `MoneyGuard` before any write (`MONEY_IN_TEXT`).

## Steps

Each step is one reviewable commit group with its tests. All under
`/v1/projects/{projectId}`.

| Step | Content | Proves |
| --- | --- | --- |
| 1 | Policy resource for `contract`, the module's resources in the module catalogue, service layer over the P-CON-1 ports | permission matrix per role and party type |
| 2 | `GET /contracts`, `GET /contracts/{id}`, `GET .../parties` | AC-CON-5 and AC-CON-12: every participant sees headers, no money member in any body |
| 3 | `POST /contracts` (header, parties, optional value, one transaction), `PATCH /contracts/{id}`, party add and remove; `Idempotency-Key`, `If-Match`, numbering of `reference`, audit, events `contract.created.v1` and `contract.party_changed.v1` | AC-CON-13; a duplicate party or reference is a `422`, not a `500` |
| 4 | `GET`/`PUT .../commercial` and `.../authority/{participantId}`, event `contract_commercial.changed.v1` | AC-CON-1 to 4 over HTTP with a sentinel amount; AC-CON-15 |
| 5 | `contract_date_entries` (draft migration), `ContractDates`, the date routes, event `contract_date.adjusted.v1` | AC-CON-14 |
| 6 | Demo seed of the 15 contracts through the service, and the end-to-end demo test | AC-CON-19 |

## Step 5: contract dates

| Part | Content |
| --- | --- |
| Migration (draft) | `contract_date_entries` (variations section 6.3a: WSH, insert-only by trigger, `main` contracts only, `UNIQUE (contract_id, seq)`), its table class, and a unique index on `(tenant_id, project_id, upper(reference))`, so the lock is not all that holds a typed reference. `eot_claim_id` has no foreign key until the variations tables exist |
| Port | `ContractDates`: `get`, `append` (`initial`, `correction`) and `appendAccepted` (no route). Each append locks the contract row |
| Routes | `GET /contract-dates`, `GET` and `POST /contracts/{contractId}/dates`. The `POST` takes `Idempotency-Key` and `If-Match`, and checks the stage as a contract write does |
| Text | `reason` is read by every participant: `MoneyGuard`, and the title rules of `typed-text.ts` |
| Records | Event `contract_date.adjusted.v1`, audit `contract_date.appended` |
| Proof | AC-CON-14 (two appends at once, no update or delete), who writes and how others are refused |

Step 6, the demo seed and its end-to-end test, is a PR of its own.

### As built

- **Each entry locks its contract's chain** with a transaction advisory lock, taken by the port and
  again by the trigger, so no writer can skip it. A row lock on the header was not used: row
  security hides the header's update path from the party that will append an accepted extension.
  `POST` also moves the contract's version. The trigger locks the employer's and the contractor's
  participant rows, so a removal at the same moment waits or is seen.
- **What a correction does** (leader ruling on the review of #308). It names the first date or one
  accepted extension (`corrects_seq`, never another correction) and states the date that entry
  should have given (`date_stated`). The accepted days of later entries are added on top again, and
  a correction of the first date also replaces the original date. `date_after` is the date that
  follows, and every row is kept. To correct the same entry again, name it again. A corrected
  extension may end at zero days (taken back), never below.
- **A correction sends back `lastSeq`,** the number of the latest entry it read. It is compared
  under the ledger's lock, and a difference answers `409 STALE_VERSION`, so an extension accepted
  in between is never lost. `appendAccepted` takes only that lock and leaves the contract's version
  alone.
- **One claim extends once** (unique index, `422 CONTRACT_DATE_CLAIM_APPLIED`), and dates run from
  2000-01-01 to 2100-12-31 (schema, CHECK and `422 CONTRACT_DATE_OUT_OF_RANGE`).
- **Events** have their own aggregate, `contract_dates`, versioned by the entry number.
- **A contract that is over takes no new date** (`422 CONTRACT_TERMINATED`, held by the trigger).
  R1 records no termination, so "over" means that its employer or its contractor is removed from
  the project. The closing of contracts (spec 05) widens this to the contract's status.
- **The database checks who writes:** the entry carries the writer's own participant, an active
  party of the contract. The employer records and corrects; an accepted extension comes from the
  employer or the contract's `engineer`, never from the contractor. A PMC or an administrator who
  decides extensions is for the variations slice to add. `eot_claim_id` gets its foreign key when
  the claim table comes with the variations. `appendAccepted` has no route.

## Answers

| Id | Question | Answer (leader) |
| --- | --- | --- |
| Q1 | May the register be written before `award`? | `contract` is writable in every stage, and before `award` only the kind `consultancy`. The service checks the kind with the project row locked. Other kinds answer `STAGE_GATE_CLOSED`. |
| Q2 | May a consultant read its own fee through a route? | No. No route shows a consultant any amount in R1. |
| Q3 | Who writes a value? | The employer side only. |
| Q4 | Does the client's representative see amounts? | No, headers only. |
| Q5 | Is ending an appointment refused while the holder has a role on another employer's contract? | Yes, `422 APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES` (RULINGS section 3). A suspension is never held up. |
| Q6 | Are contract dates part of this PR? | No, a PR of their own. |
| Q7 | May the demo seed load subcontract amounts? | Yes, with a test that the client, the consultant and an unrelated contractor find none. |

| Q8 | Which role writes for the developer? | `developer_finance` holds `contract:view`, `create`, `edit` and `view_value` in R1, on contracts its own company is a party to; the routes read that as its employer when it creates. `developer_representative` sees headers only. Where the host is a consultant, no consultant role holds any of the four for the contracts of others. |
| Q9 | A main contractor that employs subcontracts cannot have its appointment ended. Keep that? | Yes. Suspension closes access; the refusal says so. Ending comes with the closing of contracts. |
| Q10 | May a PMC record the completion date? | No, not in R1. The employer side records it. |

## Rules added by the review of the build

- **Who is refused how.** The register's writes are decided in the service. A caller who sees a
  header and may not change it gets `403`, and every decision writes the guard's "Authorization
  decision" line.
- **Versions.** Every change of parties or approval limits moves the contract's version and takes it
  as `If-Match`. A `201` carries `Location` and `ETag`.
- **References.** A typed reference is unique in any letter case and holds only visible characters
  and ordinary spaces. Automatic numbering passes over numbers somebody typed, at most 500 in a row;
  a passed-over number stays on the number register, which has no record column, so it points at its
  contract by the reference alone. A typed reference itself is kept off that register: the register is
  shared by every series, and a typed number of another series would stop that module's numbering.
- **Approve and close.** `contract` is writable in every stage, so the first route that uses
  `contract:approve` or `contract:close` checks the stage itself (`contract-stage-gate.test.ts`).

## Unverified

- A generated `CTR` reference needs the project to have a code, else `422 PROJECT_CODE_MISSING`.
- The audit view's filter for `CON` entries (UV-6 of the design).

## What the screens added

The screens live in `apps/web/src/features/contracts`. The routes answered participant ids only, so
two reads were added. Neither carries an amount.

- `GET /contracts` and `GET .../parties` name the company beside each role (`organisationId`,
  `organisationName`, `organisationNameAr`). Every participant reads them, as it reads the header.
- `GET /contract-party-choices` lists the active participants of the project, record-only companies
  included, at most 500. It needs `contract:create` or `contract:edit`, else `403`. It serves the
  create and add-party forms.

A screen asks for a value only where the caller holds `contract:view_value` and its company is the
employer or the contractor, and draws nothing when the route refuses.

## Values invented for the demo

The seed file gives no contract number and no completion date. The demo seeder numbers its fifteen
contracts `CTR-{PROJ}-0001` to `0015` in the order of its list, and records a completion date on the
two main contracts: 290 days from the day the demo is made for `con-main` (the project's handover
day) and 275 for `con-mep`.
