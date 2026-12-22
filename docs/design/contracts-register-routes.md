# Plan: contract register routes (P-CON-2)

- **Status:** Plan for the leader to read. Nothing here is built.
- **Builds on:** `contracts-minimal.md` (sections 5, 8, 9, 10 and 10a) and P-CON-1.
  Where this page and that design differ, the questions below say so.

## Money rules for every route

1. No route, event, log line, error or audit entry carries an amount, except the body of
   `GET` and `PUT .../commercial`.
2. Those two routes need `contract:view_value` as well as `contract:view` or `contract:edit`,
   and the row is the database's to give: only the employer and the contractor of that
   contract get it. Every other caller gets `404`, the same as for a row that does not exist.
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

## Open questions

| Id | Question | My recommendation |
| --- | --- | --- |
| Q1 | The stage gate lets the `contracts` family be written only in `award`, `construction` and `handover` (and `design` to `award` on a project with early works). A consultant is appointed in design. May the register be written earlier? | Allow `contract` from `design` on, and leave `contract_notice`, `contract_event` and `subcontract` as they are. It is a change of the stage gate, so it is your call. |
| Q2 | On a `consultancy` contract the consultant is the contractor side, and the database lets it read its own fee. No consultant role holds `contract:view_value`, so no route would show it. Is that the intent of "no consultant sees a contract total"? | Keep it so in R1: no route shows a consultant any amount. Also correct the sentence in `contracts-minimal.md` section 10a, which says no organisation of the consultant class reads a value. |
| Q3 | Who may write a value: the employer side only (Q-CON-5 of the design)? | Yes, as the database already enforces. |
| Q4 | `developer_representative` holds `contract:view` and not `contract:view_value`, so the client's representative sees headers only. Intended? | Keep it. Amounts are for the commercial and finance roles. |
| Q5 | Ending an appointment of a participant that holds a role on another employer's contract (Q-CON-6). P-CON-1 does not refuse it; the row stays and reads nothing once the participant is removed. Is the planned `422` still wanted? | No. #253 and section 10a already close the access; a refusal would block a removal. |
| Q6 | Is step 5 (contract dates) part of this PR? It adds a table and a migration, while steps 1 to 4 add none. | A PR of its own after steps 1 to 4, so the routes do not wait in the number queue. |
| Q7 | The seed gives amounts for subcontracts. The client and the consultant must never see them: may the seed load them? | Yes. The database hides them; the seed test reads as the client and as the consultant and finds nothing. |

## Unverified

- That `NumberingService` can allocate `CTR-` references with the number patterns now on
  `main`. Step 3 checks it first.
- The audit view's filter for `CON` entries (UV-6 of the design).
