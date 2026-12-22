# 0014. Build the approval and workflow engine in-house on PostgreSQL

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session. Drafted by a worker session.

## Context

Spec 01 §5.1 defines a generic approval engine (U-03) and §5.2 the My Work inbox (U-04). Every other module registers record types on it: submittals, RFIs, permits, NCRs, IPCs, variations, purchase orders, payroll runs, tax invoices and more (`docs/product/INTEGRATION_MAP.md` §2 lists about 50 template keys across specs 02 to 07). The engine decides who must act, in what order, by when, and what happens when they are late. It also carries the approval evidence that disputes and audits rely on (threat model asset A2).

Implementation starts now that ADR-0013 (the transactional outbox) is on `main`. This ADR fixes how the engine is built so that Phase 3 can start without re-opening the question.

### Requirements

Sources: spec 01 §5.1, §5.2, §6.6 and rules R-5 to R-9, R-35, R-36; `INTEGRATION_MAP.md` gaps **G-12** (every module must register its record types on the engine and publish work items), **G-13** (one event vocabulary; `step.overdue` is an alias of `workflow.sla_breached`) and **G-43** (calendars have a `kind` and are referenced by `calendar_ref`), and events **E-01** (`workflow.closed`), **E-02** (`workflow.sla_breached`) and **E-03** (`work_item.upserted`, `work_item.closed`); spec 06 R-30 (payroll maker-checker, merged in PR #16) and R-20 (tiered PO approvers); spec 07 R-26 (creator cannot approve, signature required); threat model T-05, T-28, T-43 and decision D-04 (`docs/security/threat-model.md`).

| ID | Requirement | Source |
| --- | --- | --- |
| Q-1 | Versioned templates with serial steps, parallel groups (join `all`, `any`, `n_of_m`), assignee rules, outcomes, SLA and escalation. A running instance is pinned to a template version | 01 §5.1 |
| Q-2 | Cycles: resubmission opens cycle n+1, earlier decisions and comments are never edited (R-8). `Rejected` and `Returned` are not terminal; only withdrawal ends them | 01 §5.1, R-8 |
| Q-3 | Only the assignee, a delegate or a holder of `approval_step:reassign` can act, and only while the step is open (R-6). Delegation cannot exceed the delegator's permissions (R-7) and follows at most 3 hops (R-36) | 01 R-6, R-7, R-36 |
| Q-4 | Maker-checker enforced server-side: the approver is never the maker (spec 07 R-26, spec 06 R-30, R-20). Payroll: approver is not the preparer, SIF submitter is not the approver, optional three-person mode | 06 R-30, 07 R-26 |
| Q-5 | SLA clocks run on business time from the template's `calendar_ref`, pause and resume, remind, escalate and flag overdue. Escalation never approves | 01 §5.1, §6.6, R-9 |
| Q-6 | Recall only while no step has recorded a decision (R-35), safe against a concurrent approval | 01 R-35, T-05 |
| Q-7 | Two assignees acting at once is safe and deterministic (R-5, `STALE_VERSION`) | 01 R-5, T-05 |
| Q-8 | My Work: a per-user queue of open steps and other assigned work, refreshed within 5 seconds, filter "delegated to me", ball-in-court read model | 01 §5.2, G-12, E-03 |
| Q-9 | Modules register record types and never write engine tables; the engine never reads module tables | G-12, INTEGRATION_MAP §1 |
| Q-10 | Every transition writes the hash-chained audit event in the same transaction as the business write, and a failed audit write fails the action | threat model T-28(2), spec 01 R-11, R-12 |
| Q-11 | Events leave through the transactional outbox, at-least-once, with idempotent consumers (ADR-0013) | E-01 to E-03, ADR-0013 |
| Q-12 | The policy service decides who may act. A path id that is missing or hidden gets `404 NOT_FOUND`, a body id that is missing or hidden gets `422 REFERENCE_INVALID`, and a caller who sees the step but may not act gets `403 FORBIDDEN` (leader rulings R4 and R5, codes in `packages/contracts/src/problem.ts`) | spec 01 R-1, threat model D-04 |
| Q-13 | Approve and reject commands are idempotent (`Idempotency-Key`) | threat model T-05(4), Std §9 |
| Q-14 | Step-up authentication for high-value approvals is attested by the platform's own realm, never by a tenant IdP claim | threat model T-43 |
| Q-15 | Tenants can clone and edit templates (`workflow_template:create`, `:edit`, `:publish`) | spec 01 §3.3, §5.1 |
| Q-16 | RLS and party scope: a subcontractor sees only its own steps and work items | ADR-0005, D-05, spec 01 R-3 |
| Q-18 | Money stays in contract scope (L-039, ADR-0005 Amendment 4, class `CON`): amounts, thresholds and free text that can hold a price never sit on a project-visible row, an event, a work item or a notification, and a consultant or client who is not party to the contract never sees the commercial step or its plan, and sees only the site consequence (such as a delay) through the WSH record | L-039, ADR-0005 Amendment 4 |
| Q-17 | The needs of the document-control module (`docs/design/02-document-control.md` §4.7, requests ER-1 to ER-9, PR #69): outcome-based conditions, same-cycle clarification, outcome-scoped permissions, more hooks, group results, a project-scope template port, a project-scoped endpoint, and revisions after a closed instance | document-control design |

### Operating constraint (owner ruling L-031)

The leader relayed owner ruling L-031: each signed client gets its own UAE hosting on its chosen provider, so every additional stateful service is installed, secured, backed up and upgraded once per client. (The ledger entry for L-031 was not on `main` when this ADR was written; the leader's task message is the source until it lands.) PostgreSQL, Valkey and the API are already installed per client by ADR-0004. A workflow engine that brings its own cluster multiplies the per-client burden.

## Decision

**Build the engine in-house, inside the `platform` code module, on PostgreSQL.** Template definitions are versioned data, instances and steps are rows, SLA timers are rows driven by a periodic tick, and the core transition logic is a pure function with the database as an imperative shell. No new stateful service is introduced. XState is not used as a runtime; Temporal and Camunda are not used.

One refinement of the option as briefed: SLA timers are **rows in PostgreSQL claimed by a BullMQ repeatable tick**, not one BullMQ delayed job per timer. Valkey is not the source of truth for a legal-evidence clock, and BullMQ itself says delayed timing is not exact (see Sources). A Valkey loss therefore delays timers but never loses them.

### D1. Structure and module boundaries

```mermaid
flowchart LR
  M[Domain module<br/>e.g. documents, quality] -- start / resubmit / recall<br/>in its own transaction --> E[WorkflowEngine port<br/>platform module]
  U[User] -- POST decision<br/>Idempotency-Key --> E
  E -- authorise --> P[policy service @pm/policy]
  E -- due dates --> C[calendar service]
  E -- same transaction --> A[audit.record]
  E -- same transaction --> O[(outbox, ADR-0013)]
  E -- same transaction --> W[(work_item projection)]
  E -- in-transaction hook --> H[Record state handler<br/>registered by module]
  O -.at least once.-> X[BullMQ consumers<br/>other modules, notifications]
  T[BullMQ repeatable tick] -- claim due timers<br/>FOR UPDATE SKIP LOCKED --> E
```

- The engine lives in `apps/api/src/modules/platform/workflow` and follows the layering in Std §2 (transport, application, domain, infrastructure). The domain layer is a **pure decision function**: `decide(definition, instanceState, command, factsPublic, plan, now) -> events | error`. It has no I/O, so it is property-testable at speed. The infrastructure layer loads state under a lock, calls `decide`, and persists the resulting events in one transaction.
- **Modules never write engine tables.** Engine tables are owned by the engine's database role grants and its repository; module code gets only the `WorkflowEngine` port. A static check (the same style as the RLS fitness test) fails the build if a module's repository references an engine table.
- **The engine never reads module tables.** A module passes `factsPublic` (a small JSON snapshot of the record fields conditions need: flags, codes, ordinals, ids, no amounts, no personal data, at most 4 KiB, a product default) and, when the record has money, a `commercial` block (D9) when it starts or resubmits. This is how PO tier re-evaluation works (spec 06 R-20): an amended PO is a resubmission with the revised total in the `commercial` block.

**Registration.** At boot each module calls `registerRecordType` once per record type, supplying: `recordType`, the system `templateKey` (`<spec>.<record_type>` as in INTEGRATION_MAP §2), a Zod `factsSchema`, an optional Zod `decisionSchema` for module-specific decision data (for example review code A to D mapping to outcomes, INTEGRATION_MAP §2 preamble), the system template seed, a `RecordStateHandler` (hooks below), and its work-item presentation (title, location, link). Registration happens before the HTTP server listens. Registering the same key twice, or a template that references a permission missing from the spec 01 §3.3 catalogue, fails startup. This is G-12 made enforceable: a record type that is not registered cannot start a workflow and cannot appear in My Work.

**Module-facing API** (TypeScript port; every call takes the caller's transaction `tx`):

| Call | Caller | Effect |
| --- | --- | --- |
| `start(tx, {recordRef, templateKey, factsPublic, commercial?, submitter, projectId, extraConstraints?, previousInstanceId?})` | Module, on record submit | Creates the instance and cycle 1, resolves assignees, opens the first stage, starts clocks. `commercial` carries `{contractId, facts, thresholds}` and is described in D9. `previousInstanceId` links a new instance to an earlier closed one, and must name a **closed** instance of the same tenant, project and `recordRef`, else `422 PREVIOUS_INSTANCE_NOT_CLOSED` (a missing or foreign id is `422 REFERENCE_INVALID`) (ER-9) |
| `resubmit(tx, {instanceId, factsPublic, commercial?, submitter})` | Module, on author resubmit | Opens cycle n+1 on the then-current published template version, new clocks (D3) |
| `recall(tx, {instanceId, actor})` and `withdraw(...)` | Module, on author action | Recall only while no decision is recorded (Q-6); withdraw closes the instance with outcome `withdrawn` |
| `systemWithdraw(tx, {instanceId, reasonCode})` | The owning module, when its source is gone | Closes the instance as `withdrawn` with `closedBy = system` and the `reasonCode`, cancels open steps (`onStepCancelled`), and is audited as a system decision (`workflow.withdrawn_by_system`). **No human outcome is faked.** `reasonCode` comes from a closed list, and the first code is `source_cleared` (a blocker's source cleared, ER-B1 of #79); a code outside the list is `422 REFERENCE_INVALID`. Only the module that registered the record type may call it, and it never applies to a closed instance |
| `reply(tx, {instanceId, stepId, actor, replyRef})` (a missing or hidden `replyRef` is `422 REFERENCE_INVALID`) | Module, when the submitter answers a clarification | Resumes the same cycle and step with the stored remaining business time (ER-2, D3) |
| `publishProjectTemplate(tx, {templateKey, projectId, definition, actor})` | Module, from its own settings screen | Runs the same publish validation as D3 and requires `workflow_template:publish` through the policy service. Modules never write engine tables (ER-5) |
| `pauseClock` and `resumeClock` | Driven by template, not by modules | Pause is declared per outcome in the template (spec 01 clock pause) |

**Decisions, delegation and reassignment** are engine-owned HTTP endpoints, because the permission to act is defined by the step, not by the module. Step endpoints are **project routes**: the project and party context comes from the path, as on every other project route, and the step must belong to that project.

| Endpoint | Permission |
| --- | --- |
| `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` (body `outcome`, `comment`, `formData`, `signatureEventId`; headers `Idempotency-Key` and `If-Match` with the step's `rowVersion`) | The permission declared for the chosen outcome (D2), plus the assignee or delegate check |
| `POST /v1/projects/{projectId}/workflow/steps/{stepId}/reassign` | `approval_step:reassign` |
| `POST /v1/projects/{projectId}/workflow/delegations`, `DELETE /v1/projects/{projectId}/workflow/delegations/{id}` (a delegation limited to one project) | `approval_step:delegate` |
| `GET /v1/me/work-items`, `POST /v1/me/delegations`, `DELETE /v1/me/delegations/{id}` (user-level, across projects) | `my_work:read`, `approval_step:delegate`. Each item and each delegation is authorised per project, never in bulk |

JSON field names are camelCase and match `@pm/contracts`; database columns are snake_case (leader ruling R1). The step's version is the column `row_version`, sent by the client in `If-Match` and returned as `rowVersion` and an `ETag`. Request bodies carry no version fields (R2); a missing `If-Match` is `428 PRECONDITION_REQUIRED`. A step that is not in the path project, or not visible to the caller, returns `404 NOT_FOUND` (D6).

**In-transaction state hooks.** The engine calls the module's registered `RecordStateHandler` **synchronously inside the same transaction** at these points (ER-6): `onStepOpened`, `onStepDecided`, `onStepCancelled` (recall, withdraw or a skipped step, so grants can be revoked), `onReturned`, `onClosed` and `onUnassignable`. Hooks receive read-only context: the instance, the step, the cycle's decisions so far and, for a parallel group, every member's decision and the group's computed result (ER-7). The module sets its own record state and grants there. If a handler throws, the whole decision rolls back, so a record and its workflow can never disagree. A handler must be idempotent, must not call the engine's write API, and must stay short and bounded (no outbound calls, no file work), because it runs while the instance row is locked (D8). Registration also supplies `lockRecord(tx, recordRef)`, which locks the module's own record row and is the first lock of every engine transition (D8). Other modules react through outbox events (D7), not through the handler.

### D2. Definition model

A **template version** is immutable once published. Fields: `template_key`, `version`, `scope` (system, tenant or project), `calendar_ref`, `definition` (JSON validated by a Zod schema when published), `published_by`, `published_at`.

The `definition` has an ordered list of **stages**. A stage is either one **step** or a **parallel group** of steps with a join rule: `all`, `any`, or `n_of_m` with `n`. A step declares:

| Field | Meaning |
| --- | --- |
| `key`, `label` (en, ar) | Stable key used by constraints, SLA and events |
| `assignee_rule` | `user` (a named user), `role_in_participant` (for example "consultant resident engineer"), or `rule` (a role plus an ABAC filter such as "inspector for `discipline = facts.discipline`"). Resolved when the step opens and stored in `workflow_step_assignee` |
| `permission` | The default `resource:action` the actor must hold, for example `submittal:review`. Every permission named in a step, including outcome-scoped ones, must exist in the catalogue at publish time (spec 01 R-34). A permission is never taken from `facts` at run time, because it could not be validated at publish (threat model T-05) |
| `outcomes` | The allowed subset of `approved`, `approved_with_comments`, `revise_and_resubmit`, `rejected`, `for_information` (spec 01 §5.1), plus `request_clarification` (D3) and `deemed_accepted` (system only, D5). Each outcome may carry its **own permission**; the default is the step's `permission` (ER-4) |
| `when` | Optional condition over `facts` **and over the earlier steps of the same cycle** (`steps.<key>.outcome`, `steps.<key>.decided`, read-only from the engine's own decision rows, ER-1). It is evaluated when the stage becomes next, except conditions over commercial facts, which are evaluated once per cycle at start or resubmit (D9). A step whose condition is false is skipped and the skip is recorded. Conditions are a closed declarative set (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `and`, `or`, `not`) with the path grammar and caps below. There is no scripting, so a template cannot run code |
| `constraints` | Maker-checker rules (below) |
| `distinct_actors` | Default `true`: in a quorum, one user cannot count twice, even holding several roles |
| `group_outcome` | For a parallel group with join `all`: an `outcome_rank` list, for example `rejected`, `revise_and_resubmit`, `approved_with_comments`, `approved`. The engine computes the group's result as the worst-ranked decision, deterministically (ER-7) |
| `max_clarifications` | How many times per cycle the assignee may use `request_clarification` (D3). Default 1 |
| `sla` | `due` (business time), `reminders` (offsets before due), `escalation` (ordered targets and the interval between them), `pause_on` (outcomes that return the ball to the submitter and pause the clock) |
| `signature_required`, `step_up` | Require a `signature_event` (U-14) and a fresh platform-realm authentication (D6) |
| `allow_deemed` | Allows a system `deemed_accepted` outcome on timeout (D5). Rejected at publish time if `signature_required` is true or the template is marked financial |

**Condition path grammar and caps.** A condition reads values only through these paths, parsed by one grammar at publish time and again at run time:

```text
path      = root "." segment *( "." segment )
root      = "facts" / "commercial" / "threshold" / "steps"
segment   = 1*40( ALPHA / DIGIT )          ; camelCase, starts with a letter
steps.*   = "steps." stepKey "." ( "outcome" / "decided" )
```

- `facts.*` reads `factsPublic`. `commercial.*` and `threshold.*` read the commercial block (D9). `steps.<key>.outcome` and `.decided` read the engine's own decision rows of the current cycle.
- A path has at most **4 segments** and at most **80 characters**. A condition tree has at most **6 levels** of `and`, `or` and `not` and at most **50 nodes**. An `in` list has at most **20** literals. Fact values are booleans, integers, or short codes (at most 64 characters, `^[A-Za-z0-9_.-]+$`). `factsPublic` is at most 4 KiB. All of these are product defaults, not legal values.
- Publish validation rejects any path outside the grammar, any step key that does not exist, and any condition that mixes `commercial` or `threshold` paths with `steps` paths.

**Maker-checker.** A step's `constraints` list is evaluated **server-side inside the decision transaction**, never in the client:

- `actor_not: ["instance.submitter", "step:prepare.actor"]` means the acting user, **and the user being acted for if a delegate acts**, must differ from each named actor. Delegation cannot launder a maker into a checker.
- `different_org_from` and `min_distinct_actors` cover second-approver rules for high-value flows (threat model T-05(3)), with thresholds supplied by specs 05 to 07 through `when` conditions on `facts`.
- A module can pass `extraConstraints` at `start`. They can only **tighten** the template. This is how spec 06 R-30 works: the payroll template always has `approve` with `actor_not: [instance.submitter]` and `submit_sif` with `actor_not: [step:approve.actor]`. When the tenant option `payroll.sod.three_person` is true, the module passes an extra constraint that the submitter also differs from the preparer. A violation returns `422 SEGREGATION_OF_DUTIES` with the rule key and writes `workflow.constraint_violation` to the audit log.
- If the resolved assignee set is empty after constraints (for example a one-user tenant, spec 06 R-30), the step becomes `unassignable`. It stays open, the ball in court goes to the tenant admin of the step's organisation with a notification, `workflow.unassignable` is audited, and nothing is auto-approved.

**Delegation and out-of-office.** A `workflow_delegation` row holds delegator, delegate, date range and scope (all, a template key, or a project). Out-of-office auto-delegation uses the same row (spec 01 §5.1). Eligibility is evaluated **at act time** by the policy service, not only when the delegation is created: the delegate must hold the step's permission and ABAC scope (R-7). Creating a delegation whose delegator lacks a permission being delegated, or whose delegate cannot hold it, returns `422 DELEGATION_EXCEEDS_AUTHORITY`. A delegate in another organisation than the delegator returns `422 DELEGATION_NOT_ELIGIBLE`, because a step's assignees come from one organisation. A missing or hidden `delegateUserId` or reassign target in the body is `422 REFERENCE_INVALID`. If the delegate has an active delegation, the step follows it for at most 3 hops; a loop or a longer chain goes to the escalation target and is reported to the delegator (R-36). The audit entry records `actor` and `acting_for`.

**Assignee candidates.** A role-based step may resolve to many users. Each candidate gets a work item. The first valid decision wins and the other candidates' work items close in the same transaction. The resolved set is capped (product default 200, not a legal value); a larger set is a template error shown at publish time.

### D3. Instance lifecycle and versioning

An **instance** has `status`: `open`, `awaiting_resubmission` (after `revise_and_resubmit` or `rejected`, per spec 01), or `closed` with outcome `approved`, `approved_with_comments`, `noted`, `deemed_accepted` or `withdrawn`. **Closed is terminal and immutable.** A revision after a closed instance (for example after code A or B) is a **new instance** started with `previousInstanceId`, linked to the earlier one; the engine never reopens a closed instance (ER-9).

**Closing rule.** When the final step records `for_information`, the instance closes as `noted` (ER-1, spec 01). When the final step ends with the system outcome `deemed_accepted` (D5), the instance closes as `deemed_accepted`, so RFIs that auto-close and minutes deemed accepted have a close outcome that is never mistaken for `approved`. The `workflow.closed` event also carries `decisive_outcome`: the last non-informational decision of the cycle, or none. A module that needs to know that a chain ended with an acknowledgement after an approved-with-comments decision reads it from there and from its hooks, not from the closing outcome alone.

**Clarification within a cycle (ER-2).** The outcome `request_clarification` is accepted as an engine outcome (leader ruling, 2026-12-07). It is **non-terminal**, carries **no review code**, is not a decision: the step stays open, the ball in court moves to the submitter, and the template's `pause_on` pauses the clock with the remaining business time stored (D4). The submitter's module calls `reply`, which resumes the **same step in the same cycle**, recomputes `due_at` from the resume moment with the stored remainder, and records both actions as append-only rows. No new cycle opens and no clock restarts. A clarification does not count as a decision for recall (spec 01 R-35). Use beyond `max_clarifications` returns `422 CLARIFICATION_LIMIT_REACHED`.

**`pause_on` and `awaiting_resubmission`.** `pause_on` may list only outcomes that **keep the step open** (`request_clarification` and any template-defined holding outcome). It may not list `revise_and_resubmit` or `rejected`: those end the cycle, close every open step of the cycle and move the instance to `awaiting_resubmission`, so there is no step clock left to pause. During `awaiting_resubmission` no engine clock runs; a module that needs a reminder for the submitter sets its own work item due date. A resubmission opens cycle n+1 with fresh clocks. Publish validation rejects a `pause_on` that names a cycle-ending outcome. A **cycle** groups the steps of one submission. Steps move `pending`, `open`, `decided`, `skipped`, `cancelled`, `unassignable`. Every mutable row carries `row_version` (spec 01 R-5, glossary C-14), the counter used by `If-Match` (D8).

- Decisions are **append-only** rows in `workflow_decision`, **metadata only**: actor, `acting_for`, outcome, `has_text`, `signature_event_id`, auth level and IdP, server time. **No free text and no idempotency column** (D8 uses the platform store). The `comment` and `formData` of a decision live on `workflow_decision_text` for a non-commercial instance and on `workflow_decision_text_commercial` (class CON) for a commercial one (D9), so a comment that holds a price never sits on a GRT row. Application grants allow `INSERT` and `SELECT` only. A resubmission never edits an earlier cycle (R-8).
- **Versioning rule (a refinement of spec 01, see Required spec changes).** An instance is pinned to one template version **per cycle**. A cycle runs to completion on the version it started on, even if a newer version is published mid-cycle. Resubmission opens a new cycle on the **then-current published version**, because a record returned for days should follow today's rules, and cycle n's decisions stay immutable. Spec 01 says "a running instance is pinned to the template version it started on"; read literally this would leave a long-returned record on an obsolete template for good. Moving an open cycle to another version is **not** supported in R1. If it is ever needed, it will be an audited admin operation that preserves step keys and recorded decisions, defined in a later ADR.
- Resolution order for `start`: the most specific **published** version for the project, then the tenant, then the system seed.
- Publishing validates the definition schema, every permission against the catalogue, every constraint key against the step keys, reachability (no step that can never open), and `allow_deemed` restrictions. A published version is never updated; a fix is a new version.

### D4. SLA clock, calendars and holidays

- Due dates come **only** from the calendar service (spec 01 §6.6): `addBusinessTime(start, duration)` and `businessTimeBetween(a, b)`. The engine stores `due_at` and, on pause, `remaining_business_ms`, and on resume recomputes `due_at` from the resume moment with the stored remainder, following the three steps in spec 01 §6.6. The engine contains **no weekend, working-hours or holiday logic of its own**.
- **UAE weekend.** The calendar service defaults come from the emirate profile in the rules module (ADR-0006), keys `calendar.weekend_days`, `calendar.public_holidays` and `calendar.working_hours.default` (spec 01 §6.9). The official federal position, which the federal default profile follows: federal government working week Monday to Thursday 07:30 to 15:30 and Friday 07:30 to 12:00, weekend Saturday and Sunday, effective 1 January 2022; Sharjah government works Monday to Thursday with a Friday to Sunday weekend (u.ae, working hours in the public sector; recorded in spec 01 §7 rows 1 and 2). That page covers the government sector only. Private-sector and site weeks are company choices, so the template's `calendar_ref` (a project, site or consultant-office calendar) decides, never the assignee (spec 01 §6.6). The platform does not claim a legal weekend for private employers.
- **Public holidays** come from a holiday rule pack per ADR-0006: fixed Gregorian and Hijri rules plus the announced Gregorian dates entered as data when the authority announces them, so a moon-sighting change is a data update and not a release (spec 01 §6.6).
- **Timers.** Each clock creates `workflow_timer` rows (`kind`: `reminder`, `breach`, `escalation_n`; `fire_at`, `step_id`, `claimed_at`, `fired_at`). A BullMQ repeatable job ticks every 60 seconds (product default). The tick runs under a **dedicated database role `pm_timer`**, following the `pm_relay` pattern of ADR-0013 D1 (option B): `pm_timer` is `NOSUPERUSER NOBYPASSRLS`, has a policy on `workflow_timer` only that exposes unfired timers that are due, and may read only the columns `id`, `tenant_id`, `step_id` and `fire_at`. It has no other privilege on any table and cannot write. It reads a batch of due candidates and nothing more. **Each candidate is then processed inside `withTenant(tenantId)` as the ordinary `pm_app` role**, in its own transaction: the transaction re-selects the timer `FOR UPDATE SKIP LOCKED` (so two tickers never fire one timer twice), takes the lock order of D8, applies the state change, writes the audit entry and the outbox event, and marks the timer fired, all together. The tick takes the record lock and the instance lock with `NOWAIT` (or a named short `lock_timeout`) and leaves the timer for the next tick if a decision or resubmit holds them. A privilege test asserts the exact grants of `pm_timer`. The engine adds **no global table**.

### D5. Escalation and deemed outcomes

- At `due - reminder offset` the assignee is reminded (a notification, not an audit event). At `due` the step is marked overdue, `workflow.sla_breached` (E-02, alias `step.overdue`) is emitted, and the first escalation target (for example consultant lead, then developer project director) is notified. Further targets are notified at the configured interval. **Escalation never approves and never changes the assignee.** An escalation target who needs to act must hold `approval_step:reassign` and reassign the step explicitly (spec 01 §5.1).
- **Deemed outcomes.** Several registered record types need a time-based result without a person: RFI auto-close after 5 working days (`02.rfi`), minutes of meeting deemed accepted at the end of the comment window (`03.mom_approval`), back-charge deemed agreed (`05.backcharge`). Spec 01 says escalation never auto-approves, which stays true: the engine records the distinct outcome **`deemed_accepted`**, actor `system`, with the rule that produced it. It is never `approved`, it is only allowed on a step with `allow_deemed`, it is rejected at publish time for steps needing a signature and for financial templates, and `workflow.deemed` is audited as a system decision. The owning module decides what a deemed outcome means for its record. Leader ruling (2026-12-07): `deemed_accepted` is **terminal for the step** and is **executed only by the timer tick** (the process that holds `pm_timer`, D4). The write itself runs as `pm_app` inside `withTenant`, because `pm_timer` never writes. There is no HTTP route and no module call that can record it. It is allowed only where the workflow definition **or the contract** provides deemed approval: the template declares `deemedBasis` as `template` (the definition itself provides it) or `contract` (the module must then pass `deemedProvision`, a clause reference with no amount, at `start` and `resubmit`, and without it the step gets no deemed timer).

### D6. Policy checks, hidden records and step-up

On every decision the engine calls the policy service `@pm/policy` (named by the leader; the package is not yet in the repository, so this ADR specifies the call and Phase 3 supplies the implementation) with the actor, the step's permission, and the resource attributes (project, organisation, discipline, location, workflow state). The service also evaluates delegation eligibility and returns an effective-assignee decision.

- **Hidden records return `404 NOT_FOUND`** (threat model D-04). A step that is not in the path project, or not visible to the caller (including a step of an organisation the caller has no grant on), returns `404 NOT_FOUND`. If the caller can see the record but may not act, the response is `403 FORBIDDEN`. There is no `POLICY_DENIED` or step-specific not-found code. The same rule applies to the work-item endpoints. Both outcomes write `workflow.denied` with the decision inputs, never the record's data (threat model T-28(6)). Because the denied request rolls back its own transaction, **`workflow.denied` is audited in its own separate transaction** after the response is decided. It is **rate-limited** per actor and step (default 10 entries per minute, a product default); further denials in the window are counted in a metric and the next entry carries the suppressed count, so a hostile caller cannot flood the audit chain. If that audit write fails, the caller still gets the `403` or `404`, and the failure is logged at `error` level and counted, never swallowed.
- **Step-up.** A step with `step_up` requires an access token issued by the platform's own realm with a fresh `auth_time` inside the step's window; otherwise **`401 STEP_UP_REQUIRED`** with a `WWW-Authenticate: Bearer error="insufficient_user_authentication"` challenge carrying `acr_values` or `max_age`, as defined by RFC 9470 (OAuth 2.0 step-up authentication challenge). The client re-authenticates against the platform realm and retries with a new `Idempotency-Key` only if the first attempt returned no `2xx`. `acr`, `amr` and `auth_time` from a tenant-controlled IdP are ignored (threat model T-43). The audit entry records the IdP and the level used.
- Each decision requires `Idempotency-Key`, so a decision cannot be replayed by a retry or a captured request (D8).

### D7. Events, the work-item projection and audit

**Events** are written through the ADR-0013 producer helper `emitEvent(tx, spec)` in the same transaction as the state change (a Postgres outbox, a relay to BullMQ consumers, at-least-once delivery, idempotent consumers; this ADR does not redesign that mechanism). The aggregate is `workflow_instance` with its `aggregate_version`, which ADR-0013 increments on the aggregate row in the same transaction. That row is the same instance row D8 already locks, so ordering and mutual exclusion coincide. Event types are versioned, for example `workflow.closed.v1`. For `work_item.upserted.v1` and `.closed.v1` **the aggregate is the work item**, not the instance, so N candidate assignees are N aggregates, each with its own `aggregate_version`, and the ADR-0013 uniqueness rule `(aggregate_type, aggregate_id, aggregate_version, event_type)` holds. Workflow events use the instance as the aggregate. Event names follow the canonical catalogue (G-13): `workflow.closed` (E-01), `workflow.sla_breached` (E-02), and `work_item.upserted` and `work_item.closed` (E-03), plus `workflow.step_opened`, `workflow.step_decided` and `workflow.returned`. Event contracts live in `packages/contracts/src/events/workflow/<name>.v1.ts` and follow ADR-0013 D6: thin events, **S0 and S1 fields only**, every field annotated, no free text. Payloads hold ids, outcome codes, dates and counts. **No amounts, no comments, no form data and no ids of CON rows ever appear in an event**; at most a `hasCost` flag (leader ruling R7). A module supplies display text for My Work through its registered presenter, which may use S0 fields only. **Reminders and escalation notices are not sent by the engine.** The engine emits the events (`workflow.sla_breached`, `workflow.step_opened` and the rest) and the ADR-0015 planner turns them into notifications, so there is no direct send. Consumers dedupe on `eventId`. Webhook aliases (`step.overdue`) are a mapping table, not separate events.

**Rule on `rejected`.** INTEGRATION_MAP E-01 lists `rejected` among the outcomes of `workflow.closed`, but spec 01 makes `Rejected` non-terminal (the author may resubmit). This ADR emits `workflow.returned` with `outcome = rejected` or `revise_and_resubmit` and leaves the instance `awaiting_resubmission`. `workflow.closed.v1` carries an `outcome` enum of exactly `approved`, `approved_with_comments`, `noted`, `deemed_accepted` and `withdrawn`, plus `closedBy` (`user` or `system`) and, for a system withdraw, `reasonCode`. It fires for `rejected` only when the author withdraws.

**The work-item projection** is owned by the engine and has two sibling tables (D9, leader ruling R9): `work_item` (class PRV) for items that do not derive from a CON record, and `work_item_con` (class CON, `contract_id NOT NULL`) for items derived from a CON record. The writer picks the table from the `contractId` the source supplies. Readers, including the ADR-0015 inbox, read only through the `work_item_all` view, a `security_invoker` `UNION ALL` of the two, so each underlying policy applies to the reader. A title or any column on either table never carries an amount:

| Source | How rows are written |
| --- | --- |
| Engine steps (submittals, RFI responses, NCR actions, IPCs, permits, payroll and the rest of INTEGRATION_MAP §2) | The engine upserts and closes rows **in the same transaction** as the step change, so they are exact and immediate, not eventually consistent. A delegation adds a row for the delegate with `via = delegation` (the "delegated to me" filter) |
| Other modules (NCR actions, meeting actions, blockers, mentions, expiries) | The module publishes through the **`WorkItemSource` port** (leader ruling, 2026-12-07). The port has a write side, `publish(tx, item)` and `close(tx, ref)`, which the engine-owned writer applies in the **module's own transaction**, upserting on `(source, source_id)` with a monotonic `source_version` so a late or repeated call cannot move a row backwards, and emitting the thin E-03 event. It has a rebuild side, `listOpenAssignments(tx, {afterId, limit})`, which ADR-0015 uses to rebuild and compare. Modules never write the work-item tables |

Columns follow E-03: `assignee`, `organisation`, `project`, `record_ref`, `record_type`, `title`, `due_at`, `overdue`, `ball_in_court_since`, `location`, `status`, `via`. Default sort is overdue first then due soonest (spec 01 §5.2). Counts are an indexed query over this table, which meets the 5-second freshness target for engine-sourced items by construction and for module-sourced items by the outbox delay. The **ball-in-court view** is read from `workflow_step` alone (status, due, assignee organisation), **not** from a join to the work-item tables, so it cannot widen what a reader sees. Visibility is filtered by the policy service and RLS, so a record the user can no longer see disappears from My Work and returns `404` if opened.

**Audit.** The engine calls the platform `audit.record(tx, event)` inside the transaction. The audit service owns the per-tenant chain, linear under concurrency (threat model T-28(4)). Names keep spec 01 §5.1: `workflow.submitted`, `workflow.step_approved`, `workflow.returned`, `workflow.resubmitted`, `workflow.noted`, `workflow.recalled`, `workflow.sla_breached`, `workflow.reassigned`, `workflow.closed`. This ADR adds `workflow.step_rejected`, `workflow.deemed`, `workflow.delegated`, `workflow.delegation_revoked`, `workflow.unassignable`, `workflow.constraint_violation`, `workflow.denied`, `workflow.template_published`, `workflow.timer_recovered`, `workflow.replanned` and `workflow.withdrawn_by_system`. Every event carries `request_id`, tenant, project, instance, step, cycle, template key and version, actor, `acting_for`, outcome, signature id and the authentication level. A failed audit write aborts the transaction (Std §4).

### D8. Idempotency, concurrency and lock order

- **Idempotent commands use the platform store**, not an engine table (leader ruling R6, `docs/api/conventions.md`, PR #71). `Idempotency-Key` is required on decisions, reassignments, delegations and `reply` (`400 IDEMPOTENCY_KEY_REQUIRED` otherwise, `400 IDEMPOTENCY_KEY_INVALID` for a malformed value). The scope is `(tenant_id, user_id, key)`, where `user_id` is the tenant-scoped user from the session, never the global identity. The fingerprint is the method, the route template and a hash of the body; the same key with another fingerprint returns `422 IDEMPOTENCY_KEY_REUSED`. **Only `2xx` responses are stored and replayed.** Every `4xx` is evaluated again on a retry. A concurrent duplicate waits on the unique index under a bounded `lock_timeout` and, if that expires, gets `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`. The engine has **no `idempotency_key` column or index of its own**.
- **Order of checks on a command** (aligned with `docs/api/conventions.md` §6.5): authenticate (`401`); object visibility (`404 NOT_FOUND`); permission (`403 FORBIDDEN`) through `@pm/policy`; **step-up, when the step requires it (`401 STEP_UP_REQUIRED`), after authorise and before the replay lookup, so a replay also needs a valid step-up**; body shape (`400`); idempotency claim or replay of a stored `2xx`; `If-Match` against the step's `row_version` (`428` if missing, `409 STALE_VERSION` on mismatch); body references (`422 REFERENCE_INVALID`); then rules and state, where `409 STEP_NOT_OPEN` and the `422` rule codes live. Because `STALE_VERSION` is checked first, a client that lost a race to another decision sees `STALE_VERSION`, and `STEP_NOT_OPEN` appears only when the client's `If-Match` is current but the step is not open (for example a recall cancelled it, or the instance awaits resubmission).
- **One lock order everywhere** (decision endpoint, module calls, the timer tick): **(1) the module record row, (2) the `workflow_instance` row, (3) its steps and timers, (4) work items, (5) the outbox row (`emitEvent`), (6) the audit chain last.** The decision endpoint takes lock (1) through the module-provided `lockRecord(tx, recordRef)` hook before it locks the instance, so a decision and a module resubmit that both start from the record cannot take the two rows in opposite orders. A module calls the engine at most once per instance per transaction. The ADR-0013 producer helper increments the aggregate counter on the instance row, which is already locked at step (2), so it adds no new lock. The audit chain is last because it is one hot per-tenant lock (threat model T-28(4)) and should be held for the shortest time.
- **The timer tick** takes locks (1) and (2) with `NOWAIT` (or a named short `lock_timeout`), and when it cannot get them it leaves the timer for the next tick. It never waits behind a decision.
- **Serialisation per instance.** After lock (1), every transition runs `SELECT ... FROM workflow_instance WHERE id = $1 FOR UPDATE`. All writes to one instance therefore serialise, including decisions in a parallel group, so join evaluation (`n_of_m`) and recall are race-free. PostgreSQL documents that `FOR UPDATE` row locks block other writers and lockers of the same row (see Sources). One instance has at most a few dozen steps, so contention is low.
- **Recall versus approve** (spec 01 R-35, threat model T-05): both take the same locks in the same order. Recall is allowed only if no decision exists, **evaluated under the lock**, so exactly one of the two wins. A recall that loses returns `422 RECALL_NOT_ALLOWED`.
- **Error codes.** Concurrency conflicts are `409`: `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS` (R3). **Every business-rule violation is `422` with one stable top-level code per rule**, with no generic wrapper (R3): `SEGREGATION_OF_DUTIES`, `OUTCOME_NOT_ALLOWED`, `SIGNATURE_REQUIRED`, `CLARIFICATION_LIMIT_REACHED`, `RECALL_NOT_ALLOWED`, `TEMPLATE_INVALID`, `PREVIOUS_INSTANCE_NOT_CLOSED`, `DELEGATION_EXCEEDS_AUTHORITY`, `DELEGATION_NOT_ELIGIBLE`, `IDEMPOTENCY_KEY_REUSED` and `REFERENCE_INVALID` (a missing or hidden body id: `signatureEventId`, the reassign target, `delegateUserId`, `replyRef`, `previousInstanceId`). `400` codes: `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_INVALID`. `401 STEP_UP_REQUIRED` carries the RFC 9470 challenge (D6). It is a challenge, not a business rule, so it is not a `422`. `428 PRECONDITION_REQUIRED` for a missing `If-Match`. Missing or hidden path ids are `404 NOT_FOUND` and authorisation failures `403 FORBIDDEN`, with no step-specific variants. Every code is added to `PROBLEM_CODES` in `packages/contracts` (Std §5), never inline.
- **Tenant isolation.** Every engine table carries `tenant_id` with `FORCE ROW LEVEL SECURITY` and one table class from D9, registered in the fitness registry.

### D9. Commercial facts, table classes and database roles

**Why this exists.** An instance can carry money: the PO total behind a tier, an IPC or variation value, a revised total (spec 06 R-20, spec 05). Under L-039 and ADR-0005 Amendment 4 (PR #62) money belongs to class `CON`, visible only to the parties of one contract. A single `facts` column readable by everyone who can see the step would leak it.

**Two fact sets.** `factsPublic` is stored on the instance and is the only fact set a `when` condition over `facts.*` may read. The `commercial` block, supplied by the module at `start` and `resubmit`, holds `contractId`, `facts` (the amounts) and `thresholds` (the module's own approval limits, read by the module from its own settings). Templates **declare which fact keys are commercial** (`definition.commercialFacts`), and publish validation rejects any template that:

- reads a declared commercial key through `facts.*`, or stores a number constant compared to a commercial key (limits come from `threshold.*`, so a template definition holds **no amount**);
- mixes `commercial` or `threshold` paths with `steps` paths in one condition.

**Where commercial conditions run.** A `when` over `commercial.*` and `threshold.*` is evaluated **once per cycle, at `start` or `resubmit`**, in the submitting party's own session. The submitter is a member of the contract, so the CON row is readable there. The engine stores only the result, a plan of which steps apply, as public data on the instance. No later actor's session needs the amounts, so **no SECURITY DEFINER function is needed**. The value never reaches a non-party. **The plan of an instance whose subject is a CON record, including an owner-approval step chosen by a commercial `when`, is visible only to contract parties** (leader ruling, 2026-12-07). The module grants such an instance, through the existing grant functions, only to organisations that are parties to `contractId`, so a non-party never learns that the step exists and no threshold band leaks. A non-party still learns of a site consequence, such as a subcontractor delay, through the WSH delay record and the `Blockers` port, never through the engine row.

**An instance with commercial facts** carries `contract_id` (on the CON satellite, below) and a `hasCommercial` flag on the instance row. A commercial instance is started only by a participant that is a party to `contractId` (the CON `WITH CHECK` enforces it).

**What never carries an amount** (R7): `work_item.title`, `workflow_step` and its due dates, decision rows, events, notifications and audit fields shown to non-parties. Free text that could hold a price (`comment`, `formData`) is stored on the CON side whenever the instance is commercial, so a cross-party decision comment cannot leak one. A non-party sees only that a comment exists.

**Table classes** (ADR-0005 Amendments 2 and 4). The nine tables of the first draft, plus the sibling and satellite tables the commercial split adds (`workflow_decision_text`, `workflow_decision_text_commercial`, `workflow_instance_commercial`, `work_item_con`) and the `work_item_all` view:

| Table | Class | Reason |
| --- | --- | --- |
| `workflow_template` | TEN | Tenant catalogue row (key, scope, record type). No amounts and no personal data, validated at publish. The engine reads it in any actor's party context |
| `workflow_template_version` | TEN | Immutable definition. By D2 and D9 it holds no amount and no personal data, so it is safe in tenant scope. Project-scope versions carry `project_id` and are filtered by the policy service. The DB does not separate projects inside the tenant for this table, which is an accepted limit |
| `workflow_instance` | GRT | Shared record with its own grants: visible to the organisations that hold a grant on the instance's record (`record_type`, `record_id`, `record_party_grant`). Holds `factsPublic` and `hasCommercial`, never an amount. Internal-only records (payroll, PO approval) are granted to the owner organisation only, so a consultant cannot read them in the database |
| `workflow_step` | GRT | Same grant as its instance. Carries status, dates and ball in court, so a party with a grant sees the step and the delay (L-039) without amounts |
| `workflow_step_assignee` | GRT | Resolved candidate user ids for a step, same grant. No personal data beyond ids |
| `workflow_decision` | GRT | Metadata only: outcome, actor, `acting_for`, times, `signatureEventId`, auth level. **No free text** |
| `workflow_decision_text` | GRT | `comment` and `formData` for a **non-commercial** instance |
| `workflow_decision_text_commercial` | CON | `comment` and `formData` for a **commercial** instance. Carries `contract_id`, `project_id`, `record_type` and `record_id`. **Two restrictive policies, AND-ed:** the CON `contract_isolation` policy (USING and WITH CHECK) **and the parent's grant policy** (`party_isolation`, a `record_party_grant` check on the instance's record). A contract party that holds no grant on the instance reads zero rows. A decision on a commercial instance stores `hasText` on the GRT row and the text here |
| `workflow_instance_commercial` | CON | Per cycle: `contract_id`, `facts_commercial`, `thresholds_used`, with `record_type` and `record_id`. Evidence of what total drove a tier. Insert-only. Same two restrictive policies as the text sibling: `contract_isolation` **and** the parent's grant policy |
| `workflow_delegation` | PRV | A person's delegation is party-internal. `owner_org_id` is the delegator's organisation, and a delegation is intra-organisation (D2). A delegation limited to one project carries `scope_project_id` as an ordinary column; the table has no project line in its predicate, as ADR-0005 allows for organisation-wide data |
| `workflow_timer` | WSH | Project-scoped, no amounts and no personal data. Carries one extra role-specific policy for `pm_timer` (D4), registered in the fitness registry as the same documented exception as `outbox_event` for `pm_relay` |
| `work_item` | PRV | Per-user projection of items **not** derived from a CON record. `owner_org_id` is the assignee's organisation (same pattern as ADR-0015's `notification` and `work_item_ack`). Titles are S0 and amount-free. Per-user access inside the organisation is repository-enforced |
| `work_item_con` | CON | Sibling of `work_item` for items derived from a CON record (an IPC, variation or payment step). `contract_id NOT NULL`. **Two restrictive policies, AND-ed:** `contract_isolation` **and the parent's `owner_org_id` policy** (`owner_org_id` equals the party organisation variable, as on `work_item`). A contract party that is not the assignee's organisation therefore reads zero rows. One class per table: there is **no nullable `contract_id` with a conditional policy**, because policies may not contain `OR` |
| `work_item_all` (view) | none, `security_invoker` | `UNION ALL` of `work_item` and `work_item_con`. It is the only read path. Because it is `security_invoker`, a reader sees only the rows the underlying policies allow |

**Siblings keep every policy of their parent** (leader ruling R9). A CON sibling is not a way around the parent's access rule: it carries the CON restrictive policy **and** the parent's own policy (`owner_org_id` for `work_item_con`, the record grant for the decision-text and commercial-facts siblings). The restrictive policies are AND-ed by PostgreSQL, and neither contains `OR`.

**SECURITY DEFINER.** The engine **introduces none**. Grants on instances are written by the existing grant functions of ADR-0005 Amendment 2, called from the module hooks (`onStepOpened`, `onStepCancelled`), never by the engine's own code. Contract membership is read through the existing `contract_party` table. If an implementation later needs a definer function, it needs the full checklist first: pinned `search_path`, `EXECUTE` revoked from `PUBLIC`, no tenant argument, a fitness-registry entry and mutation tests.

**Database roles.** `pm_app` runs every request and every claimed timer. `pm_timer` is read-only on `workflow_timer` as described in D4. No other role touches engine tables.

Spec 01 §4.2 already names `workflow_template`, `workflow_instance` and `workflow_step`. The other tables are additions.

### D10. Conditional escalation to the owner and re-planning (L-045)

**The engine already supports a conditional escalation step.** D2 defines `when` on every step, and D9 lets a `when` compare a commercial amount with a named threshold. A variation or specification-deviation chain that rises to the owner when an item is above the consultant's authority is therefore plain template data, with no engine change. A fragment (illustrative; keys are examples):

```json
{
  "commercialFacts": ["amountMinor"],
  "stages": [
    { "step": { "key": "consultantAssessment", "permission": "variation:assess", "assigneeRule": { "kind": "role_in_participant", "role": "consultantQs" } } },
    { "step": {
        "key": "ownerApproval",
        "permission": "variation:approve",
        "assigneeRule": { "kind": "role_in_participant", "role": "ownerRepresentative" },
        "when": { "or": [
          { "gt": [ "commercial.amountMinor", "threshold.consultantAuthorityMinor" ] },
          { "in": [ "facts.category", [ "scopeChange", "specDeviation" ] ] }
        ] }
    } }
  ]
}
```

- The rule on the record is either an **amount threshold** (`commercial.*` against `threshold.*`, D9) or a **category** (`facts.*`, a short code in `factsPublic`), or both. The owner step comes after the consultant's step in a serial chain, so the owner approves after the consultant (D2 stages).
- `threshold.consultantAuthorityMinor` is supplied by the module from its own settings at `start` and `resubmit`. The template holds no amount (D9).
- The owner is a party to the contract (the employer role in ADR-0005 Amendment 4), so the CON rows are readable to the owner and the amount never reaches a non-party.
- **Re-planning within a cycle.** If the amount that decides the escalation is set during the cycle (the consultant's assessed value, not the contractor's proposal), an `onStepDecided` hook may **return** an updated `commercial` block. The engine then re-evaluates the commercial conditions of the stages that are **not yet open**, in the same transaction, in the deciding actor's session (the CON `WITH CHECK` requires that the actor is a contract party). Stages that are open or decided are never changed. The result is audited as `workflow.replanned` with the old and new step lists and no amounts. A hook returns data and does not call the engine's write API, so the rule in D1 holds.

## Answers to the document-control engine requests (ER-1 to ER-9)

`docs/design/02-document-control.md` §4.7 (PR #69, latest head fetched 2026-12-07) lists nine requests. Each is accepted, accepted in a changed form, or deferred with a reason. The design's own wording is quoted in short.

| ER | Request | Answer | Where |
| --- | --- | --- | --- |
| ER-1 | `when` may read earlier step outcomes in the same cycle. A final `for_information` step closes the instance as `noted` | **Accepted.** `when` reads `facts` and `steps.<key>.outcome` and `.decided` of the current cycle, read-only from the engine's decision rows. A final `for_information` step closes the instance as `noted`, and `workflow.closed` also carries `decisive_outcome` so a chain that ended with an acknowledgement after a B code is not mistaken for an information-only close | D2, D3 |
| ER-2 | Resume within the same cycle after `sla.pause_on` | **Accepted.** New outcome `request_clarification` (not a decision) and a module call `reply`. The same step resumes in the same cycle with the stored remaining business time, no new cycle and no new clocks. Limited by `max_clarifications` (default 1, `422 CLARIFICATION_LIMIT_REACHED`). Not counted as a decision for recall | D1, D2, D3, D4 |
| ER-3 | One template key per record type for acknowledgements, or a permission from `facts.step_permission` | **Accepted in part.** One template key per acknowledgement kind (`02.acknowledgement`, `02.transmittal_acknowledgement`) is how template keys already work. A permission read from `facts` at run time is **rejected**, because it cannot be validated against the catalogue at publish time (threat model T-05) | D2 |
| ER-4 | Outcome-scoped permissions in a step | **Accepted.** `outcomes` may map each outcome to its own permission, defaulting to the step's `permission`. The decision endpoint asks the policy service for the permission of the chosen outcome, so the spec 02 split (`submittal:review`, `submittal:approve`, `submittal:reject`) is central policy, not a module check. All permissions are validated against the catalogue at publish | D2, D6 |
| ER-5 | A module-facing port to publish a project-scope template version | **Accepted.** `publishProjectTemplate(tx, {templateKey, projectId, definition, actor})`. The engine applies the same publish validation as any template and requires `workflow_template:publish` through the policy service. In-flight cycles are unaffected (D3) | D1, D3 |
| ER-6 | Call the handler on `step_opened` and `step_decided`, in the transaction | **Accepted, and extended.** Hooks are `onStepOpened`, `onStepDecided`, `onStepCancelled`, `onReturned`, `onClosed` and `onUnassignable`, all inside the transaction, read-only context, idempotent, bounded, and no engine write calls. `onStepCancelled` is added because recall, withdrawal and skipped steps must revoke grants | D1 |
| ER-7 | Expose a group's decisions to the handler so the module can compute the worst code | **Accepted in a changed form.** Hooks receive every group member's decision read-only. The group result itself is computed by the **engine** from the template's `group_outcome` ranking, because a handler that "reports back" to the engine would break the rule that handlers never call the engine's write API | D1, D2 |
| ER-8 | Project-scoped decision endpoint, `404 NOT_FOUND` for a step outside the project or not visible, and `403 FORBIDDEN` instead of `POLICY_DENIED` | **Accepted.** `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`, with reassign and project delegations under the same prefix. User-level endpoints stay under `/v1/me` and authorise each item per project | D1, D6 |
| ER-9 | A new instance for a revision after a closed instance, or reopening a closed instance | **Accepted: new linked instance.** `start` takes `previousInstanceId`. Reopening a closed instance is **rejected**: closed is terminal and immutable, which keeps approval evidence intact | D1, D3 |

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| **1. In-house state machine on PostgreSQL** (chosen): versioned definitions as data, rows for instances and steps, timer rows, pure decision core | No new stateful service per client (L-031). One transaction covers state, audit, outbox and work items. RLS and party scope apply directly. Fits the modular monolith (ADR-0004). Tenant-editable templates are data. Full control of delegation, maker-checker and deemed outcomes. No licence risk | We write and test the engine, including joins, clocks, delegation and versioning. A bug is ours | Chosen |
| **2a. Temporal** (self-hosted, MIT) | Durable execution, long timers, strong retry model, MIT licence | Own cluster of Frontend, History, Matching and Worker services and a persistence database per client. Workflow state lives outside our database, so audit, outbox and work items cannot share one transaction with it and need a saga or double write. No RLS inside its history. Workflows are code with determinism rules and patching, which is a poor fit for tenant-editable templates. Humans-in-the-loop tasks, assignees, delegation and My Work are still ours to build | Extra stateful service per client, no single transaction with audit, wrong model for editable templates |
| **2b. Camunda 8 / Zeebe** (BPMN) | BPMN modelling, mature human-task tooling | Zeebe broker plus a search store and the Operate and Tasklist components per client. Self-managed production use needs a commercial licence from 8.6 onward. Tenancy and RLS are not native. State outside Postgres, so no single transaction with audit. Java ecosystem against our TypeScript monolith | Licence cost and per-client operations burden, no single transaction |
| **3. XState for definitions, Postgres for persistence** | MIT, TypeScript, well-known statechart semantics, JSON-serialisable snapshots | XState models one machine's states, not tenant-editable data templates, assignees, quorum across people, delegation, SLA clocks, tenant isolation or audit. We would build all of that anyway and adapt it to XState. In-flight versioning has no first-class story in v5 (snapshot versioning arrives in the v6 beta, still a beta) | Saves little, adds an adapter and a beta dependency. The pure `decide` core gives the testability benefit without it |
| 4. Hybrid: Temporal only for timers | Reliable timers | A whole cluster for a table and a tick | Same per-client burden for one feature |

### Comparison on the required criteria

| Criterion | 1. In-house | 2a. Temporal | 2b. Camunda 8 | 3. XState + Postgres |
| --- | --- | --- | --- | --- |
| Operations burden per client (L-031) | None added. Uses Postgres and Valkey already installed | Four services (single process possible in a small deployment, with no high availability) plus a database | Broker, search store and tasklist components plus a licence key | None added |
| RLS and tenant isolation | Native, same tables and roles | Separate store without our RLS. Isolation by namespace and our own convention | Separate store. Isolation by our own convention | Native |
| Audit in the same transaction | Yes | No (two stores) | No (two stores) | Yes |
| Versioning of in-flight instances | Pinned per cycle, our rule (D3) | Patching or worker versioning, code-level | BPMN versions, instance migration tooling | Ours to build, no built-in story in v5 |
| Testability | Pure core with property tests, real-Postgres concurrency tests | Strong replay tests, heavier harness | Heavier harness | Good for the machine, ours for the rest |
| Licence | Ours | MIT | Commercial licence for production self-managed 8.6 onward | MIT |

## Consequences

- **Positive:** one transaction covers the decision, the record's state, the audit event, the outbox event and the work item, so no module can disagree with its workflow and nothing is lost between stores. No new service is installed per client. Maker-checker, delegation, clocks and deemed outcomes are data and tests, readable in one place. Modules register once and cannot bypass the engine.
- **Negative:** we own the engine's correctness. Joins, delegation chains, pause and resume arithmetic, versioning and timers are our code and our bugs, which is why D3 and the test plan are strict. SLA accuracy is about one minute. The per-tenant audit chain lock (threat model T-28(4)) serialises approvals within a tenant, which is a throughput ceiling to measure early. Per-cycle pinning deviates from the literal wording of spec 01.
- **Risks and mitigations:**

| Risk | Mitigation |
| --- | --- |
| A subtle join or clock bug approves or overdues wrongly | Property tests on `decide`, golden calendar vectors in the calendar service, mutation testing of the maker-checker rules |
| Lock contention on hot instances or the audit chain | One lock order, short transactions, a load test on a seeded multi-tenant dataset before pilot |
| Valkey outage | Timers live in Postgres. The tick recovers missed timers on restart |
| Template mistakes by tenants | Publish-time validation, immutable versions, `workflow.template_published` audit event |
| An amount leaks through a shared field | Money lives only in CON rows (D9), including work items derived from a CON record. Templates hold no amount (publish validation). Events, titles and shared decision text carry none. The commercial-scope test in the plan runs in CI |
| `@pm/policy` not yet implemented | Phase 3 builds it first. The engine is written against the port, with a policy double in unit tests |
| Event ordering across outbox consumers | Consumers dedupe on `event_id` and use `source_version` for the projection (ADR-0013) |

- **Follow-ups:**
  - Phase 3 builds the engine after ADR-0013, in this order: pure `decide` core, persistence and locking, registration and the in-transaction hook, decisions endpoint with idempotency, timers and the tick, `work_item` projection, then one real template end to end (RFI or submittal) before registering the rest.
  - The leader's spec-edit pass applies the Required spec changes below.
  - Add the error codes to `PROBLEM_CODES` in `packages/contracts` (Std §5): `STALE_VERSION`, `STEP_NOT_OPEN`, `SEGREGATION_OF_DUTIES`, `OUTCOME_NOT_ALLOWED`, `SIGNATURE_REQUIRED`, `STEP_UP_REQUIRED` (401), `CLARIFICATION_LIMIT_REACHED`, `RECALL_NOT_ALLOWED`, `TEMPLATE_INVALID`, `PREVIOUS_INSTANCE_NOT_CLOSED`, `DELEGATION_EXCEEDS_AUTHORITY`, `DELEGATION_NOT_ELIGIBLE`, `REFERENCE_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_INVALID`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_IN_PROGRESS`, `PRECONDITION_REQUIRED`. Hidden and forbidden cases reuse the existing `NOT_FOUND` and `FORBIDDEN`; `REFERENCE_INVALID`, the idempotency codes and `PRECONDITION_REQUIRED` are shared with the API conventions (PR #71).
  - Add the `pm_timer` role to `infra/docker/postgres/init/01-roles.sql` (development password only) and to the provisioning notes of ADR-0012 and ADR-0009, next to `pm_relay` (ADR-0013). The engine's migration creates its tables, classes, policies and grants together.
  - The cross-party delay surface for L-039 is the `Blockers` port (PR #79) and the ADR-0015 planner. The engine feeds them through events and registers no second path. Notifications are never sent by the engine. Record numbers come from `NumberingService.allocateNumber` in the modules, not from the engine. The engine is the single approval engine (leader ruling R8); modules do not keep local copies.
  - The `@pm/policy` design must expose an effective-assignee decision and constraint inputs (an ADR or spec note when it is written).
- **Revisit when:** a client needs long-running orchestration across external systems with human waits of months (then reconsider Temporal for that use only); approval throughput per tenant hits the audit-chain ceiling; tenants need to migrate in-flight cycles between versions; or XState reaches a stable release with first-class snapshot versioning and we want it for the definition editor.

## Test plan

**Pure core (`decide`), property-based with generated definitions and command sequences.**

| Property | Statement |
| --- | --- |
| P-1 Open only | A decision is accepted only on an open step of an open instance |
| P-2 Single decision | A step is never decided twice; a satisfied join cannot take another decision |
| P-3 Maker-checker | For any command sequence, no step's actor equals a forbidden actor, including through delegation (`actor` and `acting_for`) |
| P-4 Join semantics | `all` closes only after every member decides; `any` at the first; `n_of_m` at `n` distinct actors, never counting one user twice |
| P-5 Cycles | Cycle number is monotonic and decisions of earlier cycles never change (R-8) |
| P-6 Recall | Recall succeeds if and only if no decision exists |
| P-7 Clock | Remaining business time is conserved across any number of pauses and resumes (fake calendar service) |
| P-8 Delegation | A chain longer than 3 hops, or a loop, always ends at the escalation target |
| P-9 Determinism | The same state, command and facts always produce the same events |
| P-10 No auto-approval | No timer-driven event ever has outcome `approved` or `approved_with_comments` |
| P-11 Clarification | For any number of clarification pauses within a cycle, the cycle number is unchanged, remaining business time is conserved and the step reopens for the same assignees |
| P-12 Group result | The computed group result equals the worst-ranked member decision for every ordering of arrivals |
| P-13 Outcome permissions | A decision is accepted only if the actor holds the permission declared for that outcome; no run-time input can change the permission checked |
| P-14 Closed is terminal | No command changes a closed instance. A revision creates a new instance linked by `previousInstanceId` |
| P-15 Hooks | Every `onStepOpened` is matched by exactly one of `onStepDecided` or `onStepCancelled`; a throwing hook leaves no trace |

**Integration tests (real PostgreSQL, run in CI).**

- **Concurrency:** two approvers acting at once; one approver with the same key sent N times in parallel; approve against recall; approve against reassign; two decisions on an `n_of_m` group; many instances ticking at once. Assert one winner, deterministic final state, no deadlock and no duplicate events.
- **Atomicity:** force the audit write to fail and assert the decision, state hook, outbox row and work item all roll back. Force the state hook to throw and assert the same.
- **Timers:** two tick workers never fire a timer twice (`SKIP LOCKED`); with Valkey stopped, timers still fire after it returns; recovery fires missed timers in order with true `fire_at`.
- **Isolation:** two-tenant tests for every engine table; party-scope tests showing a subcontractor sees only its own steps and work items; hidden records return `404` and visible-but-forbidden return `403`.
- **Idempotency:** same key and body returns the stored response; same key with another body returns `422 IDEMPOTENCY_KEY_REUSED`.
- **Commercial scope (L-039):** on a fixture subcontract with a consultant and a client present on the project as non-members of the contract, the consultant never sees the commercial step, its plan, its decision rows, `workflow_decision_text_commercial`, its work item, an event payload, a notification or an audit view of it, and **never the amount**. The consultant does see the subcontractor's delay through the WSH delay record and the `Blockers` port. A contract member sees the amount. A tier `when` over a commercial fact selects the same steps for the same inputs and no non-party read path returns the value. A commercial instance cannot be started by a participant that is not on `contractId`.
- **Sibling policies:** the fitness test asserts that every CON sibling (`work_item_con`, `workflow_decision_text_commercial`, `workflow_instance_commercial`) carries both restrictive policies, the CON policy and the parent's. The privilege test asserts that a contract party that is **not** the assignee's organisation reads zero `work_item_con` rows, and a contract party with no grant on the instance reads zero decision-text and commercial-facts rows.
- **System withdraw:** `systemWithdraw` closes the instance as `withdrawn` with `closedBy = system` and the reason code, records no human outcome, is audited as a system decision, rejects a code outside the list, and is refused on a closed instance and from a module that does not own the record type.
- **Close outcomes:** every close outcome, including `deemed_accepted`, appears in the `workflow.closed.v1` enum, and a chain that ends with a deemed step closes as `deemed_accepted`.
- **Roles and classes:** the privilege test asserts the exact grants of `pm_timer` (column `SELECT` on `workflow_timer` only, no write, no other table). The fitness test asserts each engine table is in the registry with its D9 class, that CON tables carry the contract policy, and that no SECURITY DEFINER function exists in the engine's migrations.
- **Lock order and deadlocks:** a decision racing a module resubmit on the same record, run many times in parallel, never deadlocks and always ends in one consistent state. The timer tick racing a decision leaves the timer for the next tick (`NOWAIT`) and never blocks the decision.
- **Idempotency through the platform store:** the same key replays a `2xx`; a `4xx` is evaluated again on retry; a different fingerprint returns `422 IDEMPOTENCY_KEY_REUSED`; a concurrent duplicate returns `409 IDEMPOTENCY_IN_PROGRESS` after the bounded wait. The engine has no idempotency table.
- **Check order:** with a stale `If-Match` on a step that has since been decided, the response is `409 STALE_VERSION`, not `STEP_NOT_OPEN`; a missing `If-Match` is `428`.
- **Denial audit:** a denied decision writes `workflow.denied` in a separate transaction that survives the rollback; a burst of denials is rate-limited and counted; a failing denial audit still returns the `403` or `404` and logs an error.
- **Grammar:** every path outside the grammar, over 4 segments or 80 characters, any tree over 6 levels or 50 nodes, an `in` list over 20 literals and a `pause_on` naming a cycle-ending outcome are rejected at publish with `TEMPLATE_INVALID`.
- **Body ids:** a missing or hidden `signatureEventId`, `delegateUserId`, reassign target, `replyRef` or `previousInstanceId` returns `422 REFERENCE_INVALID`, a path id `404 NOT_FOUND`. `previousInstanceId` of an open instance returns `422 PREVIOUS_INSTANCE_NOT_CLOSED`.
- **Step-up:** a step with `step_up` and a token without a fresh platform-realm `auth_time` returns `401 STEP_UP_REQUIRED` with a `WWW-Authenticate` header whose error is `insufficient_user_authentication` and which carries `acr_values` or `max_age`.
- **Deemed outcomes:** `deemed_accepted` cannot be recorded through any HTTP route or module call; the tick records it as `pm_app` with actor `system`; a step without `deemedBasis` never gets a deemed timer; with `deemedBasis = contract` and no `deemedProvision` it gets none.
- **Work items:** the writer sends an item derived from a CON record to `work_item_con` and any other item to `work_item`; the `work_item_all` view is `security_invoker`; a consultant who is not on the contract never reads a `work_item_con` row; no policy on either table contains `OR`.
- **Escalation and re-planning:** an amount above the consultant's threshold adds the owner step after the consultant's step; an amount below it, or a category outside the list, does not; an `onStepDecided` re-plan changes only stages that are not yet open, is audited without amounts, and a non-party cannot trigger it.
- **Routes and errors:** a step addressed through the wrong project returns `404 NOT_FOUND`; a visible step the caller may not act on returns `403 FORBIDDEN`; each business rule returns its own `422` code, never a generic wrapper.
- **Outbox:** the event row exists if and only if the decision commits, `aggregate_version` increases by one per transition on the locked instance row, and event types carry the `.v1` suffix.
- **Registration:** a record type with a permission outside the catalogue, a duplicate key or an unregistered type fails startup. A static test fails if a module repository touches an engine table.
- **Step-up:** a token whose `auth_time` comes from a tenant IdP claim is rejected (threat model T-43).
- **Mutation testing** on the constraint evaluator and the join logic, as part of the review recipe.
- **Load (proposal, to be confirmed in Phase 3):** a k6 run on a seeded multi-tenant dataset sized from spec 01's scale assumption (20,000 named users), to find the audit-chain ceiling before the pilot.

## Open questions

- **For the owner (business):** none.
- **For the leader (technical):**
  - Confirm the per-cycle pinning rule (D3), which refines spec 01's wording.
  - Confirm the `deemed_accepted` and `request_clarification` outcomes (D3, D5), which add values to spec 01's outcome list.
  - Confirm that `workflow.closed` should not carry `rejected` (D7), which differs from INTEGRATION_MAP E-01.
  - Settled by leader rulings (2026-12-07), no longer open: `401 STEP_UP_REQUIRED` with an RFC 9470 challenge; `request_clarification` and `deemed_accepted` as engine outcomes; the `WorkItemSource` port; the `work_item_con` sibling table (R9).
  - Confirm the table classes in D9, in particular GRT for instance, step and decision rows and TEN for templates (no amounts, filtered by the policy service per project).
  - L-031 is still not in `docs/LEDGER.md` on `main`. Confirm that the `@pm/policy` package will exist before the decision endpoint is built.
  - ADR-0013's producer helper is `emitEvent(tx, spec)` (`apps/api/src/platform/events/emit-event.ts`, ADR-0013 D11), so the name in D7 is unchanged. The D6 citation for payload rules is correct as written.

## Required spec changes

For the leader's spec-edit pass. Nothing in the specs was edited by this ADR.

| Spec or document | Section | Change |
| --- | --- | --- |
| 01 | §5.1 rules | Replace "a running instance is pinned to the template version it started on" with "pinned per cycle; a resubmission starts a new cycle on the then-current published version". Add that a published version is immutable |
| 01 | §5.1 outcomes | Spec 01 has neither outcome. Add `request_clarification` (non-terminal, returns the step to the submitter without closing it, carries no review code, same-cycle pause and `reply`, `max_clarifications`) and `deemed_accepted` (terminal for the step, never `approved`, executed only by the timer tick, only where the template or the contract provides deemed approval, audited as a system decision, forbidden with signatures and in financial templates) |
| 01 | §5.1 rules, R-6, R-7 | State that maker-checker constraints (`actor_not`, `different_org_from`, `min_distinct_actors`) are template data enforced server-side, include the acted-for user, and can be tightened per instance but never loosened. Add the `unassignable` step state |
| 01 | §5.1 audit table | Add the audit actions in D7 (`workflow.step_rejected`, `workflow.deemed`, `workflow.delegated`, `workflow.delegation_revoked`, `workflow.unassignable`, `workflow.constraint_violation`, `workflow.denied`, `workflow.template_published`, `workflow.timer_recovered`, `workflow.replanned`, `workflow.withdrawn_by_system`) |
| 01 | §5.2 | State that engine-sourced work items are written in the same transaction as the step, and other modules publish E-03. Define `via = delegation` for the "delegated to me" filter |
| 01 | §4.2 | Add the tables in the engine data model: `workflow_step_assignee`, `workflow_decision`, `workflow_delegation`, `workflow_timer`, `work_item`, `workflow_template_version`. Add the decision endpoint list to §10 |
| 01 | §12 | Add acceptance criteria for D8 concurrency (two approvers, recall against approve, replayed key), the SoD violation code, the `404` against `403` rule for steps (with threat model D-04), and timer recovery after a Valkey outage |
| 01 | §6.6 | Say that the engine stores `due_at` and `remaining_business_ms` and never computes business time itself |
| INTEGRATION_MAP | E-01 | `workflow.closed` outcomes become `approved`, `approved_with_comments`, `noted`, `deemed_accepted`, `withdrawn`, with `closedBy` and `reasonCode`. `rejected` and `revise_and_resubmit` are carried by `workflow.returned`, because the instance stays open for resubmission. Add `workflow.step_opened`, `workflow.step_decided` and `workflow.returned` to the event catalogue |
| INTEGRATION_MAP | G-12, §2 | State the registration API (D1) as the mechanism for G-12, and that a record type that is not registered cannot start a workflow or appear in My Work |
| 02, 03, 05 | `02.rfi`, `03.mom_approval`, `05.backcharge` | Mark these three as the first users of `deemed_accepted` and define what the deemed outcome means for the record |
| 06 | R-30, `06.payroll_run` | Express R-30 as template constraints plus the `payroll.sod.three_person` extra constraint (D2). Say that a tenant with one eligible approver leaves the run `unassignable` and nothing is auto-approved |
| 06, 07 | R-20, R-26 | Express the PO tiers and the "creator cannot approve" rule as conditions and `actor_not` constraints. Keep the tier limits in the module's own PRV settings table and pass them as `thresholds` with the amounts in the `commercial` block at start and on an amended PO (D9) |
| 01 | §5.1, §10 | Replace endpoint names with the project-scoped routes in D1 (`/v1/projects/{projectId}/workflow/steps/{stepId}/decisions` and siblings). Hidden steps return `404 NOT_FOUND`, forbidden `403 FORBIDDEN`. Business-rule codes are one `422` code per rule |
| `docs/design/02-document-control.md` | §4.2, §4.4, §4.7 | Align with the ER answers above: outcome-scoped permissions in the template, hooks `onStepOpened`, `onStepDecided`, `onStepCancelled`, `onReturned`, `onClosed`, `onUnassignable`, the engine-computed group result with a `group_outcome` ranking, `publishProjectTemplate`, `previousInstanceId`, `request_clarification` and `reply` for RFI clarification (AC-46). Remove the permission from `facts.step_permission` idea (ER-3) |
| 01 | §4.2, §3.5 | Add the engine tables and their classes from D9 (TEN, GRT, PRV, WSH and the CON satellites `workflow_instance_commercial` and `workflow_decision_text_commercial`). State that a workflow instance never carries an amount outside CON rows |
| 05, 06, 07 | Registered templates (`05.ipc_certification`, `05.variation`, `06.po_approval`, `07.*`) | Each module that registers a commercial record type declares its `commercialFacts` and thresholds, passes the `commercial` block (`contractId`, facts, thresholds) at start and resubmit, and keeps its own limits table (for example the PO matrix of spec 06 R-20) as the source of `thresholds`. A module's presenter and event contracts carry no amount |
| `docs/design/02-document-control.md` | §4.2, §4.4 | Rename `facts` to `factsPublic` and move any amount to the `commercial` block. The version travels in `If-Match` and fields are camelCase (`formData`, `signatureEventId`) |
| 01 | §5.2 | Replace "modules publish a `workItem` event" with the `WorkItemSource` port (`publish`, `close`, `listOpenAssignments`), the sibling tables `work_item` and `work_item_con`, and the `security_invoker` view `work_item_all` as the only read path |
| 05 (variations) and the L-045 design | Variation and specification-deviation chains | Use the conditional owner step in D10 (a `when` on an amount threshold or a category after the consultant's step) and, when the assessed amount decides it, the hook re-plan. No engine change is needed |
| ADR-0015 | Work-item read side | Read only through `work_item_all` and the `WorkItemSource` port. Do not read `work_item` or `work_item_con` directly |
| ADR-0005 | Amendment 4 | Note that the engine tables are classified in ADR-0014 D9 and use the existing grant functions and `contract_party`, with no new definer function |
| ROADMAP | Phase 3 | Add the engine build order from Follow-ups, after ADR-0013 |

## Amendment 1 (2026-12-21): the chain of instances

Added with engine slice 1 (PR #134). It adds to D1, D3 and D8 and changes no other decision.

1. **Problem codes.** Four more `422` codes: `PREVIOUS_INSTANCE_REQUIRED` (the record has a closed instance and `start` does not name it), `PREVIOUS_INSTANCE_ALREADY_FOLLOWED` (the named instance already has a successor), `PREVIOUS_INSTANCE_CONTRACT_MISMATCH` (the predecessor belongs to another contract) and `INSTANCE_CLOSED` (a command that needs an instance that is not closed, such as `systemWithdraw`). `PREVIOUS_INSTANCE_NOT_CLOSED` is unchanged.
2. **System-withdrawal reasons.** The closed list of `reasonCode` values is `source_cleared`, `reassigned`, `cancelled` and `voided`.
3. **One first instance.** A record has at most one instance without a predecessor, at most one instance that is not closed, and each instance has at most one successor. Unique indexes on each instance table enforce all three, so the rule holds within a record class.
4. **`submitter` on `submit`.** The service's `submit` (the `start` operation of D1) takes an optional `submitter` for when the person acting is not the one the instance is for, for example a reassignment that keeps the raiser as submitter.
5. **The reason is kept.** `close_reason_code` on the instance, set exactly when the system withdrew it, and `reason_code` on `workflow.closed.v1` (the `reasonCode` of D1 and D7).
6. **Closed covers the children.** Triggers refuse a write to the steps, decisions and timers of a closed instance.
7. **`systemWithdraw` is in slice 1.** The reassignment, void and source-cleared flows cannot run without it. The service takes no actor and cannot verify the calling module in process, so the owning module authorises the person and records them in its own audit event.

## Amendment 2 (2026-12-21): hardening before first use

Added after a review of engine slice 1. It adds to D2, D3, D4 and D8.

1. **Maker-checker reads every submitter.** `instance.submitter` matches everyone who submitted any cycle of the instance, or of an instance it follows through `previousInstanceId`: the person acting and the person they acted for. A revision cannot launder a maker into a checker.
2. **Extra constraints are carried forward.** A resubmission keeps the constraints of the earlier cycle and can only add to them. Each names `instance.submitter` or a step of an earlier stage. One that the current template version can no longer apply fails with `TEMPLATE_INVALID`.
3. **Template version.** `submit` runs on the current published version. A revision keeps its predecessor's template key (`REFERENCE_INVALID` otherwise).
4. **Organisation.** A decision needs the assigned user acting for the assigned organisation, and records that organisation. Recall and withdraw need the current submitter acting for the submitting organisation.
5. **`stepUp`** is refused at publish until the sign-in evidence is enforced.
6. **Failing timers.** A timer that fails, or whose scope cannot see its instance, is retried after 1 minute, doubling to 1 hour. After 8 tries it is parked as `failed`, logged, counted (`workflow_timers_parked_total`) and can be retried. It has not fired. Closing its step cancels it.

**Decided: the submitter has left** (leader, 2026-12-22). Recall and withdraw are also allowed to a holder of the dedicated permission `workflow:withdraw_for_organisation`, held by the organisation's administrator role, for their own organisation's submissions only, and audited under that person. Not built yet: it is a named item of P-ENG2 and must be in place before a module goes live with the engine. Until then nobody can recall or withdraw such a submission. Resubmission is not affected: any member of the submitting organisation may resubmit.

## Amendment 3 (2026-12-22): a timer is as private as its instance

`workflow_timer` was one WSH table, so anyone on the project could read the deadline and ids of a GRT or CON timer. Decided by the leader: no exception to the ban on `OR` in policies; split the table instead (R9).

- **One timer table per class**, like steps: `workflow_timer` (WSH), `grt_workflow_timer` (GRT) and `con_workflow_timer` (CON, `contract_id NOT NULL`), each with its class policy and a composite foreign key to its instance that includes the project, so that another project gets the same refusal for a real instance as for a random one. `workflow_timer_all` is the `security_invoker` read view.
- **The tick's bookkeeping is apart**, in `workflow_timer_attempt`: tries, retry time, parked time and an error code from a closed list. It holds no deadline, no instance or step id and no text. A trigger creates the row with its timer and removes it with it. Its retry time is empty until the first failure.
- **Only the timer's own scope** touches that row (restrictive policy `timer_own_scope`: the organisation and the participant that scheduled it). It writes only the error code and reads only ids: the trigger `workflow_timer_attempt_count` counts, delays and parks, and a null code asks for a parked timer to be tried again. A count or a time would tell a scope that lost sight of the timer when it fell due; only `pm_timer` reads them. The participant is part of the row's key, so an outsider cannot probe for a hidden timer id. So a scope that can no longer see its timer can still defer and park it, and nobody else can. `TimerSweeper.retry` needs that scope.
- **A parked timer** stays `pending` with `parked_at` set; the `failed` status of Amendment 2 is gone, and so is its exemption from the open-instance guard.
- **A scope that lost its record grant or contract membership** can no longer read its timers, not even whether they are due: the tick answers `no_access`.
- **The tick** (`pm_timer`) reads the three timer tables (pending and due rows only) and the bookkeeping, and writes nothing. Its queue keeps the order "retry time, otherwise fire time" through one indexed branch per table.

**Keys.** The one-timer key of each table holds what a writer must be able to see (the project, and the record or contract), so a timer written under a hidden step id is accepted exactly like one under a random id.

## Amendment 4 (2026-12-22): lost access delays a timer, it never parks it

Decided by the leader. Before this, a timer whose scope lost its record grant or contract membership was parked after 8 tries, and only an operator could bring it back.

- **Each cause counts by itself.** Refusals for lost access never bring a timer closer to parking: other failures park it after 8 of their own, counted in `error_attempts`. Refusals are not reset by an error in between, and errors are not handed back by a refusal. The wait follows the count of the current cause.
- **One alert per limit.** The database writes the counting transaction on the row when a try reaches a limit, so two ticks cannot both raise it or both skip it.
- **Refusal and record together.** A refusal is counted in the transaction that was refused. If it cannot be written, the running tick remembers it and tells the next try, which withholds a deemed outcome. **Residual:** a tick restarted while the database still refuses the write forgets it.
- **Never parked for this cause.** After 8 tries the tick raises one alert (`workflow.timer_blocked`, `workflow_timers_blocked_total`) and tries every hour. Closing or withdrawing the step cancels the timer. Other failures park as before.
- **When access returns** the timer fires at the next try, so at most one hour later.
- **Late is said.** Events caused by a timer carry `late_by_seconds`, and the audit entry carries the same.
- **No late deemed outcome.** A `deemed` timer grants nothing when it fires more than 24 hours late, whatever the reason (tick down, parked, lost access), because no one was warned beforehand either; and never when it was refused for lost access, however late. The limit is `DEEMED_MAX_LATENESS_MS`. At or under it the outcome is granted, the step keeps its original due date, and `late_by_seconds` is recorded.
- **A withheld outcome** cancels the timer, leaves the step open with its holders and marks it overdue (`deemed_withheld_at` on the step). It is audited (`workflow.deemed_withheld`), alerted, and announced by `workflow.step_deemed_withheld.v1`, so both sides can be shown "the automatic decision was withheld because the system was late". A person decides. **Open point:** a CON instance emits no events yet, so until CON event types exist it has the step mark, the audit entry and the operator alert only.
- **Not built yet:** telling the submitting organisation (one event with ids only, after the notification planner), and `TimerSweeper.retry` for parked timers on the operator command line of ADR-0013 D5.

## Amendment 5 (2026-12-22): decision text comes after the decision route

Decided by the leader. It narrows the request body of D1 until two later slices.

- **The first decision route takes neither `comment` nor `formData`.** Both are refused as unknown fields (`400 VALIDATION_FAILED`, the API's answer for an unknown key, conventions section 2), never dropped.
- **An outcome that needs a reason is refused** (`approved_with_comments`, `revise_and_resubmit`, `rejected`: `422 DECISION_COMMENT_UNAVAILABLE`), so nobody can reject without a reason on record.
- **Comment storage** is the next slice after the route and before My Work: the text is saved in the same transaction as the decision, append-only, as visible as the step (the text tables of D3), length-limited, declared in `TEXT_COLUMN_DECLARATIONS` so the money guard covers it, and redacted from logs and events.
- **`formData`** waits for the forms slice (M18-2).
- **The route.** `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` with `If-Match` (the step's version) and `Idempotency-Key`. Its permission depends on the step and the outcome, so no single route permission is right: the guard requires a signed-in caller and `StepDecisionService` calls `decide()` on the record, answering 404 for what the caller may not see. Every route of this kind is listed, with where it decides, in `route-authorisation.test.ts`.
- **Denial audit, deferred.** The first route logs every refusal but does not yet write `workflow.denied` (D6): the separate transaction, the rate limit and its metric are one unit of work. It arrives with the comment-storage slice, before any record module is connected to the engine.

## Amendment 6 (2026-12-22): the record hooks and their registration

Decided by the leader and the P-ENG2 worker. It settles what D1 leaves open.

- **Order within one transition.** Steps that ended (`onStepDecided`, `onStepCancelled`), then `onReturned` or `onClosed`, then steps that began (`onStepOpened`, `onUnassignable`), so a grant is revoked before the next one is given.
- **Skipped steps.** A step the template skips never opened and has no grant, so it calls no hook. `onStepCancelled` covers the steps that were open or unassignable. This narrows D1's "a skipped step".
- **Registration.** One registration per record type holds the module port and its assignee resolver. The types that run on the engine are declared in `WORKFLOW_ENGINE_RECORD_TYPES`. A declared type without a registration, a second registration or an undeclared one stops the start.

## Amendment 7 (2026-12-22): across cycles and instances

- **Maker-checker holds across a restart.** An instance that follows another records who decided which step before it (`prior_actors`, fixed at the start). A `step:<key>.actor` rule reads them with its own decisions, so withdrawing a record and starting again frees nobody. A step left with no eligible person is `unassignable`.
- **A repeat is judged as the step was.** Each step row keeps the template version of its cycle. A replay of a stored answer asks for the permission of that version, so a later, stricter template cannot refuse it.
- **Route markers.** A route its service authorises carries no other marker (public, permission, own data, takes a copy, step-up). The API does not start otherwise, and the guard refuses such a route.

## Amendment 9 (2026-12-22): the comment of a decision

Decided by the leader. It closes the comment part of Amendment 5 and replaces the text tables of D3 and D9 for comments.

- **The comment is a column of the decision row** (`comment` on `workflow_decision`, `grt_workflow_decision` and `con_workflow_decision`), not a separate text table. It therefore has the decision's policies, its append-only triggers and its transaction, with no second set of grants to keep in step. A commercial instance is class CON, so its decision rows are already contract-scoped and a comment that holds a price never reaches a GRT row. A company outside the contract reads no row at all. `formData` will decide its own storage (M18-2).
- **The engine enforces it,** for the route and for a module's call: `approved_with_comments`, `revise_and_resubmit` and `rejected` need a comment (`422 DECISION_COMMENT_REQUIRED`). It is kept in one form, with `\n` line breaks, in NFC and trimmed, 1 to 4,000 characters, and passes the money guard. It must show something, and holds no lone surrogate, direction override or control character other than line break and tab. A signature seal hashes this form (`decisionComment`). The database bounds the length too.
- **Commercial comments follow the contract policy alone,** without the grant policy that D9 gave the commercial text table: whoever reads the comment already reads the decision row, and amounts are refused in it.
- **Read back** with `WorkflowEngineService.decisionsOf(tx, instanceId)`, in the module's own response, after its own read check.
- **Never in logs, events or audit payloads.** The state the audit entry hashes names each comment by its SHA-256.
- **Denial audit** (`workflow.denied`, D6) is still not built.

## Sources

All pages were read on 2026-12-07.

- UAE federal government working hours and weekend: <https://u.ae/en/information-and-services/jobs/Sector-of-employment/working-in-uae-government-sector/working-hours-in-the-public-sector>
- Temporal Server (MIT licence, source): <https://github.com/temporalio/temporal>
- Temporal architecture (Frontend, History, Matching, Worker services): <https://github.com/temporalio/temporal/blob/main/docs/architecture/README.md>
- Temporal small self-hosted deployment (single process, PostgreSQL persistence, no high availability): <https://docs.temporal.io/self-hosted-guide/small-deployment>
- Camunda 8 licensing (production use of self-managed Zeebe from 8.6 needs a commercial licence): <https://docs.camunda.io/docs/reference/licenses/> and <https://camunda.com/blog/2024/04/licensing-update-camunda-8-self-managed/>
- XState (MIT licence): <https://github.com/statelyai/xstate>
- XState persisted snapshots: <https://stately.ai/blog/2023-10-02-persisting-state>
- XState v6 beta (snapshot versioning, beta status): <https://stately.ai/blog/2026-11-05-xstate-v6-beta>
- PostgreSQL explicit locking and row-level locks: <https://www.postgresql.org/docs/current/explicit-locking.html>
- PostgreSQL `SELECT` with `SKIP LOCKED` (suited to queue-like tables): <https://www.postgresql.org/docs/current/sql-select.html>
- BullMQ at-least-once delivery and idempotent processors: <https://docs.bullmq.io/>
- BullMQ delayed jobs (timing not exact): <https://docs.bullmq.io/guide/jobs/delayed>
- BullMQ stalled jobs: <https://docs.bullmq.io/guide/jobs/stalled>
- OAuth 2.0 step-up authentication challenge (the `insufficient_user_authentication` error, `acr_values`, `max_age`): RFC 9470, <https://www.rfc-editor.org/rfc/rfc9470.html>

## Amendment 8 (2026-12-22): hook contract after review

- **Step keys are permanent** once an `actorNot` names them: publishing a version that drops or renames one is refused.
- **A submitter is always a maker.** A rule naming a first-stage step also bars whoever submitted an earlier cycle or instance, under any step name. A template cannot say whether a first-stage step prepares or reviews, so other deciders count only under the step key the rule names, which is permanent. A preparing step that no rule named before it was renamed is therefore not followed.
- **A hook may not call the engine**, so that each step is told as opened and then ended once.
- **A hook learns its cause** (a person, or the system and the company whose scope is bound), and `onStepCancelled` learns whether the step ever opened.
- **A failing hook** is wrapped with its site and logged once as `WORKFLOW_HOOK_FAILED`.
- **A switched-off record module** does not register and is not required; its record type answers `MODULE_DISABLED`. The decision route says so, and logs it, before it looks for the record.
- **A public route cannot also require a permission.** The start-up check refuses it.
- **The stage gate applies to decisions** (RULINGS §21). After the policy allows, the decision route asks the same stage check as the guard, so a caller who may not decide learns nothing about the stage. Timers are not gated.
