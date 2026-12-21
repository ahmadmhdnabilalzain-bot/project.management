# Design: client decisions and selections log, and the owner Monday brief (R1)

- **Status:** Draft, written by a worker session for the leader (branch `claude/p4-design-client-decisions`). Implementers follow it slice by slice (section 11).
- **Upgrades:** U-73 (client decisions and selections log) and U-70 (owner Monday brief). Both serve L-045: the owner sees what waits on them and why it matters.
- **Home (proposed, Q-CD1):** the log is a sub-module `decisions` of the spec 02 `document-control` module, next to RFIs and submittals, because most decisions start from an RFI, a submittal or a minutes item. The brief is a report kind of the spec 01 dashboards and scheduled reports design (PR #76). It adds no scheduler of its own.
- **Ledger:** L-045 (owner dashboard, what waits for the owner), L-039 (commercial values follow the contract, site status follows the project), L-041 (cross-party blockers, in-app first, chat is not a formal notice), L-043 (the host is the consultant or the project owner), L-048 (assistant reads as the asking user, AI is opt-in), L-050 (material samples and approved samples).
- **Research it builds on:** `docs/product/research/uae-owner-oversight-variations-delays.md` (what the owner is shown, delay causes) and `docs/product/research/uae-g10-project-organisation.md` (who raises what to whom).
- **Decisions and designs it builds on, all read from their PR branches and consumed through ports, never redefined:** ADR-0005 and its Amendments (table classes, `CON`, `GRT`, PR #62), ADR-0013 (outbox), ADR-0014 (engine, PR #43), ADR-0015 (notifications and My Work, PR #59), ADR-0017 (document jobs, PR #60), ADR-0008 Amendment 2 (assistant, AI narration, PR #85), the variations, deviations and owner approvals design (PR #83), the dashboards and scheduled reports design (PR #76), the cross-party blocker register (PR #84, `docs/design/blocker-register.md`), the document control design (PR #69), the material samples design (PR #94), the live progress report design (`docs/design/live-progress-report.md`), the meetings design (`docs/design/03-meetings-and-daily-logs.md`) and the quality design (`docs/design/04-quality.md`).
- **Leader rulings applied (2026-12-07):** R1 camelCase JSON and snake_case columns. R2 `row_version`, `If-Match`, `rowVersion` and an ETag. R3 409 only for `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`, every other business rule is 422 with its own code. R4 a hidden or missing path id is 404 `NOT_FOUND`, a body id is 422 `REFERENCE_INVALID`, authorisation is 403 `FORBIDDEN`. R5 project routes under `/v1/projects/{projectId}/`. R6 the platform idempotency store. R7 anything derived from a CON record is CON and no money sits outside CON. R8 reuse the shared pieces (`NumberingService`, the money guard `MONEY_IN_TEXT`, `Blockers`, the engine). R9 one class per table, with a `security_invoker` `UNION ALL` view for readers that need two classes, and R9-GRT for grant-scoped families.
- **Not covered:** the user interface layouts, the AI narration of the brief (R5, section 7.9 only states the limits), the valuation of a decision's cost effect (a decision stores no money, section 1.3), the variation workflow itself (PR #83), and a contract notice or instruction (spec 02 correspondence).

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 1. Scope and deferrals

### 1.1 What the owner asked for

Owners delay projects by deciding late. Finish selections, design choices and answers the contractor needs all wait on the owner side, and nobody sees the cost of waiting until the site stops. L-045 says the owner's dashboard shows what is raised to the owner and what is late and why. Two things follow:

1. **A decisions and selections log (U-73).** Every open decision has a due date derived from the programme, the options, the effect of deciding late, and the record of what was chosen. An overdue decision becomes a visible blocker with the owner as the cause (L-041).
2. **An owner Monday brief (U-70).** A weekly digest of the owner dashboard, delivered in the app first, so a director who does not open the app daily still sees what waits on them, how far the programme is from handover, and who is causing delay.

### 1.2 Scope by release

| Capability | Release | Notes |
| --- | --- | --- |
| Decision request raised by the consultant, PMC or main contractor, addressed to the owner side, with a programme-derived due date, options, effect of a late decision, links and attachments | **R1** | Sections 2 and 3 |
| Selection of an option (or a text answer) by the owner side through the engine, with an optional signature | **R1** | Section 3 |
| Finish options linked to rows of the WSH approved-samples register, selectable only while the register row is current | **R1** | Section 2.8, depends on PR #94 |
| Overdue decision raises a blocker with cause `owner`, and resolves it when decided | **R1** | Section 4 |
| Decisions widget (id requested from PR #76, written `Wdec` below), My Work items, notifications, assistant reads | **R1** | Section 5 |
| Monday brief as a report kind of the schedule engine, money-free, PDF, in-app first, S0 email | **R1** | Section 7 |
| Commercial appendix of the brief (main-contract variation amounts, contract parties only) | R1 if ADR-0005 Amendment 4 and the ADR-0017 contract templates are on `main` when slice B5 starts, otherwise R2 | Section 7.8, question Q-CD10 |
| Subcontractor raising a decision directly | Out. The main contractor raises it on the subcontractor's behalf | Section 2.3, rule R-CD-2 |
| Effect of a late decision applied to a claim for time or money | R2 | A late decision is a recorded fact and never a finding of entitlement (rule R-CD-8). EOT and variation claims stay in PR #83 |
| Native in-app rendering of the brief from its snapshot | Later | The render snapshot is readable by the worker only (ADR-0017 D7). Question Q-CD5 |
| AI narration of the brief | R5 | Off by default, section 7.9 |
| Free email recipients, record-only parties as recipients | Out | Platform users on the project only, as in PR #76 section 6.2 |

### 1.3 Money and time, per L-039

| Fact | Class | Who sees it |
| --- | --- | --- |
| Decision title, category, options, due date, status, who is asked, declared effect on the programme, `hasCostIfLate` flag | GRT (`record_type = 'client_decision'`) | Organisations that hold a grant on the decision (section 2.9) |
| The selected option and the owner's note | GRT | The same grantees |
| The cost of an option or of deciding late | **Not stored here.** At most the boolean `has_cost_if_late` | Nobody learns a price from a decision |
| A priced quotation for an option | Never attached to a decision. It belongs to the variation (PR #83, CON) | Contract parties |
| The blocker raised by an overdue decision | WSH or GRT row of the blocker design (section 4) | Per the blocker visibility contract: the blocked and the blocking organisations, and project oversight |
| The brief | A `commercialScope: none` document job in R1 | The recipient only |

Four consequences shape the design:

1. **No table here has a `*_minor` column or a `currency` column.** The fitness test of ADR-0005 Amendment 4 would fail the build, and so does a test of this design (AC-CD-3).
2. **A decision's cost effect is a `hasCost`-style flag only (R7).** The record holds the boolean `has_cost_if_late` and nothing else about cost.
3. **Money is refused in free text and in files.** Every free-text field calls the one platform guard `MoneyGuard.check(field, text)` (`docs/api/conventions.md` section 7.8), which answers `422 MONEY_IN_TEXT` with `params.field` before any state change. This module writes no guard of its own. A file declared as containing prices is refused (section 2.8). Both are guard rails, and the structural rule above is the control.
4. **A decision is not a contract notice, an instruction or a variation.** It records a choice and who made it. If the choice changes scope, price or time under the contract, it becomes a variation (section 1.4), which is where the money rules apply.

### 1.4 The boundary with PR #83 (variations, deviations, owner approvals)

PR #83 owns variations, specification deviations, EOT claims and **the owner's approval of those records**, including the queue "waiting for the owner" (`GET /owner-approvals`) and the approval queue widget W32. This log **does not approve variations or deviations and does not duplicate that queue**. It covers choices the owner makes **inside the contract**, where nobody is asking to change the contract.

| This log (U-73) | PR #83 |
| --- | --- |
| Choose the lobby floor tile from three approved options. The allowance covers all three | The owner picks an imported marble that the BOQ does not include and the price rises: a **variation** |
| Choose the colour of the external cladding from the consultant's palette | The contractor proposes a different cladding system than specified: a **deviation** (substitution request) |
| Decide which of two lobby layouts goes ahead. Both fit the approved drawings | The owner adds a gate house that is not in the drawings: a **variation** (owner request) |
| Confirm the landscape scheme before the contractor orders plants | The consultant instructs a change that exceeds the Engineer's authority, so the owner must approve it: an **owner approval** of a variation |
| Answer "which sanitary-ware brand does the owner prefer" so a submittal can proceed | The contractor reports that the installed tiles differ from the approved sample: a **deviation** (`sample_mismatch`, PR #94) |
| Confirm door hardware finish. The answer decides when the hardware is ordered | A delay caused by heavy rain: an **EOT claim** |

The rules that keep the line sharp:

- **R-CD-1.** This module never creates a variation, a deviation or an EOT claim and never writes an owner approval. It stores a **link** (section 2.6) from the decision to the record. The link points one way, from this GRT row to the WSH variation or deviation row, and never to a CON row (R7).
- **When a decision becomes a variation.** If the owner selects an option that costs more or takes longer than the contract covers, the requester raises a variation through the variations module's own routes, and links it to the decision with relation `resulted_in`. The log shows "variation VAR-CTR1-004 raised from this decision" and nothing about its price. The variation's own approval, including the owner's approval above the Engineer's authority, stays in PR #83 and appears in the approval queue (W32), not here.
- **A change of mind after a decision.** A decided decision is final. The owner side may raise a new decision that supersedes it (section 3.5). The UI prompts "Work already ordered? Raise a variation" when the affected organisation has marked work as started. The prompt creates nothing.
- **No double counting.** A record that the owner must approve (variation, deviation, EOT acceptance) is never also a decision. The decision categories (section 2.3) exclude them, and the module refuses a source of those kinds (`DECISION_SOURCE_KIND_INVALID`).
- **Queue.** The owner's single list "everything waiting for me" is My Work (W01), which shows engine work items from both modules. The dashboards show decisions in `Wdec` and the owner's approvals in the approval queue W32, and the brief shows both under "Needs your attention" (section 7.4). Merging them into one widget is question Q-CD7.

### 1.5 Boundaries with other designs

| Design | What it owns | What this design does |
| --- | --- | --- |
| Document control (PR #69) | RFIs, submittals, instructions, baseline sets | A decision may start from an RFI or a submittal (`source_kind`). It never answers the RFI and never closes a submittal. `ClientDecisions.forRecord` (section 5.1) lets document control show "decision DEC-... pending" next to the RFI |
| Material samples (PR #94) | The sample submittal, its approval, the gallery, custody, the installed-material check | A finish option links a row of the WSH `approved_samples` register, read through `ApprovedSamples.get`. It creates no sample record and widens no grant |
| Blocker register (PR #84) | The blocker entity, its visibility contract, the `Blockers` port | The module calls `raise` and `resolve`. It asks for a new source kind (section 4.2) and keeps no local blocker register |
| Dashboards (PR #76) | Widgets, schedules, per-recipient runs, the Reports list | Adds the widget `Wdec` and one report kind. It adds no schedule table and no delivery path (section 7) |
| Progress (`live-progress-report.md`) | Baseline, planned dates, milestones, delay and progress alerts | Reads planned start dates to derive due dates. Owns no programme data |
| Meetings (`03-meetings-and-daily-logs.md`) | Minutes and actions | A minutes item may start a decision (`source_kind = meeting_item`). The brief reads `LatestMinutes.get` |

## 2. Data model: the decisions log

### 2.1 Conventions

- **Code layout.** A sub-module `decisions` of `document-control` in `apps/api/src/modules/document-control/decisions/`, following Standards section 2: transport, application, domain, infrastructure. Domain code is pure: the state guards, the due-date derivation, the effect computation, the option and sample gate. Other modules reach it only through its ports and events (section 5).
- **Tables** are plural `snake_case`. Ids are `uuid`. Every table carries the common envelope (`tenant_id`, `project_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version`) and `ENABLE` plus `FORCE ROW LEVEL SECURITY`. Foreign keys are composite and start with `tenant_id`. Enums are `text` with `CHECK`.
- **Free text** is `title_en` and `title_ar` (at least one non-blank) or one `body` plus `lang`. Every free-text field on these rows calls `MoneyGuard.check(field, text)` and answers `422 MONEY_IN_TEXT` with `params.field`.
- **Numbers.** `NumberingService.allocateNumber(tx, { recordType: 'client_decision', projectId })` with the pattern `DEC-{PROJ}-{SEQ:4}`, registered at boot. The prefix `DEC-` is free in the integration map prefix table (section 3.4 of `INTEGRATION_MAP.md`, checked in this branch). The number is allocated at **submission**, so a draft shows `draft_ref` (as in the document-control design). A withdrawn decision keeps its number, and numbers are never reused.
- **Dates and time.** Dates are `date` in the project calendar (`Asia/Dubai`). Instants are `timestamptz`. All date logic uses an injected clock and the calendar service (spec 01 section 6.6), never a weekend or holiday rule of its own.
- **Concurrency.** Every update is `UPDATE ... SET row_version = row_version + 1 WHERE id = $1 AND row_version = $2`, a zero-row result is `409 STALE_VERSION`. On the wire the client sends `If-Match` and reads `rowVersion` and the ETag.
- **Grants.** Written only through the `SECURITY DEFINER` functions of ADR-0005 Amendment 2 (`grantRecordParty`, `revokeRecordParty`). This module never writes `record_party_grant`. Roles are `originator`, `addressee`, `reviewer` and `copy`.

### 2.2 Table registry (one class each, R9)

| Table | Class | Policy shape | Holds |
| --- | --- | --- | --- |
| `client_decisions` | **GRT** (`record_type = 'client_decision'`) | `tenant_project_scope` (permissive: tenant and project equal the session variables) AND `grt_record_grant` (restrictive: a `record_party_grant` row for this record and `app.party_org_id`). **Grant-only, no `OR` and no `owner_org_id` branch**: the originator's grant is written in the create transaction (section 3.2) | The decision |
| `client_decision_options` | GRT child | Same, keyed on the parent decision | The options |
| `client_decision_links` | GRT child | Same | Links to related records (plain ids, no foreign key across modules) |
| `client_decision_updates` | GRT child, append-only | Same, plus a trigger that refuses `UPDATE`, `DELETE` and `TRUNCATE` for every role | The history: submissions, re-dates, returns, decisions, overdue marks |
| `client_decision_settings` | **TEN** (project scoped) | Tenant and project equal the session variables. Written by a tenant or project administrator, read by the policy service and the module | Per-project defaults (section 2.5) |

**Role binding.** The permissive project policy and the restrictive class policies are explicitly `TO pm_app`, and the participant comes from `app.participant_id`. The only other role with a policy is `pm_decisions_job` (section 4.1a), with named tenant-and-project-only policies on `client_decisions` (SELECT and UPDATE) and on `client_decision_updates` (INSERT). The table-class fitness rule refuses a second PERMISSIVE policy beside `tenant_project_scope` unless it is on the reviewed policy allow-list, so the migration slice adds these three there with their reasons.

There is **no WSH table and no CON table in this design**, so no policy has an `OR` and no WSH row refers to a GRT row. The only foreign keys are GRT to GRT inside this family and composite keys to platform tables (organisations, participants, WBS and LBS nodes). Every id that points to another module's record (RFI, submittal, minutes item, variation, deviation, blocker, sample) is a plain `uuid`, validated through the owner's port at write time (the pattern of the variations design for `instruction_id`).

**Readers that need two classes.** The assistant, search hydration and the dashboards read through the owning module's port, never through a join across classes. A `security_invoker` `UNION ALL` view is needed only where two tables of one family exist, and none does here.

**Fitness tests** (registered in the Amendment 4 fitness registry): (1) every table above is registered with its class; (2) no table in the family has a column that matches `*_minor`, `currency` or `*_amount`; (3) no column of this family stores the id of a CON record, and the `linked_kind` allow-list (section 2.6) contains no type that the registry classes as CON; (4) every policy has `FORCE ROW LEVEL SECURITY` and no `OR`; (5) the role `pm_decisions_job`, its three named policies (by name and command), its column grant and its `INSERT` grant are registered, the registry test fails if the grant is widened beyond the derived columns, and a test asserts the role has **no `INSERT` and no `DELETE` on `client_decisions`**; (6) `client_decision_updates` refuses `UPDATE`, `DELETE` and `TRUNCATE` for `pm_app`, `pm_migrator` and a superuser in replica mode.

### 2.3 `client_decisions`

| Column | Type | Notes |
| --- | --- | --- |
| `ref` | text NULL | `DEC-<project>-<seq>`. Allocated at submission. Unique `(tenant_id, project_id, ref) WHERE ref IS NOT NULL` |
| `title_en`, `title_ar` | text | At least one non-blank. S0, used in work items and notifications. Guard `MONEY_IN_TEXT` |
| `category` | text | `finish_selection`, `design_choice`, `scope_choice`, `information_needed`, `other`. **Variation, deviation and EOT are not categories** (rule R-CD-1) |
| `response_kind` | text | `choice` (the owner side selects one option, at least two exist) or `answer` (the owner side answers in text, no options). `information_needed` defaults to `answer`, the others to `choice` |
| `description`, `lang` | text, text | What is needed and why. Guard `MONEY_IN_TEXT` |
| `source_kind` | text | `rfi`, `submittal`, `meeting_item`, `manual`. Anything else is `422 DECISION_SOURCE_KIND_INVALID` |
| `source_ref_id` | uuid NULL | The originating record. NOT NULL unless `source_kind = 'manual'` (CHECK). Validated through the owning port. No foreign key |
| `raised_by_participant_id`, `raised_by_org_id` | uuid | The requester. `owner_org_id = raised_by_org_id`. Taken from the session, never from the body |
| `affected_org_id` | uuid | The organisation whose work waits. It defaults to the requester when the requester is the main contractor. A consultant or PMC names the organisation affected. **A main contractor may name its own subcontractor** (rule R-CD-2) |
| `addressed_org_id` | uuid | The organisation asked to decide. The addressee set and the holders of `client_decision:approve` are **the same set**: a participant of party type `developer` or `pmc` (the ceilings of section 8) that has at least one user holding the string. Both map to the cause class `owner` in the blocker design (section 2.2a there). Otherwise `422 DECISION_ADDRESSEE_NOT_OWNER_SIDE`, or `422 DECISION_ADDRESSEE_NO_APPROVER` when the organisation has no user who can decide. The cost consultant holds no `approve` and is never an addressee. CHECK `addressed_org_id <> affected_org_id` |
| `addressed_role` | text NULL | An optional role hint, as for an RFI. The assignee rule resolves from the organisation |
| `wbs_node_id` | uuid NULL | The activity that waits for the decision. Drives the due date (section 2.4) |
| `location_node_id`, `discipline_id` | uuid NULL | Where and which trade. Used by A3 and A4 and by the dashboards |
| `milestone_id` | uuid NULL | The progress milestone the decision gates, if any |
| `lead_time_working_days` | integer NULL | The time between the decision and the start of the dependent work (ordering, fabrication, approvals). CHECK 0 to 365 |
| `due_on` | date NOT NULL | The latest date by which the decision must be made for the programme to hold. Section 2.4 |
| `due_basis` | text | `programme_derived` or `manual` |
| `due_reason_code` | text NULL | Required when `due_basis = 'manual'`: `no_programme_link`, `agreed_in_meeting`, `authority_deadline`, `contract_deadline`, `other` |
| `baseline_id`, `activity_planned_start` | uuid NULL, date NULL | The locked baseline and the planned start that the derived date used, kept so the date can be explained and recomputed |
| `effect_areas` | text[] | Subset of `programme`, `cost`, `quality`, `safety`, `authority` (CHECK `<@`). At least one |
| `critical_to_handover` | boolean NOT NULL DEFAULT false | The requester's **declaration** that a late decision moves the handover date. R1 has no scheduling engine, so this is declared and never computed (section 2.7) |
| `slip_days_per_day_late` | numeric(3,1) NOT NULL DEFAULT 0 | CHECK 0 to 5. The declared days of programme slip per working day of lateness. 0 when the decision is not critical |
| `has_cost_if_late` | boolean NOT NULL DEFAULT false | A flag only. A person who sets it is told that a claim goes through a variation (PR #83). Nothing money-related is stored |
| `late_effect_text`, `late_effect_lang` | text NULL | "If this is decided after the due date the ceiling subcontractor cannot start". Guard `MONEY_IN_TEXT`. Required at submission (`VALIDATION_FAILED`), so the owner always reads why the date matters |
| `status` | text | `draft`, `open`, `returned`, `decided`, `withdrawn`. Section 3.1 |
| `selected_option_id` | uuid NULL | For `choice`. Composite FK to `client_decision_options` |
| `decision_note`, `decision_note_lang` | text NULL | The owner's note, or the text answer for `answer`. Guard `MONEY_IN_TEXT` |
| `selected_sample_ref` | text NULL | The sample reference of the approved revision at the time of the decision (section 2.8) |
| `decided_at`, `decided_by_participant_id`, `decided_for_org_id` | | Written in the engine transaction by the state handler |
| `decided_late_working_days` | integer NULL | Working days between `due_on` and the decision, 0 when on time. **Immutable once set** (rule R-CD-7) |
| `overdue_since` | timestamptz NULL | Set by the engine breach consumer, cleared on return or decision. The single source of "overdue" (section 4.1) |
| `blocker_id` | uuid NULL | The platform blocker raised for an overdue decision. Plain id, no foreign key (as `rfis.blocker_id`) |
| `supersedes_decision_id`, `superseded_by_decision_id` | uuid NULL | Section 3.5. Composite FK inside the family |
| `workflow_instance_id`, `workflow_cycle` | uuid NULL, integer NULL | The current engine instance and cycle. No foreign key (ADR-0014 D1) |

Constraints: `UNIQUE (tenant_id, id)`, `UNIQUE (tenant_id, project_id, ref) WHERE ref IS NOT NULL`. A `CHECK` ties the decided state to its content: `status <> 'decided' OR (response_kind = 'choice' AND selected_option_id IS NOT NULL) OR (response_kind = 'answer' AND decision_note IS NOT NULL)`. Indexes: `(tenant_id, project_id, status, due_on)`, `(tenant_id, project_id, addressed_org_id, status)`, `(tenant_id, project_id, affected_org_id, status)`, `(tenant_id, project_id, due_on) WHERE status = 'open'`, `(tenant_id, project_id, overdue_since) WHERE overdue_since IS NOT NULL`.

### 2.4 How the due date is derived from the programme

"Due date derived from programme need" means the date is **computed from the baseline**, not typed, whenever the decision is tied to an activity.

```text
need_date  = planned_start(activity)                      # locked baseline, progress module
due_on     = need_date − lead_time_working_days           # calendar service, working days
```

1. The requester picks the dependent activity (`wbs_node_id`) and the lead time. The default lead time comes from `client_decision_settings.default_lead_time_working_days`, an editable **product default** (UNVERIFIED, no source gives a UAE norm for fit-out lead times).
2. The module reads `planned_start` through the port `BaselineDates.forActivities(viewer, wbsNodeIds)` (a request to the progress design, section 12) and subtracts the lead time with the calendar service. The calendar service of spec 01 section 6.6 documents `addBusinessTime` and `businessTimeBetween`. Subtracting working days is **not documented there**, so the design asks for `subtractBusinessTime(date, n)` (section 12). If the baseline has no planned start for the activity, the date is **manual**.
3. `due_basis = 'programme_derived'` stores `baseline_id` and `activity_planned_start`, so "due 12 Jan because the activity starts 2 Mar and the lead time is 35 working days" can be shown to the owner.
4. A **manual** date needs a `due_reason_code`, so a due date typed from nowhere is visible as such (`422 DECISION_DUE_REASON_REQUIRED`).
5. **Re-derivation.** When a new baseline is locked (the existing event `baseline_programme.locked.v1` of the progress design), the consumer recomputes every `programme_derived` decision in `draft`, `open` or `returned`. A date that moves **earlier** is applied and the addressee is notified. A date that moves **later** is applied and recorded as a `client_decision_updates` row with reason `baseline_revised`, visible to the addressee. The consumer then re-plans the engine step (D10 re-planning, `workflow.replanned.v1`) so the clock follows the date.
6. **Re-dating by a person** is `POST .../{decisionId}/redate` with a reason code. Moving the date **later** needs a reason (`422 DECISION_REDATE_REASON_REQUIRED`) and is shown to the addressee in the history, so the requester cannot quietly hide lateness. Moving it earlier is free. A decided decision cannot be re-dated.
7. **Rule R-CD-3.** The due date is the **programme need date**. It is never extended because the owner side has not looked at the decision. A resubmission after a return keeps the same `due_on` (section 3.3 explains how the engine step avoids being born overdue).

### 2.5 `client_decision_settings` (class TEN, project scoped)

| Column | Default | Meaning |
| --- | --- | --- |
| `default_lead_time_working_days` | 10 | Proposed when a requester has not entered one (product default, UNVERIFIED) |
| `min_response_working_days` | 2 | The shortest time the owner side gets after a submission or resubmission before the engine step is due (section 3.3) |
| `signature_required` | false | When true, the owner's selection needs a signature event (PR #72). Default off because a selection is a coordination record, not a contract instruction |
| `reminder_offsets_working_days` | `{5, 2, 0}` | Reminder offsets before the due date, passed to the engine template |

### 2.6 `client_decision_options` and `client_decision_links`

**`client_decision_options`** (GRT child). One row per option of a `choice` decision, at most 10.

| Column | Type | Notes |
| --- | --- | --- |
| `decision_id`, `option_no` | uuid, integer | `option_no` 1 to 10, unique per decision |
| `label_en`, `label_ar` | text | At least one non-blank, at most 120 characters. S0. Guard `MONEY_IN_TEXT` |
| `description`, `lang` | text NULL | Guard `MONEY_IN_TEXT` |
| `recommended` | boolean NOT NULL DEFAULT false | At most one per decision (partial unique index). The consultant's recommendation, shown to the owner. It decides nothing |
| `approved_sample_id` | uuid NULL | A row of the **WSH `approved_samples` register** of PR #94 that this option corresponds to. Plain id, validated through `ApprovedSamples.get` in the caller's scope (section 2.8). **Never a GRT submittal id**: the owner holds no grant on a submittal (L-050) |

A decision needs at least two options to be submitted when `response_kind = 'choice'` (`422 DECISION_OPTIONS_REQUIRED`), none when it is `answer`. Options are editable only in `draft` and `returned`. After a decision they are frozen.

**`client_decision_links`** (GRT child). The records that explain, raised or resulted from the decision.

| Column | Type | Notes |
| --- | --- | --- |
| `decision_id` | uuid | |
| `linked_kind` | text | CHECK in `rfi`, `submittal`, `meeting_item`, `drawing_revision`, `variation`, `deviation`. One constant in `packages/contracts`. A CON type (variation commercial, subcontract variation, IPC, EOT cost, BOQ price) is never on it |
| `linked_id` | uuid | A plain id. For `variation` and `deviation` it is the **WSH row**, never the CON half |
| `relation` | text | `raised_from` (the source), `related`, `answers` (an RFI the decision answers), `resulted_in` (a variation or deviation raised because of the decision) |
| `linked_by`, `linked_at` | | |

Validation runs through the owning module's port in the caller's session: a hidden or missing id is `422 REFERENCE_INVALID` with the same body as a missing one (R4). Linking `resulted_in` to a variation requires that the variation is visible to the caller.

### 2.7 The effect of deciding late

The owner has to see why the date matters. The effect is **declared by the requester and computed from dates only**. R1 has no scheduling engine (R2), so the system does not know the critical path. It never says it does.

| Item | Source | Shown as |
| --- | --- | --- |
| `daysLate` | Working days from `due_on` to today (open) or to `decided_at` (decided), by the calendar service. 0 when on time | "3 working days late" |
| `declaredSlipDays` | `ceil(daysLate × slip_days_per_day_late)` when `critical_to_handover`, else 0 | "Declared effect on handover: about 3 days. Declared by the consultant, not scheduled" |
| `effectAreas` | `effect_areas` | Chips: programme, cost, quality, safety, authority |
| `hasCostIfLate` | flag | "May cost money if late". No amount |
| `lateEffectText` | free text | The requester's one-sentence reason |

Rules:

- **R-CD-4.** The module labels every effect figure **declared, not computed** in the API (`effectBasis: 'declared'`), the PDF and the UI.
- **R-CD-5.** **Effects are never summed.** Two late decisions on parallel paths do not add up to the sum of their slips. Lists and the brief show each, and a summary shows the **maximum** declared slip and the count, never a total. A test asserts that no response and no brief row contains a total of slip days (AC-CD-12).
- **R-CD-6.** The effect is computed at read time from `due_on` and the injected clock. Only the final lateness of a decided decision is stored, in `decided_late_working_days`.
- **R-CD-7.** `decided_late_working_days` is immutable once set. It is a recorded fact for the later R2 evidence chain.
- **R-CD-8.** A late decision is **never** a finding of entitlement. The log records that a decision was late and by how much. Whether it entitles the contractor to time or money is decided in an EOT claim or a variation (PR #83). No response field and no text says otherwise, and the UI says "recorded fact, not a finding".

### 2.8 Attachments and material samples

**Attachments** go through ADR-0007 (L-016), on the GRT decision through the attachments `grt_` sibling, with these roles only:

| Role | Used for |
| --- | --- |
| `option_image` | A photo or render of an option |
| `option_datasheet` | A brochure or data sheet. The uploader declares `containsPrices = false` |
| `decision_support` | A drawing, mark-up or comparison that helps the owner decide |
| `decision_record` | The owner's signed confirmation, a letter or a minute extract, attached to the selected option or the decision |

- A file the uploader declares as containing prices is refused with `422 DECISION_ATTACHMENT_ROLE_NOT_ALLOWED`. The file belongs to the variation (PR #83 section 8, document-control file classification). The declaration is **declared, not detected**, which is a stated limit (VP-CD-3).
- The submit guard requires every attachment to be in state `ready` (E-04). A file that fails the malware scan blocks submission.
- **Selected option with attachments.** The selected option's files stay readable by every grantee. Selecting an option does not move or copy a file. The `decision_record` file is attached to the decision itself and is the evidence of the owner's selection.

**Finish selections link to approved material samples** (L-050, PR #94):

- An option may carry `approved_sample_id`, a row of the WSH register `approved_samples` (PR #94 MS-2: the client side sees approved samples through that deliberate publication, and nothing before approval). The module reads it through `ApprovedSamples.get(sampleId)` under the caller's scope. A missing or hidden id is `422 REFERENCE_INVALID`. **No grant is widened** to let the owner see a submittal under review.
- **Only a `current` register row can be selected.** At the time of the decision the module re-reads the register status. An option whose sample is `superseded` or `withdrawn` cannot be selected (`422 DECISION_SAMPLE_NOT_CURRENT`), and the UI shows why.
- When the owner selects a sample-linked option, the module copies the register **reference** (`ref`, and the current version number) into `selected_sample_ref` for the record. It copies no manufacturer, model or colour, because those stay in the register.
- **There is no "sample in review" case.** A sample that is not yet approved is not in the register, so it cannot be linked. Where the owner must choose among finishes before a sample is approved, the options are plain options without a link. The selection does not approve anything: the consultant's approval of the sample runs unchanged in document control, and the later approved sample appears in the register by itself.
- A mismatch found later on site between the approved sample and the installed material is a **deviation** (PR #94, PR #83), not a decision.

### 2.9 Who sees a decision (grants)

A decision is GRT, like an RFI. At submission the module writes grants through `grantRecordParty`, in the same transaction:

| Grantee | Role | Why |
| --- | --- | --- |
| The requester's organisation | `originator` | Owns it |
| The addressed organisation | `addressee` | Must decide |
| The affected organisation and, when it is a subcontractor, the main contractor | `copy` | The work that waits, and the party that manages it |
| Every organisation of party type `developer` or `pmc` on the project | `copy` (or `reviewer`) | Client oversight (L-041). The same rule as the minutes distribution of the meetings design |
| The lead and supervision consultants | `copy` | They advise on the options and need to see overdue items |
| Others the originator adds through `POST .../grants` | `copy` | Limited to organisations on the project. The tenancy function checks the originator grant |

A subcontractor that is the affected organisation sees the decision it waits for, with its title and due date, but **never a price**, because none exists in the record. A late-joining developer-class participant receives a backfill grant. A party that holds no grant gets `404 NOT_FOUND` on the record and sees nothing in a list, count, search hit, work item or notification (R4, AC-CD-1).

## 3. Lifecycle and the engine

### 3.1 States

```mermaid
stateDiagram-v2
    [*] --> Draft: create
    Draft --> Open: submit
    Open --> Open: reminder, escalation, clarification
    Open --> Decided: owner side selects or answers
    Open --> Returned: owner side asks for different options
    Returned --> Open: resubmit
    Open --> Withdrawn: requester withdraws
    Returned --> Withdrawn: requester withdraws
    Draft --> Withdrawn: requester discards
    Decided --> [*]
    Withdrawn --> [*]
```

**Overdue is not a state.** It is `open` with `overdue_since` set by the engine breach event (section 4.1). A decided decision is final (section 3.5).

### 3.2 Transitions

| Transition | Permission and ABAC | Guards | Effects |
| --- | --- | --- | --- |
| Create | `client_decision:create` (A1, A2) | The caller's organisation is the consultant, PMC or main contractor class (rule R-CD-2). Body ids resolve in the caller's view (`REFERENCE_INVALID`) | Draft with `draft_ref`. **The originator grant is written in this transaction** through `grantRecordParty`, so the grant-only policy shows the creator their own draft. Audit |
| Edit | `client_decision:edit` (originator rule) | Status `draft` or `returned`. `If-Match` | Updates. Money guard on text |
| Submit | `client_decision:submit` (A1, A2) | Section 3.3 submit guards | `ref` allocated. Grants written. Engine instance `02.client_decision` started. Work item for the addressee. Audit. Outbox `client_decision.submitted.v1` |
| Reply to clarification | `client_decision:edit` (originator rule) | Engine step holds a `request_clarification` | The module calls the engine `reply` (ER-2). Clock resumes |
| Decide | Engine decision `approved` on step `decide`: `client_decision:approve` (addressee rule, A6) | A selected option for `choice`, a text answer for `answer`. Register sample `current`. Money guard on the note | Handler sets `decided`, option, note, `decided_late_working_days`, closes the blocker (section 4). Audit. Outbox |
| Ask for different options | Engine decision `revise_and_resubmit` with a required comment (`COMMENT_REQUIRED`) | Comment present | Handler sets `returned`. The ball goes to the requester. Blocker resolved with reason `returned` |
| Ask a question | Engine outcome `request_clarification` (not a decision) | Once per cycle (ER-2) | The step stays open, the ball moves to the requester, the clock pauses |
| Resubmit | `client_decision:submit` (originator rule) | Status `returned`. Options valid again | New engine cycle. `due_on` unchanged (R-CD-3) |
| Withdraw | `client_decision:close` (originator rule) | Status `draft`, `open` or `returned`. A reason is required | `withdrawn`. Engine instance withdrawn. Blocker resolved with reason `withdrawn`. Audit |
| Supersede | `client_decision:create` (originator rule or addressee rule) | Status `decided`. Section 3.5 | New draft linked both ways |

**Originators (rule R-CD-2).** A decision is raised only by the lead consultant, the supervision consultant, the owner-appointed `mep_consultant` (L-045), the PMC, the `main_contractor` and the `enabling_contractor` (its works also wait on the owner). A design sub-consultant is left out because the lead consultant raises on its behalf, and a subcontractor because the main contractor raises for it with `affected_org_id`. The owner-appointed MEP contractor is not listed because the party catalogue sources of this design define no separate type for it. If the catalogue adds one, it joins the contractor side of this list.

A **deemed outcome is never used**. A decision that the owner side does not make by the due date is overdue, escalated and visible, and it is **never** accepted by default (ADR-0014 D5: escalation never approves, and `allow_deemed` is never set on this template).

### 3.3 The engine template `02.client_decision`

Registered at boot (ADR-0014 D1). Facts are ids, enums and flags only: `categoryCode`, `responseKind`, `addressedOrgId`, `affectedOrgId`, `wbsNodeId`, `dueOn`, `criticalToHandover`, `hasCostIfLate`. No text, no amount.

| Step | Assignee rule | Permission | Outcomes | SLA and escalation |
| --- | --- | --- | --- | --- |
| `decide` | `role_in_participant`: the users of the addressed organisation holding `client_decision:approve` (A1, A2) | `client_decision:approve` | `approved`, `revise_and_resubmit` (comment required), `request_clarification` | **Due at the end of the last working day on or before `facts.dueOn`**, but not earlier than `min_response_working_days` after the step opens (ER-CD1, section 12). Reminders at the offsets of `client_decision_settings`. `escalation`: the addressed organisation's lead, then the developer project director, then the lead consultant. `pause_on: [request_clarification]`. Escalation never approves and never reassigns |

- **Why the engine is used.** The engine already gives assignees, delegation and out-of-office, reminders, escalation, the work-item projection, the notification decisions and an optional signature. A second clock would duplicate a legal-evidence mechanism.
- **Signature.** When `signature_required` is true, the `decide` step declares `signatureRequired` (PR #72) and the engine route takes a `signatureEventId`. The default is off.
- **State handler.** The module registers a `RecordStateHandler`, called inside the engine transaction. `onUnassignable` (ADR-0014 ER-6) routes to the **holders of the named permission** `client_decision:approve` in the addressed organisation's tenant administration (never to a hard-coded role), appends an `unassignable` update and notifies the requester (type `02.decision.unassignable`, class `deadline`) and the engine routes the ball to the addressed organisation's tenant admin, so the step never stalls unseen. It raises no blocker by itself, because the breach path of section 4 still applies at the due time. `onStepOpened` clears `overdue_since`. `onStepDecided` writes the selection, the note and `decided_late_working_days`. `onReturned` sets `returned`. `onClosed` sets `decided`. It never calls the engine write API and never calls another module's write API. It publishes events through the outbox.
- **Resubmission and the clock.** A resubmission starts a new cycle, and the engine step is due at `max(due_on, step open time + min_response_working_days)`. The decision **record** keeps `due_on`, so a decision resubmitted after the need date shows as late (its blocker `needed_by` is in the past) while the owner side still gets a fair minimum to answer before the engine marks the step overdue.
- **The decision itself** goes through the engine route `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` (body `outcome`, `comment`, `formData`, `signatureEventId`, headers `Idempotency-Key` and `If-Match`). This module adds no duplicate endpoint. `formData` carries `selectedOptionNo` for a `choice` (the template's Zod `formSchema` requires it for `approved`). A selected option whose register row is not `current` is `422 DECISION_SAMPLE_NOT_CURRENT`, raised by the template's guard hook.
- **Money guard on the owner's text.** The engine route runs `MoneyGuard.check` on the `comment` and on text `formData` of an instance with no `commercial` block, naming the field in `params.field` (request ER-CD2, section 12). The module has no handler re-check.

### 3.4 Submit guards

A decision can be submitted only when all hold, each with its own code:

1. `title` present, `description` present, `late_effect_text` present, at least one `effect_areas` value (`VALIDATION_FAILED` naming the field).
2. `addressed_org_id` is an owner-side participant (`DECISION_ADDRESSEE_NOT_OWNER_SIDE`), and differs from `affected_org_id`.
3. `choice`: two to ten options, each with a label (`DECISION_OPTIONS_REQUIRED`). `answer`: no options.
4. `due_on` is set and its basis is valid (`DECISION_DUE_REASON_REQUIRED`).
5. Every attachment is `ready` and none is declared priced.
6. The source record, if any, is visible to the caller.

A due date in the past is **allowed** at submission. The decision is then overdue as soon as the engine clock ticks, and the UI warns the requester before they submit.

### 3.5 Supersede and the effect on work already ordered

A decided decision is immutable. A change of mind is a new decision:

1. `POST .../{decisionId}/supersede` creates a draft with the same category, addressee and options, `supersedes_decision_id` set, and the effect text prefilled "Supersedes DEC-...". Either the originator or the addressee organisation may start it.
2. On submission of the new decision, the old one gets `superseded_by_decision_id`. Both stay visible, with the chain.
3. The UI asks "Has work already been ordered under the earlier decision?" and, if yes, offers "Raise a variation" (a link to the variations module's create route). The log creates nothing and links the variation `resulted_in` when the requester raises one.

## 4. An overdue decision raises a blocker

### 4.1 Detecting overdue

The engine step breach is the **single source of overdue**. When the `decide` step passes its due time the engine emits `workflow.sla_breached.v1` (E-02). A consumer of this module (idempotent through the ADR-0013 inbox, in `withTenant`) handles it. There is no second timer and no cross-tenant sweep. The grant-only policy hides decisions from a consumer that has no party binding, so this design **registers one job role** (section 4.1a).

### 4.1a The job role `pm_decisions_job` (R10 pattern)

The breach consumer and the re-derivation consumer (section 2.4) run in `withTenant` with **no party binding**. Under the grant-only policy they would see zero rows, update nothing and fail silently. Both therefore `SET LOCAL ROLE pm_decisions_job` inside their transaction:

- `pm_decisions_job` is `NOLOGIN` and `NOBYPASSRLS`. PostgreSQL takes one command per policy, so there is **one named policy per command**, each `TO pm_decisions_job` and each with **only the tenant and project predicates** from the `app.tenant_id` and `app.project_id` settings (P), and no grant or participant predicate:
  - `decisions_job_select` on `client_decisions`: `FOR SELECT USING (P)`;
  - `decisions_job_update` on `client_decisions`: `FOR UPDATE USING (P) WITH CHECK (P)`;
  - `decision_updates_job_insert` on `client_decision_updates`: `FOR INSERT WITH CHECK (P)`. The history table needs its own INSERT policy, because it has `FORCE ROW LEVEL SECURITY` and the append would otherwise fail.
- Its privileges are `SELECT` on `client_decisions`, `UPDATE` limited by a **column grant** to the derived columns (`overdue_since`, `due_on`, `due_basis`, `baseline_id`, `activity_planned_start`, `blocker_id`, `row_version`) and `INSERT` on `client_decision_updates`. It has **no `INSERT` and no `DELETE` on `client_decisions`**, and no privilege on any other table of the family. It can write no title, option, status, selection or grant.
- **`pm_app` never writes `blocker_id`.** Only this role writes it, in step (c) below.
- `Blockers.raise` cannot run under this role (it has no privilege on the blocker tables). The consumer therefore leaves the role for that one call, in a fixed order inside **one transaction**:
  1. under `SET LOCAL ROLE pm_decisions_job`, update the decision (`overdue_since`) and append the history row;
  2. `RESET ROLE`, then call `Blockers.raise` as the request context's `pm_app` with the decision's stored `raised_by_org_id` and `raised_by_participant_id` as the **attributed actor** (request BL-CD2, section 12);
  3. `SET LOCAL ROLE pm_decisions_job` again and write `blocker_id` and the `blocker_raised` history row.
- The role, its three policies (registered **by name and command**), its column grant and its `INSERT` grant are **registered in the fitness registry** (section 2.2).

### 4.2 Raising the blocker

On a breach of a `02.client_decision` instance the consumer, in one transaction:

1. under `pm_decisions_job`, sets `overdue_since = now()` on the decision and appends an `overdue` update;
2. after `RESET ROLE` (section 4.1a), calls `Blockers.raise(tx, input)` as `pm_app` with the stored requester as attributed actor and:

   | Blocker input | Value |
   | --- | --- |
   | `blockedOrgId` | `affected_org_id` |
   | `blockingOrgId` | `addressed_org_id` |
   | `reasonCategory` | `information_missing` for `information_needed`, `approval_pending` otherwise |
   | `title` | "Decision DEC-... overdue" (S0, built from the reference) |
   | `description` | none (no free text is copied) |
   | `locationId`, `wbsNodeId` | from the decision |
   | `neededBy` | `due_on` |
   | `impactLevel` | `stopped` when `critical_to_handover`, `high` when it has a `programme` effect, else `medium` |
   | `estimatedDelayDays` | `declaredSlipDays` at raise time, when critical |
   | `hasCost` | `has_cost_if_late` |
   | `source` | `{ kind: 'client_decision', refType: 'client_decision', refId: decisionId }` |

3. back under `pm_decisions_job`, stores the returned `blocker_id` on the decision and publishes `client_decision.overdue.v1`.

**The cause class is `owner`.** The blocker design takes the cause class from the **blocking participant's party type** (PR #84 section 2.2a), and the blocking organisation of a decision is always owner-side (section 2.3), which that table maps to `owner`. This design sets no cause class itself, and a test proves the result (section 9.2, T-CD-BL1). A blocker against a PMC is also `owner`, which is the owner's own record of who held the work.

**Two requests to the blocker design** (section 12) are needed before slice D4:

- **BL-CD1: a new source.** `client_decision` as a `source_kind`, and `client_decision` in the `source_ref_type` allow-list, with subject class **GRT**, so the blocker lives in `grt_blockers` and carries the subject's grant policy (PR #84 section 2.2b). The fitness test that the allow-list has no CON type continues to hold.
- **BL-CD2: a system actor.** `raise` today requires a user holding `blocker:create` whose organisation is the blocked organisation or acts for it. A breach consumer has no user. The request is a `raise` variant `actor: { kind: 'system', onBehalfOfParticipantId }` that evaluates the **party rules** as the stored requester's participant (the requester holds the `originator` grant, as the blocker design requires for a GRT subject) and skips the user-level string. The audit entry names the system actor and the participant. Without BL-CD2, the fallback is that the requester's organisation is asked to raise the blocker by hand (a work item), which defeats the point (question Q-CD3).

The raise is **convergent**: the blocker design's unique index on the source and the three organisations makes a repeated breach return the existing blocker with `created: false`.

### 4.3 Clearing the blocker

- **Decided.** The `onClosed` handler calls `Blockers.resolve(tx, { source, note: 'decided' })`. The blocker becomes `resolved` with basis `source_cleared`, and the blocked side confirms as for any blocker. `overdue_since` is cleared.
- **Returned.** The ball moved to the requester, so the owner side no longer holds the work. The handler resolves the blocker with note `returned`. If the resubmitted step breaches again, a new blocker is raised (the unique index covers open and resolved blockers only, so a closed one does not block a new raise).
- **Withdrawn.** The handler resolves the blocker with note `withdrawn`.
- **Re-dated later.** A re-date later than `overdue_since` does not clear it. Only a decision, a return or a withdrawal does.

### 4.4 What the owner and the others see

- The blocker appears in the blocker widget W35 and in "I am holding someone" for the owner side, and in "I am stopped" for the affected organisation (PR #84 section 8.1).
- It is counted by `Blockers.summary` under `causeClass = 'owner'`, which is how the brief's "delays by cause" shows the owner's own share (section 7.4, row 5).
- **Test case for AC-CD-6:** T-CD-BL1 in section 9.2 lists the exact fixture and assertions.

## 5. Ports, events, notifications, search, assistant

### 5.1 Ports

| Port | Direction | Contract |
| --- | --- | --- |
| `ClientDecisions.waiting(viewer, { projectId, scope: 'mine' \| 'organisation', limit })` | **Provided** (to the dashboards and the brief) | Open decisions the viewer or the viewer's organisation must decide. Rows: `decisionId`, `ref`, `title`, `category`, `dueOn`, `daysLate`, `overdue`, `declaredSlipDays`, `effectBasis: 'declared'`, `criticalToHandover`, `hasCostIfLate`, `affectedOrgId`, `raisedByOrgId`. At most 100 rows. S0 and S1 only |
| `ClientDecisions.summary(viewer, { projectId, asOf })` | **Provided** | `{ open, overdue, dueNext7Days, byCategory[], maxDeclaredSlipDays, oldestOverdueDays, decidedLateLast30Days }`. Computed **live under the viewer's grants**, never from a cross-organisation rollup. No total of slip days (R-CD-5) |
| `ClientDecisions.forRecord(viewer, recordRef)` | **Provided** (to document control, quality, variations) | Decisions linked to an RFI, submittal, variation or deviation that the viewer may see: `ref`, `status`, `dueOn`, `overdue`. Used for chips such as "decision DEC-... pending" |
| `Blockers.raise`, `Blockers.resolve` | Required | Section 4, requests BL-CD1 and BL-CD2 |
| `WorkflowEngine` (`start`, `resubmit`, `withdraw`, `replan`), `WorkItemSource`, `registerNotificationType` | Required | ADR-0014, ADR-0015. Requests ER-CD1 and ER-CD2 |
| `NumberingService.allocateNumber` | Required | Section 2.1 |
| `ApprovedSamples.get(sampleId)` | Required (PR #94) | Section 2.8. Reference, current version, status and responsible organisation of a register row |
| `BaselineDates.forActivities(viewer, wbsNodeIds)` | Required (request to the progress design) | Planned start, finish and the baseline id, scoped to the viewer |
| Calendar service (`addBusinessTime`, `businessTimeBetween`, `subtractBusinessTime`) | Required | Spec 01 section 6.6. Request for `subtractBusinessTime` |
| `ParticipantDirectory` | Required | Party types, to validate the addressee and map the cause class |
| `grantRecordParty`, `revokeRecordParty` | Required | ADR-0005 Amendment 2 |
| Attachments (ADR-0007) | Required | Section 2.8 |
| `DocumentJobs.submit` | Not used here | The brief uses it (section 7) |

### 5.2 Events (ADR-0013, thin)

All events are versioned, carry ids, codes, dates and counts only, and every field is annotated S0 or S1. No title, no text, no amount and no CON id.

| Event | Payload | Consumers |
| --- | --- | --- |
| `client_decision.submitted.v1` | `decisionId`, `categoryCode`, `dueOn`, `addressedOrgId`, `affectedOrgId`, `criticalToHandover`, `hasCostIfLate` | Planner, search |
| `client_decision.status_changed.v1` | `decisionId`, `from`, `to`, `dueOn`, `overdue` | Planner, search |
| `client_decision.decided.v1` | `decisionId`, `selectedOptionNo?`, `decidedLateWorkingDays`, `hasCostIfLate` | Document control (chip on the source RFI or submittal), search, planner |
| `client_decision.overdue.v1` | `decisionId`, `dueOn`, `daysLate`, `blockerId` | Planner, progress alerts (reads time only) |
| `client_decision.redated.v1` | `decisionId`, `fromDate`, `toDate`, `reasonCode` | Planner |

**Consumed:** `workflow.step_opened`, `workflow.sla_breached` (E-02), `workflow.closed`, `workflow.returned`, `workflow.replanned` (ADR-0014), `baseline_programme.locked.v1` (progress design, on `main`), `document.ready.v1` (E-04). Handlers are idempotent through the ADR-0013 inbox.

The events are not shared with a project-wide consumer that groups by an attribute the viewer cannot read. The dashboards never read a cross-organisation rollup of decisions (GRT), only the live port calls above.

### 5.3 Work items and notifications (ADR-0015)

The module implements `WorkItemSource` (source `decisions.client_decision`) so a rebuild can restore the rows. Open `decide` steps produce one engine work item per candidate (ADR-0014 D7). Items are class PRV (`work_item`). Titles are controlled strings built from the reference ("Decision DEC-PRJ-0004: decide"), never user text.

Producers register types and never send. None is commercial.

| Type | Trigger | Recipients | Class |
| --- | --- | --- | --- |
| `02.decision.assigned` | Step opens or is reassigned | Addressee candidates | `assignment` |
| `02.decision.overdue` | Step breached, and each escalation level | Addressee candidates and the escalation target (engine decides) | `deadline`, urgent at the last level |
| `02.decision.overdue_notice` | Breach | The requester's creator, the affected organisation's lead | `outcome` |
| `02.decision.clarification_requested` | Clarification asked | The requester's creator | `assignment` |
| `02.decision.returned` | Returned | The requester's creator | `assignment` |
| `02.decision.decided` | Decided | Requester, affected organisation, copy grantees | `outcome` |
| `02.decision.redated` | Date moved | The addressee candidates | `activity` |
| `02.decision.unassignable` | The step has no candidate (`onUnassignable`) | The requester's creator and the holders of the unassignable-escalation permission named in ADR-0014 in the addressed organisation | `deadline` |
| `02.decision.superseded` | A newer decision supersedes | Previous grantees | `outcome` |

Params are S0: `ref`, `categoryCode`, `dueOn`, `daysLate`. Email follows the user's preferences and quiet hours. The body has the S0 fields and a deep link. Every notification is addressed to one recipient and re-checks `canView` at plan, send and read time (ADR-0015 D5).

### 5.4 Search and the assistant

- **Search (ADR-0016).** Titles and references are indexed with the grant scope. Hits are hydrated under the caller's grants, so a decision the caller cannot see is never a hit. A decision is not CON, so it does not wait for the CON policy.
- **Assistant (ADR-0008 Amendment 2).** The assistant reads decisions only through `GET /client-decisions` and `GET /client-decisions/{id}`, as the asking user, at most 50 rows per call and three cursors, S0 and S1 only. "Which decisions are overdue?" is `?overdue=true`. A hidden decision is absent. There is no export route for the assistant.

### 5.5 Audit

Every state change, link change, re-date, grant change and decision writes `audit.record(tx, event)` in the same transaction, and a failed audit write fails the action (Standards section 4). Entries hold identifiers and hashes only. Names: `client_decision.created`, `.submitted`, `.edited`, `.redated`, `.clarification_requested`, `.returned`, `.resubmitted`, `.decided`, `.withdrawn`, `.superseded`, `.overdue`, `.link_added`, `.link_removed`, `.grant_added`, plus the engine's `workflow.*` entries. The audit entry of a decision holds the selected option number and never the note.

## 6. API

Base path `/v1/projects/{projectId}` (R5). JSON is camelCase (R1). Errors are `application/problem+json` with `code` and `requestId`. Every route declares its permission and goes through the policy service (deny by default). Lists are keyset-paged, `limit` at most 100, with allow-listed filters, and sort and cursor use non-money columns only. Every `POST` takes `Idempotency-Key` (R6). Every `PATCH` needs `If-Match` and answers with an `ETag` and `rowVersion` (R2). A path id that is missing or hidden is `404 NOT_FOUND`, a body id that is missing or hidden is `422 REFERENCE_INVALID`, the two are indistinguishable (R4). Forbidden on a visible object is `403 FORBIDDEN`. Every other business-rule failure is `422` with its own code (R3).

| Method and path | Permission | Notes |
| --- | --- | --- |
| `GET /client-decisions` | `client_decision:view` | Filters: `status`, `addressedOrgId`, `affectedOrgId`, `raisedByOrgId`, `category`, `overdue`, `dueBefore`, `dueAfter`, `sourceKind`, `mine`, `criticalToHandover`. Sort `dueOn`, `id`. Filtered by the grant policy |
| `POST /client-decisions` | `client_decision:create` | Creates a draft. `422 MONEY_IN_TEXT`, `422 REFERENCE_INVALID`, `422 DECISION_SOURCE_KIND_INVALID` |
| `GET /client-decisions/summary` | `client_decision:view` | As `ClientDecisions.summary`. **Declared before `/{decisionId}`** so the router never reads `summary` as an id |
| `GET /client-decisions/{decisionId}` | `client_decision:view` | Includes options, links, computed effect (`daysLate`, `declaredSlipDays`, `effectBasis`), `blockerId` if the viewer may see the blocker. `404` if hidden |
| `PATCH /client-decisions/{decisionId}` | `client_decision:edit` | `If-Match`. `422 DECISION_NOT_OPEN` outside `draft` and `returned` |
| `POST /client-decisions/{decisionId}/options`, `PATCH`/`DELETE .../options/{optionId}` | `client_decision:edit` | Draft and returned only. At most 10 options |
| `POST /client-decisions/{decisionId}/links`, `DELETE .../links/{linkId}` | `client_decision:edit` | `422 DECISION_LINK_KIND_INVALID`, `422 REFERENCE_INVALID` |
| `POST /client-decisions/{decisionId}/submit` | `client_decision:submit` | Section 3.4. Allocates the number, writes grants, starts the engine |
| `POST /client-decisions/{decisionId}/resubmit` | `client_decision:submit` | Status `returned` |
| `POST /client-decisions/{decisionId}/reply` | `client_decision:edit` | Body `body`, guarded. Resumes a clarification |
| `POST /client-decisions/{decisionId}/redate` | `client_decision:edit` | Body `dueOn`, `reasonCode`. `422 DECISION_REDATE_REASON_REQUIRED` for a later date. Not on a decided decision |
| `POST /client-decisions/{decisionId}/withdraw` | `client_decision:close` | Body `reason` |
| `POST /client-decisions/{decisionId}/supersede` | `client_decision:create` | Section 3.5 |
| `GET /client-decisions/{decisionId}/updates` | `client_decision:view` | The history |
| `POST /workflow/steps/{stepId}/decisions` | `client_decision:approve` | The engine route. The work item carries the `stepId` |
| Attachments | ADR-0007 routes with `recordType = client_decision` | Roles of section 2.8 only |

**New problem codes**, for the code catalogue in `packages/contracts`: `DECISION_NOT_OPEN`, `DECISION_OPTIONS_REQUIRED`, `DECISION_OPTION_REQUIRED` (an approval without a selection), `DECISION_SAMPLE_NOT_CURRENT`, `DECISION_ADDRESSEE_NOT_OWNER_SIDE`, `DECISION_ADDRESSEE_NO_APPROVER`, `DECISION_SOURCE_KIND_INVALID`, `DECISION_ATTACHMENT_ROLE_NOT_ALLOWED`, `DECISION_DUE_REASON_REQUIRED`, `DECISION_REDATE_REASON_REQUIRED`, `DECISION_LINK_KIND_INVALID`. **Reused:** `MONEY_IN_TEXT`, `REFERENCE_INVALID`, `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED`, `STALE_VERSION`, `IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`, `COMMENT_REQUIRED`, `PROJECT_CODE_MISSING` (the numbering service, when the project has no code, raised at submit). There is no `DECISION_NOT_FOUND` variant: a hidden path id is `NOT_FOUND`.

## 7. The owner Monday brief

### 7.1 What it is, and what it reuses

The brief is a **fixed weekly digest of the owner dashboard**, delivered in the app first. It is **not a new scheduler and not a new delivery path**. It is one report kind, `owner_brief`, of the schedule engine in the dashboards design (PR #76 sections 6.2 to 6.4), and it is rendered by one ADR-0017 template, `report.owner_brief`. The schedule, the per-recipient runs, the owner re-check, the skip rule, the Reports list, the in-app notification and the planner email path are those of PR #76, unchanged. This section adds only what is specific to the brief.

| Piece | Owned by | The brief adds |
| --- | --- | --- |
| `report_schedule`, `report_schedule_recipient`, `report_run`, `report_delivery`, the ticker and the run consumer | Dashboards (PR #76) | `report_kind = 'owner_brief'` and its `params` allow-list (section 7.3) |
| Document job per recipient, render, hash, store | ADR-0017 (PR #60) | Template `report.owner_brief` v1, its dataset contract and its assembler (section 7.5) |
| In-app notification and email | ADR-0015 planner, type `01.report_delivery_ready` (PR #76 section 6.4) | An S0-only email text with no figures (section 7.7) |

### 7.2 Schedule: weekly, Monday, project local time

- **Cadence:** `weekly`, weekday Monday, local time of day **07:00 by default**, changeable by the schedule owner. **Option "next working day" is on by default**, so a public holiday on Monday moves the run to Tuesday using the project calendar (spec 01 section 6.6, PR #76 section 6.2).
- **Time zone.** The project's local time is `Asia/Dubai` (UTC+4, no daylight saving). R1 projects are in the UAE (L-014), and PR #76 stores `time_zone` with a `CHECK = 'Asia/Dubai'`. A project outside that zone needs the CHECK relaxed in the dashboards design and a per-project time zone. This design does not add one (question Q-CD9). A run at 07:00 Monday local is **03:00 UTC Monday**, and a test pins that boundary.
- **The week.** `periodFrom` is Monday 00:00 of the previous week, `periodTo` is the run instant. "What changed" sections cover that period, and "what waits" sections are as at the run instant. The brief prints both dates in `Asia/Dubai`.
- **Minimum interval** and **bounds** are PR #76's (daily minimum, 20 schedules per user per project, 50 recipients per schedule, 2 concurrent renders per tenant).
- **Who creates it.** A user of the owner side (developer or PMC) holding `report_schedule:create`. The UI offers "Weekly project brief" with the defaults above and the recipients preselected (section 7.3). The schedule owner is re-checked at every run (PR #76 section 6.3, step 2).
- **Missed run.** PR #76's rule applies: a missed run runs once if within 24 hours and is skipped and logged otherwise.

### 7.3 Recipients and `params`

- **Recipients** are platform users on the project **whose participant has party type `developer` or `pmc`** (the owner side, U-70 "Developer director, PMC"). The template manifest declares `partyTypes: ['developer', 'pmc']`. Adding any other recipient is refused at create and edit with `422 REPORT_RECIPIENT_NOT_ELIGIBLE` (the code of PR #76), and a recipient who stops being eligible is skipped at run time with `skipped_no_access` and no entry, notification, count or email. This is what stops a schedule from widening the audience of an owner brief (T-16, ADR-0017 D7). Whether the cost consultant should also receive it is question Q-CD6.
- **`params`** (allow-listed and validated by a Zod schema, an unknown key is `400 VALIDATION_FAILED`): `topN` (3 to 10, default 5, the number of rows per list), `lookAheadDays` (7, 14 or 30, default 14, for upcoming inspections and due decisions). Nothing else.

### 7.4 Contents: sections, read ports and owning designs

The assembler composes the brief by calling **the same read services as the screens** (the `DashboardQueryService` and the module ports below), in the **recipient's session**, so a brief never contains more than the recipient's dashboard shows (ADR-0017 D7, PR #76 section 6.1). Sections in print order:

| # | Section | Widget | Read port or route | Owning design | Release |
| --- | --- | --- | --- | --- | --- |
| 1 | **Needs your attention: decisions** (open decisions, overdue first, declared effect) | `Wdec` (id requested from PR #76) | `ClientDecisions.waiting`, `ClientDecisions.summary` | This design | R1 |
| 2 | **Needs your attention: approvals** (variations, `prior_approval` items, deviations, EOT acceptances waiting for the owner: count, oldest age, by record type, top N with reference, cause, `hasCost`, days) | W32 (approval queue) | `OwnerApprovals.summary` and the WSH list (see the finding in section 7.6) | PR #83 section 7 | R1 |
| 3 | **Progress against handover** (certified progress as the headline, claimed secondary, handover countdown, timeline adherence, S-curve) | W03, W36 | Progress reads: `GET /progress/overview`, `GET /progress/s-curve`, milestones | `live-progress-report.md` | R1 |
| 4 | **Progress and delay alerts** | W37 | Progress reads: `GET /progress/alerts` | `live-progress-report.md` | R1 |
| 5 | **Delays by cause** (one row per cause class of the canonical set: open blockers, blockers late against `needed_by`, hours lost from daily logs. `neutral` rows split by `neutral_cause`) | W35, W33 | `Blockers.summary` (`byCauseClass`, `neutralCause` filter) and `SiteReportInputs.hindrances` (`byCauseClass`) | PR #84 section 2.2a and 8.1, `03-meetings-and-daily-logs.md` | R1 |
| 6 | **Current issues** (top N blockers by impact and age with who blocks whom, open NCR and snag counts) | W41 (current issues), W35 | `Blockers` list (`role=all`) and the quality read port (`QualityReadPort`, EV-2) | PR #84, `04-quality.md` | R1 |
| 7 | **Latest weekly minutes** (meeting reference and date, version status, decision count, open actions by responsible party, top N overdue actions owned by owner-side organisations) | W43 | `LatestMinutes.get` | `03-meetings-and-daily-logs.md` section 2.7a | R1 |
| 8 | **Specification deviations** (open by severity, decided by the consultant alone, decided by the owner, oldest age) | W42 | The deviations status rollup (`DashboardQueryService`) | PR #83 section 12.1 | R1 |
| 9 | **Variations** (status, cause, days, `hasCost` flag, by responsible party. **No amount**) | W15 (the WSH part, W15a in PR #83) | The variations status rollup (WSH rows only) | PR #83 section 12.1 | R1 |
| 10 | **Inspection results** (WIR and MIR results this period, authority inspections with date, result and open authority comments, upcoming inspections within `lookAheadDays`) | W44 (authority inspections), W07 | `QualityReadPort` (EV-2) | `04-quality.md` section 2.5.1 | R1 |

Notes:

- **Section order** puts what the owner must act on first. The cause rows of section 5 include the owner's own class, so a late decision (section 4) shows up as the owner's share.
- **Section 5 never totals across classes.** Concurrent causes are separate rows with overlapping times (PR #84 section 2.2a). The table has no total row, and a test asserts it (AC-CD-14). The two columns have different units (blockers and hours) and are never added.
- **No subcontract money, ever.** Sections 2 and 9 read WSH rows only. A subcontract variation is **not a WSH row** (PR #83 section 1.3), so it is in no count, no list and no rollup the brief reads. The brief therefore cannot reveal that a priced subcontract change exists (L-039, AC-CD-9).
- **No amounts in R1.** `commercialScope: none` (section 7.5) and section 7.8 for the optional appendix.
- **Sections 6 to 10** list titles and references (S0 and S1). Titles typed by one party are text for another, so the PDF escapes them and XLSX is not produced for this report (section 7.5).
- **A section that fails** is printed as failed with its age, never silently left out (PR #76 section 4.4: `staleness: 'failed'`). A section with nothing to report prints "Nothing recorded for this period". The brief is complete for the scope the recipient can read, and prints the statement "Only records you can see are included".

### 7.5 The template and the dataset contract

**Template `report.owner_brief` v1** (ADR-0017 D5):

| Manifest field | Value |
| --- | --- |
| `audience` | `requester` (assembled under the recipient's view, stored visible to the recipient only) |
| `commercialScope` | `none` |
| `partyTypes` | `developer`, `pmc` |
| Permission | `report:view` and the permission of every section read (section 7.4). Owner-side templates hold all of them. A recipient who lacks one is skipped under PR #76's rule, not served a reduced brief |
| Formats | PDF only (PDF/A profile of the ADR-0017 report template). No XLSX, because the brief is a reading document and a spreadsheet would put typed titles into cells for no benefit |
| Locales | `en`, `ar`, or the recipient's own locale. RTL and Arabic-Indic digits per ADR-0017 D2 |
| Maximum sensitivity | S1. No S2 to S4 value appears |
| Size budget | At most 8 pages and 2 MB (a product default, measured in slice B2) |
| `moneyFreeVariant` | Not applicable. The template is money-free by construction |

**Dataset contract.** The assembler returns one validated `OwnerBriefDataset`, which is also the render snapshot. It extends the `ReportDataset` of PR #76 section 6.1 (typed counts, basis points, `staleness` per section, `computedAt` per section, `scopeStatement`). Each section of section 7.4 is one `sections[]` entry with the section's widget id and a body of kind `kpi`, `series`, `table` or `list`. Numbers are typed (counts are integers, percentages basis points, dates ISO). **There is no `money_minor` column type in this template's schema**, so the schema itself cannot carry an amount. The scope key includes the recipient's `userId`, so a render is never shared between two recipients (section 7.6).

**The runtime belt.** A `none` template runs with `app.participant_id` unset, so the CON predicate matches nothing even if a loader were wrong (ADR-0017 D7 B3). The job still binds `app.party_org_id` of the recipient's organisation, because the GRT reads (decisions, minutes, blockers) are keyed on the organisation. The loader registry's fitness test fails the build if a loader of this template reads a CON table.

### 7.6 Findings that shape the brief

These are facts found while reading the source designs. Each has a stated treatment.

1. **A `none` job cannot read commercial work items.** The owner-approvals queue of PR #83 section 7 reads the `work_item_all` view, where a step on a commercial instance sits in `work_item_con`. With `app.participant_id` unset, that half returns nothing, so a brief built on the queue would **under-count approvals that wait for the owner**. The brief therefore reads **WSH status** instead: the variation, deviation and EOT WSH rows in status `awaiting_owner` carry the reference, cause, `hasCost`, days and the time the status changed, with no amount. This design asks PR #83 for a WSH-only read, `OwnerApprovals.summaryPublic(viewer, projectId)` and a matching list (request VR-CD1, section 12). Until it exists, row 2 of the contents table reads the status rollups of PR #83 section 12.1 (W15a, W40, W30) and omits the oldest-age figure. A test counts a seeded priced variation awaiting the owner and asserts it is in the brief (AC-CD-10).
2. **Recipients with equal scope still get their own render.** PR #76 shares one render between recipients with an identical `scopeKey`. The brief contains "waiting for you" lists that depend on the user, and the decisions are grant-scoped by organisation. The scope key therefore includes the `userId`, which makes the sharing rule never apply to the brief. One document job per owner recipient, as required.
3. **Personal exports expire.** ADR-0017 D6 keeps personal exports for 7 days by default, but a weekly brief is only useful as a history. The brief needs a template retention (`retentionDays`, proposed 180) in the manifest (request AD17-CD1, section 12). Without it the Reports list loses last week's brief after 7 days.
4. **A GRT read needs the organisation.** Decisions, minutes items and GRT blockers are keyed on `app.party_org_id`. The job binds it from the recipient's participant (ADR-0017 D7 "Binding"), and a hostile test runs the assembler as an organisation without a grant (section 9.1).

### 7.6a Delivery, in-app first

The delivery path is PR #76 section 6.4, applied to the brief:

1. The ticker creates the `report_run` and the thin outbox event `report_schedule.run_due`. The consumer re-checks the owner and each recipient, resolves the recipient's scope, and submits **one document job per recipient** with template `report.owner_brief`.
2. The worker assembles under the recipient's scope (section 7.5), renders, hashes and stores through ADR-0007 with `origin = generated`, and writes the `report_delivery` row `ready` and the thin outbox event `report_delivery.ready.v1` in one transaction.
3. The **Reports entry** is the primary delivery. The recipient opens it from the Reports list in the app (`GET /v1/projects/{projectId}/report-deliveries`). Nothing depends on an email arriving.
4. The **in-app notification** is created by the planner in class `outcome`, pointing at the delivery.
5. **Email** is a channel of the same planner, per the user's preferences and quiet hours (default 20:00 to 06:00). No direct send, no attachment and no presigned URL (PR #76 section 6.4, T-18).

### 7.7 The email: a generic line and a link

For the owner brief the email contains **only**:

| Part | Content |
| --- | --- |
| Subject | "Your weekly project brief is ready" (Arabic equivalent from the message catalogue) |
| Body | One generic line ("Your weekly project brief is ready. Sign in to read it."), the week as dates, the time it was generated in `Asia/Dubai`, and a **deep link** to the Reports entry |
| Never | A figure, a count, a project name, a record title, a name, an attachment or a presigned URL |

- **The project name is left out** because a subject or preview line is shown on a lock screen, and an owner may run several confidential projects. The name appears after sign-in.
- **The opt-in `reportEmailIncludesCounts` of PR #76 does not apply to the owner brief.** The template pins it off. This is a stricter rule than the dashboards design, set by the brief's brief (S0 only), and a test asserts the body has no digit other than the dates and the time (AC-CD-17).
- A recipient who muted the type is skipped for email with `skipped_muted` and still gets the Reports entry.

### 7.8 The commercial appendix (optional, conditional)

The constraint "main-contract variation amounts only to contract parties" is met by **not putting amounts in the brief**. An owner who wants them gets a **separate document**, the **variations appendix**:

- Template `report.owner_brief.variations_appendix` v1, `commercialScope: contract`, one document job **per main contract** the recipient is a `contract_party` on (ADR-0017 D7 and Amendment 4a: the loader runs once per contract and results are never pre-aggregated across contracts). It lists variations awaiting the owner and their `quotedMinor`, `assessedMinor` and `decisiveMinor` for that contract, read through `ApprovedVariations.forContract` and the variation commercial read under the recipient's participant.
- It attaches to the CON record of that contract (`contract_document_job`, class CON), is visible only to participants with a `contract_party` row, and its events are CON.
- A recipient who is **not** a party to the main contract (for example a PMC without delegated authority) gets no appendix, with no notice that one exists. The consultant is never sent one unless named `engineer` on the contract (PR #83 section 1.3).
- **Subcontract money never appears**, in any appendix, because a subcontract variation sits on the subcontract, not on the main contract.
- It ships in slice B5, **only if** ADR-0005 Amendment 4 (PR #62) is on `main` and ADR-0017 has shipped its contract templates. Otherwise it is R2, and the brief stays money-free. Question Q-CD10.

### 7.9 AI narration (later, off by default)

AI narration of the brief is R5 (U-70). Nothing in R1 calls a model. When it is built (ADR-0008 Amendment 2, PR #85): it is opt-in per tenant and per project, off by default, behind the `ai` module. It receives **only the viewer-scoped `OwnerBriefDataset`** (never a record the recipient cannot read), writes text that is labelled "AI-written, check the figures", is never part of the record unless a human adopts it, and goes through the data-classification gate. It never decides, never states a cause of delay as a finding, and never adds a figure that is not in the dataset. The data-residency question (owner question k) applies to it as to every AI feature.

## 8. Permissions

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

The permission strings follow spec 01 and use **standard actions only**. New resource requested (section 12): `client_decision` with `view`, `create`, `edit`, `submit`, `approve`, `close`. Ceilings are the party ceilings of spec 01 section 3.4.1, which cannot be widened by a grant.

| Permission | Held by (proposed default) | Notes |
| --- | --- | --- |
| `client_decision:view` | Every R1 login party, scoped by grant (A1, A2) | A subcontractor sees only decisions it is affected by or granted |
| `client_decision:create`, `:edit`, `:submit`, `:close` | Lead consultant, supervision consultant, `mep_consultant`, PMC, `main_contractor`, `enabling_contractor` (the originators of R-CD-2). Not a subcontractor and not a design sub-consultant | Rule R-CD-2. A subcontractor asks the main contractor, who raises it with `affected_org_id` set to the subcontractor |
| `client_decision:approve` | `developer` and `pmc` only. The addressee set of section 2.3 is exactly these holders | The step assignee rule resolves from the addressed organisation (A1, A2, A6). Delegation and out-of-office follow ADR-0014 D3 and are evaluated at act time |
| `report_schedule:create`, `report:view` | Developer and PMC | For the brief. The dashboards design owns the ceilings |
| The section permissions of 7.4 | Developer and PMC | Including the new `client_decision:view` |

## 9. Tests, observability and troubleshooting

### 9.1 Isolation and money tests

| Id | Test |
| --- | --- |
| T-CD-ISO1 | Seed a decision with grants to the consultant, main contractor, PMC and developer. Sign in as an unrelated subcontractor, a design sub-consultant outside the grant, and a record-only party. Each gets `404 NOT_FOUND` on the record, and finds it in no list, count, summary, search hit, work item, notification, audit view or export |
| T-CD-ISO2 | `MONEY_IN_TEXT` fires on title, description, option label, option description, late-effect text, the owner's note, a reply and a re-date reason. A priced file is refused by role. The fitness tests of section 2.2 pass |
| T-CD-ISO3 | A link to a variation stores only the WSH row id. A link to a CON id or a CON `linked_kind` is `422 REFERENCE_INVALID` or `422 DECISION_LINK_KIND_INVALID`, indistinguishable from a missing id |
| T-CD-ISO4 | Seed a main-contract variation (WSH row, CON row with a sentinel amount) and a **subcontract variation** with a different sentinel. Render the brief for the developer, the PMC and (as a hostile fixture) the lead consultant. Assert both sentinels, any figure derived from them and the subcontract's existence are absent from the PDF text, the notification, the email and the Reports list |
| T-CD-ISO5 | Hostile fixture for the brief: a recipient who lacks access (not owner-side, or who left the project between create and run) gets **no Reports entry, no notification, no count increment, no digest line and no email** on every path, and a `skipped_no_access` row exists. Adding a contractor as recipient is `422 REPORT_RECIPIENT_NOT_ELIGIBLE` |
| T-CD-ISO6 | The brief for developer A in organisation 1 and developer B in organisation 2 on different projects of different tenants shares no row, cache entry or file |
| T-CD-JOB1 | The breach consumer and the re-derivation consumer run with no grant row for the decision's organisation and still mark the row overdue or re-derive the date. A write to any other column through `pm_decisions_job` is refused, the role has no `INSERT` and no `DELETE` on `client_decisions`, and `pm_app` cannot update `blocker_id`. **The whole breach path** runs end to end in one transaction: update and history under the job role, `RESET ROLE`, `Blockers.raise` as `pm_app`, then `blocker_id` and the `blocker_raised` row under the job role again, and a failure in the middle rolls everything back. `Blockers.raise` receives the stored `raised_by_org_id` and `raised_by_participant_id` as the attributed actor |
| T-CD-ISO7 | Run the assembler as an organisation that holds no grant on a decision, a minutes item and a GRT blocker. Each is absent, not "hidden" |

### 9.2 Behaviour tests

**T-CD-BL1: overdue decision raises a blocker with cause `owner` (AC-CD-6).**

- *Fixture:* a project with a developer, a PMC, a lead consultant, a main contractor and a CCTV subcontractor. The lead consultant raises a decision (`design_choice`, ceiling layout) addressed to the developer, `affected_org_id` the CCTV subcontractor's organisation (named through the main contractor), `due_on` yesterday, `critical_to_handover = true`, `slip_days_per_day_late = 1.0`. The injected clock moves past the step's `due_at`.
- *Act:* the engine emits `workflow.sla_breached` for the instance. The consumer runs twice (duplicate delivery).
- *Assert:* exactly one blocker exists in `grt_blockers`. `blockedOrgId` is the subcontractor, `blockingOrgId` the developer, **`causeClass = 'owner'`**, `reasonCategory = 'approval_pending'`, `source.kind = 'client_decision'`, `neededBy = due_on`, `impactLevel = 'stopped'`, `hasCost = false`. The second delivery returns the same blocker with `created = false`. The decision holds `blocker_id` and `overdue_since`. `Blockers.summary` for the developer shows `byCauseClass.owner = 1`. The subcontractor sees the blocker under "I am stopped", the developer under "I am holding someone", and an unrelated subcontractor sees neither. A decision addressed to a PMC also gives `owner`. A decision addressed to a cost consultant or a main contractor is refused at submit with `DECISION_ADDRESSEE_NOT_OWNER_SIDE`, and one addressed to an organisation with no user holding `client_decision:approve` with `DECISION_ADDRESSEE_NO_APPROVER`.
- *Clear:* the developer approves option 2 on the engine route. The blocker becomes `resolved` with basis `source_cleared`, `overdue_since` is null, and `decided_late_working_days` equals the working days between `due_on` and the decision. A return resolves the blocker with note `returned`, and a second breach after resubmission raises a new blocker.

Other behaviour tests:

| Id | Test |
| --- | --- |
| T-CD-LC1 | State machine: every transition of section 3.2 with its guard, including the refusals (`DECISION_NOT_OPEN`, `DECISION_OPTIONS_REQUIRED`, `DECISION_OPTION_REQUIRED`). Concurrent decisions by two candidates: one wins, the other gets `409 STALE_VERSION`. A replayed submit with the same `Idempotency-Key` returns the first result |
| T-CD-DUE1 | Derivation: planned start 2027-03-01, lead time 15 working days, UAE calendar, a holiday inside the window. The derived `due_on` equals the calendar service's result. A new baseline moves the start later: the date moves later with an update row `baseline_revised` and the engine step is re-planned. A manual date without a reason is `422 DECISION_DUE_REASON_REQUIRED`. Moving the date later without a reason is `422 DECISION_REDATE_REASON_REQUIRED` |
| T-CD-DUE2 | Pin the `Asia/Dubai` boundary: a `due_on` at the end of the working day, a Friday and a weekend date resolve to the right step `due_at`. Resubmission after the need date keeps `due_on` and gives the engine step `min_response_working_days` |
| T-CD-EFF1 | `daysLate` and `declaredSlipDays` for on-time, 1 day, 3 days, non-critical. Two decisions on parallel paths: the summary shows the **maximum**, and no response or brief row holds a total (AC-CD-12). `effectBasis` is `declared` everywhere |
| T-CD-SMP1 | Sample link: an option links a `current` register row and can be selected. After the sample is superseded or withdrawn the option is refused (`DECISION_SAMPLE_NOT_CURRENT`). A link to a submittal id or a hidden id is `REFERENCE_INVALID`. The selection copies only `ref` and the version number. No grant on any submittal is widened |
| T-CD-SUP1 | Supersede: the chain is visible both ways, the old decision stays decided, and the variation prompt creates no record |
| T-CD-BND1 | Boundary with PR #83: a decision cannot be created with source kind `variation`, `deviation` or `eot_claim`. A `resulted_in` link to a variation shows the variation reference and status and nothing of its price. A variation does not carry an id of a decision in any WSH row |
| T-CD-BRF1 | Brief schedule: a run at 07:00 Monday `Asia/Dubai` fires at 03:00 UTC. A Monday public holiday moves it to Tuesday. A missed run within 24 hours runs once, and one older is skipped. Two owner-side recipients get two jobs even with identical scope |
| T-CD-BRF2 | Brief sections: each section of 7.4 is populated from its port in the recipient's scope. A failing port prints that section as failed and the rest renders. An empty project prints "Nothing recorded" in every section. Section 5 has no total row and splits `neutral` by `neutral_cause`. Arabic renders right-to-left with the digits setting |
| T-CD-BRF3 | Email: the body has the generic line, the dates, the generated time and a deep link, and **no digit other than the dates and the time (the deep link is excluded from the check)**, no project name, no title. Quiet hours defer the email and not the Reports entry. A muted recipient is `skipped_muted` |
| T-CD-BRF4 | Retention: with the manifest retention (request AD17-CD1) the entry exists after 8 days and is purged after the retention period |

### 9.3 Mutation checks (for the independent reviewer)

The reviewer mutates the implementation and the suite must fail for each mutant. A surviving mutant blocks the PR:

1. drop the `grt_record_grant` policy of `client_decisions` or one of its children;
2. drop the `owner` mapping and set a fixed cause class in the blocker input;
3. let `addressed_org_id` be a contractor;
4. remove the money guard from the owner's note, from an option label, or from the late-effect text;
5. accept a priced attachment role;
6. make the overdue consumer non-idempotent (two blockers);
7. add `commercialScope: contract` to the brief template or add a money column type to its schema;
8. swap the recipient's scope for the schedule owner's in a brief render;
9. remove the recipient's `userId` from the scope key so two recipients share a render;
10. include the project name, a figure or a title in the email body;
11. sum slip days across decisions in a summary;
12. read the commercial half of the work items in a `none` job and print an amount;
13. allow a `linked_kind` that the registry classes as CON;
14. let a re-date move the date later without a reason;
15. let `decided_late_working_days` be updated after it is set;
16. drop `decisions_job_select`, `decisions_job_update` or `decision_updates_job_insert`: the breach test then sees the row unchanged, or the history append fails, and the suite fails;
17. widen the column grant of `pm_decisions_job` to `status` or `selected_option_id`: the registry test fails.

### 9.4 Observability and troubleshooting

Logs are structured with `requestId` and `tenant_id`, and never contain titles, notes, option text or names. Attribute keys (ADR-0018 requires every `pm.*` key to be named): `pm.decision.id`, `pm.decision.status`, `pm.decision.category`, `pm.decision.overdue`, `pm.decision.days_late`, `pm.brief.run_id`, `pm.brief.recipient_count`, `pm.brief.section`, `pm.brief.section_status`, `pm.brief.skip_reason`. Metrics: `pm_decisions_open`, `pm_decisions_overdue`, `pm_decision_blocker_raise_total{result}`, `pm_brief_runs_total{status}`, `pm_brief_section_duration_seconds{section}`, `pm_brief_skipped_total{reason}`. Alerts: a decision overdue with no `blocker_id` for 10 minutes (the consumer or BL-CD2 is broken), a brief run `failed`, a section failing for three runs in a row, a render over its page or size budget.

| Symptom | Where to look |
| --- | --- |
| "The decision is overdue but no blocker exists" | `overdue_since` set? If not, the engine step: `workflow_step.due_at`, the `workflow_timer` rows and the E-02 event. If set but `blocker_id` null, the consumer inbox row and its error (BL-CD2 refused, source kind not registered, the requester's participant left). The metric `pm_decision_blocker_raise_total{result}` says which |
| "The due date is wrong" | The `client_decision_updates` rows (`baseline_revised`, `redated`), `baseline_id` and `activity_planned_start` on the row, and the calendar profile in use |
| "I did not get my Monday brief" | `report_run` for the week, then `report_delivery.status` for the user: `skipped_no_access` (not owner-side or lost access), `skipped_muted` (email only), `failed` with the error code, or the run missing (paused schedule: `pause_reason`, the schedule owner left) |
| "The brief section says failed" | `pm.brief.section_status` for the run and the underlying port's own error log. The brief prints the age of the section |
| "A number in the brief differs from the dashboard" | Both read the same service. Compare `computedAt` of the section with the dashboard's, and the `scopeKey` and `policyVersion` of the dataset |

### 9.5 Threats (STRIDE, Standards section 7)

| Threat | Mitigation |
| --- | --- |
| **S**poofing: a party raises a decision as another | The requester comes from the session, never from the body. Grants are written through the `SECURITY DEFINER` functions |
| **T**ampering: hiding lateness by moving the date, editing a decided decision | A later re-date needs a reason and is shown to the addressee. A decided decision is immutable and changes only by supersession. `client_decision_updates` is append-only |
| **R**epudiation: "I never chose that" | Audit with the selected option number, an optional signature event, the `decision_record` file |
| **I**nformation disclosure: a price in text or a file, a CON id in a link, a brief leaking beyond the recipient's scope, an email revealing figures | Section 1.3. Structural no-money rule, guard rails, `none` template with the belt, per-recipient scope key, S0-only email, link not attachment, hostile-fixture tests |
| **D**enial of service: mass decisions, mass briefs | At most 10 options and 20 attachments per decision, a cap on open decisions per project (product default 500), the PR #76 bounds on schedules and renders, a render page and size budget |
| **E**levation: a schedule widens the audience, a system actor raises more than it should | Owner and recipients re-checked at run time. The system actor of BL-CD2 can only raise a blocker on behalf of the stored requester's participant, for a decision source, and is covered by mutation tests |

## 10. Acceptance criteria

| Id | Criterion |
| --- | --- |
| AC-CD-1 | A party without a grant on a decision gets `404 NOT_FOUND` on it and sees it in no list, count, summary, search hit, work item, notification or export. A subcontractor that is the affected organisation sees the decision and no price |
| AC-CD-2 | Every table of section 2.2 is registered with exactly one class and its policy shape, with `FORCE ROW LEVEL SECURITY` and no policy containing `OR`. The fitness tests of section 2.2 pass |
| AC-CD-3 | No table of this design has a money column, no free-text field accepts an amount (`MONEY_IN_TEXT`), and a file declared as priced is refused by role |
| AC-CD-4 | A decision is raised only by the originators of R-CD-2 (lead and supervision consultants, `mep_consultant`, PMC, main and enabling contractors). A subcontractor's request is raised by the main contractor with `affected_org_id` set. The addressee is always a `developer` or `pmc` participant with at least one holder of `client_decision:approve`. An organisation with none is refused at submit, and a step that loses its last candidate triggers the `onUnassignable` hook (section 3.3) |
| AC-CD-5 | The due date of a decision tied to an activity is derived from the locked baseline and the lead time with the calendar service. A manual date needs a reason code. A baseline change re-derives it and records why. A later re-date needs a reason and is visible to the addressee |
| AC-CD-6 | An overdue decision raises a blocker through the `Blockers` port with source `client_decision` and its cause class is `owner` at raise (the blocker design derives it from the blocking participant's party type), exactly once. Deciding, returning or withdrawing resolves it. Test T-CD-BL1 passes |
| AC-CD-7 | The boundary with PR #83 holds: a decision never has the category or source of a variation, deviation or EOT claim. A link to a variation points from the decision to the WSH row only. No WSH row carries a decision id |
| AC-CD-8 | A finish option links only a row of the WSH approved-samples register and is selectable only while that row is `current`. No grant on a submittal is widened. Selecting an option never approves a sample, and the record copies only the register `ref` and version |
| AC-CD-9 | No amount and no trace of a subcontract variation appears in the brief, its notification, its email or the Reports list for any recipient. Test T-CD-ISO4 passes |
| AC-CD-10 | The brief's approvals-waiting section includes approvals whose workflow item is commercial, counted from WSH status, with no amount. A seeded priced variation awaiting the owner is counted |
| AC-CD-11 | The brief is delivered as one document job per owner recipient on a weekly Monday schedule in `Asia/Dubai` project local time, in the app first. A schedule owner who is no longer eligible pauses the schedule |
| AC-CD-12 | Effects are declared, never summed. No response and no brief row contains a total of slip days. Every effect figure carries `effectBasis = 'declared'` |
| AC-CD-13 | A recipient who is not owner-side, or who lost access, gets no entry, notification, count, digest line or email. A contractor cannot be added as a recipient |
| AC-CD-14 | The brief's delays-by-cause section uses exactly the canonical cause set (`owner`, `consultant`, `main_contractor`, `mep_contractor`, `subcontractor`, `supplier`, `authority`, `neutral`, `unknown`), has no `mixed` row, splits `neutral` by `neutral_cause` and has no total row |
| AC-CD-15 | A section whose read fails is printed as failed, and the rest of the brief renders. An empty section prints "Nothing recorded for this period" |
| AC-CD-16 | Each section of the brief maps to a named read port and an owning design (the table in section 7.4), and the assembler calls no other data source |
| AC-CD-17 | The brief email contains the generic line, the dates, the generated time and a deep link, and no figure, name, project name, title, attachment or presigned URL. The "no digit" assertion covers the body outside the dates, the time and the deep link, whose URL may contain digits |
| AC-CD-18 | The assistant reads decisions only through the read API as the asking user, within the row caps, and cannot tell that a hidden decision exists |
| AC-CD-19 | The decision route is the engine route, the template never uses a deemed outcome, and escalation never approves or reassigns |
| AC-CD-20 | Every state change, re-date, grant change and decision is audited in the same transaction with identifiers only, and the audit never holds the owner's note |

## 11. Slice plan

Slices are small and each ships with its tests. Dependencies are stated, and a slice that needs an unmerged request does not start until the request is accepted.

### 11.1 Decisions log (U-73)

| Slice | Content | Needs | Tests |
| --- | --- | --- | --- |
| **D1 Schema** | The five tables, policies, registry entries, fitness tests, `NumberingService` registration, settings | ADR-0005 GRT policy and the `record_party_grant` functions | T-CD-ISO1, T-CD-ISO2 (schema part), fitness tests, append-only trigger test |
| **D2 Drafts and API** | Create, edit, options, links, attachments by role, money guard, summary read, port reads | D1, ADR-0007 **and the attachments `grt_` sibling (attachments slice 2), a hard dependency: no GRT module attaches files before it exists**, `ApprovedSamples` (PR #94) | T-CD-ISO2, T-CD-ISO3, T-CD-SMP1 (read part), T-CD-BND1 |
| **D3 Engine lifecycle** | Template `02.client_decision`, state handler, submit guards, grants at submit, work items, notifications, clarification, return, resubmit, withdraw, supersede | D2, ADR-0014, ADR-0015, ER-CD1, ER-CD2 | T-CD-LC1, T-CD-SMP1, T-CD-SUP1, T-CD-ISO1 (work items and notifications) |
| **D4 Due dates and overdue blocker** | `BaselineDates` read, `subtractBusinessTime`, derivation, re-derivation on `baseline_programme.locked.v1`, re-date route, breach consumer, blocker raise and resolve | D3, BL-CD1, BL-CD2, the progress requests | T-CD-DUE1, T-CD-DUE2, T-CD-EFF1, **T-CD-BL1** |
| **D5 Widgets and reads** | `ClientDecisions.waiting`, `summary`, `forRecord`, the `Wdec` widget, search registration, assistant reads, observability | D4, PR #76 widget framework | T-CD-ISO1 (search, assistant), AC-CD-18, performance check |
| **D6 Demo seed** | Two decisions in the demo dataset v2 (PR #95), one overdue with its blocker, one decided with a sample | D4, PR #95 | Demo seed checker |

### 11.2 Owner Monday brief (U-70)

| Slice | Content | Needs | Tests |
| --- | --- | --- | --- |
| **B1 Template and dataset** | Manifest, `OwnerBriefDataset` schema, message catalogues (en, ar), golden layout with fixture data, loader registry entry | ADR-0017 S2 (templates), PR #76 report dataset | Golden HTML, golden PDF text, visual diff, Arabic lint, size budget |
| **B2 Sections** | The ten sections of 7.4, one per slice step, each calling its port in the recipient's session | B1, the ports of 7.4 (sections 1 to 2 need D5 and VR-CD1) | T-CD-BRF2, T-CD-ISO4, T-CD-ISO7, AC-CD-10, AC-CD-14 |
| **B3 Schedule kind** | `owner_brief` report kind, `params` validation, recipient rules, defaults, the Monday 07:00 preset | B1, PR #76 S7 | T-CD-BRF1, T-CD-ISO5 |
| **B4 Delivery** | Wiring to the planner path, the S0 email text, the hostile fixtures, retention | B3, ADR-0015, AD17-CD1 | T-CD-BRF3, T-CD-BRF4, T-CD-ISO5, T-CD-ISO6 |
| **B5 Commercial appendix** (conditional) | Template `report.owner_brief.variations_appendix`, per-contract loaders | ADR-0005 Amendment 4 on `main`, ADR-0017 contract templates, PR #83 CON reads | Sentinel and party tests (AL-10 of PR #76) |
| **B6 AI narration** | Not in R1 | R5, ADR-0008 Amendment 2 | n/a |

Performance targets are proposals, measured in D5 and B2: `GET /client-decisions` (50 rows) p95 at most 150 ms with 500 decisions, `GET /client-decisions/summary` p95 at most 100 ms, brief assembly at most 5 s and render at most 15 s for the benchmark project of PR #83 section 12.2.

## 12. Required changes elsewhere, and requests

For the leader's pass. This design edits none of them.

| Where | Change or request | Id |
| --- | --- | --- |
| ADR-0014 (PR #43) | Let a step's due time come from a **fact** that holds a calendar date (`sla.dueFromFact: 'dueOn'`), resolved to the end of the last working day on or before the date and recomputed on re-plan, with a template minimum (`minResponseBusinessTime`). Today the engine takes only a fixed template duration | ER-CD1 |
| ADR-0014 (PR #43) | On an instance with no `commercial` block, call the platform `MoneyGuard.check(field, text)` (`docs/api/conventions.md` section 7.8) on a decision's `comment` and text `formData`, with `params.field`, when the template declares `moneyGuard: true` | ER-CD2 |
| Blocker design (PR #84) | Add `client_decision` as a `source_kind` and `source_ref_type` (class GRT, `grt_blockers`) | BL-CD1 |
| Blocker design (PR #84) | Add a `system` actor to `raise` that evaluates party rules as a stored participant, with a registered fitness entry and mutation tests | BL-CD2 |
| Variations design (PR #83) | A WSH-only read `OwnerApprovals.summaryPublic` and list (status `awaiting_owner`, no amount, no work-item CON half), usable by a `commercialScope: none` job. Add the status-change timestamp to the WSH read | VR-CD1 |
| Variations design (PR #83) | Allow a variation to be created with a link back to a decision without storing a decision id in a WSH row: the read is `ClientDecisions.forRecord` | VR-CD2 |
| Dashboards design (PR #76) | Add **a new widget id for client decisions** (written `Wdec` here, because #76 owns the W-ids: it uses W32 for the approval queue, W40 org chart, W41 current issues, W42 specification deviations, W43 latest minutes and W44 authority inspections), list and tile, live read, GRT scope, `client_decision:view`, R1, to the catalogue and to the developer and PMC templates. Add `report_kind = 'owner_brief'`, its `params` allow-list and the owner-side party restriction. Say that the schedule `scopeKey` may include the `userId` | DB-CD1 |
| ADR-0017 (PR #60) | A manifest `partyTypes` list and a `retentionDays` field (the brief needs 180 days, a product default). A personal export keeps its 7-day default | AD17-CD1 |
| ADR-0015 (PR #59) | Register the types of section 5.3 and the brief email text of section 7.7. Add that a type may pin `reportEmailIncludesCounts` off | NT-CD1 |
| Progress design (`live-progress-report.md`) | A read port `BaselineDates.forActivities(viewer, wbsNodeIds)` (planned start and finish and the baseline id) (the event `baseline_programme.locked.v1` already exists) | PG-CD1 |
| Spec 01 section 6.6 | Add `subtractBusinessTime(date, n)` to the calendar service | CAL-CD1 |
| Spec 01 permission catalogue | New resource `client_decision` with `view`, `create`, `edit`, `submit`, `approve`, `close`, release R1. No new verb | CAT-CD1 |
| Spec 02 and the document control design (PR #69) | State the `decisions` sub-module, `source_kind` values, the `ClientDecisions.forRecord` chip and the `DEC-` identifier | DC-CD1 |
| Material samples design (PR #94) | Confirm `ApprovedSamples.get` may be called by this module and returns the register `ref`, current version and status | MS-CD1 |
| Quality design | Confirm the read port `QualityReadPort` (EV-2) returns the inspection result, authority inspection and open authority comment counts used in sections 6 and 10 of the brief | QL-CD1 |
| Integration map | Add the events of section 5.2, the ports `ClientDecisions` and `BaselineDates`, and the identifier `DEC-` | IM-CD1 |
| Glossary | Client decision, selection, declared effect | GL-CD1 |
| `docs/product/UPGRADES.md` | U-73 and U-70 are R1, with the home stated here | UP-CD1 |

## 13. Questions for the leader, unverified items and sources

### 13.1 Questions for the leader

| Id | Question | Proposal |
| --- | --- | --- |
| Q-CD1 | Is the home of the log the spec 02 `document-control` module, or a new module? | Spec 02 sub-module `decisions`, because most decisions start from an RFI, a submittal or a minutes item. The brief stays with spec 01 dashboards |
| Q-CD2 | May the engine take a step due time from a date fact (ER-CD1)? | Yes. The alternative is a module-owned clock, which duplicates a legal-evidence mechanism |
| Q-CD3 | May the blocker port take a system actor (BL-CD2)? | Yes, limited to a stored participant and a registered source. Without it, an overdue decision raises no blocker unless a person does |
| Q-CD4 | The approvals-waiting count must not depend on the CON half of the work items (finding 1, VR-CD1). Is a WSH-only summary acceptable, or should the brief be a `contract` template? | A WSH-only summary. A `contract` brief would be a CON document for no gain |
| Q-CD5 | The brief needs a retention longer than 7 days (AD17-CD1). May a template declare it? Should the Reports entry also have a native in-app view, which needs a snapshot the recipient may read? | Yes to the retention. The native view is later |
| Q-CD6 | Who receives the brief: only developer and PMC (U-70), or also the cost consultant (owner tier)? | Developer and PMC in R1. The cost consultant is a one-line manifest change |
| Q-CD7 | Should decisions appear in the same widget and queue as owner approvals (the approval queue W32 and PR #83 section 7), or separately (`Wdec`) with one shared My Work list? | Separate, because the records differ in kind and the approvals queue carries CON joins |
| Q-CD8 | Should `decided_late_working_days` feed an EOT claim as evidence in R2? | Record only in R1. The R2 evidence chain (U-23) may link it. It is never a finding (R-CD-8) |
| Q-CD9 | Is the fixed `Asia/Dubai` time zone of PR #76 enough for "project local time"? | Yes for the UAE-only R1. A per-project zone is a later change to that design |
| Q-CD10 | Is the commercial appendix R1 or R2? | R2 unless ADR-0005 Amendment 4 and the ADR-0017 contract templates are on `main` when B5 starts |
| Q-CD11 | Is the `answer` response kind (a text answer, no options) needed in R1, or should those requests stay RFIs? | Keep it. An owner-side answer is not an RFI to the consultant. It is small |
| Q-CD12 | Should the owner's selection require a signature by default? | No. It is a coordination record, and a project setting turns it on |
| Q-CD13 | Should the log set the affected organisation's visible cause as "owner" to the contractor side, naming the owner as the cause of a delay? | Yes, because that is the purpose of L-041 blockers. This is also a business question (BQ-CD1) |

**Business question for the owner (BQ-CD1).** The log makes it visible to the contractor side that a decision the owner side has not made is holding work. Is the owner comfortable with the contractor and consultants seeing "waiting for the owner" with the owner's name? Proposal: yes, because it is the owner's own request in L-041 to see who blocks whom, and it protects the owner's own record.

### 13.2 Unverified items and deviations

- **VP-CD-1.** The default lead time (10 working days), the minimum response time (2 working days), the reminder offsets and the slip range are **product defaults with no UAE source**. They are settings, not rules. No research file covers client selections in UAE practice.
- **VP-CD-2.** The legal standing of a client decision is **not verified**. This design treats it as a coordination record and not as an instruction, notice or approval under the contract. Counsel should confirm that recording a choice here does not itself vary the contract or waive a notice. A scope change goes through the variations design.
- **VP-CD-3.** "Declared as containing prices" depends on the uploader's honesty. No scan detects a price in a PDF.
- **VP-CD-4.** The progress read names (`overview`, `s-curve`, `alerts`, milestones) are the routes of the progress design. PR #76 says the names are confirmed in its slice S4, so section 7.4 may need renaming.
- **VP-CD-5.** `BaselineDates`, `subtractBusinessTime`, `OwnerApprovals.summaryPublic` and `QualityReadPort` are **requests**, not existing interfaces. Slices that need them do not start until they are accepted.
- **VP-CD-6.** The PR numbers and sections cited are from branches in review, read on 2026-12-07. A cited section may move.
- **Deviation from the brief:** the brief asks for a boundary with owner approvals "stay in PR #83". This design adds a decisions widget `Wdec` and not a merge into the approval queue W32, and lists the merge as question Q-CD7. It also pins the brief email to **no figures at all**, which is stricter than PR #76's opt-in counts, because the brief said S0 only.

### 13.3 Sources

- `docs/product/UPGRADES.md` (U-70, U-73 on branch `claude/p1-upgrades-l045-l049`).
- `docs/LEDGER.md` L-039, L-041, L-043, L-045, L-048, L-050.
- `docs/api/conventions.md` (pagination, idempotency, concurrency, errors, money visibility, section 7.8).
- `docs/design/live-progress-report.md`, `docs/design/03-meetings-and-daily-logs.md`, `docs/design/04-quality.md`.
- On PR branches: `docs/design/variations-and-deviations.md` (PR #83), `docs/design/dashboards-and-reports.md` (PR #76), `docs/design/blocker-register.md` (PR #84), `docs/design/02-document-control.md` (PR #69), `docs/design/material-samples.md` (PR #94), ADR-0014 (PR #43), ADR-0015 (PR #59), ADR-0017 (PR #60), ADR-0008 Amendment 2 (PR #85).
- `docs/product/research/uae-owner-oversight-variations-delays.md` and `uae-g10-project-organisation.md`.
