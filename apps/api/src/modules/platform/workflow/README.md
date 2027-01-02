# Approval and workflow engine (ADR-0014), slice 1

The engine core, the service layer and the persistence. The one HTTP route records a step decision
(see "The decision route"). Submittals (document control) are the first module that runs on it.

## Layout

| Path                                 | What it is                                                                                                                                                                                                                                                      | Touches the database?                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `domain/`                            | The pure core. Definitions, validation, conditions, and the state machine: `startWorkflow`, `decideStep`, `recallWorkflow`, `withdrawReturned`, `resubmitWorkflow`, `withdrawBySystem`, `fireTimer`. A transition returns the new state plus a list of effects. | No. Time, ids, calendar and assignees are injected, so every rule is a plain unit test. |
| `persistence/schema/`                | Drizzle tables, one family per record class, and the RLS policies.                                                                                                                                                                                              | Defines it.                                                                             |
| `persistence/instance-repository.ts` | Loads and locks one instance with its steps, decisions and timers; writes what a transition changed, with `row_version` checks.                                                                                                                                 | Yes, through the caller's transaction.                                                  |
| `persistence/template-repository.ts` | Publishes and loads immutable template versions.                                                                                                                                                                                                                | Yes.                                                                                    |
| `persistence/work-item-gateway.ts`   | The only way to create and close work items (two SECURITY DEFINER functions).                                                                                                                                                                                   | Yes.                                                                                    |
| `effects.ts`                         | Turns the core's effects into work items and thin outbox events.                                                                                                                                                                                                | Yes.                                                                                    |
| `workflow-engine.service.ts`         | The shell: lock, run the core, save, effects, module hooks, audit.                                                                                                                                                                                              | Yes.                                                                                    |
| `record-hooks.ts`                    | Tells the record's module what a transition did.                                                                                                                                                                                                                | Through the module's own code.                                                          |
| `workflow-registry.ts`               | The record modules the engine knows, checked at start-up.                                                                                                                                                                                                       | No.                                                                                     |
| `timer-sweeper.ts`                   | Lists due timers as `pm_timer`, then fires each as `pm_app` under the timer's own scope.                                                                                                                                                                        | Yes.                                                                                    |
| `ports.ts`                           | What a record module gives the engine: `lockRecord`, `classify`, `assertCanRead`, the hooks.                                                                                                                                                                    | No.                                                                                     |

## Record classes and tables

The class of the **record** decides which family holds its instance (ADR-0005 Amendments 2 and 4):

| Class | Instance, step, decision tables                                       | Visible to                                                                                    |
| ----- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| WSH   | `workflow_instance`, `workflow_step`, `workflow_decision`             | The whole project                                                                             |
| GRT   | `grt_workflow_instance`, `grt_workflow_step`, `grt_workflow_decision` | Organisations holding a `record_party_grant` on the record (store owned by `platform/grants`) |
| CON   | `con_workflow_instance`, `con_workflow_step`, `con_workflow_decision` | Participants on the contract (`contract_party`)                                               |

Timers follow the same split (`workflow_timer`, `grt_workflow_timer`, `con_workflow_timer`, read
together through `workflow_timer_all`), so a deadline is as private as its instance.

Read across classes only through the `security_invoker` views `workflow_instance_all`,
`workflow_step_all`, `workflow_decision_all` and `work_item_all`: each branch applies the caller's own
class policy. Money exists only in `con_workflow_instance.facts_commercial` (reserved; slice 1 stores
nothing in it, because the core keeps amounts out of its state). Table names come from the closed map in
`persistence/tables.ts`.

Every policy is `TO pm_app` (or a named role). The project policy `tenant_project_scope` is PERMISSIVE;
the class policies are RESTRICTIVE, so they AND with it. No policy contains `OR`.

## Lock order (identical on every path)

1. the record: `module.lockRecord`
2. the instance row (`FOR UPDATE`; the tick uses `NOWAIT` and skips a busy instance)
3. the instance's timers
4. work items (inside the definer functions)
5. outbox rows
6. the module's `onClosed` hook, when the instance closes
7. the audit chain, **last**

`workflow-engine.service.test.ts` pins this order; `test/workflow-engine.concurrency.integration.test.ts`
proves it against Postgres (25 decide-versus-recall races, exactly one winner, no deadlock).

## One record, one chain of instances

- At most one instance of a record is not closed. Closed is terminal: no command and no SQL changes
  the row (a trigger refuses the update).
- A new revision after a close calls `submit` with `previousInstanceId`, the latest closed instance.
  The chain has one first instance and each instance has at most one successor. The revision keeps the
  template key of the instance it follows.
- `systemWithdraw` closes an open or returned instance for the owning module, with a reason from
  `WORKFLOW_SYSTEM_WITHDRAW_REASONS`. It takes no actor and checks no permission, so the module
  authorises the person first and records them in its own audit event.
- `submit` takes an optional `submitter` for when the person acting is not the one the instance is
  for (a reassignment keeps the raiser as submitter).

## A project's own template

`ProjectTemplates.publishProjectTemplate` (ADR-0014 ER-5) stores a version for the bound project
(`scope_project_id`). Version numbers run across the tenant's and every project's versions, so a key
and a number always name one definition. The next submission in that project runs its own latest
version; other projects keep the tenant's. A module lists in its registration the templates a
project may change and the step keys it reads by name (`templates.requiredSteps`). A definition
without one is `TEMPLATE_INVALID` at publish, and one published before this rule answers the same
when a record is sent.

## Rules worth knowing before you call the service

- **Template version**: `submit` and `resubmit` always run on the current published version.
- **Maker-checker**: `instance.submitter` names everyone who submitted any cycle of the instance or of
  the revisions before it, both the person acting and the person it was submitted for
  (`submitter_ids`). Recall and withdraw stay with the current submitter only.
- **Extra constraints** only tighten: an instance keeps them for every later cycle, so a resubmission
  adds to them and need not repeat them. A new revision is a new instance: pass them again on `submit`.
  A reference must be `instance.submitter` or a step of an earlier stage: anything else (the same step,
  a later one, a parallel sibling) could never take effect and is refused.
- **Recall and withdraw** need the current submitter, acting for the organisation they submitted for.
  If that person has left, nobody can do either yet (an administrator permission is decided
  for P-ENG2: ADR-0014, Amendment 2).
- **`stepUp`** cannot be published yet: nothing enforces a fresh sign-in until its evidence is carried.
- **Organisation**: a decider must be a candidate as that person _and_ for that organisation. The
  decision row records it (`actor_organisation_id`).
- **Resubmission** runs on the **then-current published** template version (ADR-0014 D3); the caller
  cannot name an older one. Only a member of the submitting organisation may resubmit (`FORBIDDEN`
  otherwise), and recall and withdraw need the submitter themselves.
- **Signatures**: a decision that carries `signatureEventId` is checked by the `SignatureVerifier`
  port (actor, step, cycle, unused; a missing or hidden event is `REFERENCE_INVALID`). With no
  verifier configured the decision is refused, never trusted. A unique index also lets a signature
  event sign one decision only. The signature service itself lands with U-14.
- **Commercial block**: accepted only for a record of class CON.

## Timers that fail

The tick counts a failed try (an error, or a scope that lost sight of the instance), then waits 1
minute, doubling up to 1 hour. Lost access and other errors are counted apart (`error_attempts` holds
the errors; the rest of `attempts` are refusals). At 8 errors the timer is parked: **its reminder, breach, escalation or
deemed acceptance has not happened.** `TimerAlerts.parked` logs `workflow.timer_parked` as an error.
The tick is the worker's job `workflow.timer-sweep` (`timer-sweep.job.ts`); operators follow
"The workflow timers" in the background processes runbook.

**Lost access never parks a timer** (`NO_ACCESS`). At 8 tries `TimerAlerts.blocked` logs
`workflow.timer_blocked` once and counts `workflow_timers_blocked_total`; the timer is then tried
every hour, and fires within an hour of the grant or contract membership returning. If a refusal
cannot even be written down, the running tick remembers it and still withholds a deemed outcome;
restarting the tick while the database refuses that write forgets it.

A timer of a switched-off module is not listed (the due query leaves out its `record_type`, which the
database copies from the instance) and `MODULE_DISABLED` never counts as
a try. A timer whose hook needs a module that is off waits 15 minutes and tries again.

**A late deemed outcome is withheld** when it is more than 24 hours late for any reason (by the
database clock), was held back for lost access, or fell due before
`WORKFLOW_DEEMED_WITHHOLD_BEFORE`, set after a restore. The step stays open and overdue with `deemed_withheld_at` set
(`workflow.deemed_withheld`), and a person decides it. A stalled tick therefore changes outcomes:
alert on it.

The count lives in `workflow_timer_attempt`, not on the timer, so the timer's own scope can still
report on it after losing sight of the timer (ADR-0014 Amendment 3). That scope writes only the error
code and can read neither the count nor the times; the trigger `workflow_timer_attempt_count` sets
them, and holds the limits.

```sql
-- as the owner or admin role: what is parked or retrying, and why
select t.instance_class, t.id, a.tenant_id, a.project_id, a.party_org_id, a.participant_id,
       t.kind, a.attempts, a.error_attempts, a.parked_at, a.access_lost_at, a.last_error_code
  from workflow_timer_attempt a
  join workflow_timer_all t
    on t.id = a.timer_id and t.tenant_id = a.tenant_id and t.participant_id = a.participant_id
 where a.parked_at is not null or a.attempts > 0;
```

Fix the cause, then call `TimerSweeper.retry(scope, timerId)` with exactly the organisation and
participant of that row; any other scope gets `false`. The row holds a closed list of codes; the finer
code is in the alert. A parked timer of a step that closes is cancelled.

## The decision route

`POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions`: `workflow-decision.controller.ts` → `step-decision.commands.ts` (headers, body, idempotency) → `step-decision.service.ts` (who may, and whether the outcome can be recorded yet) → the engine. The key row and the decision commit in one transaction, in the caller's party scope.

The caller, their organisation and their participant come from the seat the session builds for the route's project, and the transaction runs in that seat's scope.

A decision also passes the project stage gate (`platform/authz/stage-check.ts`, shared with the guard) once the policy has allowed it: `422 STAGE_GATE_CLOSED`.

## When the people of a step change

A step's candidates are resolved when it opens. `POST /v1/projects/{projectId}/workflow/steps/{stepId}/reassign` (`If-Match`, `Idempotency-Key`, `{reason}`) resolves the role of an open or unassignable step again. Nobody is named in the request, and a submitter is never a result.

Who may: a holder of `approval_step:reassign` in the step's own company (document controllers, the contractor's project manager, the resident engineer and the lead consultant's manager), or the `tenant_admin` of the host company, never for a record the host submitted. Either needs a seat on the project and the record. The company under review never reassigns another company's step.

The host's administrator is not of the step's company and learns nothing about its staff: nothing is refused for who holds the role, and the step's version moves whatever happened.

An open step keeps its due date and timers. `onStepOpened` runs again, work items are handed out again, only people new to the step are told, and `workflow.reassigned` is audited. Who, why and from whom to whom is read in the step's `reassignments` column (append only); the audit chain holds hashes.

Refusals for the step's own company: `NO_ELIGIBLE_ASSIGNEE`, `ASSIGNEES_UNCHANGED`, `DECISION_WOULD_STRAND_STEP`. A module whose steps can stay unassignable gives `organisationOf` on its resolver. Nothing reassigns by itself when a seat or role changes yet.

## One person, one step of a group

With `distinctActors`, a step of a group that no person can be left for opens as `unassignable` (audited `workflow.unassignable`), so that it shows as stuck and can be reassigned. A decision that would cost the stage a step it still needs is refused with `DECISION_WOULD_STRAND_STEP`. A work item goes only to a candidate whom no maker-checker rule bars; `candidates` keeps everyone, so that the barred person still gets the specific refusal. `pnpm --filter @pm/api workflow:stuck <tenant-uuid>` lists open approvals with no open step.

## Integrity rules in the database

A decision, a timer and a contract work item name the same instance, and the same record or contract, as their step (composite foreign keys). `workflow_work_item_open` acts only on an open step that the calling company reads, named with the record of its instance, for a user seated with an active participant (the timer: also a suspended one). `workflow_work_item_close` closes nothing for a company that cannot read the step, and takes an optional person. A test that writes these rows needs a real step and a seated person.

An item of a person or company that was removed stays until the step closes or is reassigned.

A migration that adds or validates a foreign key between these tables lifts `FORCE ROW LEVEL SECURITY` for its transaction. Without that the check runs as the table owner, sees no row and passes over anything.

## What is not connected yet

| Part               | Until then                                           | Who connects it              |
| ------------------ | ---------------------------------------------------- | ---------------------------- |
| Signature verifier | A decision that carries a signature id answers `503` | The signature slice (M03-3a) |

The API names what is really missing in one warning at start-up.

## Connecting a record module

A record type that no module registers answers `503 SERVICE_UNAVAILABLE`, and the log names it. To connect one:

1. add its record type to `WORKFLOW_ENGINE_RECORD_TYPES` (`@pm/contracts`);
2. import `WorkflowModule`, inject `WorkflowRegistry` and call `register({ recordType, module, resolver })` in `onModuleInit`. `module` is the `WorkflowModulePort` (the record lock, the policy attributes and the hooks); `resolver` says who may act on a step.

The API does not start when a declared type has no registration, when a type is registered twice, or when an undeclared type is registered. The worker fires the timers, so add the same registration to `modules/workflow-registrations.ts`; the worker does not start without it.

## Record hooks

`record-hooks.ts` calls them after the work items and events, and before the audit entry, in the transition's own transaction. A throw rolls the whole transition back, a timer's included.

| Order | Hook                               | When                                                                                  |
| ----- | ---------------------------------- | ------------------------------------------------------------------------------------- |
| 1     | `onStepDecided`, `onStepCancelled` | A step ended: a decision, a deemed decision, a recall, a withdrawal, a decided group. |
| 2     | `onReturned`, `onClosed`           | The cycle returned to its author, or the instance closed.                             |
| 3     | `onStepOpened`, `onUnassignable`   | A step began, or nobody may take it.                                                  |

Only `onClosed` is required. Every `onStepOpened` is followed by exactly one `onStepDecided` or `onStepCancelled` for that step (property P-15). A step the template skips never opened, so it has no hook. An unassignable step has no grant, and may still be cancelled: `onStepCancelled` then says `opened: false`.

- **Who acts.** `context.cause` is a person (user and company) or the system, with the company whose scope is bound. A hook runs in the scope of that cause: the person's request, the timer's own scope, or the scope of the module that withdrew. A system cause never names the reviewer; read `step.candidates`.
- **No calls back.** The engine refuses any write call made from a hook.
- **Failure.** `WorkflowHookError` wraps what the hook threw, with the hook, record, instance and step, and keeps the `cause`. A module's own refusal keeps its code and status; anything else is a 500. The engine logs it once (`WORKFLOW_HOOK_FAILED`), and a timer alert carries that code.
- **Switched off.** A record type whose modules are all off is not required at the start, and any engine call for it answers `MODULE_DISABLED`.
- **Submitting.** A record module imports `WorkflowModule`, registers on `WorkflowRegistry` in `onModuleInit` and submits through `WorkflowEngineService`.

## Maker-checker across restarts

`resolveActorRef` reads the decisions of every cycle of the instance and `prior_actors`: who submitted the instances before it (no step key) and who decided their steps. A rule names people by step key, and the keys that an `actorNot` names are permanent. A rule that names a first-stage step also bars whoever submitted an earlier cycle or instance; a template cannot say which other first-stage steps prepare, so their deciders count only under the named key. Candidates are stored unfiltered; the rule is applied when a step opens (no eligible person: `unassignable`) and when someone decides (`422`).

## The comment of a decision

`decide` takes `comment`. The engine requires it for `COMMENT_REQUIRED_OUTCOMES` (`@pm/contracts`), trims it, stores line breaks as `\n` in NFC, refuses one that shows nothing, a lone surrogate, a direction override, a control character other than line break and tab, more than 4,000 characters or an amount, and stores it on the decision row, which nothing can change. `decisionComment` (`decision-comment.ts`) is the one function that trims and hashes it: use it for anything that binds the words, such as a signature seal. A module shows it with `decisionsOf(tx, instanceId)` after its own read check. It is free text: never log it, emit it or put it in an audit payload.

## Decisions and their log

Every decision of the service is logged as `Authorization decision`, allow (debug) and deny (info), with the reason and identifiers only. A record of a switched-off module answers `404 MODULE_DISABLED` to a caller who may see it, and `404 NOT_FOUND` to anyone else.

## Troubleshooting

- **`PREVIOUS_INSTANCE_REQUIRED`, `PREVIOUS_INSTANCE_NOT_CLOSED`,
  `PREVIOUS_INSTANCE_ALREADY_FOLLOWED`, `INSTANCE_ALREADY_OPEN`** on `submit`: read the chain with
  `select id, status, previous_instance_id from workflow_instance_all where record_type = $1 and
record_id = $2` (inside `withScope`). Name the one closed row that nothing points back to.
- **`PREVIOUS_INSTANCE_CONTRACT_MISMATCH`**: the record moved to another contract since the named
  instance closed.
- **`SEGREGATION_OF_DUTIES` for someone who did not submit this cycle**: read `submitter_ids` on the
  instance; an earlier cycle or revision counts. A step where every candidate is in it is
  `unassignable`: no command reassigns a step yet.
- **`TEMPLATE_INVALID` on `resubmit`**: the current template version dropped a step that one of the
  instance's `extra_constraints` names. Publish a version that keeps the step.
- **403 on `decide` for a listed candidate**: compare the organisation the session acts for with the
  one in `workflow_step.candidates`; a person who moved organisation is no longer that candidate.
- **`REFERENCE_INVALID` on a revision** (`PREVIOUS_INSTANCE_TEMPLATE_MISMATCH`): `templateKey` differs
  from the previous instance's `template_key`.
- **`..._parent_open`** (database error): something wrote a step, decision or timer of a closed, or
  hidden, instance. `InstanceRepository.save` therefore writes the instance row last.
- **Why was it withdrawn?** `close_reason_code` on the instance, set only for a system withdrawal.
- **`INSTANCE_CLOSED`**: `systemWithdraw` on an instance that is already closed.
- **`STEP_NOT_OPEN` (409)**: the step is not open (decided, cancelled, or never opened) or the instance
  is closed or returned. Look at `workflow_step.status` and `workflow_instance.status`.
- **`STALE_VERSION` (409)**: the `row_version` the caller sent no longer matches. Compare it with
  `workflow_instance.row_version` or `workflow_step.row_version`.
- **404 on a record you can see in the admin database**: a class policy hides it from this caller. Check
  `record_party_grant` (GRT) or `contract_party` (CON) for the caller's organisation or participant, and
  that the transaction was opened with `withScope`, not `withTenant`.
- **A timer that never fires**: look it up in `workflow_timer_all` and its row in
  `workflow_timer_attempt`. The tick lists only pending timers whose `fire_at` and `next_attempt_at`
  are past and that are not parked. `NO_ACCESS` means the timer's scope lost access to its instance;
  fix the grant or contract membership. A hand-inserted timer without its bookkeeping row is never
  listed (the trigger makes the row, so this means the trigger is missing).
- **No notification arrived**: the engine sends none. Look for the event in `outbox_event`
  (`workflow.step_opened.v1`, ...) and then at the ADR-0015 planner.
- **No event for a commercial instance**: by design in slice 1, see the PR notes.
- A `permission denied` on `work_item` means a code path tried to write it directly. Use
  `WorkItemGateway`.

## Running the integration tests without Docker

Point the harness at a local PostgreSQL 16 superuser:

```sh
PM_LOCAL_PG_SOCKET=/tmp PM_LOCAL_PG_PORT=54329 \
  npx vitest run test/workflow-engine.flow.integration.test.ts --no-file-parallelism
```

It rebuilds the database `pm_workflow_test` and the roles from every script in `infra/docker/postgres/init/`.
In CI the same tests run on the Testcontainers harness.

## A question to the submitter

A step whose template has `clarification` lets an assignee ask the submitting organisation
something without deciding (ADR-0014 D3). The module calls `requestClarification` from its own
route, after the same authorisation as a decision, and `reply` when the submitter answers. The
step stays open in the same cycle and its work item moves to the submitter. Where
`sla.pauseOn` names `request_clarification`, the clock stops: timers wait as `paused` and go on
with the business time that was left. The questions and answers are kept on the step,
append-only in the database. An assignee may decide without waiting.

## Delegation

A person hands their steps to a colleague of the same company, with an end date (ADR-0014 D2):
`POST /v1/projects/{projectId}/workflow/delegations` and
`DELETE /v1/projects/{projectId}/workflow/delegations/{id}`.

- Only one's own steps, and only to an active member of the project from the same company.
- Both people are judged when the delegate acts (Q-3, R-7). The delegate needs their own
  permission on the record. The person acted for must still be someone the module's resolver would
  hand the step to: role, outcome, discipline and place. A role change ends what they lend.
- A chain is followed for at most three hops (`domain/delegation.ts`).
- `workflow_delegation` is PRV. Another company's transaction, such as a submission that opens a
  reviewer's step, reads only the delegations in force through `workflow_delegations_in_force`.
- No work item is copied. My Work reads the delegators' items when it is asked
  (`delegated-work.ts`), so a start date, an end date and a revocation need no job and nothing can
  outlive a delegation or count as a second holder of a step. The delegate gets no notice when a
  step opens for their colleague.

Troubleshooting: "the delegate cannot decide" is answered by the audit rows `workflow.delegated`
and `workflow.delegation_revoked` on the project, then by the dates (days in the UAE), the template
key, the delegate's own role, and whether the person acted for may still decide that record.
