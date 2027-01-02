# Authority approvals (slices AA-1, M12-2a, M12-3a, L61-VISIT and L61-FINE)

Derives a project's authority requirements (approvals, NOCs, permits, certificates) from the rule pack
and stores them in `authority_requirements` (class WSH). The register over them keeps the project's facts,
the certificates, the gates and the waivers. Design:
`docs/design/authority-approvals-and-inspections.md` §2.3, §2.4 and §12. Rule packs: ADR-0006.

## What is here

| File                                  | Job                                                                                                   |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `authority-requirements.schema.ts`    | The table, its constraints and its WSH policy (migration `*_authority_requirements`).                 |
| `authority-requirement.repository.ts` | The only code that reads or writes the table. Never deletes.                                          |
| `authority-requirement.generator.ts`  | Loads the entries in force, plans (pure `@pm/rules`), numbers and writes in the caller's transaction. |
| `refresh-requirements.job.ts`         | Opens a transaction scoped to the project and calls the generator.                                    |
| `requirement-evidence.ts`             | Port: which requirements have evidence. Bound to `register/authority-evidence.probe.ts`.              |
| `authority-approvals.module.ts`       | Wiring. The demo pack loads outside production, nothing loads in production.                          |

The pure logic (key families, entry schema, pack validation, predicates, the plan) is in
`packages/rules/src/authority/`, so it is testable without a database.

| `domain/` | Pure rules: the computed state of a requirement and the result of a gate. |
| `stage-gate.ports.ts` | What other modules ask: `StageGate.assertOpen`, `HandoverGate`. Nothing calls them yet. |
| `register/authority.controller.ts` | The routes: profile, refresh, requirements, documents, gates, waiver. |
| `register/authority.access.ts` | Who may do what, in one place. |
| `register/authority-*.service.ts` | The commands: profile and refresh, obtainer, applicability, upload, accept, waiver. |
| `register/authority-register.read.ts` | The judged views: state, gate sum, what the caller may do. |
| `register/authority-waiver.*.ts` | The approval chain `02.authority_waiver` and what the engine needs from this module. |

The refresh job runs when the profile is saved and on `POST .../authority-requirements/refresh`.

## What a rerun does

| On the project                | On an existing rule-pack row                                                                                                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A predicate attribute changed | `applicability` is recomputed, unless a person answered it (`applicability_by`).                                                                                                                    |
| A participant joined or left  | `obtained_by_org_id` is recomputed from the row's party type: one organisation is assigned, none or several leave it unassigned for the host. A person's assignment (`obtained_by_reason`) is kept. |
| The entry left the pack       | Withdrawn, or flagged with `rule_withdrawn_on` when it has evidence or a waiver.                                                                                                                    |
| The entry returned            | The flag is cleared and a withdrawal reopened. A waiver stays.                                                                                                                                      |
| The rule cites another source | `source_*` and `obtained_by_allowed` follow the rule on every row, so a source that is no longer verified does not show as verified.                                                                |
| No rules in force at all      | Nothing is withdrawn or flagged.                                                                                                                                                                    |

Applicability is judged by the status and predicates **stored on the row** (`applies_when`), which
were copied with its pack pin. A newer pack never moves an existing row; moving a project to a newer
pack is an explicit, audited step that a later slice adds.

A waived row is never recomputed. A run that changed something writes
`authority_requirement.generated` audit events: one per changed row (`authority_requirement`, before
and after) and one for the run (`project`).

## Rules of the register

- A document in force counts until a newer one is scanned clean and, where asked, accepted
  (`domain/governing-document.ts`). An infected file reads `fileState: refused` and counts as not filed.
- A filing that repeats a reference of the same item needs `correctionReason`; another item never
  takes it. A main contractor replaces only what its own company is to obtain.
- The register knows no trade or place narrowing (`authority_requirement` in `@pm/policy`).

- **Facts that drop a required item off a gate** need a `reason` on the profile save
  (`AUTHORITY_REASON_REQUIRED` names the items). It stays on the item, in the audit log, and the
  developer's approvers are told. The refresh route asks no reason: it applies facts already saved.
- **A pending waiver lapses** when a file is filed, the obtainer changes or the answer changes. So does
  one whose item a rerun drops, withdraws or gives to another company, in the rerun's transaction.
- **Acceptance** needs a scanned file, and an accepter who neither filed the certificate nor attached
  its file. Two people of one company may do it.
- **An expired certificate** does not replace one that is still valid.
- **An item with nobody named** to obtain it heads the list. Filing on it names nobody.
- **Fee receipts are not attached here.** An attachment on a requirement is readable by every party
  that sees the register, and receipts carry amounts. They wait for a private attachment kind.

## Inspection visits

- The main contractor requests a visit and becomes its **visit host**. Only the host schedules,
  records the result, adds files (until the result is in) and requests the next attempt.
- Comments of the authority become actions. The company an action is for, or the host, marks it
  done. A resident engineer or the project director confirms it or sends it back, never anyone who
  once marked it done, also after it was sent back (`done_user_ids`; `04.authority_action` on the
  engine and `inspections/inspection.access.ts`).
- The next attempt follows the latest visit that was **judged** (`reinspectionSource`): an attempt
  that was cancelled or not held does not end the chain.
- A pass counts only once its report is clean. A report the scan refused allows another visit.
- Where the item needs acceptance, a pass waits until a second person accepts the report (the same
  `accept` route and button as for a document). Whoever recorded the result or uploaded the report
  cannot.
- Recording a result ends a pending request to waive the item.
- The list is paged, newest first (`limit`, `cursor`); its filters apply before the page is cut.
- No due date on the engine's steps yet: the action's `dueOn` says what is late.

### A period instead of a time (L-061)

- A booking takes an exact time or a period of two dates. Booking a visit tells the client side, the
  consultant and the hosting main contractor, except for a visit recorded after it happened.
- The job `authority-approvals.visit-notices` runs hourly in the worker. For a period without an
  exact time it says once that the period opened and once that it is about to end, so many days
  before (`visit_notice_days` on the project facts, default 3). A period shorter than that says both
  on its opening day. A period already over says nothing.
- A held visit with no result reads `reportOverdue: true`, and `?reportOverdue=true` lists them.
  A result cannot be recorded without the authority's report, so the two always agree.

## Run and test

```bash
pnpm --filter @pm/rules test
pnpm --filter @pm/api test:unit
pnpm --filter @pm/api test:integration   # needs Docker (Testcontainers)
```

## When it breaks

- **No rows after a refresh:** the result has `rulesInForce: 0`. No pack covers the jurisdiction on that
  day. Check the project's jurisdiction and the pack's `effective_from`. Production loads no pack yet.
- **Warning `No authority rules in force: existing requirements were kept`:** the project already has
  rows but the run found no rules (`withdrawalSkipped: true`). Usually a wrong jurisdiction.
- **An answer or an obtainer does not follow a change:** the row is waived, or a person set it
  (`applicability_by`, `obtained_by_reason`). That is intended.
- **`RULE_PACK_UNVERIFIED`:** a production registry met a pack with an unverified source. The demo pack
  is always unverified. That is the guard working.
- **`AUTHORITY_REQUIREMENT_RULE_INVALID <key>`:** a loaded entry does not match the requirement shape.
  Validate the pack with `validateAuthorityPack` and fix the entry it names.
- **`PROJECT_CODE_MISSING` from numbering:** the project has no code. The whole run rolled back.
- **A duplicate key error on `authority_requirements_key_uq`:** two runs raced without the lock. The
  generator takes `pg_advisory_xact_lock` per project, so this should not happen. Check the caller.
- **Log line `Authority requirements refreshed`:** carries the counts and the ids only. The audit event
  stores only a hash of them, so this line is where the ids can be read.

- **`403` or `404` on a register route:** a seat without `noc:view` gets `404`. Saving the profile and
  refreshing need a host-company seat that holds `noc:approve` or `noc:accept`.
- **`409` on the first save of the profile:** someone else saved it at the same moment. Read it again.
- **`AUTHORITY_PROFILE_MISSING` on refresh:** save the profile first.
- **A gate stays `blocked` after an upload:** the file is still `quarantined` (state `in_progress`), the
  certificate has expired, or the item needs acceptance.
- **`REFERENCE_INVALID` on a waiver request:** nobody of the developer other than the requester holds
  `noc:approve` on the project.

- **No notice of a period:** look for the job's line in the worker log. Without the timer login it
  says so at start-up and does not run. A visit with an exact time has none by design.
- **`A visit notice was not sent` in the log:** the line has the visit id and the error. The next run
  tries it again.

## Not here yet

Fines, revision requests, approved-sets checks, the
tenant's own requirements, marking not applicable with `noc:close`, due notifications, the stage-gate
status table and its event, the real Dubai and Sharjah packs, and the other triggers (rule pack
published, participants joining or leaving).

## Fees paid to the authority

| File                           | Job                                                                  |
| ------------------------------ | -------------------------------------------------------------------- |
| `charges/charges.schema.ts`    | `authority_charges` (PRV): the paying company alone reads its rows.  |
| `charges/charge.service.ts`    | List the caller's own fees of a visit; type or correct one, by kind. |
| `charges/charge.controller.ts` | `GET …/charges` and `PUT …/charges/{kind}`, with `noc:view_fee`.     |

- One fee per company, visit and kind (inspection, re-inspection, late request). Typing it again
  corrects it. A receipt number is used once by a company.
- Writing also needs `noc:edit`. Every other company gets an empty list, never a hint.

## Fines and other penalties (L-061)

| File                                 | Job                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `penalties/penalties.schema.ts`      | `authority_penalties` (WSH, no amount) and `authority_penalty_amounts` (GRT).        |
| `domain/penalty-parties.ts`          | Who an amount is granted to, and who reads the notice. One rule for both.            |
| `penalties/penalty.service.ts`       | Record from the notice, change where it stands, type or correct the amount.          |
| `penalties/penalty.read.ts`          | The fact for every member; the amount for whoever the database shows the row.        |
| `penalties/penalty.attachments.ts`   | The scanned notice (`authority_penalty_notice`, filed on the visit).                 |
| `penalties/penalty.notifications.ts` | Tells the project's readers of visits and the penalised company. No name, no amount. |

- The amount goes to the client (`developer`), the visit's hosting main contractor and the penalised
  company, each only with a login. A consultant, the PMC and the cost consultant never get it, and a
  consultant cannot read it even when named as the penalised company.
- A notice states the amount, so the same parties alone download it or see its name in a file list.
  One notice never names two companies.
- The amount is in no event, audit entry, notification or error.
- A company that becomes active later is granted the amounts on record, if it is one of those named
  above (`penalties/amount-readers.consumer.ts`, on `participant.activated`). Only the company that
  typed an amount can pass it on: while that company is not active, nothing happens until its own
  activation.
- The same consumer hears `authority_inspection.taken_over`: a main contractor that takes the visit
  over is then granted the amount and the notice, as host. Until the grant arrives an amount on
  record is not theirs to type over (`may.recordAmount` is false, the write is refused).
- The company that typed an amount is its originator, so it cannot be removed from the project
  before that record is handed over (the platform's rule for granted records).
- Every write of an amount moves the penalty's version. The `PUT` takes it in `If-Match`, and the
  amount carries it as `rowVersion`.

## Casting windows (`casting/`)

A passed inspection of a type the `authority.clock.casting_window` rule lists opens a window on the
element (place and work node); a newer pass supersedes the open one. The dates are in
`domain/casting-window.ts`. A late pour is flagged and never refused.

- **No window appeared:** the project has no authority profile, no loaded pack has the rule for its
  jurisdiction (production loads no pack), or the inspection type is not in the rule.
- **Who records the pour:** the company that hosts the visit now, with `authority_inspection:edit`.
- Audit: `casting_window.opened`, `casting_window.cast_recorded`.

