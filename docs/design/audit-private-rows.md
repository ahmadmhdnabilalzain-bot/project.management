# Audit rows of private records

Status: built for bids. Ruling of the leader on the review of M14-3a: who has bid is secret until
the opening, in the audit trail too.

## Problem

`audit_event` was readable, row by row, by the application role for its whole tenant. A row such
as `bid.submitted` names the person who acted, and so the company that bid.

## Design

- Two nullable columns, set by the writer: `private_org_id`, the only company that may read the
  row, and `release_key`, what will later make it readable to all who read the audit.
- A **restrictive** select policy for `pm_app`: the row has no owner, or the owner is the party of
  the transaction (`app.party_org_id`), or `release_key` is in `audit_release`.
- `audit_release` (tenant, release key, time) is append only. The application role reads it and
  cannot write it.
- Append only and one hash chain per tenant, as before. The two columns are part of the hashed
  body **when set**, so rows written earlier verify unchanged, and changing an owner afterwards
  breaks the chain.
- The writer and the signature check need the chain's head and links across hidden rows. They ask
  `audit_chain_head()` and `audit_chain_hash(seq)`, definer functions that return a position and a
  digest of the caller's own tenant and nothing else.
- The daily verification reads as `pm_auditor`, which the restrictive policy does not name, so it
  walks every row.

## Use

| Record | Owner | Release key |
| --- | --- | --- |
| A bid: `bid.submitted`, `bid.withdrawn` | The bidder's company | The tender |
| Subcontract variations, the private record of an injured person, a draft bill (next) | The holding company | The record, or none |

No release key means private for good.

## At the opening

The opening function writes **one** `audit_release` row with the tender's id, in the transaction
that opens the bids. From then on the rows of every bid of that tender read like any other row.
Nothing in `audit_event` changes. The opening slice adds the grant and the insert.

## What this does not stop

- SQL run as `pm_app` can set `app.party_org_id` to another company, as it can act as a bidder
  (`tender.md`, residual risk). No application path does.
- Such SQL also sees gaps in `seq`: how many private rows were written, not by whom or on what.
- The database owner and a backup read everything, as before.
