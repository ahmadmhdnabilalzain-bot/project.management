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
- A **project is hosted by one tenant**. The host is the consultant or the owner of the project (owner answer L-043, which replaces the earlier "usually the main contractor or the developer"). Other organisations join the project as **participants** with a party type (developer, consultant, contractor, subcontractor, supplier).
- **Users are global identities** (one login) with memberships in organisations and project memberships with roles. One person can work across several companies' projects without separate accounts. *(Superseded in part, see Amendment 1: the login is global, but user and organisation rows are scoped to a tenant.)*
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

### Amendment 1: directory rows are tenant-scoped and linked to a global identity (2026-12-07)

This amendment records the leader's ruling on the scope of directory data. It supersedes in part the sentence "Users are global identities" in the Decision above: the login is global, and the rows are not.

#### Context

Spec 01 sections 4.2 and 4.5 say that organisation and user data are global and not tenant-owned. The tenancy slice built them differently: every directory table has `tenant_id` and forced row-level security, and a user row carries the identity provider's subject as `identity_id`. The decision above says "users are global identities (one login)". That stays true for the login. This amendment rules on the rows, and on how a login finds its tenants without a read across tenants.

#### Decision

1. **The login is global.** There is one identity-provider account (one `identity_id`) per person across all host tenants.
2. **Directory rows are tenant-scoped.** `user`, `organisation` and `membership` rows are class TEN (Amendment 2): each has `tenant_id` and forced row-level security. A person who works for several host tenants has one identity and **one user row per tenant**. `users.identity_id` is **nullable until the person's first sign-in** (an invited user has no identity yet), and `(tenant_id, identity_id)` is unique when present.
3. **An organisation's identity is `(emirate, trade_licence_no)`**, unique per tenant when present. It is a lookup key only and shares no data. **It is never compared across tenants.** It replaces the `registry_key` idea. An external organisation invited into a host tenant's project gets an organisation row in that tenant, and the participant row points at it.
4. **`pm_app` never reads across tenants.** There are exactly **four global tables**: the **tenant registry**, `identity`, `identity_tenant` and the **project-to-host-tenant index** (ADR-0011 D7). None is ever read with a direct `SELECT` by `pm_app`. All four are owned by `pm_migrator` and reached only through narrow `SECURITY DEFINER` functions. `identity` holds only `(identity_id, issuer, subject, created_at)` and no personal data. `identity_tenant` and the project index are narrow indexes with the same access pattern: written by a `SECURITY DEFINER` function that uses the transaction's tenant, and read through a `SECURITY DEFINER` function that returns ids only. Each global table has row-level security enabled with no policy and no grants, and is not `FORCE`d (see Identity discovery). The tenant-registry functions are **deferred to the tenancy slice**: they must follow the same rules (`search_path = pg_catalog, pg_temp`, `EXECUTE` revoked from `PUBLIC`, no tenant argument on any write function, ids only on reads) and pass the same tests before any code path uses the registry. All four tables and all the functions go on the reviewed allow-list of the RLS fitness test, with their reasons (threat T-13 allows no unlisted `SECURITY DEFINER` function).
5. **Identity discovery** uses the mechanism in the next section. The login path (ADR-0011) finds the tenants of an identity without a cross-tenant read.
6. **Cross-tenant views** (one person's My Work across host tenants) are built later at the identity layer. A request fans out to each tenant under that tenant's own scope and the results merge outside the database. A database read across tenants is never allowed.

#### Identity discovery

The global tables follow one DDL rule. Each is **owned by `pm_migrator`, has row-level security enabled with no policy, and has no grants to `pm_app`**. They are **not** `FORCE`d, because the `SECURITY DEFINER` functions run as the owner and rely on the owner's bypass. With no policy, no other role can read a row even if a grant is added by mistake.

- **The `identity` table** maps a verified token to one global `identity_id`. It holds no personal data: only the issuer, the subject and a creation time.
- **Two functions** look up and create an identity. They take no tenant, because no tenant exists yet at sign-in. Callers pass only the issuer and subject taken from a verified token (ADR-0011). `EXECUTE` goes to `pm_app`, the runtime role that ADR-0011 uses, and never to `PUBLIC`. `ensure_identity` is the one writer with no tenant context: it runs at first sign-in and writes a row that holds no tenant data. The **issuer must equal the configured issuer** (ADR-0011), checked by the caller before the call, and the calls are **rate-limited**, so the table cannot be filled with arbitrary subjects.

```sql
CREATE TABLE identity (
  identity_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issuer      text NOT NULL,
  subject     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issuer, subject)
);
ALTER TABLE identity ENABLE ROW LEVEL SECURITY;  -- no policy, no grants, not FORCEd

CREATE FUNCTION identity_for_subject(p_issuer text, p_subject text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT identity_id FROM public.identity WHERE issuer = p_issuer AND subject = p_subject
$$;

CREATE FUNCTION ensure_identity(p_issuer text, p_subject text)
  RETURNS uuid
  LANGUAGE sql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  INSERT INTO public.identity (issuer, subject) VALUES (p_issuer, p_subject)
  ON CONFLICT (issuer, subject) DO UPDATE SET issuer = EXCLUDED.issuer
  RETURNING identity_id
$$;

REVOKE ALL ON FUNCTION identity_for_subject(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ensure_identity(text, text)      FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity_for_subject(text, text) TO pm_app;
GRANT EXECUTE ON FUNCTION ensure_identity(text, text)      TO pm_app;
```

- `identity_for_subject` returns the `identity_id` only, or `NULL` for an unknown subject. On first sign-in the auth-session module calls `ensure_identity`. ADR-0011 defines the session that follows: it holds `identityId`, `activeTenantId` and the `userId` of that identity in the active tenant.
- **The index** is `identity_tenant(identity_id, tenant_id)`, with the DDL rule above. It is maintained only by the tenancy module, through two `SECURITY DEFINER` functions. An entry is written **at link time**, not when the user row is created, because an invited user has a null `identity_id`. It is removed when the link is removed or the user is deleted, in the same transaction as the `identity_id` change.
- **The writers take no tenant argument.** They read the tenant from `app.tenant_id` and raise if it is not set, so a caller cannot write an entry for any tenant but the one its transaction is scoped to. `register_identity_tenant` also checks that a live user of that tenant holds the identity before it inserts, so a tenant can only index logins it really has. `unregister_identity_tenant` deletes only the transaction tenant's row, and only when no other live user of that tenant still holds the identity. The names match the migration `apps/api/drizzle/0001_tenancy_core.sql`.

```sql
CREATE FUNCTION register_identity_tenant(p_identity_id uuid)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'register_identity_tenant needs a tenant-scoped transaction' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users
     WHERE tenant_id = v_tenant AND identity_id = p_identity_id AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'no live user of this tenant holds that identity' USING ERRCODE = '23503';
  END IF;
  INSERT INTO public.identity_tenant (identity_id, tenant_id)
  VALUES (p_identity_id, v_tenant)
  ON CONFLICT DO NOTHING;
END
$$;

CREATE FUNCTION unregister_identity_tenant(p_identity_id uuid)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'unregister_identity_tenant needs a tenant-scoped transaction' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.identity_tenant it
   WHERE it.identity_id = p_identity_id
     AND it.tenant_id = v_tenant
     AND NOT EXISTS (
       SELECT 1 FROM public.users u
        WHERE u.tenant_id = v_tenant AND u.identity_id = p_identity_id AND u.deleted_at IS NULL
     );
END
$$;

REVOKE ALL ON FUNCTION register_identity_tenant(uuid)   FROM PUBLIC;
REVOKE ALL ON FUNCTION unregister_identity_tenant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_identity_tenant(uuid)   TO pm_app;
GRANT EXECUTE ON FUNCTION unregister_identity_tenant(uuid) TO pm_app;
```

- **Linking.** An identity is linked to a tenant user only by its holder. **`createUser` takes no identity id** (a strict schema rejects one with `400`), and `users.identity_id` stays null until the holder accepts. The verified token's `sub` is bound when the holder accepts a single-use invitation. The invitation is **bound to one tenant and one user**: accepting it can link only that user row, in that tenant. The invitation token is stored as a SHA-256 hash, expires, and is consumed on use. Admins never supply identity ids, and there is no email auto-linking. The link is one transaction: the tenancy module sets `users.identity_id`, then calls `register_identity_tenant`. This closes a tenant poisoning another person's sign-in tenant list: no admin can add a tenant to someone else's list or attach someone else's login to a user row.
- **The read path** is one function that returns tenant ids and nothing else. Its identity argument comes **only from the verified session**. Identity ids never appear in an API response, a URL or a log line.

```sql
CREATE FUNCTION tenants_for_identity(p_identity_id uuid)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT tenant_id FROM public.identity_tenant WHERE identity_id = p_identity_id ORDER BY tenant_id
$$;
REVOKE ALL ON FUNCTION tenants_for_identity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenants_for_identity(uuid) TO pm_app;
```

- Every `SECURITY DEFINER` function pins `search_path` with `pg_temp` last, as the PostgreSQL documentation requires ([CREATE FUNCTION, "Writing SECURITY DEFINER Functions Safely"](https://www.postgresql.org/docs/current/sql-createfunction.html), accessed 2026-12-07). `EXECUTE` is revoked from `PUBLIC` and granted to the named role only.
- **Everything else** (tenant name, the user row, memberships) is read per tenant, under row-level security, after the caller picks a tenant from that list.
- **Project to host tenant.** ADR-0011 (D7) needs the host tenant of a project before a tenant context exists. The project-to-host-tenant index follows the DDL rule above and these function rules:
  - the write function takes **no tenant argument**, reads `nullif(current_setting('app.tenant_id', true), '')::uuid`, and **raises if that is null**;
  - it checks that the project row exists in the transaction tenant, and maps every failure (a missing project, a project of another tenant, an existing entry) to **one generic error**, so the function is not an existence oracle;
  - it runs in the same transaction as the project row;
  - the read function **binds the caller**: it takes the identity id and the project id, and returns the tenant only if that identity is indexed for that tenant in `identity_tenant`. An unknown project and a foreign project both return `NULL`, and the two cases look the same. Project ids are random UUIDs, and calls are rate-limited because they run before a tenant is set;
  - the read function returns ids only, with `search_path = pg_catalog, pg_temp`, and `EXECUTE` is revoked from `PUBLIC` and granted to `pm_app`.

```sql
CREATE TABLE project_host_tenant (
  project_id uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL,
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE project_host_tenant ENABLE ROW LEVEL SECURITY;  -- no policy, no grants, not FORCEd

CREATE FUNCTION register_project_host(p_project_id uuid)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant_id uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
BEGIN
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'register_project_host needs a tenant-scoped transaction' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.projects WHERE id = p_project_id AND tenant_id = v_tenant_id
  ) THEN
    RAISE EXCEPTION 'project cannot be registered' USING ERRCODE = '23503';
  END IF;
  BEGIN
    INSERT INTO public.project_host_tenant (project_id, tenant_id)
    VALUES (p_project_id, v_tenant_id);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'project cannot be registered' USING ERRCODE = '23503';
  END;
END
$$;

CREATE FUNCTION host_tenant_for_project(p_identity_id uuid, p_project_id uuid)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT h.tenant_id
    FROM public.project_host_tenant h
   WHERE h.project_id = p_project_id
     AND EXISTS (
       SELECT 1 FROM public.identity_tenant it
        WHERE it.identity_id = p_identity_id AND it.tenant_id = h.tenant_id
     )
$$;

REVOKE ALL ON FUNCTION register_project_host(uuid)            FROM PUBLIC;
REVOKE ALL ON FUNCTION host_tenant_for_project(uuid, uuid)    FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_project_host(uuid)         TO pm_app;
GRANT EXECUTE ON FUNCTION host_tenant_for_project(uuid, uuid) TO pm_app;
```

#### Test obligations for the global tables and functions

Every `SECURITY DEFINER` function is on the fitness-test registry. The registry names: `ensure_identity`, `identity_for_subject`, `register_identity_tenant`, `unregister_identity_tenant`, `tenants_for_identity`, `register_project_host`, `host_tenant_for_project`, `grant_record_access`, `revoke_record_access`, and the tenant-registry functions (deferred to the tenancy slice, decision 4 above).

- **Mutation tests.** Each of these mutants must make at least one test fail:
  - the function without its `SET search_path`;
  - `EXECUTE` granted to `PUBLIC`;
  - a version that accepts a tenant argument;
  - the null-tenant `RAISE` removed;
  - a version that returns more than ids.
- **Negative tests.**
  - `tenants_for_identity` returns only the tenants of the identity passed in, never another person's;
  - `host_tenant_for_project` returns `NULL` for an unknown project, and `NULL` for a project whose host tenant the identity is not indexed for, and the two cases look the same;
  - `register_identity_tenant` and `register_project_host` raise when `app.tenant_id` is not set;
  - `register_identity_tenant` raises when no live user of the transaction tenant holds the identity;
  - `register_project_host` gives the same error for a missing project, a project of another tenant and an existing entry;
  - `unregister_identity_tenant` removes only the transaction tenant's row;
  - `pm_app` cannot `SELECT` from any of the four global tables;
  - `identity_for_subject` returns `NULL` for an unknown subject.

#### Trade-offs against a true global directory

| Concern | Tenant-scoped rows (ruling) | Global directory |
| --- | --- | --- |
| Isolation | Every directory table is covered by the same row-level security. The only global data is the tenant registry, `identity` and two narrow indexes, all with no direct access. No organisation or user enumeration across tenants | A global table needs special link-based policies, and enumeration becomes a design risk (threat T-12). The allow-list of global tables grows |
| Simplicity | One rule for every table. Joins and foreign keys never cross tenants | Two kinds of table, and cross-tenant joins in the data layer |
| Deletion and tenant exit | Erasure, export and crypto-shredding with the tenant's data key (D-07) cover the whole directory | A person's global profile has no single owner, so erasure needs a rule for who may delete it |
| Duplicate profiles | The same person and the same company exist once per tenant. Name, locale, mobile and MFA state can drift between rows. The identity provider stays the source of name, locale and mobile and updates each row at sign-in. The tenant row owns job title and status | One profile, one source of truth |
| Cross-tenant user experience | No My Work or notification digest across tenants at the database level. It must be built at the identity layer. An invited company fills its profile and licence once per host tenant | Natural cross-tenant views and a single company profile |
| Compliance data | Each host tenant verifies a company's licence and tax registration itself, which matches how each tenant takes its own legal risk | One verification is reused, but one tenant's check would be trusted by others |

Isolation and simplicity are worth more here than avoiding duplicates. The cost is mostly user experience, and the identity layer can remove it later without changing the database model.

#### What spec 01 sections 4.2 and 4.5 must change to

The leader dispatches the spec edit. Wording to apply:

- **Section 4.2, `organisation`:** add `tenant_id`. Key fields include `emirate` and `trade_licence_no`. Notes become: "One row per host tenant in which the company takes part. Not shared across tenants. `(emirate, trade_licence_no)` is unique per tenant when present and is a lookup key only. Trade licence expiry feeds spec 05 and 06 checks."
- **Section 4.2, `user`:** key fields become `tenant_id`, `identity_id` (identity-provider subject, nullable until first sign-in, unique per tenant when present), display name, locale, mobile, MFA status. Notes become: "One login across tenants, one row per tenant. The identity provider is the source of name, locale, mobile and MFA state."
- **Section 4.2, `membership`:** add `tenant_id`. It links a tenant's user row to that tenant's organisation row.
- **Section 4.5, second bullet:** replace with: "Identity is global: one login, one `identity_id`. Organisation, user and membership rows are tenant-owned like every other row. An organisation invited into a project gets a row in the host tenant. A user sees only the organisations of their own tenant that they are connected to through `participant` and `membership` links. A login finds its tenants through a narrow function that returns tenant ids only. No query reads directory data across tenants."
- **Section 3, the line "Identity is global: one login, many memberships":** change to "one login, one user row per tenant, memberships inside each tenant".
- Check the other specs and the glossary for "global" applied to organisations or users.

#### Interaction with Amendments 2 and 3

- `owner_org_id`, grant `org_id` and `app.party_org_id` all hold the id of an **organisation row in the host tenant**. The same company in two tenants has two ids, so party scope never spans tenants.
- Foreign keys from party and grant tables to the organisation table are composite, `(tenant_id, owner_org_id)` to `(tenant_id, id)`. A row therefore cannot name an organisation of another tenant, which closes a covert channel that foreign-key checks would otherwise leave open.
- The unique `(emirate, trade_licence_no)` keeps one row per company per tenant. Merging two rows for one company inside a tenant is an administrative operation that rewrites `owner_org_id` and grants in one transaction.
- Moving a project to another host tenant (spec 01 section 4.5) also copies the organisation and user rows it needs, because they belong to the old tenant, and updates the global indexes.
- Joint-venture partner companies are organisation rows in the host tenant (Amendment 3).
- **No cross-tenant comparison of `(emirate, trade_licence_no)` is built or permitted.** Any future matching needs its own ADR and threat model first, and it must never reveal to a tenant that another tenant knows a company. That answer would be the same existence oracle that Amendment 1 of ADR-0007 closes for files.

#### Consequences

- **Positive:** the isolation rule stays "every table is tenant-scoped" with four narrow, reviewed exceptions. Login can find its tenants without a cross-tenant read. D-05 gets a clean foreign-key story.
- **Negative:** duplicate company and user rows across tenants, sign-in sync for profile fields, repeated onboarding for an invited company, no database-level cross-tenant views, and two global indexes to keep consistent in the same transaction as their source rows.
- **Follow-ups:** the spec edit above, the identity-layer design for My Work across tenants (its own ADR), and a fitness-test entry for the four global tables and the `SECURITY DEFINER` functions, and the test obligations above. ADR-0011 applies the same ruling.
- **Revisit when:** duplicate onboarding becomes a measured adoption problem, or a customer needs a shared company profile.

#### Code follow-ups

The migration `apps/api/drizzle/0001_tenancy_core.sql` already creates `identity_tenant`, `register_identity_tenant`, `unregister_identity_tenant` and `tenants_for_identity`, with the names and rules above. The requirements in this amendment that the code does not yet meet are:

1. `identity_tenant` is created **without row-level security**. Enable it with no policy, as the DDL rule says. The lack of grants already blocks `pm_app`.
2. The `identity` table, `identity_for_subject` and `ensure_identity` do not exist yet.
3. The project-to-host-tenant index, `register_project_host` and `host_tenant_for_project(p_identity_id, p_project_id)` do not exist yet, and the lookup needs rate limiting. Its composite foreign key `(tenant_id, project_id)` needs `UNIQUE (tenant_id, id)` on `projects`, which migration 0003 on PR #78 already adds.
4. The mutation and negative tests above, for every function in the registry, and the fitness-test allow-list entries for the four global tables and the functions.
5. The grant functions with the null-variable raises and the participant check (Amendment 2), and the tenant-registry functions.
6. `tenants_for_identity` callers must take the identity id only from the verified session, with a log redaction test for identity ids.

### Amendment 2: party-scope isolation in the database and policy-scope rulings (2026-12-07)

This amendment settles threat-model decision D-05 (`docs/security/threat-model.md` section 6) and records the policy-scope rulings that go with it. It changes no earlier text. The leader has authorised the table classes and the restrictive-policy design below under D-05.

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

**2. Four table classes.** The names TEN, WSH, GRT and PRV are chosen so they do not collide with the (T) and (G) scope marks in the permission catalogue (spec 01 section 3.3). Every application table declares exactly one class in a registry that the schema code and the fitness test both read.

| Class | Holds | Database predicate | Party column |
| --- | --- | --- | --- |
| TEN, tenant-wide | Users, organisations, memberships, roles, settings | `tenant_id` equals `app.tenant_id` (as today) | none |
| WSH, workspace-shared within a project | RFIs, submittals, snags, daily reports and other records many parties work on that carry no commercial or personal data, and the grant table | `tenant_id` and `project_id` equal their variables. Which party may see a row stays in the policy service and the query predicate (threat T-02), with a generated test per route (`ST-05`) | none |
| GRT, grant-shared | Records shared by explicit grant that carry **no amounts, no contract ids and no price-bearing text**, at most a `has_cost` flag: for example a submittal or an NCR without cost | WSH predicate plus a grant check (SQL below) | none. Access comes from `record_party_grant` |
| PRV, party-private | Data that belongs to one organisation: sensitivity class S1 data such as tender margin, internal rate build-up, bank details, wages, worker identity, a party's internal notes | `tenant_id`, `project_id` and `owner_org_id` all equal their variables | `owner_org_id uuid NOT NULL` |

Rule of thumb: personal or party-internal data is PRV, records shared by named parties that carry no amounts are GRT, everything else on a project that carries no amounts is WSH. **WSH and GRT never carry amounts, contract ids or price-bearing text.** Commercial and contract money is class CON (Amendment 4, added by the party-catalogue change in PR #62). A table with no `project_id` (organisation-wide data such as a party's consolidated cost summary) uses the PRV predicate without the project line. If a record needs both shared and private fields, split it: a shared header row (GRT or WSH) and a private satellite row per party (PRV).

**3. The predicate, written out.** PRV table, for example `ipc_cost_build_up`. The permissive policy is the current tenant policy, one equality with no `OR` and no role check. The party policy is **restrictive**, so it is `AND`-ed with every permissive policy and a later permissive policy cannot widen access. It repeats `tenant_id` so the existing fitness check ("every policy references `app.tenant_id`", `apps/api/test/support/rls-fitness.ts`) still passes.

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

The party policy is a conjunction of equalities. It has no `OR`, no `IS NULL` escape and no role check, and no policy may add one. `WITH CHECK` means a party cannot insert or move a row into another party's ownership.

**4. Records shared across parties, and the grant table.** One grant table lists which organisations may see which record. Grants are access metadata, not content, so the table is class WSH: **any party participating in the same project can read all of its rows**. Writes and revocations never come from `pm_app` directly.

```sql
CREATE TABLE record_party_grant (
  tenant_id   uuid NOT NULL,
  project_id  uuid NOT NULL,
  record_type text NOT NULL,
  record_id   uuid NOT NULL,
  org_id      uuid NOT NULL,   -- the grantee
  grant_role  text NOT NULL CHECK (grant_role IN ('originator', 'addressee', 'reviewer', 'copy')),
  PRIMARY KEY (tenant_id, project_id, record_type, record_id, org_id)
);
CREATE INDEX record_party_grant_org_idx
  ON record_party_grant (tenant_id, org_id, record_type, record_id);
-- RLS: FORCE; one permissive WSH policy: tenant_id and project_id equal their variables.
-- pm_app holds SELECT only. INSERT, UPDATE and DELETE are not granted.

-- GRT table, for example a submittal that contractor and consultant both see (no amounts):
CREATE POLICY party_isolation ON submittal
  AS RESTRICTIVE FOR ALL
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM record_party_grant g
           WHERE g.tenant_id   = submittal.tenant_id
             AND g.project_id  = submittal.project_id
             AND g.record_type = 'submittal'
             AND g.record_id   = submittal.id
             AND g.org_id      = nullif(current_setting('app.party_org_id', true), '')::uuid)
  )
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
  );
```

- **Write path.** Grants are created and revoked only by `SECURITY DEFINER` functions with a pinned `search_path` (`pg_catalog, pg_temp`), `EXECUTE` revoked from `PUBLIC` and granted to `pm_app`, and every object it names schema-qualified. The functions are `grant_record_access` and `revoke_record_access`. Each reads the caller's context from the `app.*` variables, **raises if `app.tenant_id`, `app.project_id` or `app.party_org_id` is null**, and checks that the **calling organisation owns the record or holds its `originator` grant** and that the **grantee is a participant in the project**. It maps `record_type` to a table through a fixed allow-list, never from input. It writes an audit event in the same transaction. Removing an organisation from a project revokes its grants in the same transaction.
- A submittal that contractor and consultant both see has two grant rows (originator, reviewer). The contractor's internal notes on it are a PRV satellite row owned by the contractor. The consultant cannot read them, even by id.
- The grant check is a semi-join, supported by the index `record_party_grant_org_idx` on `(tenant_id, org_id, record_type, record_id)` (in the SQL above).
- **Write rights on a GRT row rest on the policy service.** A grantee with the `copy` role passes the `USING` clause and can read the row. That does not imply it may write. The restrictive policy limits which rows are visible, and the policy service decides which actions are allowed.
- **Policy expressions use only leakproof operators.** They compare `uuid` values with plain equality, which PostgreSQL marks leakproof. The planner may then apply them early and use the scope indexes. A migration test checks `pg_proc.proleakproof` for **every function or operator applied to a column** in a policy. `current_setting` is not leakproof, but it is applied to a setting and not to a column, so it is evaluated once. A new function or operator on a column in a policy needs a written reason.
- `WITH CHECK` on a GRT table cannot test the grant, because the grant row is written in the same transaction and does not exist when the record is first inserted. A deferred constraint trigger on every GRT table fails the commit if the record has no `originator` grant.

**5. Policy-scope rulings.** These bind the policy service and the role-template generator (spec 01 sections 3.3 and 3.4). They use the (T) and (G) marks of the permission catalogue.

- A permission marked **(T)** (tenant scope) needs a tenant-scope role assignment.
- A permission marked **(G)** (group scope) **fails closed** with the problem code `GROUP_SCOPE_UNSUPPORTED` until group scope is built.
- **Party ceilings are enforced.** The baseline in spec 01 section 3.3.1 is implicitly inside every ceiling.
- A **default grant must lie within its party's ceiling**. This is a hard generator rule: the template generator fails the build otherwise.
- **Only the party `any` is unrestricted.** No other party is.
- **`hostTenant` and `platformStaff` are principal flags, not parties.**
- There is **no `POLICY_DENIED` problem code**. An object the caller may not see returns `404` (D-04). Specifically: a **path id** that is missing or hidden returns `404 NOT_FOUND`. A **query-string id** that scopes a read is also `404 NOT_FOUND`. A **body id** that is missing or hidden returns `422 REFERENCE_INVALID`, with the same response and the same timing for both cases. A **forbidden action on a visible object** returns `403 FORBIDDEN`.
- **Platform staff get no bypass** (section 6).

**6. Platform staff and operators.** Nobody gets a bypass. `pm_app`, the support role and any reporting role are `NOBYPASSRLS` and subject to these policies. The schema owner `pm_migrator` is subject to them too, because every table is `FORCE`d. Support "view as" sets the three variables to the target tenant, project and organisation after the tenant has consented, writes an audit event naming both identities, and is read-only (threat T-27). Data backfills run as a named job role that sets the variables for one tenant and organisation at a time. The four global tables from Amendment 1 (the tenant registry, `identity` and two narrow indexes) are outside the tenant classes and are **not** `FORCE`d (Amendment 1). They sit on the reviewed allow-list. The only other registered exceptions to `FORCE` on application tables are the search candidate function (ADR-0016) and `chat_is_member` (ADR-0020). The grant functions are owned by `pm_migrator`. A definer writer owned by any other role follows the `pm_search_writer` pattern.

**7. Limits we accept.** The variables are ordinary settings, so an attacker who achieves SQL injection can set them (threat T-06). This layer limits mistakes and missed predicates. It does not replace injection prevention. Referential-integrity checks bypass row security, so every child table uses composite foreign keys that include `tenant_id` and `project_id`, and every unique index on a PRV table includes `tenant_id` and `owner_org_id`. That stops a unique-violation message from revealing another party's value.

**8. Migration obligations.**

- A migration that creates a table declares its class, enables and forces row security, adds the policies for that class, adds the index `(tenant_id, owner_org_id, project_id)` (PRV) or `(tenant_id, project_id)` (WSH and GRT), and grants the minimum rights to `pm_app`.
- Adding a party column to an existing table follows expand and contract: add `owner_org_id` as nullable, backfill, add `NOT NULL`, then add the restrictive policy. The restore note says to drop the policy and the column in reverse.
- The first spec 05 to 07 tables are not built until the performance gate below has passed.

**9. Test obligations.**

- **Each table has exactly one class.** A row derived from a CON record never sits in a WSH, GRT, PRV or TEN table with a nullable `contract_id` and a conditional policy, because the rule below forbids `OR` in policies. Such a row lives in a **sibling table** with `contract_id NOT NULL`, the CON restrictive policy and the parent's other policies. A reader that needs both uses a `security_invoker` view that is a `UNION ALL` of the two tables.
- Extend the fitness test: every table is in the registry with one class; PRV and GRT tables have the restrictive policy; PRV policies reference `app.party_org_id`; no policy expression contains `OR`; every composite foreign key includes the tenant column; the global tables and `SECURITY DEFINER` functions are on the allow-list with reasons; `pm_app` has no write grant on `record_party_grant`.
- Extend the generated cross-tenant matrix (`ST-02`) to a **cross-party** matrix: two organisations on one project, each owning rows. Try select, insert, update, delete and `set_config` abuse as the other organisation and expect zero rows or a denial.
- A grant-function test proves that a party that neither owns a record nor holds its originator grant cannot grant or revoke access to it.
- A pooling test runs the interleaved two-party suite through PgBouncer in transaction pooling mode with a pool of one server connection, and proves no party sees another's rows.
- A route test proves that an organisation outside a record's grants gets `404` (D-04) and that the response and its timing do not differ from "no such record".
- **Performance gate (not yet measured).** On the seeded dataset in spec 01 (2 million rows per project), the read and write budgets in spec 01 must still hold with the party policy on, with `EXPLAIN (ANALYZE)` evidence in the PR. If a list query on a GRT table misses its budget, the table moves to WSH with its reason recorded in the registry, and the policy service remains the control.

#### Consequences

- **Positive:** a missing predicate in application code no longer leaks commercial or personal data between parties. The rule is mechanical, so AI workers can follow it and the fitness test can enforce it.
- **Negative:** every project-scoped request sets three variables. Lists on GRT tables pay a semi-join. Every party table has a longer index. WSH tables keep the policy service as the only barrier between parties, which we accept for low-sensitivity workflow data that carries no amounts. Grant writes need a function per operation.
- **Follow-ups:** the code worker for Phase 3 extends `withTenant`, `current-tenant.ts` and `rls-fitness.ts`, and adds the registry. The spec-edit pass tags each entity in specs 05 to 07 with its class.
- **Revisit when:** the performance gate fails, a query planner change defeats the grant semi-join, or a customer needs a stronger wall between parties than one database can give (a dedicated deployment, Phase 11).

### Amendment 3: joint-venture tenancy (spec 05 Q-T12) (2026-12-07)

#### Context

Spec 05 says a joint venture (JV) is hosted by the lead partner's tenant and the other partners join as participants (section 2 and Q-T12). The owner has since ruled (L-043) that the host of a project is the consultant or the owner of the project. A JV therefore never needs its own host. The model has to say who a JV is, who acts for it, and who sees its records.

#### Decision

- **A JV is an organisation row of type `jv` in the host tenant**, linked to its member organisations through effective-dated shares (`jv_venture` and `JvShare`, spec 05 R-34: shares sum to 100%). It may carry its own trade licence and tax registration.
- **A JV project is hosted by the project's host tenant like any other project** (L-043). The JV is an organisation of type `jv` inside that tenant, with partners as participants. Partner companies are organisation rows in the host tenant (Amendment 1), and each is a participant on the project.
- **JV staff are members of the JV organisation** and act with `party_org_id` set to the JV organisation. A person who is also a partner's employee holds both memberships and names one for each request, and the server checks it (Amendment 2, section 1).
- **JV-owned shared records are class GRT only when they hold no amounts**, through explicit grants, one per partner. **Amounts live in CON rows scoped to the JV contract** (Amendment 4, PR #62), never in a GRT, WSH or PRV table. **Class PRV records stay private to the owning organisation**: the JV's private records are visible to the JV organisation only, and a partner's internal data (spec 05 sensitivity S1, "JV partner internal costs") is visible to that partner only.

| Concept | Mapping |
| --- | --- |
| JV | Organisation row of type `jv` plus `JvShare` rows linking member organisations |
| Partners | Organisation rows in the host tenant, each a participant with party type contractor and a `jv_partner` role. Partner staff have user rows in the host tenant, tied to their own login |
| JV staff | Members of the JV organisation. Act with `party_org_id` equal to the JV organisation |
| JV-owned shared records | Class GRT when they hold no amounts. A grant row for each partner, written through the grant functions. Amounts live in CON rows scoped to the JV contract |
| JV-private and partner-private records | Class PRV, owner is the JV organisation or the partner |
| Partner statement | The non-amount parts are a GRT or WSH projection that each partner reads through its grant. The amounts are read from CON rows of the JV contract. Exported for the partner's own books, never joined to the partner's own tenant |
| Partner exit | Removing a partner removes its participation and revokes its grants. The host tenant does not change |

Follow-ups for the spec-edit pass: spec 05 Q-T12 and section 2 record this decision and drop "hosted by the lead partner's tenant".

#### Consequences

- **Positive:** no new tenancy concept. A JV uses the same organisation, participant and grant mechanics as any other party.
- **Negative:** partners' data sits in the host tenant, under the host's tenant key and administrators, as for every party on a project.
- **Revisit when:** a customer needs a venture-owned tenant with its own keys and its own administrators.
