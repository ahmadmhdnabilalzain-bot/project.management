# Tendering

Design: [`docs/design/tender.md`](../../../../../docs/design/tender.md). Built so far: slice T-1,
the draft header of the three kinds of tender; the package, invitations and issue of an owner
tender; and what an invited company reads (`bidding/`). Not built: clarifications, addenda, the
download of a package's files, and bids.

| Kind            | Drafted and run by | Employer                 | Writes in the stages           |
| --------------- | ------------------ | ------------------------ | ------------------------------ |
| `subcontract`   | Main contractor    | The same main contractor | The stage gate of the resource |
| `main_contract` | Lead consultant    | The developer it names   | `design` and `tender` only     |
| `mep_contract`  | Lead consultant    | The developer it names   | The stage gate of the resource |

A PMC cannot run a tender yet: the design allows it, and it needs a developer-side runner role.
Project stage tiles come later.

## Who sees a tender

Only the participants in `tender_party`. The database decides it (`tender_membership`), so no query
in this module filters by party. A tender the caller is not on answers `404`, as an unknown id does.

The database also refuses a tender whose creator is not the party that runs its kind, a
subcontract tender outside the creator's own main contract, and an owner tender whose employer is
not an active developer. It writes `tender_party` itself: the application cannot.

## An invited company

A bidder holds no seat on the project. Its two routes are marked `@BidderRoute`, and take the
company from the session, never from the request.

- `GET /v1/me/tender-invitations` reads `bidder_invitations()`.
- `GET .../tenders/{tenderId}/bidding` runs `withBidderScope`: the transaction switches to the role
  `pm_bidder`, whose grants in the migration are the whole list of what a bidder can reach. It sees
  its own invitation, never another company's.
- `POST .../invitation/acknowledge` and `/decline` call `answer_bidder_invitation()` in that scope,
  then leave the bidder's role (`leaveBidderRole`). Only the company's `organisation_admin` may
  answer (a colleague gets `403` and nothing changes), and the audit event is written. A write route names its
  permission in `@BidderRoute`; without one the guard opens reads only.

To give a bidder something new, grant the columns and add a `bidder_scope` policy in
`bidder-policies.ts`. `tendering-bidder-database.integration.test.ts` fails on any table the role
reaches that it does not list.

## Troubleshooting

| Symptom                                                 | Cause                                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `404` for a tender that exists                          | The caller's participant has no `tender_party` row, or is no longer active.         |
| `403` on create                                         | No `tender_package:create`, or the company's party type does not run this kind.     |
| `422 REFERENCE_INVALID` on `employerParticipantId`      | The company named is not an active developer of the project.                        |
| `422 REFERENCE_INVALID`                                 | `parentContractId` is not a `main` contract on which the caller is the contractor.  |
| `404` for a company that expects its tender             | Draft or subcontract tender, closed invitation, or another company is chosen.       |
| `permission denied` in a bidder's read                  | A column or table `pm_bidder` is not granted; name columns, never `select *`.       |
| `422 STAGE_GATE_CLOSED`                                 | The stage keeps this kind closed (table above).                                     |
| `role "pm_tender_party" does not exist` while migrating | Create the role first (`infra/neon/01-app-roles.sql`, or the local `01-roles.sql`). |

The `Authorization decision` log line carries the permission and the reason of a refusal.
