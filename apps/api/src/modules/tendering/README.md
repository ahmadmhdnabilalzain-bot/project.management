# Tendering

Design: [`docs/design/tender.md`](../../../../../docs/design/tender.md). Built so far: slice S-1,
the header of a main contractor's own subcontract tender.

## Who sees a tender

Only the participants in `tender_party`. The database decides it (`tender_membership`), so no query
in this module filters by party. A tender the caller is not on answers `404`, as an unknown id does.

The database also refuses a tender that is not run by an active main contractor under its own main
contract, and writes `tender_party` itself: the application cannot.

## Troubleshooting

| Symptom                                                 | Cause                                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `404` for a tender that exists                          | The caller's participant has no `tender_party` row, or is no longer active.         |
| `403` on create                                         | No `tender_package:create`, or the company is not an active main contractor.        |
| `422 REFERENCE_INVALID`                                 | `parentContractId` is not a `main` contract on which the caller is the contractor.  |
| `422 STAGE_GATE_CLOSED`                                 | The project is in `appointment` or `handover`.                                      |
| `role "pm_tender_party" does not exist` while migrating | Create the role first (`infra/neon/01-app-roles.sql`, or the local `01-roles.sql`). |

The `Authorization decision` log line carries the permission and the reason of a refusal.
