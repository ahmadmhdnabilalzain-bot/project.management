# Design 06: Plant and equipment hire (register, hire lifecycle, lifting), R2 and R3

- **Status:** Draft for leader review
- **Implements:** BP-10.3.1 to BP-10.3.3 of `docs/product/modules/06-resources-and-supply-chain.md` (spec 06 §4.3, §5.9, R-36, R-43, R-44), upgrades U-75 (hired plant control), U-76 (critical lift plan record) and U-78 (weather-triggered holds), and owner instruction L-047
- **Reads with:** spec 01 §3.3 (permission catalogue), §3.2 (ABAC), §6; spec 04 §5.5 and R-24 to R-28 (permit to work); `docs/design/04-quality.md` (format and the CON pattern); `docs/api/conventions.md` (PR #71); ADR-0005 with Amendments 2 and 4 (PR #62, the CON class and `contract_party`); ADR-0007, ADR-0013, ADR-0014 (PR #43), ADR-0015 (PR #59), ADR-0017 (PR #60); the `Blockers` port of `docs/design/03-meetings-and-daily-logs.md`
- **Research inputs (PR #86, not on `main`):** `coverage-l014-l047-and-brainstorm.md`, `uae-approvals-and-inspections.md`, `uae-staff-and-company-documents.md`, all under `docs/product/research/`. They are quoted from the branch `claude/dazzling-planck-ckn29p`.
- **Binding inputs:** L-016, L-039, L-040, L-047 and the leader rulings R1 to R9 quoted in the brief. L-047 is quoted from the leader's message: it is not on `main` and has not been checked against its ledger text.

This is a technical design, not a spec. It decides how plant and equipment hire is built. It does not change the spec, the permission catalogue or the integration map. Anything it needs from them is listed in section 9 as a request. A permission that is not in spec 01 §3.3 is written as a resource and an action in words, never as a backticked `resource:action`, so the catalogue check never reads it as a used name.

L-042 ("no rentals") answered a question about residents and occupants, so it means property rentals. L-047 names equipment rental, for example cranes, and the blueprint already holds it (BP-10.3). This design treats plant hire as in scope. The ledger interpretation that records this reading is the leader's to write.

**Record-only subcontractors (L-061, RULINGS §14).** Subcontractors and suppliers have no user. Wherever this document has a subcontractor or supplier, or one of their roles or personas, sign in, act, read or be notified, the main contractor does it instead and names that organisation on the record. Nothing is sent to it. This paragraph prevails over the text below.

## 0. Decisions in one page

| # | Decision | Why |
| --- | --- | --- |
| P-1 | One module `plant` in `apps/api/src/modules/plant/`, inside the `supply-chain` module group of spec 06. Features: `register`, `certificates`, `hire`, `timesheets`, `lifting`, `weather`, `logs`. One public entry point (`index.ts`). No other module imports its internals (Std §2). | Std §2, spec 06 §4.3 |
| P-2 | **Two layers, split by class (R7, R9).** Everything about the machine, where it is, whether it works and who may use it is class WSH and carries no amount and no contract id. Everything about the price is class CON and lives in sibling tables that point at the machine. A CON row may reference a WSH row. A WSH row never references a CON row. | L-039: the consultant and the client must never see subcontract plant cost, but they must see which cranes are on site and whether they are certified |
| P-3 | The register row is **per project** (`plant_assets`, WSH), not an organisation-wide master. Moving a machine to another project creates a new row on that project and copies the certificate rows, linked by `(owner_org_id, serial_no)`. Pooling across projects is R3 and is out of this design. | Spec 06 §3 calls the register organisation-scoped. A tenant-scoped master would show a machine on project B to people who only belong to project A, which Amendment 2 forbids. Section 9.2, T-1 |
| P-4 | A hired machine has **two independent date facts**. `plant_assets.expected_release_on` (WSH) is what the site plans and anyone on the project may see. `hire_orders.planned_to` (CON) is the contract date. The first is never copied from the second. | R7: data derived from a CON record is CON. Without this, a WSH column would leak the contract |
| P-5 | **Certificate enforcement is one function.** `PlantEligibility.check(assetId, date, purpose)` implements R-36 and is the only place that decides "certified and unexpired". Logistics booking (R-44), lifting permits (spec 04 R-24, E-59) and lift plans call it. Nobody re-implements the rule. | Spec 06 R-36, R-44, spec 04 R-24 |
| P-6 | **Expiry alerts reuse the expiry watchtower** of the staff-documents design (branch `claude/p4-design-staff-documents`, not yet on the remote when this was written). Plant certificates and operator competency register with it. This design adds no scheduler, no offsets table and no notification code for expiry. | Brief: reference it, do not duplicate it. L-046, U-69 |
| P-7 | A **daily timesheet** is one row per machine per working day, signed by the user site. It is the single source for utilisation, idle detection, the off-hire check and (R3) the hire charge. Hours and meters only, so it is WSH. The charge derived from it is a sibling CON row. | U-75, spec 06 R-43 |
| P-8 | **R2 has no money.** The R2 slice ships the register, certificates, on-hire and off-hire facts, timesheets, breakdowns, alerts, lift plans and weather holds, all WSH. R3 adds the hire order, rates, accruals, reconciliation and idle cost, all CON, after the contract header and `contract_party` exist. | Spec 06 §13 Q-T2, Amendment 4 lands with spec 05 |
| P-9 | **Wind limits and other weather limits are data** (`plant_weather_rules`), each with a `limit_verified` flag. Every seeded value is `limit_verified = false` and the UI shows "UNVERIFIED". No limit is hard coded. | No official numeric limit was found (research U-76, U-78) |
| P-10 | Lift plan approval runs on the ADR-0014 engine. The author may not approve (R-54). The plan names the competent persons, snapshots their competency and the crane certificate at approval, and is the "rigging plan" that spec 04 R-24 asks for. | Spec 04 R-24, R-25, R-54, U-21 |
| P-11 | Errors follow R3 and R4 and the one-code-per-rule pattern of `docs/api/conventions.md` §6.2. There is no generic state-transition code. | Conventions §6.2 |
| P-12 | No local copy of a shared piece (R8): numbers from `NumberingService.allocateNumber`, blockers through the `Blockers` port, decisions through the ADR-0014 engine, notifications through the ADR-0015 planner (no direct sends), generated files through ADR-0017 jobs. | R8 |

## 1. Scope

### 1.1 In scope

| Capability | Source | Release | Design section |
| --- | --- | --- | --- |
| Plant register: owned and hired plant per project, type, capacity, identification, supplier (record-only or guest) | BP-10.3.1, spec 06 §4.3 | R2 | 2.4 |
| Third-party certificates for cranes, hoists, rigging, scaffolds, pressure vessels and the operator's competency, verified, expiry alerts, expired certificate blocks use | BP-10.3.2, R-36, U-21 | R2 | 2.5, 3.3 |
| Hire lifecycle facts without money: requisition, on-hire with inspection and photos, daily timesheets signed by the user site, breakdown and stand-down, off-hire request and collection | U-75 | R2 | 2.6 to 2.10, 3 |
| Hire order, rates, hire charge, accrual, adjustments, invoice reconciliation against timesheets | BP-10.3.1, R-43, G-02, U-75 | R3 | 2.11 to 2.14 |
| Alerts: off-hire reminders, idle plant, idle cost (R3), expiring certificates and operator competency | U-75, U-69, R-36 | R2, R3 | 3.5 |
| Critical lift plan record linked to the permit and the certificate | U-76 | R2 | 2.15, 3.4 |
| Weather-triggered holds for lifts, with wind limits as data | U-78, spec 04 R-28 | R2 | 2.16, 3.6 |
| Plant log (fuel, engine hours) and maintenance jobs | BP-10.3.3 | R3 | 2.17 |
| Plant register and certificate board, utilisation view, dashboard feeds | spec 06 §9 | R2 (board), R3 (cost) | 7 |

### 1.2 Deferred or owned elsewhere

| Item | Owner |
| --- | --- |
| Crane, hoist, loading bay, gate and delivery slot booking (U-19) | Spec 06 `logistics_resource` and `booking` (R2). This module only answers `PlantEligibility.check` |
| The permit itself, its states and renewals | Spec 04 PTW. This module provides the lift plan and the plant checks it needs |
| Operator, rigger and signalman certificates as person documents | Staff-documents design (`person_document`) and spec 06 `worker_certificate`. This module reads through P-02 `Competency.check` |
| The supplier's invoice as a payable, and the three-way match | Spec 07 `vendor_invoice` (E-67, E-68). R3 reconciliation links to it |
| Back-charging plant cost to a subcontractor | Spec 05 back-charges (G-24). Not designed here (section 9.1, B-5) |
| Telematics feeds and fuel anomaly detection (U-22, U-92) | R4. The plant log leaves room for an `source` column |
| Lifting gear register (slings, shackles) as a stock of items (U-77) | R2 follow-up. Section 2.15 holds only the gear named on a plan |
| Maintenance cost of owned plant | Spec 07 cost ledger. Class question T-3 |

### 1.3 Non-goals

- No equipment rental to third parties (the product is not a rental marketplace) and no property rental.
- No machine-control or telematics integration in R2 and R3.
- No scoring of suppliers. The supplier is an organisation reference.

## 2. Data model

### 2.1 Conventions that apply to every table below

- **Tenancy.** Every table has `tenant_id uuid NOT NULL` referencing `tenants`. Row-level security is `ENABLE` plus `FORCE`, with the canonical policy `tenant_isolation` (`FOR ALL`, `USING` and `WITH CHECK` equal to `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`). WSH tables add the project equality of Amendment 2. CON tables add the restrictive `contract_isolation` policy of Amendment 4 (section 2.2). This module defines no `SECURITY DEFINER` function and adds no GRT or PRV table.
- **One class per table** (R9). Derived rows (a charge derived from a timesheet, an idle-cost alert derived from an idle day) live in a sibling table of their own class. No policy uses `OR`.
- **Project scope.** Every table carries `project_id`. A parent exposes `UNIQUE (tenant_id, project_id, id)`, and every child foreign key is the composite `(tenant_id, project_id, parent_id)`. References to platform tables (`organisations`, `users`, `participants`, `lbs_nodes`, `documents`) are composite the same way.
- **Names.** Columns are `snake_case`, JSON is `camelCase` (R1).
- **Envelope** (spec 01 §4.1): `id uuid`, `ref`, `created_at`, `created_by`, `updated_at`, `updated_by`, `row_version integer NOT NULL DEFAULT 1`, `deleted_at`, `owner_org_id`. Optimistic concurrency is `row_version` only: clients send it in `If-Match`, responses carry `rowVersion` and an `ETag`, and no body has a version field (R2).
- **Soft delete.** Evidence rows (certificates, timesheets, condition reports, lift plans, weather holds) are never deleted by users. `deleted_at` is set only for a draft that was never submitted, and it keeps its number.
- **Money** is `<name>_minor bigint` plus `currency char(3)` (glossary C-33). **Every money column in this design is in a CON table. No WSH table has a `*_minor` or `currency` column.** The fitness test of Amendment 4 fails the build if one appears.
- **Enumerations** are `text` with a `CHECK (... IN (...))`, not native enums.
- **Free text.** Every free-text field of a WSH table (`activity`, `description`, `reason`, `note`, `clear_reason`, `load_description`, `exclusion_zone_note`, `emergency_plan_note`, `collection_ref` notes) is written through the platform `MoneyGuard.check` (`422 MONEY_IN_TEXT`, `docs/api/conventions.md` §7.8). This module writes no check and no code of its own. CON fields are exempt.
- **Audit.** Identifiers and hashes only (R-37). Section 7.2 lists the audited actions.

### 2.2 Table classes and visibility

| Table | Class | Release |
| --- | --- | --- |
| `plant_assets`, `plant_asset_moves`, `plant_certificates`, `plant_requisitions`, `plant_condition_reports`, `plant_condition_items`, `plant_timesheets`, `plant_breakdowns`, `plant_offhire_requests`, `plant_alert_events` | WSH | R2 |
| `lift_plans`, `lift_plan_persons`, `lift_plan_gear`, `plant_weather_rules`, `weather_observations`, `weather_holds` | WSH | R2 |
| `plant_logs`, `maintenance_jobs` | WSH (no amount) | R3 |
| `hire_orders`, `hire_order_amendments`, `hire_timesheet_charges`, `hire_adjustments`, `hire_accruals`, `hire_reconciliations`, `hire_reconciliation_lines`, `plant_idle_cost_alerts` | CON (`contract_id NOT NULL`) | R3 |

The CON policy is the one of Amendment 4, written once and generated for every CON table from the registry (the same text as `docs/design/04-quality.md` §2.2, with the table name substituted):

```sql
CREATE POLICY contract_isolation ON hire_orders
  AS RESTRICTIVE FOR ALL TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM contract_party c
           WHERE c.tenant_id      = hire_orders.tenant_id
             AND c.contract_id    = hire_orders.contract_id
             AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)
  )
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM contract_party c
           WHERE c.tenant_id      = hire_orders.tenant_id
             AND c.contract_id    = hire_orders.contract_id
             AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)
  );
CREATE INDEX hire_orders_contract_idx ON hire_orders (tenant_id, contract_id);
```

`contract_isolation` is `TO pm_app` only, so it binds the application role and never a registered job role. The job roles of section 2.2.1 are covered by their own `TO <role>` policies. Every CON table carries its own `contract_id`, copied from its parent at insert and held equal by a composite foreign key `(tenant_id, project_id, contract_id, parent_id)`. A child therefore cannot sit under a different contract than its parent.

#### The contract that a hire order belongs to

`hire_orders.contract_id` names the **supplier agreement of the hiring organisation**: a contract header of kind `plant_hire` (class WSH, no amounts, spec 05) with this participant as `hirer`. Its parties in `contract_party` are the hiring organisation's participant and, only when the supplier is a guest with its own participant row, the supplier. A record-only supplier has no participant and is not a party. Consequences, tested in S9:

- A subcontractor that hires a crane from a supplier is the only contract party. The **main contractor does not see that order**, because it is not a party to the sub's supplier agreement. It sees the machine (WSH) and its status.
- The main contractor sees the orders it signed itself.
- The consultant and the client are never parties to a plant hire contract. They never see a rate, an order, an accrual, a reconciliation or an idle-cost alert (L-039).
- The user site may differ from the hirer (the main contractor hires and a subcontractor uses the machine). The user site sees the machine and the timesheets (WSH) and no price.

#### Visibility of the WSH rows (V-1)

The WSH tables are visible to everyone on the project with `plant:view`, except where this section narrows them. The policy service and one shared query predicate `visiblePlant(caller)` decide, used by every list, detail, search and export path and covered by a generated test per route (threat T-02).

| Data | Who sees it |
| --- | --- |
| Asset identity, category, capacity, status, location, `expected_release_on`, certificate status and `valid_to` | Every project member with `plant:view`, the client side and consultant included (spec 06 §1: the consultant sees plant certification) |
| Idle days, utilisation percentage (hours worked over hours available) | Same. These are time, not money |
| Timesheet rows (operator label, hours, meters, activity) and breakdown rows | The owning organisation, the hirer, the user organisation, the supplier when it is a guest and only for its own plant, and the main contractor and HSE for coordination. The client and consultant see only the aggregate utilisation, except for a lifting machine (next row). This is the decision taken for B-1 |
| Condition reports | The same set as timesheets. For a lifting machine, timesheets, breakdowns and condition reports are also visible to the safety-visibility parties (section 2.2, V-1 policy) |
| Lift plans and weather holds | Every project member with `ptw:view`, because a lift affects the work of others and a hold stops it |
| A caller outside the predicate | Gets `404 NOT_FOUND`, never `403` |

#### The `visible_plant` policy (V-1 in the database)

The predicate `visiblePlant(caller)` is also a database policy on the three narrowing WSH tables, `plant_timesheets`, `plant_breakdowns` and `plant_condition_reports`, so a query that skips the service layer still cannot read them. The **policy set per narrowing table is exactly two**: the PERMISSIVE `tenant_project_scope TO pm_app` of ADR-0005 for the needed commands, and the RESTRICTIVE `visible_plant FOR SELECT TO pm_app` below (plus, for each job role that reads the table, its named per-command policy of section 2.2.1). Permissive policies are OR-ed with it and would narrow nothing, so the narrowing is **one RESTRICTIVE policy `TO pm_app` per table with a single predicate and no `OR`** (R9). It reads `app.party_org_id` (the organisation the caller acts for, ADR-0005) and matches it to a visibility-set column. There is no `participants` join.

Each of the three tables carries `visible_org_ids uuid[] NOT NULL`, filled by the plant handler at insert from the asset: the owner, hirer and user organisations, plus the coordinator organisations of the project (the main contractor and the HSE participant's organisation, resolved from the project's participant rows). The coordinator roles are therefore handled **inside the one predicate**, as members of the set. For a **lifting category** the set on all three tables also holds **the safety-visibility parties of the project** (leader ruling), defined once: every participant whose party class is `consultant` (`lead_consultant`, `mep_consultant`, `design_subconsultant`, `supervision_consultant`, PARTIES.md §1.1), **plus** the party types `developer` and `pmc` (the PMC sits in class `developer`). `cost_consultant` is excluded: it has no safety role. The same definition is used in the E-07 consumer, in AC-32 and in the generated tests. The handler refreshes every set when the asset's organisations, the asset's category or the coordinator and safety-visibility participants change (E-07, and a category `PATCH`). A test adds a participant **after** rows exist and shows the existing rows become visible to it, and a test removes one and shows they stop. The set holds organisation ids only, never a contract id or an amount.

```sql
CREATE POLICY visible_plant ON plant_timesheets
  AS RESTRICTIVE FOR SELECT TO pm_app
  USING (nullif(current_setting('app.party_org_id', true), '')::uuid = ANY (visible_org_ids));
-- Generated for plant_breakdowns and plant_condition_reports from the registry.
```

An unset `app.party_org_id` gives `NULL = ANY (...)`, which is not true, so the policy fails closed. Mutation test: removing `visible_plant` from any of the three tables must make AC-32 fail (a caller outside the set reads a row). The generated test per route (V-1) runs against the service and the database.

#### 2.2.1 Who may write a CON row (binding ruling)

**A CON row is written only inside a transaction of a contract-party actor** (for example the hirer's confirm or reconcile step, whose `app.participant_id` has a `contract_party` row on the row's contract), **or by a registered job role**. No CON write runs as a non-party actor, and none runs as a superuser, a policy-bypassing role or an ad-hoc "system actor".

A job role has no participant, so `contract_isolation` could never admit it. Each role is therefore built on the R10 pattern of ADR-0016 condition h:

1. **A `TO <role>` policy on every table the role reads or writes**, with the tenant and project predicate (`tenant_id` and `project_id` equal `app.tenant_id` and `app.project_id`) and nothing broader. A role has no policy on any other table, so under FORCE RLS it reads nothing there.
2. **The exact grants**, listed below, and no others.
3. **The contract is not carried in the message.** The job message holds ids only (tenant, project, and the one record id). The role resolves `contract_id` from the order row it reads, then writes it on the row it inserts. The composite foreign key of section 2.2 keeps that row under the same contract as its parent.
4. **Session settings** are `app.tenant_id` and `app.project_id`. **The core job runner sets them from the verified outbox row, never the module**, and the module code cannot choose them. The role never sets `app.participant_id`.
5. **A fitness-registry entry** names each policy and grant. **Mutation tests** (S9): delete the registry entry, widen a grant, remove a `TO <role>` policy, run an insert as a non-party `pm_app` session, and show that each role **cannot read a CON table it has no policy on** (for example `plant_charge_writer` reading `hire_reconciliations`). Each must fail the build.

| Registered job role | SELECT (with a `TO <role>` policy) | INSERT (with a `TO <role>` policy) | Message holds | Trigger |
| --- | --- | --- | --- | --- |
| `plant_charge_writer` | `plant_timesheets`, `plant_assets`, `plant_breakdowns` (WSH, whole table: it needs `liability`), `hire_orders`, `hire_order_amendments` (CON) | `hire_timesheet_charges` | `timesheet_id` | Outbox message when a timesheet is signed |
| `plant_accrual_writer` | `hire_orders`, `hire_timesheet_charges`, `hire_adjustments`, `plant_logs` | `hire_accruals` | `period` | Monthly job |
| `plant_idle_cost_writer` | `plant_alert_events`, `plant_assets` (WSH), `hire_orders`, `hire_order_amendments` (CON) | `plant_idle_cost_alerts` | `alert_event_id` | After the WSH idle alert exists (section 3.5.1) |

**Exact policy set, following the `pm_hse` pattern of `docs/design/04-hse-incidents.md`.** `FORCE ROW LEVEL SECURITY` stays on every table and no exception is added to it. A policy's `FOR` takes one command, so each role gets **one named PERMISSIVE policy per command, each `TO` that role**, carrying only the tenant and project predicate `P` (`tenant_id` and `project_id` equal `app.tenant_id` and `app.project_id`). Example for `plant_charge_writer`:

```sql
CREATE POLICY charge_writer_select ON hire_orders AS PERMISSIVE FOR SELECT TO plant_charge_writer USING (P);
CREATE POLICY charge_writer_select ON hire_order_amendments AS PERMISSIVE FOR SELECT TO plant_charge_writer USING (P);
CREATE POLICY charge_writer_select ON plant_timesheets AS PERMISSIVE FOR SELECT TO plant_charge_writer USING (P);
CREATE POLICY charge_writer_select ON plant_assets AS PERMISSIVE FOR SELECT TO plant_charge_writer USING (P);
CREATE POLICY charge_writer_select ON plant_breakdowns AS PERMISSIVE FOR SELECT TO plant_charge_writer USING (P);
CREATE POLICY charge_writer_select ON hire_timesheet_charges AS PERMISSIVE FOR SELECT TO plant_charge_writer USING (P); -- own target, for RETURNING and ON CONFLICT
CREATE POLICY charge_writer_insert ON hire_timesheet_charges AS PERMISSIVE FOR INSERT TO plant_charge_writer WITH CHECK (P);
```

The column grants are **not** repeated in SQL here: the table below is the single source, and the migration and the fitness entry are generated from it. The example policies above are generated per role from the registry. The restrictive policies `contract_isolation` (on CON tables) and `visible_plant` (on the three narrowing tables) are written `AS RESTRICTIVE ... TO pm_app`, so no job role is bound by them. The policy count per role is **one `SELECT` policy for every table it reads, its own target table included, plus one `INSERT` policy on its one target** (for `plant_charge_writer`: six `SELECT` policies, on `hire_orders`, `hire_order_amendments`, `plant_timesheets`, `plant_assets`, `plant_breakdowns` and `hire_timesheet_charges`, and one `INSERT`). The **grants are column-limited and list exactly the CON inputs each role reads**, and each entry is in the fitness registry:

| Role | Table | Columns granted `SELECT` (the whole set, and no other column) |
| --- | --- | --- |
| `plant_charge_writer` | `hire_orders` | `id`, `tenant_id`, `project_id`, `deleted_at`, `contract_id`, `asset_id`, `basis`, `rate_minor`, `currency`, `wet_or_dry`, `minimum_hours_per_period`, `weekly_divisor_days`, `monthly_divisor_days`, `standby_rate_pct`, `breakdown_free_hours`, `from_date`, `planned_to`, `status` |
| `plant_charge_writer` | `hire_order_amendments` | `tenant_id`, `project_id`, `deleted_at`, `order_id`, `contract_id`, `amendment_kind`, `effective_from`, `new_planned_to`, `new_rate_minor` |
| `plant_accrual_writer` | `hire_timesheet_charges` | `id`, `calc_input_hash`, `tenant_id`, `project_id`, `deleted_at`, `order_id`, `contract_id`, `work_date`, `charge_minor`, `currency` |
| `plant_accrual_writer` | `hire_adjustments` | `id`, `tenant_id`, `project_id`, `deleted_at`, `order_id`, `contract_id`, `adjustment_kind`, `effective_on`, `amount_minor`, `currency`, `status` |
| `plant_accrual_writer` | `hire_orders` | `id`, `tenant_id`, `project_id`, `deleted_at`, `contract_id`, `asset_id`, `currency`, `status`, `cost_code_id`, `wet_or_dry`, `fuel_policy` |
| `plant_idle_cost_writer` | `hire_orders` | `id`, `tenant_id`, `project_id`, `deleted_at`, `contract_id`, `asset_id`, `basis`, `rate_minor`, `currency`, `weekly_divisor_days`, `monthly_divisor_days`, `standby_rate_pct`, `from_date`, `planned_to`, `status` |
| `plant_idle_cost_writer` | `hire_order_amendments` | `tenant_id`, `project_id`, `deleted_at`, `order_id`, `contract_id`, `amendment_kind`, `effective_from`, `new_planned_to`, `new_rate_minor` |
| `plant_charge_writer` | `hire_timesheet_charges` (own target) | `id`, `tenant_id`, `project_id`, `deleted_at`, `order_id`, `timesheet_id`, `calc_version` |
| `plant_accrual_writer` | `hire_accruals` (own target) | `id`, `tenant_id`, `project_id`, `deleted_at`, `order_id`, `period`, `computed_from_hash` |
| `plant_idle_cost_writer` | `plant_idle_cost_alerts` (own target) | `id`, `tenant_id`, `project_id`, `deleted_at`, `alert_event_id` |

**Why `tenant_id`, `project_id` and `deleted_at` are in every list.** On PostgreSQL 16 a role with a column-limited `SELECT` fails on a `WHERE tenant_id = ...` or `WHERE deleted_at IS NULL` if those columns are not granted, and the `TO <role>` policy `P` itself reads `tenant_id` and `project_id`. Every CON table a role reads therefore grants those filter columns, and any further filter column is **generated from the registry's query set**, so the lists cannot drift from the queries. **Where the accrual writer gets its inputs:** `adjustment_kind` is read from `hire_adjustments` (it decides whether a row counts as hire, fuel or other in the accrual), and `cost_code_id` is read from `hire_orders`, where the hirer sets it when the order is approved (section 2.11). **`INSERT ... RETURNING` and `ON CONFLICT` read target-table columns**, so each writer's target table also gets a column-limited `SELECT` on `id` and its unique-key columns (for example `tenant_id`, `order_id`, `timesheet_id`, `calc_version` on `hire_timesheet_charges`), listed in the same fitness entry. The writers use no other `RETURNING` column.

**The WSH reads by the job roles have no column list**, because a WSH table carries no money (R7): `plant_timesheets`, `plant_assets` and `plant_alert_events` are granted whole-table `SELECT` to the roles that need them, under the `TO <role>` policy. **The job runner reaches each job role through its own separate pooled connection, never through `SET ROLE`**, so a `pm_app` connection can never become a job role and a job connection never holds `pm_app` privileges.

The `INSERT` grants are `INSERT` on the one target table of each role (the writers' target tables are `hire_timesheet_charges`, `hire_accruals` and `plant_idle_cost_alerts`). The fitness entry of each role records **its column set and its policy set**. Each role is a **dedicated `NOLOGIN`, `NOBYPASSRLS` role that does not inherit `pm_app`** (it is not a member of it), reached only by the core job runner. Each `TO <role>` policy is PERMISSIVE for its one command, with `USING (P)` for `SELECT` and `WITH CHECK (P)` for `INSERT`, where `P` tests `tenant_id` and `project_id`. Mutation tests add one column grant outside a role's set and show the fitness check fails.

`plant_charge_writer` must read orders and amendments to run `computeHireCharge`, which is why the earlier "INSERT only" form could not work. Adjustments (damage, standby, fuel recharge) are **never** created by the user site's action: a condition report, breakdown or correction is a WSH fact, and the hirer-side party proposes the adjustment from it in its own transaction (`POST /hire-orders/{id}/adjustments`).

### 2.3 Numbering

All numbers come from `NumberingService.allocateNumber(scope, code)` (R8). The sequence is gapless per scope and a deleted draft keeps its number (spec 01 §4.3). There is no local sequence table.

| Record | Code and form | Scope |
| --- | --- | --- |
| `plant_assets` | `EQP-<tenant>-<seq>` (spec 06 §4.3) | Tenant |
| `plant_certificates` | `PCERT-<tenant>-<seq>` | Tenant |
| `plant_requisitions` | `PRQ-<project>-<seq>` | Project |
| `plant_timesheets` | `PTS-<project>-<seq>` | Project |
| `plant_breakdowns` | `PBD-<project>-<seq>` | Project |
| `plant_offhire_requests` | `POF-<project>-<seq>` | Project |
| `plant_condition_reports` | `PCR-<project>-<seq>` | Project |
| `lift_plans` | `LP-<project>-<seq>` | Project |
| `hire_orders` | `HO-<tenant>-<seq>` (spec 06 names it `HA-`, section 9.6) | Tenant |
| `hire_reconciliations` | `HR-<tenant>-<seq>` | Tenant |
| `plant_logs`, `maintenance_jobs` | `PLOG-<project>-<seq>`, `MNT-<tenant>-<seq>` (spec 06 §4.3) | Project, tenant |

The codes `PRQ`, `PTS`, `PBD`, `POF`, `PCR`, `LP`, `HO` and `HR` are proposals and need a uniqueness check across specs (section 9.4).

### 2.4 The register

#### `plant_assets` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `tenant_id`, `project_id` | uuid NOT NULL | Composite FK to `projects (tenant_id, id)` |
| `ref`, `seq` | text, integer NOT NULL | `EQP-<tenant>-<seq>` |
| `ownership` | text NOT NULL | `owned` or `hired` |
| `plant_category` | text NOT NULL | Enum owned by spec 06 and used by spec 03 `dsr_equipment_line`: `tower_crane`, `mobile_crane`, `crawler_crane`, `hoist`, `mewp`, `forklift`, `excavator`, `loader`, `truck`, `pressure_vessel`, `scaffold`, `generator`, `vehicle`, `other` |
| `make_model`, `serial_no`, `plate_no`, `year_of_manufacture` | text, text, text NULL, integer NULL | `serial_no` is required for any category that needs certification (the certificate names it) |
| `capacity_value`, `capacity_unit` | numeric(12,3) NULL, text NULL | Rated capacity, for example `safe_working_load` in `kg`, with `capacity_unit IN ('kg','t','m3','kw','m')` |
| `owner_org_id` | uuid NOT NULL | Who owns the machine. For hired plant this is the supplier organisation, which may be record-only (spec 01 organisation without participant) |
| `supplier_org_id` | uuid NULL | Required when `ownership = 'hired'`. Equals `owner_org_id` unless an intermediary hired it out |
| `hirer_org_id` | uuid NULL | The organisation that signed the hire, when hired. An organisation id, not a contract id, so it is not a CON reference |
| `user_org_id` | uuid NOT NULL | The organisation whose work uses the machine. Drives ABAC A2 |
| `status` | text NOT NULL | Cached state, section 3.1. One writer: the plant state handler |
| `location_node_id` | uuid NULL | `lbs_node` where the machine stands (glossary C-30). Changed only through a move row |
| `on_site_from` | date NULL | Set at on-hire or mobilisation |
| `expected_release_on` | date NULL | What the site plans (P-4). Independent of any contract date |
| `last_used_on` | date NULL | The latest `work_date` of a signed timesheet with `hours_worked > 0`. One writer: the timesheet handler |
| `cert_required` | boolean NOT NULL | Copied at create from the category rule `plant.certification.required_categories` (section 3.3) so a later rule change does not silently unblock a machine |
| `qr_code_id` | uuid NULL | The QR token of ADR-0010 and U-06. An anonymous scan reveals nothing except a sign-in prompt (spec 06 R-58, L-033) |
| `demobilised_on` | date NULL | |
| envelope | | |

Constraints and indexes:

- `UNIQUE (tenant_id, project_id, id)`.
- `UNIQUE (tenant_id, ref) WHERE deleted_at IS NULL`.
- `UNIQUE (tenant_id, project_id, owner_org_id, serial_no) WHERE serial_no IS NOT NULL AND deleted_at IS NULL AND demobilised_on IS NULL` (one live row per machine per project).
- `CHECK (ownership = 'owned' OR supplier_org_id IS NOT NULL)`.
- `CHECK (NOT cert_required OR serial_no IS NOT NULL)`.
- Indexes: `(tenant_id, project_id, status)`; `(tenant_id, project_id, plant_category, status)`; `(tenant_id, project_id, user_org_id, status)`; `(tenant_id, project_id, last_used_on)` for the idle scan; one on every foreign key (Std §8).

#### `plant_asset_moves` (class WSH, append-only)

`asset_id`, `from_node_id`, `to_node_id`, `moved_at`, `reason` (`mobilise`, `relocate`, `demobilise`), `recorded_by`. Insert-only by trigger (no UPDATE or DELETE for any role). The location on `plant_assets` is the last move. The main contractor coordinates the cranes: only `plant:assign` may insert a move for a machine whose `plant_category` is a lifting category.

### 2.5 Certificates

#### `plant_certificates` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `PCERT-<tenant>-<seq>` |
| `asset_id` | uuid NOT NULL | Composite FK to `plant_assets` |
| `cert_type` | text NOT NULL | `third_party_examination`, `load_test`, `rigging_examination`, `scaffold_inspection`, `pressure_vessel`, `operator_competency_ref` (a link only, the person document lives elsewhere), `registration`, `insurance` |
| `issuing_body` | text NOT NULL | The accredited inspection body |
| `accreditation_ref` | text NULL | The body's accreditation (EIAC in Dubai, section 3.3) |
| `cert_no` | text NOT NULL | |
| `serial_no_on_certificate` | text NOT NULL | Must equal the asset's `serial_no` for a certified category. A changed machine voids the old certificate (spec 06 R-36, research DXB-29) |
| `safe_working_load`, `sw_unit` | numeric NULL, text NULL | As written on the certificate |
| `valid_from`, `valid_to` | date NOT NULL | `CHECK (valid_to > valid_from)` |
| `status` | text NOT NULL | `pending_verification`, `verified`, `expiring`, `expired`, `rejected`, `superseded`. Section 3.3 |
| `verified_by`, `verified_at` | uuid NULL, timestamptz NULL | Set by `plant_certificate:verify` (consultant or plant manager, spec 06 §5.9) |
| `supersedes_id` | uuid NULL | The certificate this one replaces |
| `watch_item_id` | uuid NULL | The expiry watchtower item (P-6) |
| `blocker_id` | uuid NULL | The `Blockers.raise` id while the certificate is expired. Cleared by `Blockers.resolve` |
| envelope | | The certificate file is an attachment (ADR-0007) |

A new certificate never edits an old one. `supersedes_id` links them and the old one becomes `superseded` when the new one is verified. A `verified` certificate that passes `valid_to` is moved to `expired` by the watchtower callback, not by a cron in this module.

Constraints: `UNIQUE (tenant_id, project_id, id)`; `UNIQUE (tenant_id, ref)`; `UNIQUE (tenant_id, asset_id, cert_type, cert_no)`; `CHECK (status <> 'verified' OR verified_by IS NOT NULL)`. Indexes: `(tenant_id, project_id, asset_id, status)`; `(tenant_id, project_id, valid_to) WHERE status IN ('verified','expiring')` for the board.

### 2.6 Requisitions

#### `plant_requisitions` (class WSH, no money)

`ref`, `requesting_org_id`, `plant_category`, `capacity_min_value`, `capacity_unit`, `needed_from`, `needed_to`, `location_node_id`, `reason`, `language` (`en` or `ar`), `status` (`draft`, `submitted`, `approved`, `rejected`, `fulfilled`, `cancelled`), `workflow_instance_id`, `fulfilled_asset_id`. A requisition asks for a machine. It has no price. The quote and the order are the CON hire order (R3). Approval runs on the engine template `06.plant_requisition`.

### 2.7 On-hire and off-hire inspections

#### `plant_condition_reports` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `PCR-<project>-<seq>` |
| `asset_id` | uuid NOT NULL | |
| `report_kind` | text NOT NULL | `on_hire`, `off_hire` or `periodic` |
| `inspected_on` | date NOT NULL | |
| `meter_value`, `meter_unit` | numeric NULL, text NULL | Engine hours or kilometres at the time |
| `fuel_level_pct` | smallint NULL | `CHECK (fuel_level_pct BETWEEN 0 AND 100)` |
| `overall_condition` | text NOT NULL | `good`, `fair`, `damaged` |
| `inspector_user_id` | uuid NOT NULL | The user site's inspector |
| `user_signed_at`, `supplier_signed_at` | timestamptz NULL | Signature rows are spec 02 digital signatures (U-14). The supplier signs only when it is a guest. Otherwise the supplier's driver signature is a photo attachment |
| `status` | text NOT NULL | `draft`, `signed`, `disputed` |
| envelope | | Photos are attachments, at least four for `on_hire` and `off_hire` |

#### `plant_condition_items` (class WSH)

`report_id`, `item_key` (from the form template, for example `tyres`, `boom`, `hook_block`, `limit_switches`, `safety_devices`, `lights`), `result` (`ok`, `defect`, `not_applicable`), `note`. `CHECK (result <> 'defect' OR length(btrim(note)) > 0)` and `CHECK (result <> 'not_applicable' OR length(btrim(note)) > 0)`. The template comes from the forms builder (U-07 basic) as a definition only, as in `docs/design/04-quality.md` Q-4.

Rules: an `off_hire` report compares item by item with the latest `on_hire` report of the same asset on the same project, and the difference is shown to the hirer. The damage **charge** is a CON adjustment (section 2.13), never a column here.

### 2.8 Daily timesheets

#### `plant_timesheets` (class WSH, no amounts)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `PTS-<project>-<seq>` |
| `asset_id` | uuid NOT NULL | |
| `work_date` | date NOT NULL | |
| `operator_label` | text NOT NULL | The operator's name as shown on site. No identity number (staff-documents design) |
| `operator_worker_id` | uuid NULL | Spec 06 `worker`, R3. Null in R2 |
| `meter_start`, `meter_end` | numeric(12,1) NULL | Engine hours. `CHECK (meter_end >= meter_start)` |
| `hours_worked`, `standby_hours`, `breakdown_hours`, `weather_hold_hours` | numeric(4,1) NOT NULL DEFAULT 0 | Each `>= 0`. `CHECK (hours_worked + standby_hours + breakdown_hours + weather_hold_hours <= 24)` |
| `location_node_id` | uuid NOT NULL | Where it worked |
| `activity` | text NOT NULL | What it did. The operator's language, `language char(2)` |
| `lift_plan_id` | uuid NULL | Set when the day included a planned lift |
| `status` | text NOT NULL | `draft`, `signed`, `countersigned`, `disputed`, `locked` |
| `signed_by`, `signed_at` | uuid NULL, timestamptz NULL | The user site. Section 3.2 |
| `countersigned_by`, `countersigned_at` | uuid NULL, timestamptz NULL | The supplier, when a guest |
| `locked_at` | timestamptz NULL | Set by the lock job after the lock window (`plant.timesheet.lock_hours`, default 72, UNVERIFIED as a business value) |
| envelope | | |

Constraints and indexes:

- `UNIQUE (tenant_id, project_id, asset_id, work_date) WHERE deleted_at IS NULL`: one timesheet per machine per day.
- `CHECK (status NOT IN ('signed','countersigned','locked') OR signed_by IS NOT NULL)`.
- A `locked` row is immutable (trigger). A correction after the lock is a new `plant_timesheet_corrections` row (class WSH, append-only, `timesheet_id`, `field`, `old_value`, `new_value`, `reason`, `corrected_by`), signed the same way. In R3 a correction after the period was reconciled raises **no** CON row. The hirer-side party proposes a `hire_adjustments` row from the WSH correction row in its own transaction (section 2.2.1). The correction row itself holds no amount.
- Indexes: `(tenant_id, project_id, asset_id, work_date DESC)`; `(tenant_id, project_id, work_date, status)`; `(tenant_id, project_id, status) WHERE status = 'draft'` for the unsigned queue.

### 2.9 Breakdowns

#### `plant_breakdowns` (class WSH)

`ref`, `asset_id`, `reported_at`, `reported_by`, `fault_category` (`mechanical`, `electrical`, `hydraulic`, `tyre_track`, `operator_damage`, `weather`, `other`), `description`, `liability` (`supplier`, `hirer`, `undetermined`), `blocks_work` boolean, `blocker_id` uuid NULL (from `Blockers.raise`), `resumed_at` timestamptz NULL, `status` (`open`, `resolved`), `standdown_from`, `standdown_to` (timestamptz NULL). `UNIQUE (tenant_id, project_id, asset_id) WHERE status = 'open'`: at most one open breakdown per machine. The `liability` field decides in R3 whether stand-down hours are deducted from the hire charge (R-43); the deduction itself is a CON row.

### 2.10 Off-hire

#### `plant_offhire_requests` (class WSH)

`ref`, `asset_id`, `requested_by`, `requested_on`, `planned_collection_on`, `collection_ref` (the supplier's collection note number), `collected_on`, `status` (`requested`, `confirmed`, `collection_scheduled`, `collected`, `cancelled`), `off_hire_report_id` uuid NULL (a `plant_condition_reports` row of kind `off_hire`). `UNIQUE (tenant_id, project_id, asset_id) WHERE status IN ('requested','confirmed','collection_scheduled')`.

The notice period of the contract is a CON term, so it is checked only on the hirer's confirm route, which reads the order inside the hirer's own contract scope (section 3.2). The user-site request carries no notice rule, so a user site that is not a party never learns the contract terms.

### 2.11 The hire order (CON, R3)

#### `hire_orders` (class CON)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `HO-<tenant>-<seq>` |
| `contract_id` | uuid NOT NULL | The hirer's supplier agreement (section 2.2). Composite FK to the contract header (class WSH) |
| `asset_id` | uuid NULL | Composite FK to `plant_assets`. Null until the supplier names the machine |
| `requisition_id` | uuid NULL | WSH reference, allowed in this direction |
| `supplier_org_id` | uuid NOT NULL | |
| `plant_category` | text NOT NULL | |
| `basis` | text NOT NULL | `hourly`, `daily`, `weekly`, `monthly` |
| `rate_minor`, `currency` | bigint NOT NULL, char(3) NOT NULL | `CHECK (rate_minor > 0)` |
| `wet_or_dry` | text NOT NULL | `wet` includes operator and fuel. `dry` does not (R-43) |
| `fuel_policy` | text NOT NULL | `supplier_fuels`, `hirer_fuels` |
| `minimum_hours_per_period` | numeric(6,1) NULL | Minimum charge per day or month |
| `weekly_divisor_days` | smallint NULL | Days used to price one day of a weekly rate, fixed at approval. `CHECK (basis <> 'weekly' OR weekly_divisor_days IN (5, 6, 7))`. A contract term, so the charge needs no calendar read |
| `monthly_divisor_days` | smallint NULL | Days used to pro-rate a monthly rate. `CHECK (basis <> 'monthly' OR monthly_divisor_days IN (26, 28, 30, 31))`. A contract term, not a rule |
| `standby_rate_pct` | numeric(5,2) NOT NULL DEFAULT 0 | Share of the rate charged for a standby day, `0` to `100` |
| `breakdown_free_hours` | numeric(5,1) NOT NULL DEFAULT 0 | Hours of supplier-liable breakdown not deducted before deduction starts |
| `mobilisation_minor`, `demobilisation_minor` | bigint NOT NULL DEFAULT 0 | One-off charges |
| `from_date`, `planned_to` | date NOT NULL | Contract dates. Never copied to a WSH row (P-4) |
| `notice_days_for_offhire` | smallint NOT NULL DEFAULT 0 | |
| `cost_code_id` | uuid NULL | Spec 07 `cost_code`, set by the hirer at approval. The accrual copies it |
| `reconcile_tolerance_minor` | bigint NOT NULL DEFAULT 0 | An invoice line within this difference is treated as matched |
| `status` | text NOT NULL | `draft`, `submitted`, `approved`, `on_hire`, `off_hire_pending`, `off_hired`, `closed`, `cancelled` |
| `workflow_instance_id` | uuid NULL | `06.hire_order` |
| envelope | | The signed agreement is an attachment |

Constraints and indexes:

- `UNIQUE (tenant_id, project_id, contract_id, id)` for CON children.
- `UNIQUE (tenant_id, ref) WHERE deleted_at IS NULL`.
- `CHECK (planned_to >= from_date)`.
- **Overlap is enforced per contract, never across contracts.** Two live orders of the **same** contract cannot overlap on the same machine: `EXCLUDE USING gist (tenant_id WITH =, contract_id WITH =, asset_id WITH =, daterange(from_date, planned_to, '[]') WITH &&) WHERE (asset_id IS NOT NULL AND status NOT IN ('cancelled','closed') AND deleted_at IS NULL)` (needs `btree_gist`, section 9.2, T-6). A constraint that spans contracts is deliberately absent: it would let a party learn, from a refusal, that another contract holds the machine. The cross-contract rule lives on the WSH asset instead: a machine has at most one live on-hire (`plant_assets.status`, written by the one state handler), and the on-hire transaction takes `SELECT ... FOR UPDATE` on the WSH asset row before it checks the status, so two hirers cannot both pass the check, and a second on-hire returns `422 PLANT_ALREADY_ON_HIRE`, which reveals only a fact the project already sees on the board.
- Indexes: `(tenant_id, contract_id, status)`; `(tenant_id, asset_id)`; `(tenant_id, supplier_org_id)`; one on each foreign key.

#### `hire_order_amendments` (class CON, append-only)

An extension, a rate change or an early termination. Columns: `order_id`, `contract_id`, `amendment_kind` (`extend`, `rate_change`, `terminate_early`, `swap_machine`), `effective_from`, `new_planned_to`, `new_rate_minor`, `reason`, `approved_by`. Insert-only. The effective terms for a day are the order plus the amendments in force on that day. A rate change never rewrites earlier accruals.

### 2.12 The hire charge, derived from timesheets (CON, R3)

#### `hire_timesheet_charges` (class CON)

One row per signed timesheet day, a sibling of `plant_timesheets` (R9). Columns: `order_id`, `contract_id`, `timesheet_id` (composite FK to the WSH row), `work_date`, `chargeable_units` (numeric: hours, days or fraction of a month), `deduction_hours`, `charge_minor`, `currency`, `calc_version` (the version of the pure function, section 3.7), `calc_input_hash`. `UNIQUE (tenant_id, order_id, timesheet_id, calc_version)`. The row is **not** written in the signer's transaction. The user-site supervisor who signs may not be a party to the contract, and a CON row is never written by a non-party actor (section 2.2.1). Signing publishes an internal outbox message, and the registered job role `plant_charge_writer` computes and inserts the row (section 3.7).

### 2.13 Adjustments, accruals, reconciliation (CON, R3)

#### `hire_adjustments`

`order_id`, `contract_id`, `effective_on` (date, `NOT NULL`: the day the adjustment applies, used by the accrual period filter), `adjustment_kind` (`damage`, `fuel_recharge`, `standby`, `minimum_charge`, `mobilisation`, `demobilisation`, `credit`, `other`), `amount_minor` (signed), `currency`, `source_ref` (a condition report, breakdown or correction row, all WSH, allowed direction), `reason`, `status` (`proposed`, `agreed`, `disputed`, `waived`), `agreed_by`. Append-only except `status`, which changes through the engine template `06.hire_reconciliation`.

#### `hire_accruals` (spec 06 `plant_cost_accrual`)

`order_id`, `contract_id`, `asset_id`, `period` (`char(6)`, `YYYYMM`), `hire_minor`, `adjustment_minor`, `fuel_minor`, `currency`, `cost_code_id` (spec 07 `cost_code`), `status` (`draft`, `posted`, `reversed`), `computed_from_hash`; `UNIQUE (tenant_id, order_id, period, computed_from_hash)`. `computed_from_hash` covers the sorted `(id, calc_input_hash)` pairs of the period's `hire_timesheet_charges` rows, the sorted `(id, amount_minor, currency)` of the agreed `hire_adjustments` rows whose `effective_on` falls in the period, the fuel litres read from `plant_logs`, the order's `cost_code_id`, `wet_or_dry` and `fuel_policy`, and the period. That is why the accrual writer is granted `id` on both input tables. Computed monthly from `hire_timesheet_charges` and agreed `hire_adjustments`, per R-43. A posted accrual is never edited: a correction posts a reversal and a new row. Written only by the registered job role `plant_accrual_writer`, or by a contract-party actor's explicit post action. Published as E-60 (contract-scoped, section 6).

#### `hire_reconciliations` and `hire_reconciliation_lines`

A reconciliation compares one supplier invoice with the timesheets it should be based on.

- Header `hire_reconciliations`: `order_id`, `contract_id`, `ref`, `period_from`, `period_to`, `vendor_invoice_id` (spec 07, nullable until it exists) or the manual `supplier_invoice_no` plus `invoiced_total_minor`, `currency`, `computed_total_minor`, `variance_minor`, `status` (`open`, `matched`, `variance_accepted`, `disputed`, `approved_for_payment`), `approved_by`.
- Lines `hire_reconciliation_lines`: `reconciliation_id`, `contract_id`, `line_kind` (`hire`, `standby`, `fuel`, `mobilisation`, `damage`, `other`), `invoiced_minor`, `computed_minor`, `variance_minor`, `timesheet_ids uuid[]` (WSH rows), `outcome` (`matched`, `over_invoiced`, `under_invoiced`, `unsupported`), `note`.
- A day on the invoice with no signed timesheet is `unsupported`. A signed timesheet day missing from the invoice is `under_invoiced`.
- The period is blocked from reconciliation while it holds `draft` timesheets: `RECONCILIATION_PERIOD_OPEN`.

#### `plant_idle_cost_alerts` (class CON)

Unique key: `UNIQUE (tenant_id, alert_event_id)`.

The cost-bearing sibling of the WSH idle alert (section 2.18). `asset_id`, `order_id`, `contract_id`, `alert_event_id` (the WSH `plant_alert_events` row it belongs to), `idle_working_days`, `idle_cost_minor`, `currency`, `status`. It is written by `plant_idle_cost_writer` **after** the WSH alert exists. A failed CON write is retried with backoff and never blocks, delays or rolls back the WSH alert. It exists so that the WSH row can say "idle for 4 days" to anyone on the project while only the contract parties see "AED x".

### 2.14 Equivalence of the two idle alerts

For one idle episode there is one WSH row (`plant_alert_events`, no amount) and, in R3, at most one CON row. The planner sends two notifications: the WSH one to the project audience of the alert, the CON one to the contract's parties only, with `commercialScope = contract` (ADR-0015 as amended by the CON rule). A recipient is never sent the amount through the WSH notification.

### 2.15 Critical lift plans

#### `lift_plans` (class WSH)

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `tenant_id`, `project_id`, `ref`, `seq` | | `LP-<project>-<seq>` |
| `lift_class` | text NOT NULL | `routine`, `critical`, `tandem`, `personnel_lift`. The thresholds that make a lift `critical` are rule data, section 3.4 |
| `crane_asset_id` | uuid NOT NULL | Composite FK to `plant_assets`. Category must be a lifting category |
| `ptw_id` | uuid NULL | Spec 04 lifting permit, set when the permit is requested. A plan can be approved before the permit exists |
| `valid_from`, `valid_to` | date NOT NULL | `CHECK (valid_to >= valid_from)`. A plan covers one lift or a repeat of the same lift, not a campaign |
| `load_description` | text NOT NULL | |
| `load_weight_kg`, `rigging_weight_kg` | numeric(10,1) NOT NULL | Rigging includes the hook block and slings |
| `radius_m`, `boom_length_m`, `lift_height_m` | numeric(6,2) NOT NULL | |
| `rated_capacity_kg_at_radius` | numeric(10,1) NOT NULL | Read from the manufacturer's load chart for the configuration. The chart is an attachment |
| `capacity_source` | text NOT NULL | `manufacturer_chart` or `certificate`. A value typed with no attached chart is refused |
| `utilisation_pct` | numeric(6,2) NOT NULL | `(load_weight_kg + rigging_weight_kg) / rated_capacity_kg_at_radius * 100`, computed by the server and stored with its inputs so a review sees what was approved |
| `ground_bearing_checked` | boolean NOT NULL | |
| `exclusion_zone_node_id` | uuid NULL | `lbs_node` or a drawing pin (spec 02) |
| `exclusion_zone_note` | text NOT NULL | |
| `wind_limit_ms`, `wind_limit_source` | numeric(4,1) NULL, text NULL | The limit that applies to this lift, copied from the rule at approval together with `limit_verified` |
| `emergency_plan_note` | text NOT NULL | |
| `certificate_snapshot_id` | uuid NULL | The verified `plant_certificates` row at approval |
| `status` | text NOT NULL | Section 3.4 |
| `author_id`, `approved_by`, `approved_at` | uuid | |
| `workflow_instance_id` | uuid NULL | `06.lift_plan` |
| envelope | | |

Constraints: `UNIQUE (tenant_id, project_id, id)`; `CHECK (utilisation_pct <= 100)` is **not** a database check, because the refusal is the business rule `LIFT_PLAN_CAPACITY_EXCEEDED` with its own code, enforced in the use case. The database holds `CHECK (rated_capacity_kg_at_radius > 0)` and `CHECK (load_weight_kg > 0)`. Indexes: `(tenant_id, project_id, crane_asset_id, valid_from)`; `(tenant_id, project_id, status)`; `(tenant_id, project_id, ptw_id)`.

#### `lift_plan_persons` (class WSH)

`lift_plan_id`, `role` (`appointed_person`, `crane_supervisor`, `crane_operator`, `rigger`, `signalman`, `slinger`), `person_label`, `worker_id` (NULL in R2), `user_id` (NULL), `competency_status` (`valid`, `expired`, `missing`, `declared`), `competency_valid_to` (date, `NOT NULL` for `valid` and `declared`, so a declared card without an expiry date is refused: `CHECK (competency_status NOT IN ('valid','declared') OR competency_valid_to IS NOT NULL)`), `competency_checked_at`, `declared_with_attachment` (boolean, R2). A plan needs at least one `appointed_person`, one `crane_operator`, one `rigger` and one `signalman`. Every person is checked through P-02 `Competency.check` (the one operator check, R-7, R-44). Where workforce data does not exist yet (R2), `Competency.check` runs in declared mode: the permit holder declares the card with its attached copy **and its `valid_to`**, and a card that is expired on the plan's `valid_from` or that lacks `valid_to` fails the check (spec 04 R-25). A declared card is never trusted without a date. The snapshot holds a valid or expired flag and `valid_to` only, no identity number (staff-documents design).

#### `lift_plan_gear` (class WSH)

`lift_plan_id`, `gear_kind` (`sling`, `shackle`, `spreader_beam`, `lifting_beam`, `other`), `identifier`, `swl_kg`, `examination_valid_to`, `examined_by`. A gear row with `examination_valid_to < valid_from` blocks submission (U-77 hook).

### 2.16 Weather holds

#### `plant_weather_rules` (class WSH, configuration)

`scope` (`project` or `category`), `plant_category` NULL, `kind` (`wind_speed_sustained`, `wind_gust`, `lightning`, `heat_index`, `dust_visibility`, `rain`), `threshold_value` numeric, `threshold_unit` (`m_per_s`, `km_per_h`, `km`, `mm_per_h`, `c`), `action` (`alert`, `hold`), `applies_to` (`lift`, `all_work`), `source` (`manufacturer`, `authority`, `project`), `source_ref` text, `limit_verified` boolean NOT NULL DEFAULT false, `effective_from`. A row set by `weather_rule:manage`. Every seeded row has `limit_verified = false` (P-9).

#### `weather_observations` (class WSH, append-only)

`location_node_id`, `kind`, `value`, `unit`, `observed_at`, `source` (`manual`, `site_anemometer`, `feed`), `observed_by` NULL, `feed_ref` NULL. R2 takes manual readings. A feed (U-17, NCM) arrives later through the `WeatherSource` port, with no public NCM API found (research U-78).

#### `weather_holds` (class WSH)

`rule_id`, `observation_id`, `location_node_id`, `asset_id` NULL (one hold per affected crane, or one for the location), `status` (`active`, `cleared`), `raised_at`, `cleared_at`, `cleared_by`, `clear_reason`, `reexamination_required` boolean, `blocker_id` uuid NULL (from `Blockers.raise`, resolved by `Blockers.resolve` when the hold clears, R8). A hold suspends the lifting permits at that location through the PTW module's own rule R-28 (this module raises the event, PTW suspends). A hold on a crane whose rule is marked as stability-affecting sets `reexamination_required`, and the crane's next lift plan activation needs a signed `periodic` condition report (research U-78: the Safety Guide asks for re-examination after weather that affects stability, UNVERIFIED as to the trigger value).

### 2.17 Plant log and maintenance (R3)

- **`plant_logs`** (class WSH, no amount): `asset_id`, `log_date`, `engine_hours`, `odometer_km`, `operator_label`, `fuel_issued_l numeric(8,1)`, `fuel_source` (`bowser`, `site_tank`, `station`, `supplier`), `fuel_ref` (delivery note number), `downtime_min`, `activity`, `source` (`manual`, `telematics`). `UNIQUE (tenant_id, project_id, asset_id, log_date, fuel_ref)`. `CHECK (fuel_issued_l >= 0)`. Litres only. The fuel **cost** reaches the CON accrual through the order's fuel policy and the supplier's fuel recharge, never through a column here.
- **`maintenance_jobs`** (class WSH, no amount): `asset_id`, `job_kind` (`preventive`, `breakdown`, `statutory_examination`), `due_by_hours`, `due_by_date`, `status` (`planned`, `in_progress`, `done`, `overdue`), `completed_on`, `breakdown_id`. Cost is not stored (T-3).

### 2.18 Alert events

#### `plant_alert_events` (class WSH, no amount)

The record that an alert fired, so it fires once per episode and the dashboard can list it. `asset_id`, `kind` (`offhire_due`, `idle`, `certificate_expiring`, `certificate_expired`, `operator_competency_expiring`, `lift_plan_expiring`), `episode_key` text, `payload` jsonb (identifiers and counts only: `idle_working_days`, `days_to_release`), `raised_at`, `cleared_at`, `cleared_reason`. `UNIQUE (tenant_id, project_id, asset_id, kind, episode_key)`. Certificate and competency alerts are **created by the watchtower** through the callback of section 3.5. This module only reacts. It does not emit those notifications itself.

## 3. State machines, rules and calculations

### 3.1 The asset

The states are spec 06 §5.9 with the hire facts added. Transitions are written by the state handler, never by a client `PATCH`.

```mermaid
stateDiagram-v2
    [*] --> Registered: register
    Registered --> Certified: certificate verified (or none required)
    Certified --> InService: assign to the project and a location
    InService --> OnHire: on-hire report signed (hired plant)
    OnHire --> InUse: first signed timesheet
    InUse --> Standby: no work, machine available
    Standby --> InUse: timesheet with hours worked
    InUse --> WeatherHold: weather hold raised
    WeatherHold --> InUse: hold cleared
    InUse --> Breakdown: breakdown reported
    Standby --> Breakdown: breakdown reported
    Breakdown --> InUse: breakdown resolved
    InService --> ExpiringCert: certificate within offsets
    ExpiringCert --> InService: new certificate verified
    InService --> Blocked: certificate expired
    InUse --> Blocked: certificate expired
    Blocked --> InService: recertified and verified
    InUse --> OffHireRequested: off-hire requested
    Standby --> OffHireRequested: off-hire requested
    OffHireRequested --> Collected: collected and off-hire report signed
    InService --> Demobilised: release (owned plant)
    Collected --> Demobilised: demobilised
```

`ExpiringCert` and `Blocked` are overlays on the operating state, held in a second column `cert_state` so the machine remembers whether it was `InUse` or `Standby` when the certificate lapsed. In the diagram they are drawn as states for clarity. A `Blocked` machine cannot receive a new timesheet with `hours_worked > 0` (`PLANT_CERTIFICATE_REQUIRED`), cannot be booked and cannot be named on a lift plan or a permit.

| Transition | Who | Check |
| --- | --- | --- |
| Register | `plant:create` | Category rule decides `cert_required`. A subcontractor registers only plant with `user_org_id` equal to its own organisation (A2) |
| Certified | `plant_certificate:verify` on the certificate | Issuer on the tenant's accepted-body list, serial matches, `valid_to` in the future (3.3) |
| Assign, move | `plant:assign` | `PlantEligibility.check(asset, today, 'assign')` |
| On-hire | `plant:edit` plus a signed `on_hire` condition report | At least four photos. Operator for a wet hire named. `PLANT_ALREADY_ON_HIRE` if a live on-hire exists |
| Off-hire | Section 3.2 | |

### 3.2 The hire lifecycle

```mermaid
stateDiagram-v2
    [*] --> Requisition: site requests a machine
    Requisition --> Ordered: approved, order raised (R3) or machine named (R2)
    Ordered --> OnHire: delivered, on-hire report signed
    OnHire --> OnHire: daily timesheets signed
    OnHire --> OnHire: breakdown and stand-down
    OnHire --> OffHireRequested: user site requests off-hire
    OffHireRequested --> OffHireConfirmed: hirer confirms (notice period met)
    OffHireConfirmed --> Collected: collected, off-hire report signed
    Collected --> Reconciled: final invoice reconciled (R3)
    Reconciled --> [*]
```

| Step | Actor and permission | Rules and errors |
| --- | --- | --- |
| Requisition | Site engineer or foreman of the user site (`plant:create` on a requisition) | Approval on `06.plant_requisition` (project manager, then plant manager if the project has one). `fulfilled_asset_id` is set when a machine is registered against it |
| Hire order (R3) | Hirer's commercial user, resource plant hire, action create | Contract must exist and the actor must be a party (`REFERENCE_INVALID` otherwise). `HIRE_PERIOD_OVERLAP` on an overlapping live order. Approval on `06.hire_order` against the approval matrix of the hirer |
| On-hire | Site engineer signs the report, plant manager confirms | Needs a verified unexpired certificate for a certified category (`PLANT_CERTIFICATE_REQUIRED`, params `assetId`, `reason` of `missing`, `expired` or `unverified`) and an `on_hire` report (`ON_HIRE_REPORT_REQUIRED`). The asset moves to `OnHire` under `SELECT ... FOR UPDATE` on the asset row (section 2.11). In R3 the order's `status` moves to `on_hire` only in the hirer's own transaction (`POST /hire-orders/{id}/mark-on-hire`, a `plant:hire` actor who is a contract party), never by a user-site engineer who may not be a party |
| Timesheet | Operator or foreman drafts, user-site supervisor signs | 3.2.1 |
| Breakdown | Operator, foreman or plant manager | `OPEN_BREAKDOWN_EXISTS` if one is open. If `blocks_work`, `Blockers.raise` creates a cross-party blocker so a ceiling or a lift that waits for the machine shows on the blocked party's dashboard (L-041). Resolving the breakdown calls `Blockers.resolve` |
| Off-hire request | User site | `OFFHIRE_REQUEST_EXISTS` if one is live. Open draft timesheets are allowed but warned about |
| Off-hire confirm | Hirer (resource plant hire, action confirm in R3, `plant:hire` in R2) | `OFFHIRE_NOTICE_NOT_MET` when `today + notice_days_for_offhire` is after `planned_collection_on` (R3 only, reads the CON order). `OFFHIRE_OPEN_TIMESHEETS` when unsigned timesheets exist |
| Collected | Hirer with the off-hire report | `OFFHIRE_REPORT_REQUIRED` without a signed `off_hire` report. The asset moves to `Collected` then `Demobilised`. In R3 the order moves to `off_hired` in the hirer's own transaction (`POST /hire-orders/{id}/mark-off-hired`) |
| Reconcile (R3) | QS or commercial user | 3.8 |

#### 3.2.1 Timesheet rules

1. One timesheet per machine per day. A second one is `TIMESHEET_EXISTS`.
2. The machine must be on hire or in service on `work_date` (`TIMESHEET_OUTSIDE_HIRE_PERIOD`). The check uses the asset's `on_site_from` and `demobilised_on`, which are WSH, so a caller without CON read can run it.
3. `meter_start` must be at least the previous signed day's `meter_end` (`METER_READING_REGRESSION`).
4. A `Blocked` machine cannot be given `hours_worked > 0` (`PLANT_CERTIFICATE_REQUIRED`). It may be given `standby_hours` so the idle record stays true.
5. Signing needs `plant_timesheet` action sign and a user-organisation match (A2). The signer cannot be the person named as `operator_label` when that person is a user (`SEGREGATION_OF_DUTIES`, owned by ADR-0014, R-54).
5a. A timesheet with `hours_worked > 0` for a lifting, MEWP or forklift category needs an operator whose competency passes `Competency.check` for that machine class on `work_date` (declared mode in R2 needs a `valid_to`). Otherwise `OPERATOR_COMPETENCY_REQUIRED`, with `params.reason` and no identity number.
6. Countersign by a guest supplier is optional. A supplier dispute moves the row to `disputed` with a reason and blocks the lock until resolved.
7. After `locked_at`, only a signed correction row may change a value (2.8).
8. Signing sets `last_used_on` when `hours_worked > 0` and publishes the outbox message. In R3 `plant_charge_writer` writes the charge afterwards (section 2.2.1). The signer's transaction writes no CON row.

### 3.3 Certificates and R-36

R-36 says a machine in a category that needs third-party certification cannot be assigned, booked or named on a lifting permit unless it has a verified, unexpired certificate from an issuer on the tenant's accepted-body list, with expiry alerts at 60, 30 and 7 days. This design stores that as **data**, not code:

| Rule key | Meaning | Default |
| --- | --- | --- |
| `plant.certification.required_categories` | Per emirate: `category` and `interval_months` | See the table below |
| `plant.certification.accepted_bodies` | The tenant's accepted-body list, with the accreditation scheme | Empty. The tenant fills it. No body is baked in |
| `plant.certification.alert_offsets_days` | Watchtower offsets for a plant certificate | `[60, 30, 7]` (R-36) |
| `plant.operator.alert_offsets_days` | Watchtower offsets for operator competency | `[60, 30, 7]` (staff-documents research, 60 days) |

Seeded values for Dubai, as reported by the research in `uae-approvals-and-inspections.md` (DXB-29, taken from the Dubai Municipality [Safety Guide for Construction Works](https://dmpmedia.dm.gov.ae/uploads/2026/07/Safety-Guide-for-Construction-Works.pdf), section 2-15). They were not re-read from the primary source for this design. The leader's review of PR #90 verified section 2-15 of the Safety Guide, so the six rows below are confirmed against it. Nothing beyond section 2-15 is claimed:

| Category | Interval, months | Status |
| --- | --- | --- |
| Cranes and lifting equipment | 12 | Verified against Safety Guide §2-15 (leader review) |
| Rigging and lifting gear | 6 | Verified against Safety Guide §2-15 (leader review) |
| Hoists | 6, with a 3-monthly check | Verified against Safety Guide §2-15 (leader review) |
| Scaffolds | 6, and after alteration | Verified against Safety Guide §2-15 (leader review) |
| Pressure vessels | 12 | Verified against Safety Guide §2-15 (leader review) |
| Operators | 12 | Verified against Safety Guide §2-15 (leader review) |

Other emirates have their own authority requirements and are **UNVERIFIED**. The Dubai Municipality guideline [DM-HSD-GU48](https://www.dm.gov.ae/wp-content/uploads/2025/02/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V5.pdf) requires examination and certification by a third party accredited by the Emirates International Accreditation Centre (EIAC). The research could read only an excerpt, so its V5 interval is UNVERIFIED. DDA Circular 614 of 14 March 2025 requires EIAC-accredited certification of crane operators, supervisors, riggers and signalmen and EIAC-accredited inspection bodies for lifting equipment (reported as verified in the staff-documents research). It is cited for lifting personnel and equipment, not for the Dubai intervals.

Certificate status is computed, never typed:

| From | To | When |
| --- | --- | --- |
| `pending_verification` | `verified` | `plant_certificate:verify` by someone other than the uploader (R-54), issuer in the accepted list, serial equal to the asset's, `valid_to` after today. Else `PLANT_CERTIFICATE_BODY_NOT_ACCEPTED`, `PLANT_CERTIFICATE_SERIAL_MISMATCH` or `PLANT_CERTIFICATE_EXPIRED` |
| `verified` | `expiring` | The watchtower reaches the first offset |
| `expiring` or `verified` | `expired` | The watchtower callback on `valid_to + 1 day` |
| `verified` or `expiring` | `superseded` | A newer certificate of the same type is verified |
| `pending_verification` | `rejected` | The verifier gives a reason |

`PlantEligibility.check(assetId, date, purpose)` returns `{ ok, reason, certificateId, validTo }` and is a pure read on WSH rows. `purpose` is `assign`, `book`, `lift_plan`, `permit` or `timesheet_work`. It returns `ok` for an uncertified category. It is the **only** implementation of R-36 and R-44's machine half. The operator half of R-44 calls `Competency.check` (P-02).

### 3.4 Lift plans (U-76)

```mermaid
stateDiagram-v2
    [*] --> Draft: author starts
    Draft --> Submitted: author submits
    Submitted --> Approved: all engine steps approve
    Submitted --> Rejected: any step rejects
    Rejected --> Draft: author revises
    Approved --> Active: first lift starts within valid dates
    Active --> Closed: lift done and closed
    Approved --> Expired: valid_to passes
    Approved --> Withdrawn: author or approver withdraws
    Active --> Held: weather hold or breakdown
    Held --> Active: hold cleared
```

- **Submit checks**, each with its own code: capacity (`LIFT_PLAN_CAPACITY_EXCEEDED` when `utilisation_pct > 100`, hard), persons (`LIFT_PLAN_PERSONS_INCOMPLETE`, `LIFT_PLAN_PERSON_NOT_COMPETENT` with `params.role` and the failing item, never the person's identity number), gear (`LIFT_PLAN_GEAR_EXPIRED`), the crane (`PLANT_CERTIFICATE_REQUIRED` through `PlantEligibility.check(... 'lift_plan')`), the chart (`LIFT_PLAN_CAPACITY_SOURCE_REQUIRED`), the zone (`LIFT_PLAN_EXCLUSION_ZONE_REQUIRED`).
- **Class.** A lift is `critical` when `utilisation_pct` is at or above the rule `plant.lift.critical_utilisation_pct`, when it is tandem or personnel lifting, or when the author marks it. The utilisation threshold is data. **No official number was found**, so the seeded default is empty and a tenant must set it. The design does not assert 75, 85 or any other value (UNVERIFIED). **The check fails closed:** while the threshold is unset, every lift is treated as `critical` and needs the second approval step, so a missing configuration can never lower the approval bar.
- **Approval** runs on `06.lift_plan`: step 1 the appointed person or lifting supervisor of the user organisation, step 2 (critical only) the main contractor's HSE manager. The author may not approve any step (`SEGREGATION_OF_DUTIES`, owned by ADR-0014, R-54). Whether the consultant also reviews critical lifts is the owner question B-2.
- **Snapshots at approval.** `certificate_snapshot_id`, `wind_limit_ms` with `limit_verified`, and every person's competency status are copied. Later expiry does not rewrite them. It raises the `lift_plan_expiring` alert and, if the certificate expires before `valid_to`, the plan moves to `Expired` and `LIFT_PLAN_EXPIRED` is returned to any later activation.
- **Link to the permit.** The lift plan is the "rigging plan" that spec 04 R-24 requires. Spec 04 calls `LiftPlanGate.check(plantAssetId, window)`, which returns the approved plan, its person snapshots and the certificate status, or the named missing item. The PTW module owns the permit states.

### 3.5 Alerts (U-75, U-69)

| Alert | Trigger | Recipients | Mechanism |
| --- | --- | --- | --- |
| Certificate expiring and expired | Watchtower offsets 60, 30, 7 days, then expiry | Plant manager and HSE of the owning organisation, the main contractor's HSE, the consultant's HSE adviser | The watchtower raises it. This module registers the item on certificate verify (`ExpiryWatch.register`) and reacts to its callback by updating `status` and publishing E-59. When a certificate **expires**, the handler calls `Blockers.raise` (the lifts and bookings that need the machine are blocked, with the blocker id stored in `plant_certificates.blocker_id`), and `Blockers.resolve` when a new certificate is verified (R8) |
| Operator competency expiring | Same, for the operator or rigger certificates named on a plan or a timesheet | HR, HSE and the operator's employer | The staff-documents watchtower raises it from the person document. This module only reads the result through `Competency.check` |
| Off-hire reminder | `expected_release_on` (WSH) minus each offset in `plant.offhire.reminder_days`, default `[7, 3, 1]` | The user organisation's plant manager and the main contractor's coordinator | A daily job over `plant_assets`, WSH only. In R3 a second job over `hire_orders.planned_to` notifies **contract parties** with `commercialScope = contract` |
| Idle plant | A hired machine with `idle_working_days >= plant.idle.alert_days` (default 3, configurable per project and per category) | Same as off-hire | Daily job, section 3.5.1 |
| Idle cost (R3) | The same episode, with the order's rate | Contract parties only | `plant_idle_cost_alerts`, section 2.13 |
| Lift plan expiring | `valid_to` minus one day | Author and appointed person | Daily job |

A reminder is never sent for the same `(asset, kind, episode_key)` twice (`plant_alert_events` unique key). An alert clears when its cause ends: a signed timesheet with hours, an off-hire confirmed, a new certificate verified.

#### 3.5.1 Idle plant

`idle_working_days` = the project working days (spec 01 calendar, skipping weekends and holidays the project calendar marks) from `coalesce(last_used_on, on_site_from) + 1` up to yesterday, **minus** working days covered by a signed timesheet with `standby_hours > 0` and a note, an open or resolved breakdown, or an active weather hold. Only machines with `ownership = 'hired'` and status `OnHire`, `InUse` or `Standby` are scanned. A machine on its own project calendar exemption (`plant.idle.exempt_categories`, for example a stand-by generator) is skipped. The job is idempotent and runs per project in the project's time zone (UTC+4). Owned plant is shown as idle on the board (information) but raises no alert unless the project turns it on.

### 3.6 Weather holds (U-78)

1. A reading is posted (`weather_observation` create). The server evaluates every active rule whose scope matches the location and the categories of the cranes at that location.
2. A reading above a `hold` rule raises a `weather_hold` and publishes the weather-hold event. The PTW module suspends lifting permits at that location (spec 04 R-28) and notifies the HSE officer. This module sets the asset status `WeatherHold` and adds `weather_hold_hours` suggestions to the day's timesheet draft. Nothing is closed silently.
3. A reading above an `alert` rule only notifies.
4. A hold is cleared by `weather_hold:clear` after a reading below the limit. When `reexamination_required` is set, clearing needs a signed `periodic` condition report.
5. Limits are `plant_weather_rules` rows. **All seeded values are UNVERIFIED** (P-9). The research found no official numeric wind limit and notes that limits come from the manufacturer for the specific machine (U-76). Where a manufacturer limit exists, the crane's rule row has `source = 'manufacturer'` and carries the document as an attachment, and the stricter of the manufacturer and project limits applies. The only regulatory statement relied on, as reported by the research, is that the Dubai Municipality Safety Guide asks for re-examination after weather that affects stability. The trigger value was not read and stays UNVERIFIED.
6. No NCM public API was found (research U-78), so a feed is not assumed. Manual readings are the R2 source. The `WeatherSource` port (U-17) is where a feed plugs in later.

### 3.7 The hire charge, a pure function (R3)

`computeHireCharge(order, amendmentsInForce, day)` lives in `packages/plant-rules` (no database, no clock), versioned by `calc_version`, and is covered by property tests. It follows R-43:

- **Basis.** Hourly: `chargeable_hours = max(hours_worked, minimum_hours_per_period)` for a day with work, plus `standby_hours * standby_rate_pct`. Daily: a day with `hours_worked > 0` is one day at the rate, a standby day is `standby_rate_pct` of the rate. Weekly: the rate divided by `weekly_divisor_days`, per day with work (an order term fixed at approval, not a calendar lookup). Monthly: the rate divided by `monthly_divisor_days`, per calendar day on hire.
- **Dry and wet.** Wet hire includes operator and fuel, so no fuel or operator line is generated. Dry hire adds fuel to the accrual by the `fuel_policy` and issued litres from `plant_logs`.
- **Breakdown deduction.** Supplier-liable `breakdown_hours` beyond `breakdown_free_hours` per the order are deducted. A breakdown with `liability` of `hirer` or `undetermined` is not deducted until a human settles it.
- **Weather and standby.** Weather-hold hours are charged as standby unless the order says otherwise.
- **Rounding.** Per line, half-up to the minor unit of the currency (glossary C-33). Never float. Money is `bigint`.
- **Output.** `{ chargeableUnits, deductionHours, chargeMinor, inputHash }`. `inputHash` covers every input of the function: the order terms (rate, basis, `wet_or_dry`, minimum hours, both divisors, standby percentage, breakdown free hours), the amendments in force on the day, the timesheet's hours, standby, breakdown and weather-hold fields, the breakdown `liability`, and `calc_version`. No calendar is read. The same input hash gives the same output.

### 3.8 Reconciliation (R3)

1. The QS opens a reconciliation for a period against the supplier's invoice (spec 07 `vendor_invoice` when it exists, or manual capture).
2. The server sums the CON charge rows and agreed adjustments for the period, builds the lines, and sets each line's outcome against `reconcile_tolerance_minor`.
3. `over_invoiced` and `unsupported` lines need a note. The reconciliation cannot move to `approved_for_payment` while any line is `unsupported` or `disputed` (`RECONCILIATION_LINES_UNRESOLVED`). The decision runs on `06.hire_reconciliation`, with the QS and the project manager as separate users.
4. An invoice already reconciled for the same period is `INVOICE_ALREADY_RECONCILED`.
5. A `currency` that differs from the order's is `CURRENCY_MISMATCH`. VAT is spec 07's concern and is not computed here.

## 4. Workflow use (ADR-0014)

| Template key (request) | Used for | Steps | Notes |
| --- | --- | --- | --- |
| `06.plant_requisition` | Requisition approval | Project manager, then plant manager (optional) | No money |
| `06.hire_order` | Hire order approval (R3) | The hirer's approval matrix by amount | Instance and decisions are CON because the record is CON (R7) |
| `06.lift_plan` | Lift plan approval | Appointed person, then HSE manager for a critical lift | Author excluded from every step |
| `06.hire_reconciliation` | Approval for payment (R3) | QS, project manager | Instance is CON |
| `06.plant_certificate_verify` | Optional, off by default | A single verifier | A tenant may prefer a plain verify action |

The state handler for each record runs in the engine's transaction (ADR-0014 D1) and is the only writer of `status` columns.

## 5. API

### 5.1 Conventions

- Base path `/v1/projects/{projectId}/...` for every route, including engine decisions (R5), resource-oriented, `camelCase` JSON, RFC 9457 Problem Details with `code` and `requestId`. Contracts are defined in `packages/contracts` (`defineRoute`). Paths below omit the prefix. Every route declares its `resource:action`.
- Lists use keyset pagination (`cursor`, `limit` up to 100) with allow-listed filters and sorts.
- `Idempotency-Key` is required on every state-changing `POST` (`docs/api/conventions.md` §4, R6). Scope is `(tenant_id, user_id, key)`. A different fingerprint is `422 IDEMPOTENCY_KEY_REUSED`. A concurrent duplicate is `409 IDEMPOTENCY_IN_PROGRESS`.
- `PATCH`, `PUT` and `DELETE` of a versioned record need `If-Match`, **and so does every state-changing action route on an existing record** (`verify`, `reject`, `sign`, `countersign`, `submit`, `confirm`, `collect`, `activate`, `close`, `approve`, `resolve`, `clear`). Creating routes (`POST` of a new record) need only `Idempotency-Key`. Missing is `428 PRECONDITION_REQUIRED`, stale is `409 STALE_VERSION`. Responses carry `rowVersion` and an `ETag` (R2).
- Errors follow R3 and R4. A path id that is missing or hidden is `404 NOT_FOUND`, the same body in both cases. So is an id in a **query string that scopes a read** (`GET /plant-timesheets?assetId=`, `GET /hire-orders?assetId=`). A body id that is missing or hidden is `422 REFERENCE_INVALID`. Forbidden is `403 FORBIDDEN`. Schema failure is `400 VALIDATION_FAILED`. `409` is only `STALE_VERSION`, `STEP_NOT_OPEN` and `IDEMPOTENCY_IN_PROGRESS`. Every other rule is `422` with its own code (section 5.3).
- CON routes return `404 NOT_FOUND` to a caller who is not a contract party, never `403`, so the existence of an order is not revealed (the same rule as the NCR cost route in `docs/design/04-quality.md`).
- Logging is structured JSON with `requestId`, `tenantId`, `userId`, `projectId`, record id and rule key. Never narratives, names or amounts. Metrics: RED per route, a counter per rejected rule code, a gauge of assets by status, a gauge of timesheets in `draft` older than a day, and a histogram of idle-job duration.

### 5.2 Routes

Interim permissions are those that exist in spec 01 §3.3 today. Section 9.3 lists the requests. A request is named there in words.

| Method and path | Permission (interim) | Success | Problem codes |
| --- | --- | --- | --- |
| `GET /plant-assets`, `GET /plant-assets/{id}` | `plant:view` | 200 | `NOT_FOUND` |
| `POST /plant-assets` | `plant:create` | 201 | `REFERENCE_INVALID`, `VALIDATION_FAILED`, `PLANT_SERIAL_DUPLICATE` |
| `PATCH /plant-assets/{id}` | `plant:edit` | 200 | `STALE_VERSION`, `PRECONDITION_REQUIRED` |
| `POST /plant-assets/{id}/moves` | `plant:assign` | 201 | `PLANT_CERTIFICATE_REQUIRED`, `REFERENCE_INVALID` |
| `POST /plant-assets/{id}/demobilise` | `plant:assign` | 200 | `PLANT_NOT_RELEASABLE` |
| `GET /plant-assets/{id}/certificates`, `POST /plant-assets/{id}/certificates` | `plant_certificate:view`, `plant_certificate:create` | 200, 201 | `REFERENCE_INVALID`, `VALIDATION_FAILED` |
| `POST /plant-certificates/{id}/verify`, `/reject` | `plant_certificate:verify` | 200 | `PLANT_CERTIFICATE_BODY_NOT_ACCEPTED`, `PLANT_CERTIFICATE_SERIAL_MISMATCH`, `PLANT_CERTIFICATE_EXPIRED`, `SEGREGATION_OF_DUTIES` (verifier is the uploader) |
| `GET /plant-certificates/board` | `plant_certificate:view` | 200 | `VALIDATION_FAILED` |
| `GET /plant-requisitions`, `POST /plant-requisitions`, `PATCH .../{id}`, `POST .../{id}/submit`, `/cancel` | `plant:view`, `plant:create`, `plant:edit` | 200, 201 | `REFERENCE_INVALID`, `STALE_VERSION`, `REQUISITION_NOT_SUBMITTABLE` |
| `POST /workflow/steps/{stepId}/decisions` (engine, full path under the project prefix) | the step's permission | 200 | `SEGREGATION_OF_DUTIES`, `STALE_VERSION`, `STEP_NOT_OPEN` |
| `GET /plant-assets/{id}/condition-reports`, `POST /plant-assets/{id}/condition-reports`, `PUT .../{reportId}/items`, `POST .../{reportId}/sign` | `plant:view`, `plant:edit` (interim) | 200, 201 | `CONDITION_PHOTOS_REQUIRED`, `CONDITION_ITEM_NOTE_REQUIRED`, `FORBIDDEN` |
| `POST /hire-orders/{id}/mark-on-hire`, `/mark-off-hired` (R3) | resource plant hire, action edit; `plant:hire` (interim) | 200 | `NOT_FOUND` (not a contract party), `ON_HIRE_REPORT_REQUIRED`, `OFFHIRE_REPORT_REQUIRED` |
| `POST /plant-assets/{id}/on-hire` | `plant:hire` | 200 | `PLANT_CERTIFICATE_REQUIRED`, `ON_HIRE_REPORT_REQUIRED`, `PLANT_ALREADY_ON_HIRE` |
| `GET /plant-timesheets`, `POST /plant-timesheets`, `GET .../{id}`, `PATCH .../{id}` | `plant:view`, `plant:edit` (interim) | 200, 201 | `TIMESHEET_EXISTS`, `TIMESHEET_OUTSIDE_HIRE_PERIOD`, `METER_READING_REGRESSION`, `TIMESHEET_LOCKED`, `PLANT_CERTIFICATE_REQUIRED`, `STALE_VERSION` |
| `POST /plant-timesheets/{id}/sign`, `/countersign`, `/dispute`, `/resolve` | resource plant timesheet, actions sign, countersign, dispute | 200 | `SEGREGATION_OF_DUTIES`, `TIMESHEET_LOCKED`, `TIMESHEET_DISPUTE_REASON_REQUIRED` |
| `POST /plant-timesheets/{id}/corrections` | resource plant timesheet, action correct | 201 | `TIMESHEET_NOT_LOCKED`, `VALIDATION_FAILED` |
| `GET /plant-breakdowns`, `POST /plant-breakdowns`, `POST .../{id}/resolve` | `plant:view`, `plant:edit` (interim) | 200, 201 | `OPEN_BREAKDOWN_EXISTS`, `REFERENCE_INVALID` |
| `POST /plant-assets/{id}/offhire-requests`, `POST /plant-offhire-requests/{id}/confirm`, `/schedule`, `/collect`, `/cancel` | resource plant off-hire, actions request, confirm; `plant:hire` (interim) | 200, 201 | `OFFHIRE_REQUEST_EXISTS`, `OFFHIRE_NOTICE_NOT_MET`, `OFFHIRE_OPEN_TIMESHEETS`, `OFFHIRE_REPORT_REQUIRED` |
| `GET /lift-plans`, `POST /lift-plans`, `GET .../{id}`, `PATCH .../{id}`, `PUT .../{id}/persons`, `PUT .../{id}/gear` | `ptw:view`, then resource lift plan (interim `ptw:create`, `ptw:edit`) | 200, 201 | `REFERENCE_INVALID`, `STALE_VERSION`, `VALIDATION_FAILED` |
| `POST /lift-plans/{id}/submit`, `/resubmit`, `/withdraw`, `/activate`, `/close` | resource lift plan, actions submit, activate, close | 200 | `LIFT_PLAN_CAPACITY_EXCEEDED`, `LIFT_PLAN_PERSONS_INCOMPLETE`, `LIFT_PLAN_PERSON_NOT_COMPETENT`, `LIFT_PLAN_GEAR_EXPIRED`, `LIFT_PLAN_CAPACITY_SOURCE_REQUIRED`, `LIFT_PLAN_EXCLUSION_ZONE_REQUIRED`, `LIFT_PLAN_EXPIRED`, `WEATHER_HOLD_ACTIVE`, `PLANT_CERTIFICATE_REQUIRED` |
| `GET /weather-rules`, `PUT /weather-rules/{id}`, `POST /weather-rules` | resource weather rule, actions view, manage | 200, 201 | `WEATHER_RULE_INVALID`, `STALE_VERSION` |
| `POST /weather-observations`, `GET /weather-holds`, `POST /weather-holds/{id}/clear` | resource weather observation, action create; resource weather hold, action clear | 201, 200 | `WEATHER_READING_STILL_OVER_LIMIT`, `REEXAMINATION_REPORT_REQUIRED`, `FORBIDDEN` |
| `GET /plant-board` | `plant:view` | 200 | `VALIDATION_FAILED` |
| `GET /plant-logs`, `POST /plant-logs` (R3) | `plant:view`, `plant:edit` (interim) | 200, 201 | `PLANT_LOG_DUPLICATE`, `REFERENCE_INVALID` |
| `GET /maintenance-jobs`, `POST /maintenance-jobs`, `POST .../{id}/complete` (R3) | `plant:view`, `plant:edit` (interim) | 200, 201 | `REFERENCE_INVALID`, `STALE_VERSION` |
| `GET /hire-orders`, `POST /hire-orders`, `GET .../{id}`, `PATCH .../{id}` (R3) | resource plant hire, actions view_cost, create, edit; `plant:hire` (interim) | 200, 201 | `NOT_FOUND` (not a contract party), `REFERENCE_INVALID`, `HIRE_PERIOD_OVERLAP`, `CURRENCY_MISMATCH`, `STALE_VERSION` |
| `POST /hire-orders/{id}/submit`, `/amendments`, `/terminate` (R3) | resource plant hire, actions create, amend | 200, 201 | `HIRE_ORDER_NOT_SUBMITTABLE`, `HIRE_PERIOD_OVERLAP`, `NOT_FOUND` |
| `GET /hire-orders/{id}/accruals`, `GET /hire-orders/{id}/charges` (R3) | resource plant hire, action view_cost | 200 | `NOT_FOUND` |
| `POST /hire-orders/{id}/reconciliations/{recId}/statement` (R3) | resource plant hire, action reconcile | 202 | `NOT_FOUND`, `RECONCILIATION_PERIOD_OPEN` |
| `POST /hire-orders/{id}/adjustments` (R3) | resource plant hire, action amend | 201 | `NOT_FOUND`, `REFERENCE_INVALID`, `CURRENCY_MISMATCH` |
| `GET /hire-orders/{id}/reconciliations`, `POST /hire-orders/{id}/reconciliations`, `POST .../{recId}/lines/{lineId}/accept`, `/dispute`, `POST .../{recId}/approve` (R3) | resource plant hire, action reconcile | 200, 201 | `RECONCILIATION_PERIOD_OPEN`, `INVOICE_ALREADY_RECONCILED`, `RECONCILIATION_LINES_UNRESOLVED`, `CURRENCY_MISMATCH`, `SEGREGATION_OF_DUTIES`, `NOT_FOUND` |

`GET` list routes that include CON columns (`GET /hire-orders`) return an empty page, not an error, to a non-party, and never a count that reveals a hidden order (conventions §2.3).

### 5.3 Problem codes added to `packages/contracts`

All are `422` with the code as the top-level `code` (R3). Extension members are `camelCase`. None carries an amount or a person's identity number.

| Code | Meaning |
| --- | --- |
| `PLANT_CERTIFICATE_REQUIRED` | R-36. `params.assetId`, `params.reason` (`missing`, `expired`, `unverified`) |
| `PLANT_CERTIFICATE_BODY_NOT_ACCEPTED` | Issuer not on the tenant's accepted list |
| `PLANT_CERTIFICATE_SERIAL_MISMATCH` | Certificate serial differs from the machine's |
| `PLANT_CERTIFICATE_EXPIRED` | Verify attempted on an expired certificate |
| `PLANT_SERIAL_DUPLICATE` | Live row with the same owner and serial on the project |
| `PLANT_NOT_RELEASABLE` | Demobilise with an open off-hire request, breakdown or unsigned timesheet |
| `PLANT_ALREADY_ON_HIRE` | The WSH asset already has a live on-hire (the cross-contract rule, section 2.11) |
| `OPERATOR_COMPETENCY_REQUIRED` | Section 3.2.1 rule 5a |
| `ON_HIRE_REPORT_REQUIRED`, `OFFHIRE_REPORT_REQUIRED` | The signed condition report is missing |
| `CONDITION_PHOTOS_REQUIRED`, `CONDITION_ITEM_NOTE_REQUIRED` | Fewer than the required photos, a defect or N/A item without a note |
| `REQUISITION_NOT_SUBMITTABLE` | Required fields missing |
| `TIMESHEET_EXISTS`, `TIMESHEET_OUTSIDE_HIRE_PERIOD`, `METER_READING_REGRESSION`, `TIMESHEET_LOCKED`, `TIMESHEET_NOT_LOCKED`, `TIMESHEET_DISPUTE_REASON_REQUIRED` | Timesheet rules 1 to 7 |
| `OPEN_BREAKDOWN_EXISTS` | One open breakdown per machine |
| `OFFHIRE_REQUEST_EXISTS`, `OFFHIRE_NOTICE_NOT_MET`, `OFFHIRE_OPEN_TIMESHEETS` | Section 3.2 |
| `LIFT_PLAN_CAPACITY_EXCEEDED` | `utilisation_pct` above 100 |
| `LIFT_PLAN_CAPACITY_SOURCE_REQUIRED`, `LIFT_PLAN_EXCLUSION_ZONE_REQUIRED` | Missing chart or zone |
| `LIFT_PLAN_PERSONS_INCOMPLETE`, `LIFT_PLAN_PERSON_NOT_COMPETENT`, `LIFT_PLAN_GEAR_EXPIRED` | Section 3.4 |
| `LIFT_PLAN_EXPIRED` | Activation after `valid_to` or after the certificate lapsed |
| `WEATHER_HOLD_ACTIVE` | A lift cannot be activated while a hold is active at its location |
| `WEATHER_RULE_INVALID`, `WEATHER_READING_STILL_OVER_LIMIT`, `REEXAMINATION_REPORT_REQUIRED` | Section 3.6 |
| `PLANT_LOG_DUPLICATE` | Same machine, date and fuel reference |
| `HIRE_PERIOD_OVERLAP` (same contract only), `HIRE_ORDER_NOT_SUBMITTABLE`, `CURRENCY_MISMATCH` | Hire order rules |
| `RECONCILIATION_PERIOD_OPEN`, `INVOICE_ALREADY_RECONCILED`, `RECONCILIATION_LINES_UNRESOLVED` | Section 3.8 |

Existing codes reused: `MONEY_IN_TEXT` (platform money guard), `SEGREGATION_OF_DUTIES` (ADR-0014, never a module code), `NOT_FOUND`, `REFERENCE_INVALID`, `FORBIDDEN`, `VALIDATION_FAILED`, `PRECONDITION_REQUIRED`, `STALE_VERSION`, `STEP_NOT_OPEN`, `IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`. There is no generic `CONFLICT`, `INVALID_STATE_TRANSITION`, `BUSINESS_RULE_VIOLATION` or `POLICY_DENIED`.

## 6. Events

Payloads are thin: identifiers, status and small enumerations. A consumer that needs more fetches through the owner's read interface (ADR-0013). Events are written to the outbox in the same transaction as the state change. **No event in this module carries an amount, a rate or the id of any CON row** (R7).

### 6.1 Published

| E-id | Event | Emitted when | Payload | Release |
| --- | --- | --- | --- | --- |
| E-59 | `plant_certificate.status_changed.v1` | Certificate verified, expiring or expired | `asset_id`, `category`, `cert_type`, `valid_to`, `status` (as in the integration map) | R2 (the map says R3, section 9.6) |
| E-60 | `plant_cost.accrued.v1` | An accrual is posted | `asset_id`, `project_id`, `period`, `cost_code`. Contract-scoped: published with `commercialScope = contract`. The `contract_id` travels **only inside the scoped envelope**, never in the payload, and the payload stays ids and status only. A consumer is delivered the event only if it acts for a party of that contract, and it re-reads through the contract-scoped read interface. The consumer fetches the amount through the contract-scoped read interface, which returns nothing to a non-party | R3 |
| E-03 | `work_item.upserted.v1`, `work_item.closed.v1` | A task opens, moves or closes (timesheet to sign, certificate to verify, off-hire to confirm, lift plan step) | per the map | R2 |
| New | `plant_asset.status_changed.v1` | Status changes | `asset_id`, `category`, `status`, `location`, `user_org` | R2 |
| New | `lift_plan.status_changed.v1` | A lift plan is approved, activated, held, expired or closed | `lift_plan_id`, `crane_asset_id`, `ptw_id?`, `status`, `valid_to` | R2 |
| New | `weather_hold.changed.v1` | A hold is raised or cleared | `hold_id`, `location`, `asset_ids[]`, `kind`, `status` | R2 |

### 6.2 Consumed

| E-id | Event | What this module does |
| --- | --- | --- |
| E-34 | `ptw.status_changed.v1` | Links `ptw_id` on the lift plan. A closed or suspended permit moves an `Active` lift plan to `Held` or `Closed`. Reads `plant_refs[]` |
| E-50 | `worker_certificate.status_changed.v1` | Re-evaluates the person snapshots of open lift plans. A lapsed operator or rigger raises `lift_plan_expiring` and blocks activation (R3, workforce) |
| E-04 | `document.ready.v1` | Photos and certificate files are ready, so the photo-count and certificate checks run without reading files |
| E-67, E-68 | `vendor_invoice.received.v1`, `vendor_invoice.matched.v1` | Raises a work item (E-03, `commercialScope = contract`) for the hirer's contract-party users, carrying ids only and no amount. Writes no plant record and no CON row (R3) |
| E-02 | `workflow.sla_breached.v1` | Marks a requisition, lift plan or reconciliation overdue |
| E-07, E-08 | `participant.status_changed.v1`, `project.status_changed.v1` | A suspended participant cannot start new actions. A closed project is read-only. **On E-07 the consumer also rebuilds `visible_org_ids` on `plant_condition_reports`, `plant_timesheets` and `plant_breakdowns` for the project.** Tenancy emits E-07 when a participant is created or activated, as well as on later changes (request EV-6) |

Consumers dedupe on `event_id` and are idempotent (Std §11). Poison messages go to the dead-letter path (ADR-0013). The E-67 and E-68 consumers are **not** CON writers and never run under an order's contract scope. They only raise a work item through the ADR-0015 planner for the hirer's contract-party users, with ids only and `commercialScope = contract`. The hirer's QS creates the reconciliation draft in their own party transaction (`POST /hire-orders/{id}/reconciliations`), choosing the order. There is no intake job role.

### 6.3 Ports

| Port | Role | Detail |
| --- | --- | --- |
| `PlantEligibility.check(assetId, date, purpose)` (new, P-5) | Provider | R-36 in one place. Consumed by logistics booking (R-44), the PTW module (R-24) and this module |
| `LiftPlanGate.check(assetId, window)` (new) | Provider | Returns the approved lift plan, the person snapshots and the certificate status, or the named missing item. Consumed by the PTW module |
| P-02 `Competency.check(workerRef, scope, date)` | Consumer | Operator, rigger and signalman competency. R2 uses declared competency with attachment |
| `ExpiryWatch.register`, callback `onStatusChange` (staff-documents design, assumed) | Consumer | Plant certificates and plant-linked competency register here (P-6). The name and the shape are an assumption (section 9.6) |
| `MoneyGuard.check(field, text)` | Consumer (conventions §7.8) | Free-text WSH fields (section 2.1) |
| `Blockers.raise`, `Blockers.resolve`, `Blockers.canView` | Consumer (PR #79) | A breakdown that stops work, an expired certificate and a weather hold raise a blocker and resolve it when the cause ends. No local blocker table (R8) |
| ADR-0017 document job (`commercialScope = contract`) | Consumer | The CON reconciliation statement for a supplier is a document job, not module code. A non-party cannot request or fetch it |
| `NumberingService.allocateNumber` | Consumer | Section 2.3 |
| `Contracts.forParticipant`, contract header and `contract_party` | Consumer (spec 05, PR #62) | Resolves and checks the contract of a hire order |
| `WeatherSource.read(location)` (U-17, later) | Consumer | Feed of readings. Not needed in R2 |
| P-06 `AgendaSourceProvider` | Provider | Plant certificates expiring in 30 days, off-hire due, idle machines, open breakdowns, filtered to the viewer (spec 06 §9). No amount |
| P-04 `ConstraintProvider` | Provider | A blocked or held crane as a constraint on the activities that need it |

## 7. Cross-cutting

### 7.1 Attachments (L-016, ADR-0007)

Every record takes attachments through the platform. Required ones: the certificate file on a certificate, at least four photos on an on-hire and off-hire report, the manufacturer's load chart on a lift plan, the signed agreement on a hire order. Photos carry capture time and position (E-04). Condition photos are evidence and are never rewritten (annotations are an overlay, `docs/design/04-quality.md` Q-7).

### 7.2 Audit (R-37)

Audited: register, certificate verify and reject, move, on-hire, off-hire confirm and collect, timesheet sign, countersign, dispute, lock and correction, breakdown report and resolve, lift plan submit, approve, reject, activate and close, weather rule change, hold raise and clear, and in R3 every hire order, amendment, adjustment, accrual post, reconciliation approve. Both denial kinds (`403`, and a CON `404` for a non-party) write an audit event. The audit log holds identifiers and hashes, never a rate or a name.

### 7.3 My Work and notifications (ADR-0015)

Tasks: a timesheet draft to sign (user-site supervisor), a certificate to verify (consultant or plant manager), an off-hire to confirm (hirer), a lift plan step, a reconciliation line to resolve. All notifications go through the planner. Those derived from a CON record are sent with `commercialScope = contract` so a non-party is never a recipient. Preferences and quiet hours are the platform's. A weather hold and a certificate expiry are `mandatory` class (`MANDATORY_CLASS_LOCKED`): a user cannot mute them.

### 7.4 Search (ADR-0016)

Searchable: asset ref, make and model, serial, plate, category, lift plan ref and load description. **CON records stay out of the index until the CON policy lands** (leader ruling on ADR-0016), so `hire_orders` and everything under them are not indexed.

### 7.5 Dashboards and the progress report

- **Plant board** (WSH): status by category, certificates expiring in 30 days, idle machines, open breakdowns, machines due off-hire, utilisation. Visible to the roles with `plant:view`, the client and consultant included, and containing no amount.
- **Cost view** (CON, R3): accruals and idle cost per order, shown only to contract parties.
- **Spec 03 daily site report**: `dsr_equipment_line` uses `plant_category` from spec 06. The count of machines on site and hours worked per category come from signed timesheets.
- **Weekly meeting agenda** (P-06): counts only.

### 7.6 Security notes

- **CON leakage** is the main risk. Controls: sibling tables, no `*_minor` in WSH (fitness test), the restrictive policy on every CON table, `404` for non-parties, `commercialScope` on planner and document jobs, CON out of search, events without amounts, a generated test per route that logs in as consultant, client, main contractor and subcontractor against the same order, the registered-job-role rule of section 2.2.1 with its mutation tests, and the reverse fitness check of AC-23. S9 carries the mutation tests for every job role (policies, column-limited grants and the non-party insert).
- **Operator data.** Operators are named by a display label. No identity number, visa or licence number is stored here. Competency snapshots hold a valid flag and a date.
- **QR scan.** An anonymous scan of a plant QR shows only a sign-in prompt (spec 06 R-58, ADR-0010, L-033). A signed-in caller who may not see the machine gets the same `404` as any hidden id.
- **Self-approval.** SoD is enforced twice, in the engine constraint and in a domain guard (R-54).
- **Rate manipulation.** Hire order amendments are insert-only and an accrual is never edited. A correction posts a reversal.

### 7.7 Frontend and accessibility

Mobile-friendly responsive web in R2, because a crane operator and a site foreman use a phone. A timesheet is a single screen with large inputs: hours, meters, the sign button. Condition reports use the camera directly. Arabic and English with a right-to-left layout. Colour is never the only signal on the certificate board (status text and an icon). A "Share with PRO" style button is not needed here: expiry of the operator's own documents is handled in the staff-documents design.

## 8. Slice plan

| Slice | Content | Release | Depends on |
| --- | --- | --- | --- |
| S1 | `plant_assets`, moves, numbering, routes, board, RLS and the class registry entries | R2 | Platform slices (`projects`, `organisations`, `lbs_nodes`), `NumberingService` |
| S2 | Certificates, `PlantEligibility`, watchtower registration, E-59, the certificate board | R2 | S1, the staff-documents watchtower, spec 06 `logistics_resource` for R-44 |
| S3 | Requisition, condition reports, on-hire and off-hire facts, off-hire requests | R2 | S1, forms builder (definition only), ADR-0014 |
| S4 | Timesheets, locking, corrections, breakdowns with `Blockers`, idle and off-hire alerts (no money) | R2 | S3, ADR-0015, `Blockers` |
| S5 | Lift plans, persons and gear, `LiftPlanGate`, the engine template | R2 | S2, spec 04 PTW, P-02 (declared mode) |
| S6 | Weather rules, observations, holds, the three new events | R2 | S5, spec 04 R-28 |
| S7 | Plant log and maintenance (no cost) | R3 | S1 |
| S8 | Hire order, amendments, `computeHireCharge`, charges, accruals, E-60 | R3 | S4, contract header and `contract_party`, `Contracts.forParticipant`, `btree_gist` |
| S9 | Adjustments, reconciliation, idle cost alerts, the job-role mutation tests (policies, column grants, an added column grant), the CON test matrix | R3 | S8, spec 07 `vendor_invoice`, ADR-0015 CON scope |

Each slice is one PR within the size limit, with its own migration (expand then contract, Std §8), its own tests and its own seed update.

## 9. Open questions, requests and unverified facts

### 9.1 Questions for the owner (business)

| # | Question |
| --- | --- |
| B-1 | Timesheet hours and breakdowns are time, not money, so this design shows them to the owning, hiring and using organisations and to the main contractor, and shows the client and consultant only utilisation. Is that right, or should the client see every timesheet? |
| B-2 | Critical lifts: the design has the user organisation's appointed person and the main contractor's HSE manager approve. Should the consultant also review a critical lift plan, or only be informed? |
| B-3 | Should a hire supplier ever log in (confirm hours, sign the condition report)? The design supports it as a guest in R3 and works without it. |
| B-4 | The idle threshold defaults to 3 working days. Is that the right default for your projects? It is configurable per project and per category. |
| B-5 | When the main contractor's own crane serves a subcontractor, is that cost back-charged to the subcontractor in the app? That is spec 05 back-charges (G-24) and is not designed here. |
| B-6 | Does the main contractor see a subcontractor's own hire orders? The design says no: a subcontractor's supplier agreement is private to the subcontractor. |

### 9.2 Questions for the leader (technical)

| # | Question |
| --- | --- |
| T-1 | Spec 06 §3 makes the plant register organisation-scoped. This design makes it per project (P-3) so a machine on project B is not visible on project A (Amendment 2). Confirm, or give the pooling model (a TEN master with a WSH deployment row). |
| T-2 | The contract header kind `plant_hire` and a `hirer` and `supplier` party role are a request to spec 05. Confirm that a supplier agreement is a contract header, or say what else holds `contract_id` for a hire order. |
| T-3 | Maintenance cost of **owned** plant has no contract, so it fits neither WSH nor CON. Which class holds it (PRV, or the spec 07 cost ledger directly)? Until answered, no cost is stored on `maintenance_jobs`. |
| T-4 | `LiftPlanGate.check` and `PlantEligibility.check` are two new ports. Confirm they belong in the integration map (§1 ports) and who owns the PTW side. |
| T-5 | Spec 06 gives E-59 and the whole plant register to R3. This design needs them in R2 (U-19 booking, U-21 permits, U-76, U-78). Confirm the release change, including the `plant` and `plant_certificate` permission releases. |
| T-6 | The same-contract no-overlap rule for hire orders uses an exclusion constraint and the `btree_gist` extension. Confirm the extension is allowed on every target (Neon, RDS and the OpenShift Helm profile), or say to enforce it in the use case under an advisory lock instead. |
| T-7 | The staff-documents watchtower contract (`ExpiryWatch.register` and its callback) was not readable when this was written. This design assumes register, update and a status-change callback. Align the names. |
| T-8 | `weather_hold.changed` is requested as a new event. PTW (spec 04 R-28) suspends on it. Confirm PTW consumes the event and does not re-read the observation. |

### 9.3 Catalogue requests (resource and action in words; nothing here is a permission until added)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

| # | Resource and actions | Why | Interim use |
| --- | --- | --- | --- |
| A | Resource plant hire: view_cost, create, edit, amend, confirm, reconcile | The CON side. `plant:hire` is too broad and carries no cost-view split | `plant:hire` |
| B | Resource plant timesheet: view, create, sign, countersign, dispute, correct | Signing is a different duty from editing, and the supplier countersigns | `plant:view`, `plant:edit` |
| C | Resource plant off-hire: request, confirm | The user site requests, the hirer confirms | `plant:hire` |
| D | Resource lift plan: view, create, edit, submit, approve, activate, close | Lifting is not a generic permit edit | `ptw:view`, `ptw:create`, `ptw:edit` |
| E | Resource weather rule: view, manage. Resource weather observation: create. Resource weather hold: view, clear | Weather limits are safety data | `ptw:suspend` for clear |
| F | Resource plant condition: create, sign | The on-hire and off-hire inspection | `plant:edit` |
| G | Release change: `plant`, `plant_certificate` and the plant manager role move from R3 to R2 (minimal), and the Subcontractor PM and Consultant HSE adviser roles gain `plant:view` and `plant_certificate:view` | T-5 | None |
| H | A role: Lifting supervisor or appointed person (contractor and subcontractor), with lift plan view, create, submit | Lift plan authorship and first-step approval | Foreman and HSE officer |
| I | Ceiling check: the consultant and client party classes get no plant hire action, and plant timesheet view only through the aggregate board | L-039 | None |

New identifiers: engine template keys `06.plant_requisition`, `06.hire_order`, `06.lift_plan`, `06.hire_reconciliation` (integration map §2, request to the leader). Numbering codes `PRQ`, `PTS`, `PBD`, `POF`, `PCR`, `LP`, `HO` and `HR` (a uniqueness check across specs).

### 9.4 Event and port requests

| # | Request |
| --- | --- |
| EV-6 | Tenancy emits E-07 `participant.status_changed.v1` when a participant is **created or activated**, not only on later status changes, so consumers (plant `visible_org_ids`) can rebuild on a new participant |
| EV-1 | Add `plant_asset.status_changed.v1`, `lift_plan.status_changed.v1` and `weather_hold.changed.v1` to the catalogue, thin, no amounts |
| EV-2 | Move E-59 to R2 (T-5) |
| EV-3 | Confirm E-60 stays thin. The accrual amount is fetched through the contract-scoped plant cost read, as the map says |
| EV-4 | Register `PlantEligibility.check` and `LiftPlanGate.check` as ports (T-4) |
| EV-5 | Spec 03 look-ahead: a held or blocked crane is a constraint through P-04 `ConstraintProvider` (spec 03 R-23) |

### 9.5 Demo seed

The demo shows a tower crane on hire with a certificate expiring soon and an idle alert (section 9.5.1), plus a mobile crane with an approved critical lift plan. All values are synthetic and obviously fake, and every wind limit is marked UNVERIFIED. This fragment is proposed for a new file `docs/design/demo-seed/06-plant.yaml`, owned by the demo-seed maintainer. Days are offsets from the demo's "today", as in the existing seed. The fictional supplier and operators follow the deny-list rules of the seed README.

```yaml
# Plant and equipment hire. Proposed fragment, synthetic data only.
plant_assets:
  - id: 'eqp-tc02'
    ref: 'EQP-DEMO-0002'
    ownership: 'hired'
    plant_category: 'tower_crane'
    make_model: 'Synthetic TC-65'
    serial_no: 'SYN-TC-0002'
    capacity_value: 6000
    capacity_unit: 'kg'
    owner_org: 'org-gulf-cranes'        # fictional supplier, record-only
    supplier_org: 'org-gulf-cranes'
    hirer_org: 'org-main-contractor'
    user_org: 'org-main-contractor'
    status: 'in_use'
    location: 'lbs-tower-a-core'
    on_site_day: -41
    expected_release_day: 28
    last_used_day: -4                   # four working days idle on the demo day
  - id: 'eqp-mc01'
    ref: 'EQP-DEMO-0001'
    ownership: 'hired'
    plant_category: 'mobile_crane'
    make_model: 'Synthetic MC-80'
    serial_no: 'SYN-MC-0001'
    capacity_value: 80000
    capacity_unit: 'kg'
    owner_org: 'org-gulf-cranes'
    supplier_org: 'org-gulf-cranes'
    hirer_org: 'org-main-contractor'
    user_org: 'org-main-contractor'
    status: 'in_use'
    location: 'lbs-podium-level'
    on_site_day: -9
    expected_release_day: 5
    last_used_day: -1
plant_certificates:
  - id: 'pcert-tc02'
    asset: 'eqp-tc02'
    cert_type: 'third_party_examination'
    issuing_body: 'Synthetic Inspection Body LLC'
    cert_no: 'SYN-CERT-0002'
    valid_from_day: -353
    valid_to_day: 12                    # expiring in 12 days: inside the 30 day offset
    status: 'expiring'
    safe_working_load: 6000
    sw_unit: 'kg'
  - id: 'pcert-mc01'
    asset: 'eqp-mc01'
    cert_type: 'third_party_examination'
    issuing_body: 'Synthetic Inspection Body LLC'
    cert_no: 'SYN-CERT-0001'
    valid_from_day: -170
    valid_to_day: 195
    status: 'verified'
plant_alert_events:
  - asset: 'eqp-tc02'
    kind: 'certificate_expiring'
    episode_key: 'pcert-tc02:30'
    raised_day: -18
  - asset: 'eqp-tc02'
    kind: 'idle'
    episode_key: 'eqp-tc02:idle:1'
    idle_working_days: 4
    raised_day: 0
lift_plans:
  - id: 'lp-0007'
    ref: 'LP-DEMO-0007'
    lift_class: 'critical'
    crane_asset: 'eqp-mc01'
    load_description: 'Synthetic precast stair flight'
    load_weight_kg: 5200
    rigging_weight_kg: 300
    radius_m: 14
    rated_capacity_kg_at_radius: 9800
    capacity_source: 'manufacturer_chart'
    utilisation_pct: 56.1
    wind_limit_ms: 12                   # synthetic, UNVERIFIED, not a real limit
    status: 'approved'
    valid_from_day: 1
    valid_to_day: 1
# Money (R3 demo only). Visible to the main contractor and hidden from the consultant and the client.
hire_orders:
  - id: 'ho-0002'
    asset: 'eqp-tc02'
    contract: 'ctr-main-crane-hire'
    basis: 'monthly'
    rate_minor: 4500000                 # synthetic
    currency: 'AED'
    monthly_divisor_days: 30
    from_day: -41
    planned_to_day: 49
plant_idle_cost_alerts:
  - asset: 'eqp-tc02'
    order: 'ho-0002'
    idle_working_days: 4
    idle_cost_minor: 600000             # 4 days at the pro-rated synthetic rate
```

#### 9.5.1 What the demo shows

1. The **plant board** for any project member shows TC-02 `InUse`, its certificate expiring in 12 days, and an idle badge of 4 working days. A consultant or client persona sees all of it and no price.
2. The **main contractor persona** opens TC-02 and sees the idle-cost alert with an amount and the hire order. The **consultant and client personas** get `404` on the same hire order and see no amount (the CON proof the seller can click).
3. The consultant persona verifies a renewed certificate for TC-02, the status returns to `verified` and the watchtower item clears.
4. A weather hold with an over-limit manual reading suspends the mobile crane's lift plan, and the cleared state returns it.

### 9.6 Unverified facts and deviations from the brief

- **Research status.** Section 3.3 reports the Dubai examination intervals (cranes 12, rigging 6, hoists 6 with 3-monthly checks, scaffolds 6 and after alteration, pressure vessels 12, operators 12 months) as the research (`uae-approvals-and-inspections.md`, DXB-29) reports them, citing the Dubai Municipality Safety Guide for Construction Works 2-15. This design did not re-read the PDF; the leader's reviewer verified §2-15 of the Safety Guide against the PDF (review of PR #90). The DM-HSD-GU48 V5 interval and the V4 12-month interval are UNVERIFIED as stated there. Other emirates are UNVERIFIED.
- **DDA Circular 614** (14 March 2025) is cited from `uae-staff-and-company-documents.md`, where it is marked verified. It was not re-read here.
- **Wind and other weather limits** have no official numeric source found. Every value in this design and in the seed is a placeholder marked UNVERIFIED. The design asserts none.
- **The critical-lift utilisation threshold** is left empty by default for the same reason.
- **The Safety Guide's "re-examination after weather that affects stability"** is quoted from the research table (U-78) and not read in the guide. The trigger is UNVERIFIED.
- **Staff-documents design**: the branch `claude/p4-design-staff-documents` did not exist on the remote when this was written. The watchtower contract (`ExpiryWatch`) is an assumption (T-7), not read.
- **PR #62, #43, #59, #60, #71, #79 and #86 are unmerged.** ADR-0005 Amendments 2 and 4, the ADR-0014 engine, ADR-0015 CON scope, the conventions, the `Blockers` port and the research files are read as drafted. If their text changes, the matching sections here follow. The contract header, `contract_party`, `Contracts.forParticipant` and `NumberingService` are assumed, not read.
- **L-047** is quoted from the leader's message, not from the ledger.
- **Deviation: table name.** Spec 06 names the order `hire_agreement` and numbers it `HA-`. This design calls it `hire_orders` and `HO-` because the brief and the site use "hire order". Either is fine. The spec edit should pick one.
- **Deviation: register scope.** Per project, not organisation-wide (T-1).
- **Deviation: release.** R2 carries the non-money plant register, certificates, timesheets, lifting and weather. Spec 06 §4.3 puts all of it in R3 apart from `logistics_resource` (T-5).
- **Additions to the spec:** the `plant_hire` contract kind, the `PRQ`, `PTS`, `PBD`, `POF`, `PCR`, `LP`, `HO` and `HR` codes, the four template keys, the three events and the two ports.

## 10. Acceptance criteria

| # | Given, when, then |
| --- | --- |
| AC-1 | **Given** a tower crane whose verified certificate expired yesterday **when** a foreman requests a timesheet with 8 hours worked **then** the request is refused with `PLANT_CERTIFICATE_REQUIRED` and `params.reason = 'expired'`. A timesheet with only standby hours is accepted |
| AC-2 | **Given** a certificate whose serial differs from the machine's **when** the consultant verifies it **then** `PLANT_CERTIFICATE_SERIAL_MISMATCH` and the status stays `pending_verification` |
| AC-3 | **Given** a verifier who uploaded the certificate **when** they verify it **then** `SEGREGATION_OF_DUTIES` (the code and status are ADR-0014's) |
| AC-4 | **Given** a certificate with `valid_to` 25 days away **when** the watchtower runs **then** the status is `expiring`, E-59 is published once, and the plant manager's My Work shows one item, not two |
| AC-5 | **Given** a hired machine with no signed timesheet with hours for 3 working days (Fridays excluded by the project calendar) and a threshold of 3 **when** the idle job runs **then** one WSH idle alert exists and a second run creates no duplicate |
| AC-6 | **Given** an idle machine **when** the user-site supervisor signs a timesheet with 6 hours **then** the alert clears and `last_used_on` equals `work_date` |
| AC-7 | **Given** an idle episode on a machine with a hire order (R3) **when** the idle job runs **then** the consultant receives no notification and cannot read the cost alert, and the main contractor receives the alert with the amount |
| AC-8 | **Given** a signed timesheet **when** a user changes `hours_worked` after the lock **then** `TIMESHEET_LOCKED`, and a correction row is accepted instead |
| AC-9 | **Given** two timesheets for the same machine and date **then** the second is `TIMESHEET_EXISTS` |
| AC-10 | **Given** a `meter_start` lower than the previous day's `meter_end` **then** `METER_READING_REGRESSION` |
| AC-11 | **Given** a breakdown with `blocks_work = true` **then** a blocker is raised through the `Blockers` port and the blocked party's dashboard lists it. A second open breakdown on the machine is `OPEN_BREAKDOWN_EXISTS` |
| AC-12 | **Given** an off-hire request and an unsigned draft timesheet **when** the hirer confirms **then** `OFFHIRE_OPEN_TIMESHEETS`. **Given** a notice of 7 days and a collection in 3 days (R3) **then** `OFFHIRE_NOTICE_NOT_MET` |
| AC-13 | **Given** a lift of 5 200 kg plus 300 kg rigging at a radius where the chart allows 9 800 kg **then** `utilisation_pct = 56.1`. **Given** a load plus rigging of 10 000 kg at the same radius **then** submit is refused with `LIFT_PLAN_CAPACITY_EXCEEDED` |
| AC-14 | **Given** a lift plan with no rigger **then** `LIFT_PLAN_PERSONS_INCOMPLETE`. **Given** a rigger whose competency expired **then** `LIFT_PLAN_PERSON_NOT_COMPETENT` with `params.role = 'rigger'` and no identity number |
| AC-15 | **Given** a lift plan author **when** they approve their own plan **then** `SEGREGATION_OF_DUTIES` |
| AC-16 | **Given** an approved plan and a certificate that then expires **then** the plan moves to `Expired` and `activate` returns `LIFT_PLAN_EXPIRED` |
| AC-17 | **Given** a wind rule with a placeholder limit and a manual reading above it **then** a weather hold is raised, the lifting permit is suspended through PTW, the crane shows `WeatherHold`, and the UI labels the limit UNVERIFIED |
| AC-18 | **Given** an active hold **when** a lift plan is activated at that location **then** `WEATHER_HOLD_ACTIVE`. **Given** `reexamination_required` **when** the hold is cleared with no signed periodic report **then** `REEXAMINATION_REPORT_REQUIRED` |
| AC-19 | **Given** a subcontractor's own crane hire order **when** the main contractor, the consultant and the client each request it **then** all three get `404 NOT_FOUND` with the same body, and the machine remains visible to all three on the board |
| AC-20 | **Given** a monthly order at 4 500 000 minor units with a divisor of 30 and 10 days on hire **then** the hire charge is 1 500 000 minor units. **Given** 2 supplier-liable breakdown days with 0 free hours **then** the deducted days reduce the charge accordingly. The function is pure and repeatable by `inputHash` |
| AC-21 | **Given** an invoice day with no signed timesheet **then** its line is `unsupported` and the reconciliation cannot be approved (`RECONCILIATION_LINES_UNRESOLVED`) |
| AC-22 | **Given** two live orders of the same contract that overlap on one machine **then** `HIRE_PERIOD_OVERLAP`. **Given** a machine already on hire under another contract **when** a second on-hire is attempted **then** `PLANT_ALREADY_ON_HIRE` and no contract data is revealed |
| AC-23 | **Given** a WSH table with a `*_minor` or `currency` column **then** the fitness test fails the build. **Reverse check:** a table with a `contract_id` or a money column that is not registered CON, or a registered CON table without the `contract_isolation` policy, also fails the build |
| AC-24 | **Given** an anonymous scan of the machine's QR **then** only a sign-in prompt is shown |
| AC-25 | **Given** the demo seed **then** TC-02 shows an expiring certificate and an idle alert to every persona, and the idle cost only to the main contractor persona |
| AC-26 | **Given** a user-site supervisor who is not a party to the hire contract **when** they sign a timesheet **then** signing succeeds, no CON row is written in their transaction, and `plant_charge_writer` writes the charge afterwards. A test that runs any CON insert under a non-party session fails, and so does one under an unregistered role |
| AC-27 | **Given** a job role gains a column grant outside its listed set, or its registry entry is deleted, its grant is widened to a second CON table or to a column outside its list, a `TO <role>` policy is removed, or the role reads a CON table it has no policy on **then** the mutation test fails |
| AC-28 | **Given** the critical-lift threshold is unset **when** a lift plan of any size is submitted **then** it needs both approval steps |
| AC-29 | **Given** a declared operator card with no `valid_to`, or one that is expired **then** `LIFT_PLAN_PERSON_NOT_COMPETENT` or `OPERATOR_COMPETENCY_REQUIRED` |
| AC-30 | **Given** a certificate that expires **then** `Blockers.raise` is called once, and a verified replacement calls `Blockers.resolve`. The same holds for a weather hold and its clearing |
| AC-31 | **Given** a state-changing action without `If-Match` **then** `428 PRECONDITION_REQUIRED`, and with a stale one `409 STALE_VERSION` |
| AC-32 | **Given** a caller outside `visible_plant` **when** they request a timesheet, breakdown or condition report **then** `404 NOT_FOUND`, and the database returns no row to a direct query under that session |
| AC-33 | **Given** a supplier invoice event (E-67) **then** the hirer's contract-party users get a work item with ids only and no amount, a non-party gets nothing, and no plant or CON row is written by the consumer. The QS creates the reconciliation draft in their own transaction |
| AC-34 | **Given** a participant of the safety-visibility set (class `consultant`, or party type `developer` or `pmc`, never `cost_consultant`) added after lifting-machine condition reports, timesheets and breakdowns exist **then** those rows become visible to it, and the rows of a non-lifting machine do not |
