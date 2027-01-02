# Variations

The register of changes to a main contract and what each one costs (design
[variations and deviations](../../../../../docs/design/variations-and-deviations.md),
slices M13-1a, M13-2a and part of M13-3a).

## Money wall (L-086, L-090)

| Table                                            | Class | Read by                                                                                          |
| ------------------------------------------------ | ----- | ------------------------------------------------------------------------------------------------ |
| `variations`                                     | WSH   | every party of the project, once served or submitted; a draft only by the company that raised it |
| `variation_commercial`, `variation_cost_entries` | CON   | the employer and the contractor of the contract, with `contract:view_value`                      |
| `contract_approval_policies`                     | CON   | the same two; only the employer writes it                                                        |

The register row holds no amount, only `has_cost`. A consultant, the cost
consultant included, learns that there is a price and nothing else. A refused
read answers `403 CONTRACT_VALUE_NOT_SHOWN` and is written to the audit trail.

## Life of a variation

`draft` → `notified` (early warning served) → `under_assessment` → `awaiting_owner`
→ `approved`, `rejected` or `returned`. The raising company may also end at
`withdrawn`, or take an undecided submission back to `draft` (recall).

| Step (template `05.variation`) | Taken by                                 | Skipped when             |
| ------------------------------ | ---------------------------------------- | ------------------------ |
| `consultantAssessment`         | the engineer or PMC on the contract      | the contract has neither |
| `ownerApproval`                | the employer on the contract, **signed** | never                    |

- No variation is approved without a signature, and the consultant, who reads no amount (L-086),
  approves none: its agreement moves the variation to the owner.
- Delegating approval (`ownerApprovalAlways: false`) is refused with
  `APPROVAL_DELEGATION_UNAVAILABLE`. Once a variation can be signed it will let the consultant sign
  within the authority the employer delegates, on the employer's rule, with no amount in any
  answer. `domain/owner-rule.ts` holds that rule.
- The owner's step needs a signature and fails closed. Signing a variation
  waits for the signature evidence tables of records read by every party, so on
  a real server the owner's step cannot be completed yet.
- Only `approval/variation.workflow.ts` moves the status after a submission.
  The database refuses the other moves (triggers `variations_keep_history` and
  `variations_guard_review`).
- Once a price is submitted only the owner rejects: the consultant may send it
  back or pass it on.

## Extension of time (`eot/`, slice M13-4a)

The record of a claim for time: days, cause, notice and basis. Every party reads it once a notice
is recorded or it is submitted; a draft is the raising company's alone. It holds no amount, only
`has_cost`.

`draft` → `notice_served` (shown from here) → `under_assessment` → `awaiting_owner` →
`accepted`. It ends early as `withdrawn` (before submission), `returned` or `rejected`, and the
last two are changed and sent again under the same number.

- A submission needs days (1 to 3650) and a variation of the same contract that the other parties
  can read and that was not withdrawn. A link to a hidden variation is hidden from them too.
- The owner's acceptance is always asked for (fail closed): no policy can drop it yet.
- Weather is refused as a ground (`WEATHER_GROUND_NOT_CONFIGURED`): no approval policy can offer
  it yet (rule R-EOT-7).
- The chain `05.eot` (`eot/approval-chain.ts`) opens at submission. The consultant states the
  days (`PUT …/determination`) and decides; the figure is shown to nobody else while it is a
  draft. The owner accepts, with a signature.
- The acceptance writes the contract-date ledger in the same transaction
  (`eot.acceptance.ts`): no recorded completion date, no acceptance (`CONTRACT_DATE_NOT_SET`).
  Zero days accepted moves no date.
- The signature of a claim cannot be made in the product yet, so a claim stays at
  `awaiting_owner`.
- Not built: delay event links (they need M04-5a).

## The deviation register (`deviation/`)

Departures from the specification. The register row (`deviations`, WSH) is read
by every party; its cost effect (`deviation_commercial`, CON) by the employer and
the contractor alone, and stated by the contractor while the row is `raised` or
under assessment. A first cost during the assessment takes the decision to the
owner: the database sets the flag, and the chain starts again with the owner's
step (`deviation.chain_restarted`).

- The consultant and the contractor raise any kind; the owner's side and the
  subcontractors only a mismatch with an approved sample
  (`domain/raisable.ts`).
- Only a party of the contract raises against it, in the service and in the database. A
  mismatch with an approved sample stays open to whoever sees it.
- The raiser changes or withdraws its finding. A consultant on the contract
  marks a duplicate.
- A consultant on the contract starts the assessment (`deviation-assessment.service.ts`):
  it states the gravity and the clause, the record is numbered `DEV-…`, and the
  chain `05.deviation` begins. The design manager of the lead consultant decides;
  the person who raised the finding does not.
- The database sets `owner_approval_required` (trigger `deviations_keep_history`):
  any cost, `critical`, an authority approval, value engineering, or the contract's
  policy. The consultant cannot read the policy, so its two flags without money are
  mirrored into `deviation_owner_rules`, which only the parties of the contract read.
- A deviation follows the same policy switch as a variation. Delegation cannot be set through
  the API today, so the consultant's acceptance alone is reachable only on a stored row.
- The owner's step needs a signature that cannot be made yet, so such a deviation
  stays at `awaiting_owner`.
- Conversion to a variation, closing, conditions of an acceptance and baseline
  links are not built. `closingBlock` is the closing rule, tested and not yet called.

## Where to look

| Question                            | File                                                                |
| ----------------------------------- | ------------------------------------------------------------------- |
| Who may do what, and in which state | `domain/lifecycle.ts`, `variation.decisions.ts`                     |
| When the owner must approve         | `domain/owner-rule.ts`                                              |
| Register commands                   | `variation.service.ts`                                              |
| The approval chain                  | `approval/`, `domain/approval.ts`                                   |
| Price and approval policy           | `variation-money.service.ts`, `variation-price.store.ts`            |
| Audit entries and events            | `variation.records.ts` (`variation.changed.v1`: id and status only) |

Each refusal has a problem code in `@pm/contracts` (`variations/problem-codes.ts`)
and every response carries a request id that the logs repeat.

## Not here yet

Prior approval and the emergency path, closing a deviation, the owner's queue (M13-5a) and the screens (M13-6b). Delegation and the
clarification pause wait for the engine work (P-ENG2).

## The owner's signature

The owner step asks for a signature. `variation.signing.ts` says what it stands
for: the record and the quoted price. The price goes with `signing_salt` into
the private part of the evidence; other companies read the hash only.
