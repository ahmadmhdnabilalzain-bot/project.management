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

A bidder holds no seat on the project. Its routes are marked `@BidderRoute`, and take the
company from the session, never from the request.

- `GET /v1/me/tender-invitations` reads `bidder_invitations()`.
- `GET .../tenders/{tenderId}/bidding` runs `withBidderScope`: the transaction switches to the role
  `pm_bidder`, whose grants in the migration are the whole list of what a bidder can reach. It sees
  its own invitation, never another company's.
- `POST .../invitation/acknowledge` and `/decline` call `answer_bidder_invitation()` in that scope,
  then leave the bidder's role (`leaveBidderRole`). Only the company's `organisation_admin` may
  answer (a colleague gets `403` and nothing changes), and the audit event is written. A write route names its
  permission in `@BidderRoute`; without one the guard opens reads only.

## Closing at the deadline

`closing/closing.job.ts` runs every minute: as `pm_timer` it lists the issued tenders that are due,
then calls `close_due_tender()` in each one's project. The function does nothing before the
deadline by the database clock, so calling it early or twice is harmless. It moves the tender to
`closed`, lapses the invitations nobody answered (not for a subcontract tender) and the job audits
`tender.closed`. A tender that stays `issued` after its deadline: look for `tendering.closing` in
the worker's log; it needs `WORKFLOW_TIMERS=on`. No bid is accepted late whatever the job does.

## The sealed bid

`PUT .../bid/draft`, `POST .../bid/submit`, `POST .../bid/withdraw` and `GET .../bid` are the
company's `organisation_admin` alone. A bid has a technical and a commercial envelope. Each is
encrypted in `bid-seal.ts` (a fresh data key, wrapped under `tender:{tenderId}` at the key port)
before the database sees it. The application role has **no grant** on `bids` or `bid_envelopes`, so
no host request can read a bid, count bids or learn who bid; the opening will grant what it needs.

The only writers are `seal_bid()` and `withdraw_bid()`, owned by `pm_seal`. Each takes the tender's
row lock and only then reads `clock_timestamp()`, so a request that waited past the deadline is late.

- Every save adds a version. The newest `submitted` version is the bid; a later draft leaves it
  standing. Submitting the version that already stands returns the same receipt.
- The receipt is SHA-256 over the stored ciphertext hashes (commercial, then technical).
- The bidder's reference (`BID-<tender>-3F9A1C02`) is random and survives a withdrawal. The order of
  receipt is `bids.serial_no`, kept for the opening record; `pm_bidder` is not granted it, because it
  would say how many companies submitted before.
- Money is whole fils as text. A line has a unit rate or a reason why not.

Sealing needs a key provider (`CRYPTO_KEY_PROVIDER`); without one a bid is refused `503` and nothing
is stored.

To give a bidder something new, grant the columns and add a `bidder_scope` policy in
`bidder-policies.ts`. `tendering-bidder-database.integration.test.ts` fails on any table the role
reaches that it does not list.

## Troubleshooting

| Symptom                                                 | Cause                                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `422` on issue naming `criteriaWeights`                 | The weights of the announced criteria do not add up to 100.                         |
| `422` on issue naming `removedInvitations`              | An invited company was removed from the installation; take its invitation back.     |
| `413` on the bill                                       | Over `BOQ_BODY_LIMIT_BYTES`; only that route takes more than 1 MiB, edge included.  |
| `401` on the bill although the body is wrong            | That route checks the session before it reads the body.                             |
| `409 STALE_VERSION` on issue after an invitation        | Inviting or removing a company moves the version; read the tender again.            |
| `404` for a tender that exists                          | The caller's participant has no `tender_party` row, or is no longer active.         |
| `403` on create                                         | No `tender_package:create`, or the company's party type does not run this kind.     |
| `422 REFERENCE_INVALID` on `employerParticipantId`      | The company named is not an active developer of the project.                        |
| `422 REFERENCE_INVALID`                                 | `parentContractId` is not a `main` contract on which the caller is the contractor.  |
| `404` for a company that expects its tender             | Draft or subcontract tender, closed invitation, or another company is chosen.       |
| `503` on saving a bid                                   | No key provider is configured. The log says `CryptoError`.                          |
| `409 STALE_VERSION` on a bid                            | Another save came first. Read the bid again.                                        |
| `permission denied` in a bidder's read                  | A column or table `pm_bidder` is not granted; name columns, never `select *`.       |
| `422 STAGE_GATE_CLOSED`                                 | The stage keeps this kind closed (table above).                                     |
| `role "pm_tender_party" does not exist` while migrating | Create the role first (`infra/neon/01-app-roles.sql`, or the local `01-roles.sql`). |

The `Authorization decision` log line carries the permission and the reason of a refusal.
