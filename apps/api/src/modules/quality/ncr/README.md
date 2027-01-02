# Non-conformance reports

Design: `docs/design/04-quality.md` §2.6 and §3.3. Its own Nest module (`NcrModule`), part of the
`quality` product module.

## States

`draft` → `issued` → `acknowledged` → `rca_proposed` → `accepted` → `rectified` → `re_inspection`
→ `closed` → `effectiveness_checked`. An issued report can be withdrawn (`void`). A proposed action
that is sent back returns the report to `acknowledged`.

| Act                                                           | Company                                                         | Permission        |
| ------------------------------------------------------------- | --------------------------------------------------------------- | ----------------- |
| Write a draft                                                 | contractor or consultant                                        | `ncr:create`      |
| Rewrite a draft                                               | the one that wrote it                                           | `ncr:edit`        |
| Issue, withdraw                                               | the consultant                                                  | `ncr:issue`       |
| Acknowledge, answer, report rectified, name the re-inspection | the answering company                                           | `ncr:respond`     |
| Accept or send back the action                                | the consultant (approval engine, `04.ncr_capa`)                 | `ncr:accept_capa` |
| Close                                                         | the consultant; not the raiser, not whoever proposed the action | `ncr:close`       |
| Record effectiveness                                          | the consultant                                                  | `ncr:verify`      |

The answering company is the responsible one, or the main contractor for a company without a
sign-in (L-061).

## Where to look

| Question                                              | File                                                                        |
| ----------------------------------------------------- | --------------------------------------------------------------------------- |
| Why can somebody not see a report?                    | `ncr.access.ts` (one record) and `ncr.repository.ts` (`withinReach`, lists) |
| Why is an act refused with 403, 409 or "wrong state"? | `ncr.changes.ts`: company and permission, then version, then state          |
| Why does a close fail?                                | `ncr-close.service.ts`: proposer, re-inspection, cost decision              |
| Who is asked to accept an action?                     | `ncr.workflow.ts`                                                           |

Every act writes an audit entry (`record_type = 'ncr'`). Issue and close emit `ncr.issued.v1` and
`ncr.closed.v1`.

A report whose cost decision is open cannot be closed.

## Cost (M07-7a)

The report says only whether there is a cost (`cost_state`, `has_cost`). The amount lives in
`ncr_costs`, a contract table: the database shows it to the employer and the contractor of that
contract and lets only the employer write it. `ncr-cost.service.ts` is the only code that touches it.

| Act                                                        | Who                                                                   | Permission        |
| ---------------------------------------------------------- | --------------------------------------------------------------------- | ----------------- |
| Record the estimate or "no charge"                         | the employer of the responsible company's contract; not the raiser    | `ncr:decide_cost` |
| Record the decision for a subcontractor without a contract | the developer (nominated) or the answering main contractor (domestic) | `ncr:decide_cost` |
| Read the amount                                            | the two companies of the contract                                     | `ncr:view_cost`   |

- A read that is refused is a `404`, whatever the reason.
- The amount goes to no event, no audit value and no stored answer. The writes are `PUT` under
  `If-Match` and take no idempotency key.
- `ncr_cost_deciders` keeps everyone who ever decided; none of them may close the report.
- A decision taken without a contract lapses once a subcontract is on file: the close asks again.
- `developer_representative` and `qa_qc_engineer` may decide but not read, as the role matrix says.
