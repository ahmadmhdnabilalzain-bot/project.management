# Non-conformance reports

Design: `docs/design/04-quality.md` §2.6 and §3.3. Its own Nest module (`NcrModule`), part of the
`quality` product module.

## States

`draft` → `issued` → `acknowledged` → `rca_proposed` → `accepted` → `rectified` → `re_inspection`
→ `closed` → `effectiveness_checked`. An issued report can be withdrawn (`void`). A proposed action
that is sent back returns the report to `acknowledged`.

| Act | Company | Permission |
| --- | --- | --- |
| Write a draft | contractor or consultant | `ncr:create` |
| Rewrite a draft | the one that wrote it | `ncr:edit` |
| Issue, withdraw | the consultant | `ncr:issue` |
| Acknowledge, answer, report rectified, name the re-inspection | the answering company | `ncr:respond` |
| Accept or send back the action | the consultant (approval engine, `04.ncr_capa`) | `ncr:accept_capa` |
| Close | the consultant; not the raiser, not whoever proposed the action | `ncr:close` |
| Record effectiveness | the consultant | `ncr:verify` |

The answering company is the responsible one, or the main contractor for a company without a
sign-in (L-061).

## Where to look

| Question | File |
| --- | --- |
| Why can somebody not see a report? | `ncr.access.ts` (one record) and `ncr.repository.ts` (`withinReach`, lists) |
| Why is an act refused with 403, 409 or "wrong state"? | `ncr.changes.ts`: company and permission, then version, then state |
| Why does a close fail? | `ncr-close.service.ts`: proposer, re-inspection, cost decision |
| Who is asked to accept an action? | `ncr.workflow.ts` |

Every act writes an audit entry (`record_type = 'ncr'`). Issue and close emit `ncr.issued.v1` and
`ncr.closed.v1`.

A report whose cost decision is open (`cost_state = 'pending_decision'`) cannot be closed, by this
module or by a direct write, until the cost record of M07-7a exists.
