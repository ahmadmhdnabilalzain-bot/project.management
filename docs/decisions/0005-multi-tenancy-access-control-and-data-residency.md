# 0005. Multi-tenancy, access control and data residency

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deciders:** leader session, implementing L-020, L-023 and L-026

## Context

This is multi-tenant SaaS (L-020). Unlike typical SaaS, a construction
project is shared by several companies: developer, consultant, main
contractor and subcontractors. All of them approve, reject and monitor on
the same records (L-023). Every site person except labourers needs access
scoped by role and context (L-026). Customers expect UAE data residency, and
labour records hold sensitive personal data (passports, Emirates ID, wages)
covered by the UAE PDPL (Federal Decree-Law No. 45 of 2021).

## Decision

**Tenancy model.**

- A **tenant** is a subscribing company account. Every tenant-owned row carries `tenant_id`.
- A **project is hosted by one tenant**. In R1 that is usually the main contractor or the developer. Other organisations join the project as **participants** with a party type (developer, consultant, contractor, subcontractor, supplier).
- **Users are global identities** (one login) with memberships in organisations and project memberships with roles. One person can work across several companies' projects without separate accounts.
- **Isolation:** Postgres row-level security filters every tenant-owned table by `tenant_id = current_setting('app.tenant_id')`. The API sets this per request, inside the transaction, only after resolving the target project and checking the caller's membership. A guest participant acts inside the host tenant's context for that project only. Integration tests prove one tenant can't read another's rows.

**Authorisation model (L-026): RBAC for actions, ABAC for scope.**

- **Roles** grant actions: a permission catalogue of `resource:action` entries (for example `rfi:submit`, `submittal:approve`, `ipc:certify`, `wage:view`). Roles are templates per party type that tenants can customise.
- **Attribute conditions** narrow where a permission applies:
  - project membership;
  - party and organisation (a subcontractor sees only its own packages);
  - discipline or trade (an MEP engineer acts on MEP submittals);
  - location scope (zones or buildings assigned);
  - record ownership;
  - workflow state (a reviewer acts only when the record is in review and assigned to them);
  - sensitivity level (for example, personal-data and commercial fields).
- **Field-level controls** hide or mask sensitive fields such as wages, passport numbers and rates, based on permissions.
- **Deny by default.** Every API handler declares its required permission, and a single policy service evaluates permission plus conditions. There are no ad-hoc checks in controllers, and a lint rule or test asserts that every route declares a policy.
- **Labourers are not users.** They are personnel records managed by authorised staff. Kiosk, QR or biometric touchpoints record attendance and sign-offs against the worker record without a login.
- **Audit:** every authorisation-relevant action (grant, revoke, approve, view of sensitive data) is written to the immutable audit log.

**Data residency and protection.**

- All customer data, including backups, logs and file storage, lives in a UAE cloud region. The provider is chosen in the hosting ADR.
- Identity documents and other sensitive personal data get application-level field encryption with keys in a managed KMS, and access to them is logged.
- Processing outside the UAE (for example, AI model calls under ADR-0008) needs explicit tenant opt-in and a documented legal basis.

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Database per tenant | Strongest isolation | Cross-company projects become cross-database joins, and the operational cost grows per tenant | Shared projects are core |
| Schema per tenant | Good isolation | Same cross-company problem, and migrations multiply | Same |
| App-level filtering only, no RLS | Simple | One missed `WHERE` leaks data across tenants | RLS is defence in depth |
| Pure RBAC | Simple | Can't express "MEP submittals in Tower B assigned to me" | Fails L-026 |

## Consequences

- **Positive:** one model covers single-company and multi-party projects. Isolation is enforced by the database. Access rules are central, testable and auditable.
- **Negative:** policy evaluation adds complexity and must be fast (cache resolved permissions per request), and RLS needs care with connection pooling (set the tenant per transaction).
- **Follow-ups:** the platform-core spec (01) defines the permission catalogue and the default role templates per party. Phase 3 implements the policy service with exhaustive tests.
- **Revisit when:** a tenant needs dedicated infrastructure (an enterprise or government tier). That would add a dedicated-deployment option, not a model change.

## Amendments

### Amendment 1: party-scope isolation in the database (2026-12-07)

This amendment settles threat-model decision D-05 (`docs/security/threat-model.md` section 6). Amendments 1b and 1c below cover joint-venture tenancy (spec 05 Q-T12) and the scope of directory rows. It changes no earlier text. Where it adds a rule, the rule applies on top of the tenancy model above.

#### Context

A project is hosted by one tenant, and every party on it (developer, consultant, contractor, subcontractor, supplier) acts inside that tenant's context. Row-level security keyed on `tenant_id` therefore cannot separate parties from each other. Today the only barrier between a subcontractor and the main contractor's cost build-up is the policy service and the predicate in each query (threat T-02). One missed predicate or one new side channel leaks commercial or personal data across companies.

Facts about PostgreSQL that this design relies on, from the official documentation:

- Policies on one table combine with `OR` when permissive (the default) and with `AND` when restrictive ([row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), accessed 2026-12-07).
- A table owner bypasses row security unless the table is set to `FORCE ROW LEVEL SECURITY`. Superusers and roles with `BYPASSRLS` always bypass it (same page).
- Foreign-key and unique-constraint checks always bypass row security, and the page warns about "covert channel" leaks through them (same page).
- `set_config(name, value, true)` applies the value only to the current transaction ([system administration functions](https://www.postgresql.org/docs/current/functions-admin.html), accessed 2026-12-07).
- PgBouncer in transaction pooling does not support session-level `SET` and `RESET` ([PgBouncer features](https://www.pgbouncer.org/features.html), accessed 2026-12-07). Transaction-local settings end with the transaction, so they survive pooling.

#### Decision

**1. Session variables.** The existing `app.tenant_id` stays. Two more variables join it. All three are set only by the one function in `apps/api/src/platform/database/tenant-transaction.ts` (today `withTenant`, which grows into a scope function that takes the three values). Each is set with `set_config(name, value, true)` inside the transaction, so nothing leaks through a pooled connection, including under PgBouncer transaction pooling. No session-level `SET` is allowed anywhere.

| Variable | Meaning | Set by |
| --- | --- | --- |
| `app.tenant_id` | Host tenant of the project (unchanged) | The tenant-context resolver, after the membership check (threat T-14) |
| `app.project_id` | The project the request acts on | Same resolver, from the project row |
| `app.party_org_id` | The organisation the caller acts for on this project | Same resolver, from the caller's participant and membership rows. A user with several organisations names one, and the server checks it. A header or body value is never trusted |

A missing variable reads as `NULL` (the `nullif(..., '')` form in `current-tenant.ts`), so a comparison is never true and the query returns no rows. Each new variable gets a sibling helper expression next to `currentTenantId`.

**2. Four table classes.** Every application table declares exactly one class in a registry that the schema code and the fitness test both read.

| Class | Holds | Database predicate | Party column |
| --- | --- | --- | --- |
| T, tenant-scoped | Users, organisations, roles, settings | `tenant_id` equals `app.tenant_id` (as today) | none |
| W, workflow-shared | RFIs, submittals, snags, daily reports and other records many parties work on that carry no commercial or personal data | `tenant_id` and `project_id` equal their variables. Which party may see a row stays in the policy service and the query predicate (T-02), with a generated test per route (`ST-05`) | none |
| G, grant-shared | Shared records with commercial content: IPCs, variations, payment certificates, JV statements | Class W predicate plus a grant check (SQL below) | none. Access comes from `record_party_grant` |
| P, party-private | Data that belongs to one organisation: sensitivity class S1 data such as tender margin, internal rate build-up, bank details, wages, worker identity, a party's internal notes | `tenant_id`, `project_id` and `owner_org_id` all equal their variables | `owner_org_id uuid NOT NULL` |

Rule of thumb: personal or party-internal data is P, commercial data shared by named parties is G, everything else on a project is W. A table with no `project_id` (organisation-wide data such as a party's consolidated cost summary) uses the same P predicate without the project line. If a record needs both shared and private fields, split it: a shared header row (class G or W) and a private satellite row per party (class P).

**3. The predicate, written out.** Class P table, for example `ipc_cost_build_up`. The permissive policy is the current tenant policy. The party policy is **restrictive**, so it is `AND`-ed with every permissive policy and a later permissive policy cannot widen access. It repeats `tenant_id` so the existing fitness check ("every policy references `app.tenant_id`", `apps/api/test/support/rls-fitness.ts`) still passes.

```sql
ALTER TABLE ipc_cost_build_up ENABLE ROW LEVEL SECURITY;
ALTER TABLE ipc_cost_build_up FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON ipc_cost_build_up
  AS PERMISSIVE FOR ALL
  USING      (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY party_isolation ON ipc_cost_build_up
  AS RESTRICTIVE FOR ALL
  USING (
        tenant_id    = nullif(current_setting('app.tenant_id',    true), '')::uuid
    AND project_id   = nullif(current_setting('app.project_id',   true), '')::uuid
    AND owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  )
  WITH CHECK (
        tenant_id    = nullif(current_setting('app.tenant_id',    true), '')::uuid
    AND project_id   = nullif(current_setting('app.project_id',   true), '')::uuid
    AND owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  );

CREATE INDEX ipc_cost_build_up_scope_idx
  ON ipc_cost_build_up (tenant_id, owner_org_id, project_id);
```

Every comparison is plain equality joined by `AND`. There is no `OR`, no `IS NULL` escape and no role check inside any policy. `WITH CHECK` means a party cannot insert or move a row into another party's ownership.

**4. Records shared across parties.** One grant table lists which organisations may see which record. It is itself a class P table keyed on the grantee.

```sql
CREATE TABLE record_party_grant (
  tenant_id   uuid NOT NULL,
  project_id  uuid NOT NULL,
  record_type text NOT NULL,
  record_id   uuid NOT NULL,
  org_id      uuid NOT NULL,   -- the grantee (this table's party column)
  grant_role  text NOT NULL CHECK (grant_role IN ('originator', 'addressee', 'reviewer', 'copy')),
  PRIMARY KEY (tenant_id, project_id, record_type, record_id, org_id)
);
-- RLS: FORCE; policy tenant_id, project_id and org_id each equal their app.* variable,
-- written like party_isolation above with org_id as the party column.

-- Class G table, for example an IPC both contractor and consultant see:
CREATE POLICY party_isolation ON ipc
  AS RESTRICTIVE FOR ALL
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM record_party_grant g
           WHERE g.tenant_id   = ipc.tenant_id
             AND g.project_id  = ipc.project_id
             AND g.record_type = 'ipc'
             AND g.record_id   = ipc.id
             AND g.org_id      = nullif(current_setting('app.party_org_id', true), '')::uuid)
  )
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
  );
```

- A submittal that contractor and consultant both see has two grant rows (originator, reviewer). The contractor's internal notes on it are a class P satellite row owned by the contractor. The consultant cannot read them, even by id.
- The grant check is a semi-join on an indexed key: `(tenant_id, org_id, record_type, record_id)`.
- `WITH CHECK` cannot test the grant, because the grant row is written in the same transaction and does not exist when the record is first inserted. A deferred constraint trigger on every class G table fails the commit if the record has no `originator` grant.
- Granting and revoking are audited events (ADR-0005 audit rule). Removing an organisation from a project deletes its grants in the same transaction.

**5. Platform staff and operators.** Nobody gets a bypass. `pm_app`, the support role and any reporting role are `NOBYPASSRLS` and subject to these policies. The schema owner `pm_migrator` is subject to them too, because every table is `FORCE`d. Support "view as" sets the three variables to the target tenant, project and organisation after the tenant has consented, writes an audit event naming both identities, and is read-only (threat T-27). Data backfills run as a named job role that sets the variables for one tenant and organisation at a time. Cross-tenant platform data (plans, rule packs) lives in tables outside these classes, on the reviewed allow-list in the fitness test.

**6. Limits we accept.** The variables are ordinary settings, so an attacker who achieves SQL injection can set them (threat T-06). This layer limits mistakes and missed predicates. It does not replace injection prevention. Referential-integrity checks bypass row security, so every child table uses composite foreign keys that include `tenant_id` and `project_id`, and every unique index on a class P table includes `tenant_id` and `owner_org_id`. That stops a unique-violation message from revealing another party's value.

**7. Migration obligations.**

- A migration that creates a table declares its class, enables and forces row security, adds the policies for that class, adds the index `(tenant_id, owner_org_id, project_id)` (class P) or `(tenant_id, project_id)` (classes W and G), and grants the minimum rights to `pm_app`.
- Adding a party column to an existing table follows expand and contract: add `owner_org_id` as nullable, backfill, add `NOT NULL`, then add the restrictive policy. The restore note says to drop the policy and the column in reverse.
- The first spec 05 to 07 tables are not built until the performance gate below has passed.

**8. Test obligations.**

- Extend the fitness test: every table is in the registry with one class; class P and G tables have the restrictive policy; class P policies reference `app.party_org_id`; no policy contains `OR`; every composite foreign key includes the tenant column.
- Extend the generated cross-tenant matrix (`ST-02`) to a **cross-party** matrix: two organisations on one project, each owning rows. Try select, insert, update, delete and `set_config` abuse as the other organisation and expect zero rows or a denial.
- A pooling test runs the interleaved two-party suite through PgBouncer in transaction pooling mode with a pool of one server connection, and proves no party sees another's rows.
- A route test proves that an organisation outside a record's grants gets `404` (D-04) and that the response and its timing do not differ from "no such record".
- **Performance gate (not yet measured).** On the seeded dataset in spec 01 (2 million rows per project), the read and write budgets in spec 01 must still hold with the party policy on, with `EXPLAIN (ANALYZE)` evidence in the PR. If a class G list query misses its budget, the table moves to class W with its reason recorded in the registry, and the policy service remains the control.

#### Consequences

- **Positive:** a missing predicate in application code no longer leaks commercial or personal data between parties. The rule is mechanical, so AI workers can follow it and the fitness test can enforce it.
- **Negative:** every project-scoped request sets three variables. Class G lists pay a semi-join. Every party table has a longer index. Class W tables keep the policy service as the only barrier between parties, which we accept for low-sensitivity workflow data.
- **Follow-ups:** the code worker for Phase 3 extends `withTenant`, `current-tenant.ts` and `rls-fitness.ts`, and adds the registry. The spec-edit pass tags each entity in specs 05 to 07 with its class.
- **Revisit when:** the performance gate fails, a query planner change defeats the grant semi-join, or a customer needs a stronger wall between parties than one database can give (a dedicated deployment, Phase 11).

### Amendment 1b: joint-venture tenancy (spec 05 Q-T12), for the leader's ruling

#### Context

Spec 05 says a joint venture (JV) is hosted by the lead partner's tenant and the other partners join as participants with scoped views (section 2 and Q-T12). Real JVs differ. Some are incorporated and hold their own trade licence and tax registration. In others each partner keeps its own books and shares only a project account. Each partner is usually a customer of ours with its own tenant. The model must say where JV data lives, who holds its keys and what happens when the lead partner leaves.

#### Options

| Option | Model | Pros | Cons |
| --- | --- | --- | --- |
| A. Lead-partner host (the spec 05 default) | The lead partner's tenant hosts the project. The JV is an organisation. Partners join as participants. JV records are class P or G with the JV organisation as owner, shared to partners by grants | Needs no model change. One tenant, one set of keys, simple billing. Works today | Partners' data sits in the lead's tenant, under the lead's tenant key and administrators. If the lead leaves the platform or the JV dissolves, the data goes with the lead. A partner may not accept the lead as custodian |
| B. Venture tenant | The JV is its own tenant (an organisation of type `jv`) that hosts the project. Each partner organisation is a participant. Partner staff keep their own logins and memberships | A neutral host with its own keys and its own audit trail. Survives a partner's exit. Matches an incorporated JV with its own licence and tax registration | The JV needs a subscription and an administrator. Partners need a statement view and an export for their own books. One more tenant to provision |
| C. Linked partner tenants | Each partner keeps its own tenant and the project is copied or synced between them | Each partner fully owns its data | Breaks "a project is hosted by one tenant" (this ADR). Needs cross-tenant reads or sync, which breaks tenant isolation. Conflict handling. Highest cost |

#### Recommendation

Use **A by default and allow B as a provisioning choice. Reject C.** A and B differ only in which tenant hosts the project, so one data model serves both and the choice is made at set-up, not in code. Choose B when the JV is incorporated, holds its own licence or tax registration, or any partner will not accept the lead as custodian. The leader rules in review.

#### How it maps to the model

| Concept | Mapping |
| --- | --- |
| JV | An organisation with `jv_venture` and effective-dated `JvShare` rows (spec 05 R-34: shares sum to 100%). Optional own licence and tax registration |
| Host tenant | Option A: the lead partner's tenant. Option B: the venture's own tenant |
| Partners | Each partner organisation is a participant on the project with party type contractor and a `jv_partner` role. Under Amendment 1c each partner has an organisation row in the host tenant. It also has its own row in its own tenant, linked only by the optional registry key |
| Users | One login (one identity). One user row in each host tenant the person works in (Amendment 1c), with membership in the partner's organisation row in that tenant. Project roles on the JV project through `project_member`. Partners' staff never need a second login |
| JV-owned records | Class P or G with `owner_org_id` equal to the JV organisation. Partners see them through `record_party_grant` rows, one per partner |
| A partner's internal data | Class P, owned by that partner organisation. Not visible to the JV, the lead or other partners (spec 05 sensitivity S1: "JV partner internal costs") |
| Partner statement | A class G or W projection that each partner reads through its grant. Exported for the partner's own books |
| Lead partner exit | A: an administrative migration copies the project to a new host tenant (spec 01 section 4.5). B: nothing moves, the partner's participation is removed and its grants deleted |

Follow-ups for the spec-edit pass: spec 05 Q-T12 records the ruling, and spec 01 section 4.5 names the venture tenant option.

### Amendment 1c: directory rows are tenant-scoped and linked to a global identity (provisional leader ruling, 2026-12-07)

#### Context

Spec 01 sections 4.2 and 4.5 say that organisation and user data are global and not tenant-owned. The tenancy slice built them differently: every directory table has `tenant_id` and forced row-level security, and a user row carries the identity provider's subject as `identity_id`, unique per tenant. ADR-0005 above says "users are global identities (one login)". That stays true for the login. This amendment makes clear that only the login is global, and rules on the rows.

#### Decision (provisional, the leader may revise)

1. **The login is global.** There is one identity-provider account (one `identity_id`) per person across all host tenants.
2. **Directory rows are tenant-scoped.** `user`, `organisation` and `membership` rows are class T (Amendment 1): each has `tenant_id` and forced row-level security. A person who works for several host tenants has one identity and **one user row per tenant**. `(tenant_id, identity_id)` is unique.
3. **An external organisation invited into a host tenant's project gets an organisation row in that tenant.** The participant row points at that row.
4. **No global table is readable by `pm_app`.** Cross-tenant views, for example one person's My Work across host tenants, are built later at the identity layer. A request fans out to each tenant under that tenant's own scope and the results merge outside the database. A database read across tenants is never allowed.
5. **An optional registry key** (normalised trade licence number plus emirate) may be stored on an organisation row. It is a lookup key only. No data is shared through it. Any cross-tenant matching on it is **deferred**. It must run outside `pm_app` in a platform process with its own threat model, and it must never tell a tenant that another tenant knows the same company. That answer would be the same existence oracle that Amendment 1 of ADR-0007 closes for files.

#### Trade-offs against a true global directory

| Concern | Tenant-scoped rows (ruling) | Global directory |
| --- | --- | --- |
| Isolation | Every table, including the directory, is covered by the same row-level security. There is no global table to leak, and no organisation or user enumeration across tenants | A global table needs special policies based on links, and an enumeration oracle becomes a design risk (threat T-12). The fitness-test allow-list of global tables grows |
| Simplicity | One rule for every table. Joins and foreign keys never cross tenants | Two kinds of table, and cross-tenant joins in the data layer |
| Deletion and tenant exit | Erasure, export and crypto-shredding with the tenant's data key (D-07) cover the whole directory | A person's global profile has no single owner, so erasure needs a rule for who may delete it |
| Duplicate profiles | The same person and the same company exist once per tenant. Name, locale, mobile and MFA state can drift between rows. The identity provider stays the source of name, locale and mobile and updates each row at sign-in. The tenant row owns job title and status | One profile, one source of truth |
| Cross-tenant user experience | No My Work or notification digest across tenants at the database level. It must be built at the identity layer. An invited company fills its profile and uploads its licence once per host tenant | Natural cross-tenant views and a single company profile |
| Compliance data | Each host tenant verifies a company's licence and tax registration itself, which matches how each tenant takes its own legal risk | One verification is reused, but one tenant's check would be trusted by others |

Isolation and simplicity are worth more here than avoiding duplicates. The cost is mostly user experience, and the identity layer can remove it later without touching the database model.

#### What spec 01 sections 4.2 and 4.5 must change to

The leader dispatches the spec edit. Wording to apply:

- **Section 4.2, `organisation`:** add `tenant_id`. Notes become: "One row per host tenant in which the company takes part. Not shared across tenants. Optional `registry_key` (trade licence number plus emirate, normalised) for later platform matching, never exposed to tenants. Trade licence expiry feeds spec 05 and 06 checks."
- **Section 4.2, `user`:** key fields become `tenant_id`, `identity_id` (identity-provider subject, unique per tenant), display name, locale, mobile, MFA status. Notes become: "One login across tenants, one row per tenant. The identity provider is the source of name, locale, mobile and MFA state."
- **Section 4.2, `membership`:** add `tenant_id`. It links a tenant's user row to that tenant's organisation row.
- **Section 4.5, second bullet:** replace with: "Identity is global: one login, one `identity_id`. Organisation, user and membership rows are tenant-owned like every other row. An organisation invited into a project gets a row in the host tenant. A user can see only the organisations of their own tenant that they are connected to through `participant` and `membership` links. No query reads directory data across tenants."
- **Section 3 (the line "Identity is global: one login, many memberships"):** change to "one login, one user row per tenant, memberships inside each tenant".
- Check the other specs and the glossary for "global" applied to organisations or users.

#### Interaction with D-05 party scope (Amendment 1)

- `owner_org_id`, `record_party_grant.org_id` and `app.party_org_id` all hold the id of an **organisation row in the host tenant**. The same company in two tenants has two ids, so party scope can never span tenants.
- Foreign keys from party and grant tables to the organisation table are composite, `(tenant_id, owner_org_id)` to `(tenant_id, id)`. A row therefore cannot name an organisation of another tenant, which closes a covert channel that foreign-key checks would otherwise leave open.
- A unique index on `organisation (tenant_id, registry_key)` keeps one row per company per tenant. Merging two rows for one company inside a tenant is an administrative operation that rewrites `owner_org_id` and grants in one transaction.
- Moving a project to another host tenant (spec 01 section 4.5) now also copies the organisation and user rows it needs, because they belong to the old tenant.

#### Interaction with the JV recommendation (Amendment 1b)

- **Option A:** partner companies are organisation rows in the lead partner's tenant. Partner staff get user rows in that tenant, tied to their own identity. They keep their own tenants and rows elsewhere.
- **Option B:** the same rows are created in the venture tenant. This is more provisioning work per JV, and is part of why A stays the default.
- A JV partner statement is built from the host tenant's rows only. Reconciling it with a partner's own books in its own tenant is an export, never a join.
- The optional registry key lets a platform process later recognise that two rows in two tenants are the same partner, but no tenant sees that.

#### Consequences

- **Positive:** the isolation rule stays "every table is tenant-scoped", the fitness allow-list of global tables stays short, and D-05 gets a clean foreign-key story.
- **Negative:** duplicate company and user rows across tenants, sign-in sync for profile fields, repeated onboarding for an invited company, and no database-level cross-tenant views.
- **Follow-ups:** the spec edit above, the identity-layer design for My Work across tenants (its own ADR), and a threat model for registry-key matching before any code reads it.
- **Revisit when:** duplicate onboarding becomes a measured adoption problem, or a customer needs a shared company profile.
