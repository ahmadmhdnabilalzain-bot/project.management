# Variations

The register of changes to a main contract and what each one costs (design
[variations and deviations](../../../../../docs/design/variations-and-deviations.md),
slice M13-1a).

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

`draft` → `notified` (early warning served) → `proposal_submitted`, or
`withdrawn`. Text and price are frozen once submitted. The database refuses the
same moves the service refuses (trigger `variations_keep_history`).

## Where to look

| Question                            | File                                                                |
| ----------------------------------- | ------------------------------------------------------------------- |
| Who may do what, and in which state | `domain/lifecycle.ts`, `variation.decisions.ts`                     |
| When the owner must approve         | `domain/owner-rule.ts`                                              |
| Register commands                   | `variation.service.ts`                                              |
| Price and approval policy           | `variation-money.service.ts`, `variation-price.store.ts`            |
| Audit entries and events            | `variation.records.ts` (`variation.changed.v1`: id and status only) |

Each refusal has a problem code in `@pm/contracts` (`variations/problem-codes.ts`)
and every response carries a request id that the logs repeat.

## Not here yet

The approval chain, prior approval and the emergency path (M13-2a), deviations
(M13-3a), extensions of time (M13-4a), the owner's queue (M13-5a) and the screens
(M13-6b). Delegation and the clarification pause wait for the engine work (P-ENG2).
