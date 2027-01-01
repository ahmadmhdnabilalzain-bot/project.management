# Tendering

Design: [`docs/design/tender.md`](../../../../../docs/design/tender.md). Built so far: slice T-1,
the draft header of the three kinds of tender.

| Kind            | Drafted and run by | Employer                 | Writes in the stages           |
| --------------- | ------------------ | ------------------------ | ------------------------------ |
| `subcontract`   | Main contractor    | The same main contractor | The stage gate of the resource |
| `main_contract` | Lead consultant    | The developer it names   | `design` and `tender` only     |
| `mep_contract`  | Lead consultant    | The developer it names   | The stage gate of the resource |

A PMC cannot run a tender yet: the design allows it, and it needs a developer-side runner role.
Project stage tiles and the bidder's database role come with invitations and issue.

## Who sees a tender

Only the participants in `tender_party`. The database decides it (`tender_membership`), so no query
in this module filters by party. A tender the caller is not on answers `404`, as an unknown id does.

The database also refuses a tender whose creator is not the party that runs its kind, a
subcontract tender outside the creator's own main contract, and an owner tender whose employer is
not an active developer. It writes `tender_party` itself: the application cannot.

## Troubleshooting

| Symptom                                                 | Cause                                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `404` for a tender that exists                          | The caller's participant has no `tender_party` row, or is no longer active.         |
| `403` on create                                         | No `tender_package:create`, or the company's party type does not run this kind.     |
| `422 REFERENCE_INVALID` on `employerParticipantId`      | The company named is not an active developer of the project.                        |
| `422 REFERENCE_INVALID`                                 | `parentContractId` is not a `main` contract on which the caller is the contractor.  |
| `422 STAGE_GATE_CLOSED`                                 | The stage keeps this kind closed (table above).                                     |
| `role "pm_tender_party" does not exist` while migrating | Create the role first (`infra/neon/01-app-roles.sql`, or the local `01-roles.sql`). |

The `Authorization decision` log line carries the permission and the reason of a refusal.
