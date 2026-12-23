# Design: minimal R1 contract header, contract parties and the CON policy (platform slice P-CON)

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 10).
- **What it unblocks:** `variation_commercial` and the other CON tables of `docs/design/variations-and-deviations.md`, `ncr_costs` (`docs/design/04-quality.md`), `incident_costs` (`docs/design/04-hse-incidents.md`), the taking-over certificate issuer (`docs/design/handover-and-taking-over.md`), the tender award (`docs/design/tender.md` section 4.9), plant-hire orders (`docs/design/06-plant-and-equipment-hire.md`) and every reader of `ContractDates` (RULINGS section 5).
- **Builds on:** ADR-0005 Amendment 4 (`docs/decisions/0005-multi-tenancy-access-control-and-data-residency.md`, sections 4 and 4a to 4c), Amendment 2 (table classes), `docs/design/RULINGS.md` (sections 2, 3, 4, 5), spec 05 section 4 (`docs/product/modules/05-commercial-and-contracts.md`), spec 01 sections 4.6 and 5.5, `docs/product/PARTIES.md`.
- **Rulings applied:** R1 camelCase JSON, R2 `row_version` and `If-Match`, R3 422 per business rule, R5 routes under `/v1/projects/{projectId}`, R7 CON propagation, R8 shared pieces, R9 one class per table, R10 definer roles. Ledger L-039 (subcontract money hidden), L-043 (the host), L-045 (owner appoints a main and an MEP contractor directly).
- **Not covered:** IPCs, variations, EOT claims, bonds, `contract_term`, `contract_notice` (R2 and the variations design), the NSC projection (owner question m), contract closure, and any user interface.

## 1. Scope, and what already exists

ADR-0005 Amendment 4 already contains the schema, the triggers and the three definer functions for the header and the parties. **This design does not redefine them.** It adopts that text as binding, lists the five places where the live code forces a change (section 2), and adds what is missing: the contract value (`contract_commercial`), the exact policy shape under the live fitness rule, the ports, the routes, the contract-date ledger, the tests and the demo records.

| Piece                                                                         | Class            | Source                         | State                                                          |
| ----------------------------------------------------------------------------- | ---------------- | ------------------------------ | -------------------------------------------------------------- |
| `contract` header                                                             | WSH              | Amendment 4, section 4         | Adopted with additions (D-5)                                   |
| `contract_party` membership                                                   | WSH              | Amendment 4                    | Adopted. Replaces the provisional table of PR #134 (section 7) |
| `contract_party_authority`                                                    | CON              | Amendment 4                    | Adopted                                                        |
| `contract_commercial` (value and currency)                                    | CON              | this design                    | New (section 3.3)                                              |
| `contract_date_entries`                                                       | WSH, insert-only | variations design section 6.3a | Adopted. Built here (D-8)                                      |
| `add_contract_party`, `remove_contract_party`, `set_contract_party_authority` | definer          | Amendment 4                    | Adopted, owned by a dedicated role (D-3)                       |
| `Contracts`, `ContractCommercial`, `ContractDates`                            | ports            | this design                    | New (section 5)                                                |

R1 needs the header because a main contract, an MEP contract and the consultant agreements exist from the first day (L-045, `docs/design/demo-seed/05-money-and-permits.yaml`), and every priced record needs a `contract_id` to point at. R1 stores one value per contract. It stores no terms, notices, IPC or bond (R2).

## 2. Decisions, and where this design differs from what is written

| Id   | Decision                                                                                                                                                                                                                                                                                 | Why                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-1  | Amendment 4 is the schema of record. The slice migration is generated from it, with the changes below                                                                                                                                                                                    | One source, no second design                                                                                                                                                                                                                                                                                                                                                                                  |
| D-2  | **The CON restrictive policy is named `con_contract_party`**, not `contract_isolation`. It is `AS RESTRICTIVE FOR ALL TO pm_app`                                                                                                                                                         | `CLASS_RESTRICTIVE_POLICY.CON` in `apps/api/test/support/reviewed-table-classes.ts` and the rule `class-restrictive-policy-missing` accept only that name. PR #134 already uses it. Amendment 4 and five designs still say `contract_isolation`: the name is the only change, the body stays                                                                                                                  |
| D-3  | **The three definers and the two constraint-trigger functions are owned by a new NOLOGIN role `pm_contract_definer`**, with `definer_scope` policies `TO pm_contract_definer` (RULINGS section 3, R10), not by `pm_migrator`                                                             | The live scope policy is `tenant_project_scope TO pm_app` (migration 0008). A function owned by `pm_migrator` is subject to FORCE RLS and no policy names that role, so it sees no row and cannot insert. `contract_requires_parties` would then find no contract, hit its `IF NOT FOUND THEN RETURN NULL` branch and **pass silently**, so the orphan-contract rule would never fire. AC-CON-10 mutates this |
| D-4  | Names follow Amendment 4 and glossary C-32 (singular): `contract`, `contract_party`, `contract_party_authority`, `contract_commercial`, `contract_date_entries`. Foreign keys point at the live `participants` and `projects` tables                                                     | `participants` is plural on `main` (`apps/api/src/platform/database/schema/participants.ts`). The definer SQL in Amendment 4 says `public.participant` and must say `public.participants`                                                                                                                                                                                                                     |
| D-5  | Header additions to Amendment 4: `pricing_basis` (`lump_sum` or `measured`, nullable, editable), `is_primary` (section 3.2), `created_at`, `reference NOT NULL`, and three unique keys the other designs need: `(tenant_id, id)`, `(tenant_id, project_id, id)`, `(tenant_id, id, kind)` | Variations section 4 needs `pricing_basis` and the `(tenant_id, id, kind)` key. Quality and incident costs need `(tenant_id, project_id, id)`. Two main contracts can exist (L-045) so one must be primary                                                                                                                                                                                                    |
| D-6  | The contract value is a CON sibling, `contract_commercial`, one row per contract. The header has no amount, rate or `*_minor` column. In R1 only the employer and contractor parties read the value                                                                                      | R9, Amendment 4 section 4, RULINGS section 2                                                                                                                                                                                                                                                                                                                                                                  |
| D-7  | Ports take the caller's transaction, not a `viewer`. The scope (`withScope`) is the viewer                                                                                                                                                                                               | `apps/api/src/platform/database/scope-transaction.ts`. A port that took an actor argument could be called with someone else's                                                                                                                                                                                                                                                                                 |
| D-8  | `ContractDates` and `contract_date_entries` are **built in P-CON-2**, to the schema of variations section 6.3a. The variations slice V4 only calls `ContractDates.appendAccepted`                                                                                                        | Progress and handover read the date before V4 exists. The schema is unchanged, so no design text moves                                                                                                                                                                                                                                                                                                        |
| D-9  | A nominated subcontract is an ordinary `subcontract` under the main contract. Its money is hidden by construction until owner question m (section 6)                                                                                                                                     | Amendment 4 section 4, check 2a, and section 6                                                                                                                                                                                                                                                                                                                                                                |
| D-10 | Contract events are thin: `contract.created.v1` and `contract.party_changed.v1` are WSH, `contract_commercial.changed.v1` is CON                                                                                                                                                         | `EVENT_SCOPE_CLASSES` in `apps/api/src/platform/events/consumers/event-scope.ts`                                                                                                                                                                                                                                                                                                                              |

## 3. Data model

Conventions: `snake_case` columns, `tenant_id` and `project_id` on every row, composite foreign keys that include `tenant_id` (Amendment 2). The migration number is assigned at landing (RULINGS section 7).

### 3.1 Registry (one class each, R9)

| Table                      | Class | Writers                                 | Notes                                    |
| -------------------------- | ----- | --------------------------------------- | ---------------------------------------- |
| `contract`                 | WSH   | `pm_app` INSERT, UPDATE on four columns | No amount. Free text passes `MoneyGuard` |
| `contract_party`           | WSH   | **definers only**                       | `pm_app` holds SELECT                    |
| `contract_party_authority` | CON   | `set_contract_party_authority` only     | `delegation_ref`, `approval_limit_minor` |
| `contract_commercial`      | CON   | `pm_app`, inside a party's transaction  | Value and currency                       |
| `contract_date_entries`    | WSH   | `pm_app` INSERT only                    | Trigger refuses UPDATE and DELETE        |

All five go into `TABLE_CLASSES` (`apps/api/src/platform/database/table-classes.ts`) in the migration that creates them.

### 3.2 The header (`contract`)

The columns, triggers, immutability rules and creator rules are those of Amendment 4 (`contract_stamp_creator`, `contract_creator_immutable`, the kind table and the parent rules). The additions of D-5:

```sql
ALTER TABLE contract
  ADD COLUMN pricing_basis text CHECK (pricing_basis IN ('lump_sum', 'measured')),
  ADD COLUMN is_primary    boolean NOT NULL DEFAULT false,
  ADD COLUMN created_at    timestamptz NOT NULL DEFAULT now(),
  ALTER COLUMN reference SET NOT NULL,
  ADD CONSTRAINT contract_tenant_project_id_uq UNIQUE (tenant_id, project_id, id),
  ADD CONSTRAINT contract_tenant_id_kind_uq    UNIQUE (tenant_id, id, kind),
  ADD CONSTRAINT contract_reference_uq         UNIQUE (tenant_id, project_id, reference);
CREATE UNIQUE INDEX contract_primary_uq ON contract (tenant_id, project_id) WHERE is_primary;
-- (the CREATE TABLE in the migration carries these directly; ALTER form shown for reading)
```

- `pm_app` UPDATE is granted on `reference`, `title`, `contract_form`, `pricing_basis` and `row_version` only. `is_primary` is set by the insert trigger and is immutable, like `kind`.
- **`reference`** comes from `NumberingService.allocateNumber` (`CTR-{PROJ}-{SEQ:3}`, spec 05 section 4) when the request names none, and the caller may instead supply its own, unique per project (`422 CONTRACT_REFERENCE_TAKEN`). `422 PROJECT_CODE_MISSING` applies when the project has no code (RULINGS section 5).
- **`is_primary`.** The insert trigger takes `pg_advisory_xact_lock(hashtextextended('contract_primary:' || project_id, 0))`, then sets `is_primary := (kind = 'main' AND parent_contract_id IS NULL AND NOT EXISTS (primary main of this project))`. So the first parentless `main` contract is primary, and a second main contract (the MEP contractor appointed directly, L-045) is not. `contract_primary_uq` is the backstop. `ContractDates.get` and `Contracts.primaryMain` use it. Changing the primary contract is out of R1 (question Q-CON-2).
- `contract_form` keeps the four values of Amendment 4. The full form name (FIDIC 2017 Red and so on, spec 05 section 4) is an R2 `contract_term`.
- The header is readable by every active participant of the project. Amendment 4 accepts that the existence, title and parties of a subcontract are site information, and that its amounts are not.

### 3.3 The value (`contract_commercial`, CON)

```sql
CREATE TABLE contract_commercial (
  tenant_id               uuid NOT NULL,
  project_id              uuid NOT NULL,
  contract_id             uuid NOT NULL,
  currency                text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  contract_sum_minor      bigint NOT NULL CHECK (contract_sum_minor >= 0),
  contract_sum_aed_minor  bigint NOT NULL CHECK (contract_sum_aed_minor >= 0),
  set_by_participant_id   uuid NOT NULL,
  row_version             integer NOT NULL DEFAULT 1,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, contract_id),
  FOREIGN KEY (tenant_id, project_id, contract_id) REFERENCES contract (tenant_id, project_id, id),
  CHECK (currency <> 'AED' OR contract_sum_aed_minor = contract_sum_minor)   -- glossary C-33
);
```

Policies: the permissive `tenant_project_scope` and the restrictive `con_contract_party` of section 4. `pm_app` holds SELECT, INSERT and UPDATE on `currency`, `contract_sum_minor`, `contract_sum_aed_minor`, `set_by_participant_id`, `row_version`, `updated_at`. No DELETE. The primary key is the `(tenant_id, contract_id)` index the CON rule asks for.

Application rule (not in the database): the **employer side** of the contract creates and changes the value, because it is the party that agrees it with the contractor. The contractor side reads it. No other role reads it: a second restrictive policy, `con_contract_value`, requires the caller's `contract_party.role` to be `employer` or `contractor`, so the PMC, the PQS, the engineer and the administrator role read no row (spec 05 section 3.3). The fitness rules and the policy allowlist of section 4 register it. A change after creation needs `If-Match` and is audited. Spec 05 R2 adds terms, retention and advance as further CON tables that reference this row.

### 3.4 The contract-date ledger (`contract_date_entries`, WSH)

Columns, writer rule and read interface are exactly variations section 6.3a: `seq`, `kind` (`initial`, `eot_accepted`, `correction`), `date_before`, `date_after`, `days_delta`, `eot_claim_id`, `reason`, `entered_by`, `entered_at`, `UNIQUE (contract_id, seq)`, an insert-only trigger, and a composite foreign key `(tenant_id, id, kind)` to the header restricted to `main`. The single writer takes `SELECT ... FOR UPDATE` on the header row before it computes `seq`. That needs an UPDATE privilege on the header, which the column-level grant of section 3.2 gives (UNVERIFIED in this session: a PostgreSQL release test in AC-CON-14 proves that a column-level grant is enough for `FOR UPDATE`).

## 4. Policies, definers and roles

### 4.1 The CON policy (exact shape, every CON table)

```sql
-- On a CON table T that has tenant_id, project_id, contract_id NOT NULL:
CREATE POLICY tenant_project_scope ON T AS PERMISSIVE FOR ALL TO pm_app
  USING      (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
          AND project_id = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
          AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);

CREATE POLICY con_contract_party ON T AS RESTRICTIVE FOR ALL TO pm_app
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM contract_party c
                 WHERE c.tenant_id      = T.tenant_id
                   AND c.contract_id    = T.contract_id
                   AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid))
  WITH CHECK (<the same expression>);
ALTER TABLE T ENABLE ROW LEVEL SECURITY; ALTER TABLE T FORCE ROW LEVEL SECURITY;
CREATE INDEX T_contract_idx ON T (tenant_id, contract_id);   -- not needed where the primary key starts so
```

No `OR`. A request without `app.participant_id` matches no row (fail closed). The semi-join runs as the caller and reads `contract_party`, which `pm_app` can select (WSH). Every other CON table of every other design copies this block and changes only the table name.

### 4.2 Fitness rules this slice adds (`apps/api/test/support/table-class-fitness.ts`)

The live rules check the policy name, the kind, `TO pm_app` and `contract_id NOT NULL`, **not the body**. Their self-test probes use `using (true)` as the CON gate, so they must change with the new rules.

| Rule                       | Fails when                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `class-con-policy-body`    | A CON table's `con_contract_party` is not `FOR ALL`, or its `qual` or `with_check` lacks any of `contract_party`, `app.participant_id`, `contract_id` (Amendment 4 section 8)                                                                                                                                                                                       |
| `con-column-updatable`     | `pm_app` holds UPDATE on `contract_id`, `tenant_id` or `project_id` of a CON table (a row never moves to another contract)                                                                                                                                                                                                                                          |
| `money-column-outside-con` | A WSH, GRT, PRV or TEN table has a column named `currency` or ending `_minor` (Amendment 4 section 4b)                                                                                                                                                                                                                                                              |
| `membership-write-grant`   | `pm_app` holds INSERT, UPDATE or DELETE on `contract_party` or `contract_party_authority`                                                                                                                                                                                                                                                                           |
| definer registry           | `add_contract_party`, `remove_contract_party`, `set_contract_party_authority`, `contract_requires_parties`, `contract_stamp_creator`, `contract_creator_immutable` are missing from the registry, or lack one of the five mutants (no pinned `search_path`; `EXECUTE` to PUBLIC; a tenant argument; the null-variable `RAISE` removed; returns more than it should) |

### 4.3 The definer role

`pm_contract_definer` is NOLOGIN, `NOBYPASSRLS`, created in `infra/docker/postgres/init/01-roles.sql` and `infra/neon/01-app-roles.sql` (the same two files that carry `pm_relay`, and on PR #134 `pm_workflow_definer`). `pm_migrator` becomes a member so the migration can hand ownership over (the pattern of migration 0009 on PR #134).

| Table                      | `pm_contract_definer` grants | Policy `definer_scope TO pm_contract_definer`                                                                                                                                          |
| -------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract`                 | SELECT                       | `FOR ALL`, tenant and project predicate from `app.*`                                                                                                                                   |
| `participants`             | SELECT                       | Only if the party-catalogue slice leaves `participants` with a scope policy `TO pm_app`. Today `tenant_isolation` has no role list and already admits it (UNVERIFIED after that slice) |
| `contract_party`           | SELECT, INSERT, DELETE       | `FOR ALL`, same predicate                                                                                                                                                              |
| `contract_party_authority` | SELECT, INSERT, UPDATE       | `FOR ALL`, same predicate                                                                                                                                                              |

Each `definer_scope` policy goes on `RLS_POLICY_ALLOWLIST` (`apps/api/test/support/rls-policy-allowlist.ts`) with roles, command and reason, as the work-item policies do on PR #134. The functions pin `search_path = pg_catalog, pg_temp`, revoke EXECUTE from PUBLIC, grant it to `pm_app` and take no tenant argument. The bodies are those of Amendment 4 with D-4 applied. The behaviours the bodies enforce, so the tests below have a source:

- only the **employer side** (a participant holding `employer` on that contract) or the **creating transaction** adds or removes any party or sets a delegation. The contractor side can do nothing;
- the two contracting roles are set only at creation, never removed, and one participant never holds both;
- on any contract with a parent, a developer-class participant is never a party, and a consultant-class one only on a `consultancy`. This is also what hides subcontract money from the client and consultants by construction;
- the party class matches the kind for the contracting roles (`main`: contractor class `contractor`; `subcontract`: `subcontractor`; `supply`: `supplier`; `consultancy`: `consultant`);
- the audit payload (ids and role) is returned and the calling service writes the audit event in the same transaction. There is no SQL audit append.

**CON writes** (RULINGS section 2). `contract_commercial` and `contract_party_authority` are written only inside the transaction of a party's participant, through `withScope`. P-CON registers **no** job role. The demo seeder is a backfill caller of `withScope`, one creator participant at a time (section 9), so it needs none either.

## 5. Ports

All ports live in the `contracts` module (`apps/api/src/modules/contracts/`, spec 05 section 4.1) and are exported from its `index.ts`, which is the only public surface. They run inside the caller's transaction, never open one, and have no actor parameter (D-7). The implementations are real queries. Tests run them on real PostgreSQL, so there is no in-memory fake of the policy.

```ts
type ContractKind = 'main' | 'subcontract' | 'consultancy' | 'supply' | 'other';
type ContractRole = 'employer' | 'contractor' | 'engineer' | 'pmc' | 'pqs' | 'administrator';
interface ContractHeader { id; projectId; kind; contractForm: string | null; pricingBasis: string | null;
  parentContractId: string | null; isPrimary: boolean; reference: string; title: string | null;
  createdByParticipantId: string; rowVersion: number; createdAt: string }
interface ContractParty { contractId: string; participantId: string; role: ContractRole }

interface Contracts {   // WSH only: reads `contract` and `contract_party` and nothing else
  get(tx, contractId: string): Promise<ContractHeader | null>;
  list(tx, f: { kind?: ContractKind; parentContractId?: string; participantId?: string }): Promise<ContractHeader[]>;
  partiesOf(tx, contractId: string): Promise<ContractParty[]>;
  primaryMain(tx): Promise<ContractHeader | null>;
  /** Handover's ContractRoles.forMainContract: header plus the role holders of the primary main contract. */
  roleHolders(tx, contractId: string): Promise<{ employer: string; contractor: string;
    engineer: string[]; pmc: string[]; pqs: string[]; administrator: string[] }>;
  /** The contract(s) under which a participant performs. Not an authorisation check. */
  forParticipant(tx, q: { participantId: string; role: ContractRole; kind?: ContractKind }):
    Promise<{ status: 'none' } | { status: 'one'; contractId: string } | { status: 'many'; contractIds: string[] }>;
}
interface ContractCommercial {   // CON: RLS decides; a non-party gets null
  get(tx, contractId: string): Promise<{ currency; contractSumMinor; contractSumAedMinor; rowVersion } | null>;
  set(tx, contractId: string, v: { currency; contractSumMinor; contractSumAedMinor }, ifMatch?: number): Promise<...>;
}
interface ContractDates {
  get(tx, q: { contractId?: string; asOf?: string }): Promise<{ contractId; initialCompletionDate: string | null;
    currentCompletionDate: string | null; adjustments: { seq; kind; eotRef?; daysDelta; dateAfter; decidedAt }[] }>;
  append(tx, contractId, e: { kind: 'initial' | 'correction'; dateAfter: string; reason: string }): Promise<...>;
  appendAccepted(tx, contractId, e: { eotClaimId: string; daysAccepted: number }): Promise<...>;   // called by variations V4
}
```

- `forParticipant` answers **quality's and incident costs' need** (`docs/design/04-quality.md` section 2.2). It returns a union, because a subcontractor can hold several subcontracts. On `many` the caller names the contract in its body and checks it with `get` and `partiesOf` (a body id that does not match is `422 REFERENCE_INVALID`). It reads WSH rows only. Quality's text says it "never reads `contract_party` (CON)": `contract_party` is WSH (Amendment 4), so the port may read it, and it never touches `contract_commercial`.
- `roleHolders` answers handover question Q-3: the role holders are already WSH through `contract_party`, so nothing moves into the header.
- `ContractDates.get` with no `contractId` reads the primary main contract. Without a contract date it returns nulls, and `appendAccepted` refuses with `422 CONTRACT_DATE_NOT_SET` (variations section 6.3a).
- A test asserts that every `Contracts.*` statement touches only `contract` and `contract_party`, by capturing the SQL (`apps/api/test/support/sql-capture.ts`).

A module that registers a record type with the workflow engine also implements `policyResource(tx, record)` of `WorkflowModulePort`, returning the record's owner organisation, discipline and location so that a decision on it can be authorised.

## 6. How a nominated subcontract stays hidden

1. The nominated subcontract is a `subcontract` whose parent is the main contract. The client nominates the organisation (`nominated_by_participant_id`), the main contractor contracts it and is its `employer` (spec 01 section 5.5).
2. Check 2a of `add_contract_party` bars every developer-class participant, and every consultant-class participant outside a `consultancy`, from any contract that has a parent. The client, the PMC and the cost consultant therefore cannot be added to it, by any caller.
3. The CON policy then returns no `contract_commercial`, `contract_party_authority` or priced child row of it to them (R7: children of a CON row are CON, and each child table copies the block of section 4.1).
4. Its delay and progress facts stay WSH and reach the client under normal permissions (Amendment 4a).
5. If the owner answers question m "yes", the exposure is a CON projection row on the **main** contract (Amendment 4 section 6), never a role on the subcontract. **P-CON builds no projection and no `nsc_client_visibility` setting**, and the check in step 2 is not relaxed. AC-CON-18 proves the default.

## 7. The provisional `contract_party` of PR #134

`apps/api/drizzle/0009_workflow_engine.sql` on PR #134 (read at commit `2ee587e`) creates `contract_party` with an `id` primary key, no `role` column, `UNIQUE (tenant_id, contract_id, participant_id)`, no header to point at, `SELECT` for `pm_app` and `pm_workflow_definer`, a `tenant_project_scope` policy and a `definer_read` policy. Its comment says the party-catalogue slice replaces it. The workflow engine only does `EXISTS` on `(tenant_id, contract_id, participant_id)` and the `con_contract_party` policies of its four CON tables, so a table with a `role` column serves it unchanged.

| If this lands first   | Then                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PR #134 (recommended) | P-CON-1 `ALTER`s the table. Step 1 aborts if any row exists (no code writes the table, only tests do). Step 2 drops the `contract_party_uq` constraint and the `id` column, adds `role` with the ADR check and makes `(tenant_id, contract_id, participant_id, role)` the primary key. Step 3 adds the composite foreign keys to `contract` and `participants`. Step 4 keeps `contract_party_participant_idx`, the `tenant_project_scope` policy, the `pm_workflow_definer` `definer_read` policy and its `SELECT` grant, and revokes nothing else. Step 5 adds the deferred constraint triggers |
| P-CON-1               | PR #134 rebases: its migration loses the `CREATE TABLE contract_party`, its keys, index, policy, FORCE and `pm_app` grant, and keeps only its own `definer_read` policy and `pm_workflow_definer` grant                                                                                                                                                                                                                                                                                                                                                                                          |

**Test fixtures.** `apps/api/test/support/workflow-harness.ts` on PR #134 (`seedWorld`, `joinContract`) inserts `contract_party` rows straight through the admin pool, with a made-up `IDS.contract` and no role. After P-CON-1 that fails the foreign key and the deferred "needs an employer and a contractor" trigger. The slice therefore ships `apps/api/test/support/contract-fixtures.ts` (`seedContract({kind, employer, contractor, roles})`), which creates a real header and parties through `withScope` and the definers, and both harnesses use it. The same file serves the demo seeder's tests.

## 8. API

Routes sit under `/v1/projects/{projectId}` (R5, and under `/api` as for every route). Bodies are camelCase, versions travel in `If-Match`, and every `POST` needs an `Idempotency-Key`. A hidden or missing path id is `404 NOT_FOUND`, with the same answer for both, so a non-party cannot tell a subcontract's commercial row from no row.

| Route                                                                 | Reads or writes                                            | Gate                                                       | Notes                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /contracts`                                                      | `Contracts.list`                                           | active participant of the project                          | Filters `kind`, `parentContractId`, `participantId`. No money field in the body                                                                                                                                                                             |
| `POST /contracts`                                                     | header, parties, optional value, audit, in one transaction | `contract:create`                                          | Body: `kind`, `parentContractId?`, `contractForm?`, `pricingBasis?`, `reference?`, `title?`, `parties: [{participantId, role}]`, `commercial?`. Order inside: header, `add_contract_party` for each row, `contract_commercial`. Emits `contract.created.v1` |
| `GET /contracts/{contractId}`                                         | header                                                     | participant                                                |                                                                                                                                                                                                                                                             |
| `PATCH /contracts/{contractId}`                                       | `reference`, `title`, `contractForm`, `pricingBasis`       | `contract:edit` and employer side, `If-Match`              | `409 STALE_VERSION`                                                                                                                                                                                                                                         |
| `GET /contracts/{contractId}/parties`                                 | `Contracts.partiesOf`                                      | participant                                                |                                                                                                                                                                                                                                                             |
| `POST /contracts/{contractId}/parties`                                | `add_contract_party`                                       | `contract:edit`, caller must be the employer side          | Not a contracting role (`CONTRACT_ROLE_FIXED`)                                                                                                                                                                                                              |
| `DELETE /contracts/{contractId}/parties/{participantId}/roles/{role}` | `remove_contract_party`                                    | same                                                       | The next statement of any open session no longer sees the CON rows                                                                                                                                                                                          |
| `GET`, `PUT /contracts/{contractId}/authority/{participantId}`        | `contract_party_authority`                                 | `contract:view` (read), `contract:edit` (write)            | CON: `404` for a non-party                                                                                                                                                                                                                                  |
| `GET`, `PUT /contracts/{contractId}/commercial`                       | `ContractCommercial`                                       | `contract:view`, `contract:edit`                           | CON: `404` for a non-party. `PUT` creates or changes (`If-Match` once it exists)                                                                                                                                                                            |
| `GET /contract-dates`, `GET /contracts/{contractId}/dates`            | `ContractDates.get`                                        | any project participant                                    | WSH, no amount                                                                                                                                                                                                                                              |
| `POST /contracts/{contractId}/dates`                                  | `ContractDates.append`                                     | `contract:edit`, `pmc`, `administrator` or `employer` role | `initial` or `correction` only. `eot_accepted` is written by the variations engine, never by a route                                                                                                                                                        |

Problem codes (R3: every business rule is its own 422). The Amendment 4 hint codes keep their names and mapping (`42501` to `403 FORBIDDEN`, `23503` to `404` or `422 REFERENCE_INVALID`, `23514` and `22023` to `422` with the `HINT` as code, `55000` to an internal error that fails closed): `CONTRACT_ROLE_INVALID`, `CONTRACT_ROLE_FIXED`, `CONTRACT_ROLE_CONFLICT`, `CONTRACT_EMPLOYER_INVALID`, `CONTRACT_PARTY_CLASS_BARRED`, `CONTRACT_PARTY_CLASS_MISMATCH`, `CONTRACT_PARENT_REQUIRED`, `CONTRACT_PARENT_INVALID`, `CONTRACT_PARTIES_REQUIRED`, `CONTRACT_COLUMN_IMMUTABLE`. New here: `CONTRACT_REFERENCE_TAKEN`, `CONTRACT_AED_AMOUNT_MISMATCH` (currency AED with different amounts), `CONTRACT_DATE_NOT_SET`. `MONEY_IN_TEXT` comes from the platform guard on `reference` and `title`. All codes go into `docs/api/conventions.md` section 6.3 and `packages/contracts/src/problem.ts`, and the PostgreSQL `HINT` to code mapper goes beside `apps/api/src/platform/database/pg-errors.ts`.

Events (ADR-0013, thin, ids only): `contract.created.v1` (`contractId`, `kind`, WSH), `contract.party_changed.v1` (`contractId`, `participantId`, `role`, `change`, WSH), `contract_commercial.changed.v1` (`contractId`, `rowVersion`, **CON**: only `contract_party` consumers, and a money field is refused by `assertConEventCarriesNoMoney`), `contract_date.adjusted.v1` (variations section 6.3a, WSH). All four are added to `EVENT_SCOPE_CLASSES`. Audit actions: `contract.created`, `contract.updated`, `contract_party.added`, `contract_party.removed`, `contract_party_authority.set`, `contract_commercial.set`, `contract_date.appended`. The audit input carries identifiers only, and `before` and `after` are hashed and never stored (`apps/api/src/platform/audit/audit-event.ts`). Search may index the WSH header and never the CON row (HANDOVER: CON stays out of the index until the CON search policy).

Permissions: spec 01 section 3.3 lists the `contract` resource as release R2. This design needs `contract:view`, `create` and `edit` in R1 (request CAT-CON-1). Header and party reads need no `contract:` permission because they carry no amount.

Spec 01 now has them in R1, with `contract:view_value` for the amounts: only the employer's and the contractor's commercial roles of the contract, never a consultant role. The commercial routes that return or change an amount require it as well as `contract:view` or `contract:edit`; `contract:view` alone is the register without amounts.

**The principal must carry `partyTypeId`.** PMC and cost consultant are in the developer class and never read a value, so `decide` refuses `contract:view_value` with `PARTY_TYPE_REQUIRED` when the type is missing, unknown or of another class. The slice that builds principals sets it.

## 9. Demo records (Larkspur Heights Tower)

The existing `contracts:` block of `docs/design/demo-seed/05-money-and-permits.yaml` uses its own kind names and has no parents. The seeder maps it as below. Company ids are those of `02-parties.yaml`. **This design edits no seed file**: the leader or the seed owner applies the table (section 11, SEED-1).

| Seed id                                                                          | `kind`                          | Parent     | Employer            | Contractor                 | Extra roles                                                               | Value (AED) |
| -------------------------------------------------------------------------------- | ------------------------------- | ---------- | ------------------- | -------------------------- | ------------------------------------------------------------------------- | ----------- |
| `con-lead`                                                                       | `consultancy`                   | none       | `dev-cedar-plateau` | `lead-alder-finch`         | `pmc`: `pmc-northgate`                                                    | 4,300,000   |
| `con-mepc`                                                                       | `consultancy`                   | none       | `dev-cedar-plateau` | `mepc-cobalt-grove`        | none                                                                      | 1,150,000   |
| `con-main` (primary)                                                             | `main`, `fidic_red`, `measured` | none       | `dev-cedar-plateau` | `gc-ironbark`              | `pmc`: `pmc-northgate`; `pqs`: `qs-brasswell`; `engineer`: `sup-keystone` | 84,000,000  |
| `con-mep`                                                                        | `main`, `fidic_red`, `measured` | none       | `dev-cedar-plateau` | `mep-palmcool`             | `pmc`, `pqs` as above; `engineer`: `mepc-cobalt-grove`                    | 36,000,000  |
| `con-ridgeline` (new)                                                            | `consultancy`                   | `con-lead` | `lead-alder-finch`  | `struct-ridgeline`         | none                                                                      | 900,000     |
| `con-skyhollow`, `con-meadowlark`, `con-glasswing`, `con-tidemark`               | `subcontract`                   | `con-main` | `gc-ironbark`       | the named company          | none                                                                      | per seed    |
| `con-sentinel`, `con-emberline`, `con-quillon`, `con-bluewren`, `con-amberfield` | `subcontract`                   | `con-mep`  | `mep-palmcool`      | the named company          | none                                                                      | per seed    |
| `con-tidewater`                                                                  | `supply`                        | `con-mep`  | `mep-palmcool`      | `sup-tidewater-electrical` | none                                                                      | 1,400,000   |

`con-skyhollow` and `con-sentinel` are the two nominated subcontracts. The seeder creates each contract inside `withScope` as its creator (the developer for the parentless ones, the lead consultant for `con-ridgeline`, the employer company for subcontracts), adds the parties in the same transaction and writes `contract_commercial` last. So the demo exercises the production path and holds no job role. Payments in the seed (`pay-001` to `pay-006`) wait for spec 05 R2 tables and are not part of this slice.

## 10. Tests, acceptance criteria and slices

Fixture: the one tenant, one project and nine viewer participants of variations section 10 (developer, PMC, cost consultant, lead consultant, supervision consultant, main contractor, nominated subcontractor, two domestic subcontractors), with the contracts of section 9. Each test seeds a **sentinel amount** (for example 7,654,321.09) and asserts it appears nowhere it must not. Integration tests need Docker and run only in CI.

| Id        | Criterion                                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-CON-1  | The client, the PMC and the lead consultant read **zero** `contract_commercial` rows of a domestic or nominated subcontract, and the route answers `404`                                                     |
| AC-CON-2  | A subcontractor reads nothing of the main contract's CON rows, and one subcontractor reads nothing of another's                                                                                              |
| AC-CON-3  | The employer and the contractor read the main contract's value. The PMC, the PQS, the `engineer` and the lead consultant read zero `contract_commercial` rows of it, and the response for them has no amount |
| AC-CON-4  | A participant removed from a contract (`remove_contract_party`) gets `404` on the next statement, including on a second open connection                                                                      |
| AC-CON-5  | `GET /contracts` shows every header to every participant, and the JSON has no `*Minor`, `amount` or `currency` member (sentinel check)                                                                       |
| AC-CON-6  | An INSERT onto a contract the participant is not on, and an UPDATE that moves a row to one, both fail (`WITH CHECK`). `contract_id` is not updatable                                                         |
| AC-CON-7  | The six attack cases of Amendment 4 section 8 and the kind-scope tests there each pass, and each fails on code without its check                                                                             |
| AC-CON-8  | A tenant administrator who is not on a contract cannot read it                                                                                                                                               |
| AC-CON-9  | The cross-contract matrix of Amendment 4 (three contracts, every participant, select, insert, update, delete) holds, and holds again under PgBouncer transaction pooling with one server connection          |
| AC-CON-10 | A contract inserted with no party rows fails at commit **under row-level security**. The mutant that moves function ownership back to `pm_migrator` makes this fail                                          |
| AC-CON-11 | Two concurrent creations of the first `main` contract yield exactly one primary contract                                                                                                                     |
| AC-CON-12 | Every `Contracts.*` call touches only `contract` and `contract_party`, and is correct in a consultant's transaction                                                                                          |
| AC-CON-13 | `reference` and `title` carrying an amount are refused with `MONEY_IN_TEXT`, before any state change                                                                                                         |
| AC-CON-14 | Two concurrent `eot_accepted` appends give consecutive `seq` and a consistent date chain. `FOR UPDATE` on the header works with the column-level `UPDATE` grant. An UPDATE or DELETE of an entry fails       |
| AC-CON-15 | `contract_commercial.changed.v1` with a money field is refused at publish. A project-scope consumer that subscribes to it is refused at start-up                                                             |
| AC-CON-16 | Direct `INSERT`, `UPDATE` or `DELETE` on `contract_party` or `contract_party_authority` as `pm_app` fails with a permission error                                                                            |
| AC-CON-17 | The four new fitness rules and the definer registry fail on their mutants (section 4.2)                                                                                                                      |
| AC-CON-18 | With no projection built, the client, PMC and cost consultant cannot be added to the nominated subcontract by any caller (`CONTRACT_PARTY_CLASS_BARRED`), and read none of its CON rows                      |
| AC-CON-19 | The seeder of section 9 produces the 15 contracts and their parties, and AC-CON-1 to AC-CON-3 hold on the seeded data                                                                                        |

**Mutation checks for the reviewer.** Each must make a named test fail: `con_contract_value` dropped or widened to another role; `con_contract_party` with `USING (true)`, or with the `WITH CHECK` dropped, or with the `participant_id` comparison removed or compared to `tenant_id`; the policy `TO public` or permissive; `FORCE ROW LEVEL SECURITY` removed from `contract_commercial`; `pm_app` granted INSERT on `contract_party`; the employer-side check removed from `add_contract_party`; the class-barred check removed; `contract_requires_parties` owned by `pm_migrator`; `Contracts.forParticipant` made to read `contract_commercial`; the advisory lock removed from the primary trigger; `FOR UPDATE` removed from the date writer.

| Slice                | Content                                                                                                                                                                                                                                                                                                                                                                                                               | Needs                                                                                                                                                                                             | Tests                                   |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **P-CON-1** (one PR) | Role in both role files. Migration: header, `contract_party` (ALTER or CREATE per section 7), authority, `contract_commercial`, triggers, definers, policies, grants. Drizzle schema files. Registry and the four fitness rules, definer registry and mutants, policy allowlist entries. `Contracts` and `ContractCommercial` ports on real queries. `contract-fixtures.ts`. Event scope entries. Hint-to-code mapper | The party-catalogue migration (`participants` with v2 `party_type` and generated `party_class`, ADR-0005 Amendment 4 section 8, still the old five types on `main`), `NumberingService` (present) | AC-CON-1 to AC-CON-4, 6 to 12, 16 to 18 |
| **P-CON-2** (one PR) | Services (create with parties in one transaction), routes, OpenAPI contracts, `contract_date_entries` and `ContractDates`, `contract.*` events, audit calls, the seeder and its tests                                                                                                                                                                                                                                 | P-CON-1, `MoneyGuard` (conventions section 7.8; no implementation found under `apps/api/src`), the `contract` permission strings in R1, `docs/api/conventions.md` conventions                     | AC-CON-5, 13 to 15, 19                  |

P-CON-1 has no route, so nothing is reachable by a user before the policy is proven. Neither slice ships a temporary fallback: if the party-catalogue migration is missing, P-CON-1 does not start.

## 10a. What P-CON-1 built differently

Rulings of the leader and of RULINGS §14 replace parts of the text above. Where they differ, this
section is current.

- **Money readers.** Only the employer and the contractor of a contract read its value and its
  delegation rows. No organisation of the consultant class does, the PMC and PQS included, so AC-CON-3
  reads: the employer and the contractor read the value; every other participant reads zero rows. The
  reader must be `active` or `suspended`, with a login. Opening the value to another role is a change
  of `MONEY_SIDE_ROLES`, one migration and one test.
- **Removed parties.** A membership row outlives the participation. The CON policies, those of the
  workflow tables included, also require the participant to be `active` or `suspended` with a login.
  Writing a contract-restricted workflow row needs `active` (`con_caller_may_write()`); a system job
  marked in `app.system_writer` still writes, so that a deemed outcome falls due.
- **The value writer.** A value is signed by the participant the request acts for, checked by both
  write policies. A bad currency or amount is `422` before the database sees it, and a database error
  that stands for no refusal keeps only its SQLSTATE and constraint.
- **Headers.** Every participant of the project reads a header; only its `active` employer edits it.
- **Sub-subcontracts** are refused (`CONTRACT_SUB_SUBCONTRACT_UNSUPPORTED`): a subcontractor has no
  login (L-061), so nobody could maintain one.
- **Record-only organisations** may only be a contractor.
- **Not in P-CON-1:** routes, services, audit and events (P-CON-2); the money guard on `reference`
  and `title` (P-CON-2); the attendance narrowing (its own change).
- **A party added again starts with no contract and no value**, as for record grants. Removal is final
  (`PARTICIPANT_TRANSITIONS` has no way out of `removed`), so adding the organisation again makes a new
  appointment, which holds a contract role only once one is given to it.

**Correction (P-CON-2).** On a `consultancy` contract the consultant is the contractor side, and the
database lets it read its own fee. No route shows a consultant any amount in R1, its own fee included:
no consultant role holds `contract:view_value`.

## 11. Disagreements, requests and open questions

### 11.1 Where other documents disagree with this design

| Where                                                                 | What it says                                                                                                                                           | This design                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADR-0005 Amendment 4 and variations, quality, incident, plant designs | Policy `contract_isolation`                                                                                                                            | `con_contract_party` (D-2). The ADR and four designs take the new name when next edited                                                                                                                                    |
| Amendment 4 definer SQL                                               | Owned by the migrator, reads `public.participant`                                                                                                      | Dedicated role `pm_contract_definer`, `public.participants` (D-3, D-4)                                                                                                                                                     |
| Amendment 4 header                                                    | `reference` nullable, no `pricing_basis`, `is_primary`, `created_at` or keys                                                                           | D-5                                                                                                                                                                                                                        |
| Spec 01 section 4.6 table row for `contract_party`                    | Columns omit `project_id`                                                                                                                              | Amendment 4's `project_id` is kept (the scope policy needs it)                                                                                                                                                             |
| Spec 05 section 4 `contract` and `subcontract` rows                   | The contract carries value, currency, terms; a separate `subcontract` entity                                                                           | Header has no amount; value in `contract_commercial`; a subcontract is a `contract` of kind `subcontract`. Terms are R2 `contract_term`                                                                                    |
| Variations design sections 4, 6.3a, 10                                | Table written `contracts`, policy `contract_isolation`, `ContractDates.get(viewer, ...)`, built by V4, fixture names the lead consultant as `engineer` | `contract`, `con_contract_party`, `get(tx, ...)`, built in P-CON-2 (D-8). The seed (section 9) names the supervision consultant `sup-keystone` as `engineer` of `con-main`: the two need aligning (SEED-1)                 |
| Quality section 2.2 and 7                                             | `Contracts.forParticipant` "never reads `contract_party` (CON)", returns `contractId` or null                                                          | `contract_party` is WSH; the port reads it and returns a union (section 5)                                                                                                                                                 |
| Handover section 5.3, Q-3                                             | Role holders might need to sit in the header                                                                                                           | They are already WSH in `contract_party`; `Contracts.roleHolders`                                                                                                                                                          |
| Plant-hire design T-2 and section 2.2                                 | Contract kind `plant_hire`, roles `hirer` and `supplier`; "a record-only supplier has no participant"                                                  | Kind `supply`, roles `employer` and `contractor`. Amendment 4 section 2 gives a record-only party a `participants` row (`access_mode = record_only`), and the contract needs two party rows, so the supplier must have one |
| Tender section 4.9 step 4                                             | `tender_award_sum` (CON) holds the contract value                                                                                                      | The award writes `contract_commercial` through `ContractCommercial.set`. `tender_award_sum` may stay as provenance (`source_tender_id`, `source_bid_id`) but is not the value                                              |
| Digital signatures design, its CON section                            | Separate restrictive policies for tenant, project and membership                                                                                       | One restrictive `con_contract_party`, the live fitness rule and Amendment 4                                                                                                                                                |
| PR #134                                                               | Provisional `contract_party` without `role` or header; harness seeds it directly                                                                       | Section 7                                                                                                                                                                                                                  |
| Spec 01 permission catalogue                                          | `contract` resource is R2                                                                                                                              | R1 for `view`, `create`, `edit` (CAT-CON-1)                                                                                                                                                                                |

### 11.2 Requests

| Id        | To                                | Request                                                                                                                                                                               |
| --------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CAT-CON-1 | Spec 01 section 3.3               | Move `contract:view`, `contract:create`, `contract:edit` to R1. `contract:view` governs the commercial rows, not the header                                                           |
| SEED-1    | Demo seed owner                   | Apply section 9 to `05-money-and-permits.yaml` and `seed.schema.json` (kinds, parents, `contract_form`, `con-ridgeline`), and align the `engineer` holder with the variations fixture |
| ADR-CON-1 | Leader, on the next ADR-0005 edit | Rename the policy, name the definer role and add the header columns of D-5                                                                                                            |
| IM-CON-1  | Integration map                   | Add the four events, the ports `Contracts`, `ContractCommercial`, `ContractDates` and the identifier `CTR-`                                                                           |

### 11.3 Open questions for the leader

| Id      | Question                                                                                                                                                                                                                        | Proposal                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-CON-1 | Table names: Amendment 4 and C-32 say singular, `main` has `participants` plural and variations writes `contracts`                                                                                                              | Singular for new tables (D-4). Renaming `participants` is not part of this slice                                                                           |
| Q-CON-2 | `is_primary` rule for two main contracts (L-045)                                                                                                                                                                                | First parentless `main` is primary, immutable in R1. A later ruling can add a "set primary" definer                                                        |
| Q-CON-3 | `ContractDates` built in P-CON-2, not V4 (D-8)                                                                                                                                                                                  | Yes, schema unchanged                                                                                                                                      |
| Q-CON-4 | `reference` NOT NULL, allocated by `NumberingService` when absent                                                                                                                                                               | Yes. Variations' `{CTR}` needs a stable, unique label                                                                                                      |
| Q-CON-5 | Who may write `contract_commercial`?                                                                                                                                                                                            | Employer side only. The contractor side reads                                                                                                              |
| Q-CON-6 | Ending an appointment removes the participant's non-contracting roles, but `remove_contract_party` needs the employer side. When the appointer is not the employer of a contract the participant holds a role on, the end fails | Refuse the end with `422 APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES` and tell the appointer who the employer is. Rare (the appointer is normally the employer) |
| Q-CON-7 | Merge order with PR #134                                                                                                                                                                                                        | #134 first (section 7)                                                                                                                                     |
| Q-CON-8 | Contract status or closure                                                                                                                                                                                                      | None in R1. `contract:close` and a status column arrive with spec 05 R2                                                                                    |

### 11.4 Unverified items

- **UV-1.** That a column-level UPDATE grant suffices for `SELECT ... FOR UPDATE` is the PostgreSQL behaviour as remembered, not run here. AC-CON-14 proves it.
- **UV-2.** That `pm_migrator`-owned definers see no row under FORCE RLS follows from migration 0008 (`tenant_project_scope TO pm_app`) and PostgreSQL's FORCE semantics. AC-CON-10 proves it.
- **UV-3.** PR #134 was read at commit `2ee587e` through `git fetch`. If its migration or harness changed, section 7 changes with it.
- **UV-4.** `MoneyGuard` and the party-catalogue migration were not found on `main`: a grep of `apps/api/src` finds no `MoneyGuard`, and `PARTY_TYPES` in `tenancy-enums.ts` still lists the five old types. Both have been on `main` since.
- **UV-5.** The deparsed text PostgreSQL gives for the policy body is not compared exactly, only searched for the three required tokens, because the deparsed `EXISTS` text depends on aliases. The behavioural matrix is the real proof.
- **UV-6.** How the audit view filters CON entries (variations section on audit) is not changed here. The audit table has no `contract_id` column.

### 11.5 Sources

`docs/decisions/0005-*.md` Amendments 2 and 4; `docs/design/RULINGS.md`; `docs/product/modules/05-commercial-and-contracts.md` sections 3.3, 4, 4.1; `docs/product/modules/01-platform-core.md` sections 4.6, 5.5 and the catalogue; `docs/product/PARTIES.md`; the designs named in the header; `docs/design/demo-seed/02-parties.yaml` and `05-money-and-permits.yaml`; `apps/api/src/platform/database/{table-classes,scope-transaction}.ts`; `apps/api/test/support/{reviewed-table-classes,table-class-fitness,rls-policy-allowlist}.ts`; `apps/api/drizzle/0008_scope_platform.sql`; PR #134 branch `claude/p1-adr-devices-qr`, `0009_workflow_engine.sql` and `workflow-harness.ts`.
