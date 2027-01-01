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
- Extend the fitness test: every table is in the registry with one class; PRV and GRT tables have the restrictive policy; PRV policies reference `app.party_org_id`; no policy expression contains `OR`; every composite foreign key includes the tenant column; the global tables and `SECURITY DEFINER` functions are on the allow-list with reasons; `pm_app` has no write grant on `record_party_grant`. **CON tables (Amendment 4) have `contract_id NOT NULL` and the restrictive policy that references `app.participant_id` and `contract_party` in both `USING` and `WITH CHECK`; `pm_app` has no write grant on `contract_party` or `contract_party_authority`.**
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

### Amendment 4: party classes and types, appointments and contract-scoped visibility (class `CON`) (2026-12-07)

This amendment records the v2 party model (ledger L-038, spec 01 sections 3.7, 4.2, 4.6 and 5.5, `docs/product/PARTIES.md`). It changes no earlier text of Amendments 1 to 3 except one line in the Amendment 2 test list (section 9), which gains the `CON` checks. It extends Amendment 2: the table classes TEN, WSH, GRT and PRV gain a fifth class, `CON`. **Amendment 2 section 4 (the grant table written only through definer functions that check the caller) is the precedent for `contract_party`.**

#### Context

The decision above names five party types. A UAE project has many more: a project management consultant, a cost consultant, an engineer of record, design sub-consultants, a supervision consultant, nominated and domestic subcontractors, testing laboratories, a commissioning agent, authorities, an escrow bank and a facilities-management operator. They differ in what they may do, in what they may see and in how they are appointed. Amendment 2 separates parties by **organisation** (`app.party_org_id`), which is too coarse for commercial data: one organisation can hold two appointments on a project, and the client must not see a main contractor's subcontract prices even though the client is a participant.

#### Decision

**1. Class, type and tier.** Keep the five ids as **party classes** and add `verifier`, `financier`, `authority` and `operator`. A class carries the permission ceiling (spec 01 section 3.4.1). A **party type** belongs to exactly one class, inherits its ceiling and may only narrow it. Each type also has one of four **tiers** from the owner's permission hierarchy (L-040): `ownership`, `consultancy`, `execution`, `verification`. The tier is derived from the type and is a dashboard and reporting attribute. It grants nothing. **PMC and PQS are in the ownership tier and the `developer` class (L-040):** they act for the client and approve budgets, IPCs, variations and milestones under its delegated authority, which a `consultant` ceiling (reviewer powers) would not allow. They inherit the client ceiling, narrowed per type, and the delegation record in the CON table `contract_party_authority` (`delegation_ref`, `approval_limit_minor`) bounds what they approve. The client keeps final approval where the contract says so, as an approval step addressed to its own participant. The cost is that the `developer` ceiling gains `submittal:review` and `submittal:reject`. Authorities are **record-only** (L-040): the main contractor uploads and maintains their records and nobody from an authority is invited. The escrow bank is record-only by default (owner to confirm). **`fm_operator` is record-only too (L-042):** the product covers start to handover only, so the FM operator is at most a recipient of handover documents (O&M manuals, as-builts, training records), with no login and no facility-management features.

**1b. Designer appointment and contract form (L-044).** A design consultant may be appointed by the lead consultant (traditional contract, FIDIC Red) or by the main contractor (FIDIC Yellow, design-and-build, EPC), so the appointer is an attribute of the appointment (`appointed_by_participant_id`) and not fixed to `lead_consultant`. The ceiling is unchanged, because commercial visibility comes from `contract_party` on the designer's own agreement and never from the appointer or the class: a designer appointed by the contractor does not inherit contractor commercial visibility. The main contract carries a contract-form attribute (`fidic_red`, `fidic_yellow`, `fidic_silver_epc`, `bespoke`), owned by spec 05, that decides who acts as the Engineer. It is an attribute only here. Four types join the catalogue, all record-only except the last: `master_developer` (class `authority`), `insurer_broker` and `bonding_bank` (class `financier`), and `hotel_operator` (class `verifier`, a later release). Process licensors, project-finance lenders, dispute boards and legal counsel are considered and not modelled.

**1a. Who can host (L-043).** Only a participant of class `developer` or `consultant` can host a project: the project owner, or a consultant including a PMC. The Tenancy model bullet at the top of this ADR (line 22) already says so. Every other party is a guest. The type is stored on `participant.party_type`, and `participant.party_class` is derived from it. Specialisms and authority kinds are attributes. The old ids `consultant`, `contractor` and `subcontractor` migrate to the default types `lead_consultant`, `main_contractor` and `domestic_subcontractor`.

**2. Appointment.** The type lives on `participant` (per project), never on the organisation alone. An organisation may hold several participants on one project. `participant` gains `appointed_by_participant_id`, `nominated_by_participant_id` and `contracted_by_participant_id`, an `access_mode` (`user` or `record_only`) and an appointment end. A nominated subcontractor is nominated by the client and contracted by the main contractor. Spec 01 section 5.5 defines the lifecycle. This reconciles spec 01 R-22 (unique per project on organisation and type, not on organisation alone).

**3. A new session variable.** A user acts as one participant per request. The resolver sets **`app.participant_id`** next to the three variables of Amendment 2 section 1, which makes **four**, with `set_config(name, value, true)` inside the transaction and under the same rules: the value comes from the caller's memberships and a header or body value is never trusted. `app.party_org_id` stays and is set from the participant's organisation, so Amendment 2 policies are unchanged.

**4. Class `CON`, contract-scoped.**

**The GRT-versus-CON rule, stated once.** GRT (Amendment 2) holds records shared by explicit grant that carry **no amounts, no contract ids and no price-bearing text**. CON holds every record that carries an amount, a contract id or price-bearing text. **R9, one class per table:** a row derived from a CON record lives in a sibling table with `contract_id NOT NULL` and the CON policy, and a row derived from a GRT record lives in a GRT table that carries the parent's grant policy. Neither lives in a mixed table with a nullable `contract_id` or a nullable grant and a conditional policy, because policies contain no `OR` (Amendment 2 section 9). A reader that needs both uses a `security_invoker` view over the sibling tables.

| Class | Holds | Database predicate |
| --- | --- | --- |
| CON, contract-scoped | Commercial records of one contract: spec 05 contracts, payment applications, IPCs, variations, EoT claims, back-charges, final accounts, and spec 07 invoices, payments and retention on them. Every row has `contract_id` | WSH predicate plus membership in `contract_party` for `app.participant_id` (SQL below) |

A contract has **exactly two contracting participants** (`employer` and `contractor`) and zero or more roles (`engineer`, `pmc`, `pqs`, `administrator`). A user sees a record of the contract only if their participant has a `contract_party` row on it **and** the policy service allows the action. There is no administrator bypass. Upstream parties do not see downstream terms.

```sql
-- Membership: access metadata, no amounts. Class WSH in effect.
CREATE TABLE contract_party (
  tenant_id      uuid NOT NULL,
  project_id     uuid NOT NULL,
  contract_id    uuid NOT NULL,
  participant_id uuid NOT NULL,
  role           text NOT NULL CHECK (role IN
                   ('employer', 'contractor', 'engineer', 'pmc', 'pqs', 'administrator')),
  PRIMARY KEY (tenant_id, contract_id, participant_id, role)
);
CREATE INDEX contract_party_participant_idx
  ON contract_party (tenant_id, participant_id, contract_id);
CREATE UNIQUE INDEX contract_party_contracting_uq
  ON contract_party (tenant_id, contract_id, role) WHERE role IN ('employer', 'contractor');
-- RLS: FORCE; one permissive WSH policy (tenant_id and project_id equal their variables).
-- pm_app holds SELECT only. INSERT, UPDATE and DELETE are not granted.
-- A deferred constraint trigger fails the commit if a contract has no employer row or no contractor row.

-- Delegation and approval limits carry money, so they are a CON table (never on contract_party).
CREATE TABLE contract_party_authority (
  tenant_id            uuid NOT NULL,
  project_id           uuid NOT NULL,
  contract_id          uuid NOT NULL,
  participant_id       uuid NOT NULL,
  role                 text NOT NULL CHECK (role IN ('pmc', 'pqs')),
  delegation_ref       uuid,
  approval_limit_minor bigint,
  PRIMARY KEY (tenant_id, contract_id, participant_id, role)
);
-- Class CON: the same contract_isolation policy as below, USING and WITH CHECK.

-- CON table, for example an IPC. The permissive tenant and project policy of class WSH also exists
-- on the table, next to the RESTRICTIVE policy below, and the two are AND-ed (Amendment 2).
CREATE POLICY tenant_project_scope ON ipc
  AS PERMISSIVE FOR ALL
  USING      (tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
          AND project_id = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK (tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
          AND project_id = nullif(current_setting('app.project_id', true), '')::uuid);
-- USING and WITH CHECK of the restrictive policy both test contract membership,
-- so nobody can insert onto, or move a row onto, a contract their participant is not on.
CREATE POLICY contract_isolation ON ipc
  AS RESTRICTIVE FOR ALL
  USING (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM contract_party c
           WHERE c.tenant_id      = ipc.tenant_id
             AND c.contract_id    = ipc.contract_id
             AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)
  )
  WITH CHECK (
        tenant_id  = nullif(current_setting('app.tenant_id',  true), '')::uuid
    AND project_id = nullif(current_setting('app.project_id', true), '')::uuid
    AND EXISTS (
          SELECT 1 FROM contract_party c
           WHERE c.tenant_id      = ipc.tenant_id
             AND c.contract_id    = ipc.contract_id
             AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)
  );

CREATE INDEX ipc_contract_idx ON ipc (tenant_id, contract_id);

-- The contract header is class WSH: project-visible, no amounts. The contract value and every
-- money column live in CON tables. A fresh contract is therefore visible to the definer
-- functions below under FORCE row level security.
CREATE TABLE contract (
  id                        uuid PRIMARY KEY,
  tenant_id                 uuid NOT NULL,
  project_id                uuid NOT NULL,
  kind                      text NOT NULL CHECK (kind IN
                              ('main', 'subcontract', 'consultancy', 'supply', 'other')),
  contract_form             text CHECK (contract_form IN
                              ('fidic_red', 'fidic_yellow', 'fidic_silver_epc', 'bespoke')),
  parent_contract_id        uuid,   -- required for subcontract, supply and sub-subcontract; null for main and consultancy
  reference                 text,   -- free text: passes the platform money guard (MONEY_IN_TEXT)
  title                     text,   -- free text: passes the platform money guard (MONEY_IN_TEXT)
  created_by_participant_id uuid NOT NULL,
  created_xid               xid8 NOT NULL DEFAULT pg_current_xact_id(),
  row_version               integer NOT NULL DEFAULT 1
);
-- RLS: FORCE; one permissive WSH policy (tenant_id and project_id equal their variables).
-- pm_app: INSERT, SELECT, and UPDATE only on reference, title, contract_form and row_version.
-- id, tenant_id, project_id, kind, parent_contract_id, created_by_participant_id and created_xid
-- are immutable: they are excluded from the column-level UPDATE grant and from the trigger below.
-- Creating a contract is policy-gated (contract:create), and scoped by kind (see the table below).

CREATE FUNCTION contract_stamp_creator() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_caller      uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_parent_kind text;
BEGIN
  IF v_caller IS NULL OR nullif(current_setting('app.tenant_id', true), '') IS NULL
     OR nullif(current_setting('app.project_id', true), '') IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required to create a contract'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  NEW.created_by_participant_id := v_caller;   -- never from the request body
  NEW.created_xid := pg_current_xact_id();     -- overwrites any supplied value
  -- contract:create is scoped by kind (table in this amendment). The creator must be on the
  -- employer side of the kind it creates, and a parent must be in the SAME tenant AND project
  -- and of a compatible kind.
  IF NEW.parent_contract_id IS NULL THEN
    IF NEW.kind NOT IN ('main', 'consultancy', 'other') THEN
      RAISE EXCEPTION 'a % contract needs a parent contract', NEW.kind
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARENT_REQUIRED';
    END IF;
    PERFORM 1 FROM public.participant pt
     WHERE pt.id = v_caller AND pt.tenant_id = NEW.tenant_id AND pt.project_id = NEW.project_id
       AND pt.party_class = 'developer';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'only the owner tier (developer, PMC) may create a parentless % contract', NEW.kind
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
    END IF;
  ELSE
    SELECT p.kind INTO v_parent_kind FROM public.contract p
     WHERE p.id = NEW.parent_contract_id AND p.tenant_id = NEW.tenant_id AND p.project_id = NEW.project_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'parent contract not found in this project'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
    END IF;
    IF NOT ((NEW.kind IN ('subcontract', 'supply') AND v_parent_kind IN ('main', 'subcontract'))
         OR (NEW.kind = 'consultancy'              AND v_parent_kind IN ('main', 'consultancy'))) THEN
      RAISE EXCEPTION 'a % contract cannot sit under a % contract', NEW.kind, v_parent_kind
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARENT_INVALID';
    END IF;
    PERFORM 1 FROM public.contract_party cp
     WHERE cp.tenant_id = NEW.tenant_id AND cp.contract_id = NEW.parent_contract_id
       AND cp.participant_id = v_caller AND cp.role = 'contractor';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'only the contractor party of the parent contract may create a %', NEW.kind
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER contract_stamp BEFORE INSERT ON contract
  FOR EACH ROW EXECUTE FUNCTION contract_stamp_creator();

CREATE FUNCTION contract_creator_immutable() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.parent_contract_id IS DISTINCT FROM OLD.parent_contract_id
     OR NEW.created_by_participant_id IS DISTINCT FROM OLD.created_by_participant_id
     OR NEW.created_xid IS DISTINCT FROM OLD.created_xid THEN
    RAISE EXCEPTION 'contract identity, kind and creator columns are immutable'
      USING ERRCODE = '23514', HINT = 'CONTRACT_COLUMN_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER contract_immutable BEFORE UPDATE ON contract
  FOR EACH ROW EXECUTE FUNCTION contract_creator_immutable();
-- Deferred constraint triggers require at least one employer and one contractor row for every
-- contract at commit. They fire from BOTH tables: from contract on INSERT (so a contract inserted
-- with zero party rows cannot commit as an orphan nobody can manage), and from contract_party on
-- INSERT, UPDATE and DELETE (so the last employer or contractor cannot be removed). A creator
-- needs no party row of its own for the checks above, but the contract still needs both rows.
CREATE FUNCTION contract_requires_parties() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'contract' THEN
    v_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_id := OLD.contract_id;
  ELSE
    v_id := NEW.contract_id;
  END IF;
  -- A contract deleted in this transaction needs no parties.
  PERFORM 1 FROM public.contract c WHERE c.id = v_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NOT (EXISTS (SELECT 1 FROM public.contract_party cp WHERE cp.contract_id = v_id AND cp.role = 'employer')
      AND EXISTS (SELECT 1 FROM public.contract_party cp WHERE cp.contract_id = v_id AND cp.role = 'contractor')) THEN
    RAISE EXCEPTION 'contract % needs an employer and a contractor at commit', v_id
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARTIES_REQUIRED';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION contract_requires_parties() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER contract_needs_parties
  AFTER INSERT ON contract
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION contract_requires_parties();
CREATE CONSTRAINT TRIGGER contract_party_needs_parties
  AFTER INSERT OR UPDATE OR DELETE ON contract_party
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION contract_requires_parties();

-- The caller rule (every contract kind): ONLY the employer side (a participant holding
-- 'employer' on the same contract) or the creating transaction may add or remove any party.
-- The contractor side may add or remove nothing. On a subcontract the main contractor
-- holds 'employer' and the subcontractor holds 'contractor', so a subcontractor cannot add
-- a consultant to its own subcontract, and a contractor cannot add anyone to the main contract.
CREATE FUNCTION add_contract_party(p_contract_id uuid, p_participant_id uuid, p_role text)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant_id   uuid := nullif(current_setting('app.tenant_id',      true), '')::uuid;
  v_project_id  uuid := nullif(current_setting('app.project_id',     true), '')::uuid;
  v_caller      uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_creator     uuid;
  v_created_xid xid8;
  v_kind        text;
  v_parent      uuid;
  v_class       text;
  v_ok          boolean;
  v_is_employer_side boolean;
  v_is_creator  boolean;
BEGIN
  IF v_tenant_id IS NULL OR v_project_id IS NULL OR v_caller IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  IF p_role IS NULL OR p_role NOT IN
       ('employer', 'contractor', 'engineer', 'pmc', 'pqs', 'administrator') THEN
    RAISE EXCEPTION 'invalid contract role'
      USING ERRCODE = '22023', HINT = 'CONTRACT_ROLE_INVALID';
  END IF;
  -- 1. The contract exists in this tenant and project.
  SELECT c.created_by_participant_id, c.created_xid, c.kind, c.parent_contract_id
    INTO v_creator, v_created_xid, v_kind, v_parent
    FROM public.contract c
   WHERE c.id = p_contract_id AND c.tenant_id = v_tenant_id AND c.project_id = v_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract not found'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  -- 2. The target participant belongs to the same project and tenant.
  SELECT pt.party_class INTO v_class FROM public.participant pt
   WHERE pt.id = p_participant_id AND pt.tenant_id = v_tenant_id AND pt.project_id = v_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'participant not in project'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  -- 2a. On every contract with a parent (subcontract, supply, sub-consultancy) a developer-class
  --     participant is never a party, and a consultant-class participant is a party only on a
  --     consultancy (a designer under its appointer). Until the owner answers question m,
  --     subcontract and supply money stays hidden from the client and consultants by construction.
  IF v_parent IS NOT NULL THEN
    IF v_class = 'developer' OR (v_class = 'consultant' AND v_kind <> 'consultancy') THEN
      RAISE EXCEPTION 'this party class cannot be a party on a % contract with a parent', v_kind
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARTY_CLASS_BARRED';
    END IF;
  END IF;
  -- 2b. The party class matches the contract kind for the two contracting roles.
  IF p_role = 'employer' THEN
    v_ok := CASE v_kind
      WHEN 'main'        THEN v_class = 'developer'
      WHEN 'consultancy' THEN CASE WHEN v_parent IS NULL THEN v_class = 'developer'
                                   ELSE v_class IN ('consultant', 'contractor') END
      WHEN 'subcontract' THEN v_class IN ('contractor', 'subcontractor')
      WHEN 'supply'      THEN v_class IN ('contractor', 'subcontractor')
      ELSE true END;
  ELSIF p_role = 'contractor' THEN
    v_ok := CASE v_kind
      WHEN 'main'        THEN v_class = 'contractor'
      WHEN 'consultancy' THEN v_class = 'consultant'
      WHEN 'subcontract' THEN v_class = 'subcontractor'
      WHEN 'supply'      THEN v_class = 'supplier'
      ELSE true END;
  ELSE
    v_ok := true;
  END IF;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'party class does not match the % contract kind', v_kind
      USING ERRCODE = '23514', HINT = 'CONTRACT_PARTY_CLASS_MISMATCH';
  END IF;
  -- 3. The caller holds employer on THIS contract, or created it in THIS transaction.
  v_is_employer_side := EXISTS (SELECT 1 FROM public.contract_party cp
                         WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
                           AND cp.participant_id = v_caller AND cp.role = 'employer');
  v_is_creator := (v_creator = v_caller AND v_created_xid = pg_current_xact_id());
  IF NOT (v_is_employer_side OR v_is_creator) THEN
    RAISE EXCEPTION 'only the employer side or the creating transaction may add parties'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  -- 4. The two contracting roles are set only by the creator, in the creating transaction.
  IF p_role IN ('employer', 'contractor') AND NOT v_is_creator THEN
    RAISE EXCEPTION 'contracting roles are fixed when the contract is created'
      USING ERRCODE = '23514', HINT = 'CONTRACT_ROLE_FIXED';
  END IF;
  -- 4a. In the creating transaction the employer of a CHILD contract is the creator's own
  --     participant or the parent's contractor, and one participant never holds both contracting
  --     roles on one contract.
  IF p_role = 'employer' AND v_parent IS NOT NULL AND p_participant_id <> v_caller THEN
    PERFORM 1 FROM public.contract_party cp
     WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = v_parent
       AND cp.participant_id = p_participant_id AND cp.role = 'contractor';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the employer of a child contract must be its creator or the parent contractor'
        USING ERRCODE = '23514', HINT = 'CONTRACT_EMPLOYER_INVALID';
    END IF;
  END IF;
  IF p_role IN ('employer', 'contractor') THEN
    PERFORM 1 FROM public.contract_party cp
     WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
       AND cp.participant_id = p_participant_id AND cp.role IN ('employer', 'contractor');
    IF FOUND THEN
      RAISE EXCEPTION 'one participant cannot hold both contracting roles on a contract'
        USING ERRCODE = '23514', HINT = 'CONTRACT_ROLE_CONFLICT';
    END IF;
  END IF;
  INSERT INTO public.contract_party (tenant_id, project_id, contract_id, participant_id, role)
  VALUES (v_tenant_id, v_project_id, p_contract_id, p_participant_id, p_role);
  -- 5. The audit chain is written by application code (migration 0002), not by SQL. The function
  --    returns the audit payload (ids and role only) and the calling service writes the
  --    'contract_party.added' audit event in the same transaction.
  RETURN jsonb_build_object('contract_id', p_contract_id, 'participant_id', p_participant_id,
                            'role', p_role, 'by', v_caller);
END
$$;

CREATE FUNCTION remove_contract_party(p_contract_id uuid, p_participant_id uuid, p_role text)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant_id   uuid := nullif(current_setting('app.tenant_id',      true), '')::uuid;
  v_project_id  uuid := nullif(current_setting('app.project_id',     true), '')::uuid;
  v_caller      uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_creator     uuid;
  v_created_xid xid8;
  v_is_employer_side boolean;
  v_is_creator  boolean;
BEGIN
  IF v_tenant_id IS NULL OR v_project_id IS NULL OR v_caller IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  SELECT c.created_by_participant_id, c.created_xid INTO v_creator, v_created_xid
    FROM public.contract c
   WHERE c.id = p_contract_id AND c.tenant_id = v_tenant_id AND c.project_id = v_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract not found'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  v_is_employer_side := EXISTS (SELECT 1 FROM public.contract_party cp
                         WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
                           AND cp.participant_id = v_caller AND cp.role = 'employer');
  v_is_creator := (v_creator = v_caller AND v_created_xid = pg_current_xact_id());
  IF NOT (v_is_employer_side OR v_is_creator) THEN
    RAISE EXCEPTION 'only the employer side or the creating transaction may remove parties'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  -- The two contracting rows are never removed here. The deferred constraint trigger also
  -- blocks a contract left without an employer or a contractor at commit.
  IF p_role IN ('employer', 'contractor') AND NOT v_is_creator THEN
    RAISE EXCEPTION 'contracting roles are fixed when the contract is created'
      USING ERRCODE = '23514', HINT = 'CONTRACT_ROLE_FIXED';
  END IF;
  DELETE FROM public.contract_party cp
   WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
     AND cp.participant_id = p_participant_id AND cp.role = p_role;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract party not found'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  RETURN jsonb_build_object('contract_id', p_contract_id, 'participant_id', p_participant_id,
                            'role', p_role, 'by', v_caller);   -- the caller writes 'contract_party.removed'
END
$$;

-- The only writer of contract_party_authority. Caller rule: the employer side of the contract or
-- the creating transaction, as for contract_party. The target must already hold the pmc or pqs
-- role on the contract. Same context raise, ERRCODEs and pinned search_path. It returns the audit
-- payload (ids, role and limit), and the calling service writes the audit event.
CREATE FUNCTION set_contract_party_authority(
    p_contract_id uuid, p_participant_id uuid, p_role text,
    p_delegation_ref uuid, p_approval_limit_minor bigint)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant_id  uuid := nullif(current_setting('app.tenant_id',      true), '')::uuid;
  v_project_id uuid := nullif(current_setting('app.project_id',     true), '')::uuid;
  v_caller     uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_creator    uuid;
  v_created_xid xid8;
BEGIN
  IF v_tenant_id IS NULL OR v_project_id IS NULL OR v_caller IS NULL THEN
    RAISE EXCEPTION 'tenant, project and participant context is required'
      USING ERRCODE = '55000', HINT = 'CONTEXT_REQUIRED';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('pmc', 'pqs') THEN
    RAISE EXCEPTION 'invalid delegated role' USING ERRCODE = '22023', HINT = 'CONTRACT_ROLE_INVALID';
  END IF;
  SELECT c.created_by_participant_id, c.created_xid INTO v_creator, v_created_xid
    FROM public.contract c
   WHERE c.id = p_contract_id AND c.tenant_id = v_tenant_id AND c.project_id = v_project_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'contract not found' USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  IF NOT (EXISTS (SELECT 1 FROM public.contract_party cp
                   WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
                     AND cp.participant_id = v_caller AND cp.role = 'employer')
          OR (v_creator = v_caller AND v_created_xid = pg_current_xact_id())) THEN
    RAISE EXCEPTION 'only the employer side or the creating transaction may set a delegation'
      USING ERRCODE = '42501', HINT = 'FORBIDDEN';
  END IF;
  PERFORM 1 FROM public.contract_party cp
   WHERE cp.tenant_id = v_tenant_id AND cp.contract_id = p_contract_id
     AND cp.participant_id = p_participant_id AND cp.role = p_role;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'participant does not hold that role on the contract'
      USING ERRCODE = '23503', HINT = 'REFERENCE_INVALID';
  END IF;
  INSERT INTO public.contract_party_authority
         (tenant_id, project_id, contract_id, participant_id, role, delegation_ref, approval_limit_minor)
  VALUES (v_tenant_id, v_project_id, p_contract_id, p_participant_id, p_role,
          p_delegation_ref, p_approval_limit_minor)
  ON CONFLICT (tenant_id, contract_id, participant_id, role)
  DO UPDATE SET delegation_ref = EXCLUDED.delegation_ref,
                approval_limit_minor = EXCLUDED.approval_limit_minor;
  RETURN jsonb_build_object('contract_id', p_contract_id, 'participant_id', p_participant_id,
                            'role', p_role, 'approval_limit_minor', p_approval_limit_minor, 'by', v_caller);
END
$$;
REVOKE ALL ON FUNCTION set_contract_party_authority(uuid, uuid, text, uuid, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION set_contract_party_authority(uuid, uuid, text, uuid, bigint) TO pm_app;

REVOKE ALL ON FUNCTION add_contract_party(uuid, uuid, text)    FROM PUBLIC;
REVOKE ALL ON FUNCTION remove_contract_party(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION add_contract_party(uuid, uuid, text)    TO pm_app;
GRANT EXECUTE ON FUNCTION remove_contract_party(uuid, uuid, text) TO pm_app;
```

- The membership table is class WSH in effect (it is access metadata), so a participant can read the contract rows it needs for its own policy. It lists participants and roles, never amounts or limits (those are in the CON table `contract_party_authority`). A participant can therefore see which contracts exist and who is on them. We accept that: the existence of a subcontract is site information and its amounts stay hidden.
- Writes go only through `add_contract_party` and `remove_contract_party`. Each has `search_path = pg_catalog, pg_temp`, `EXECUTE` revoked from `PUBLIC` and granted to `pm_app` only, no tenant argument, and the checks in the bodies above. **The caller rule applies to every contract kind: only the employer side (a participant holding `employer` on that same contract) or the creating transaction may add or remove any party. The contractor side may add or remove nothing.** On a subcontract the main contractor is the employer side and the subcontractor is the contractor side, so a subcontractor cannot add a consultant as `pqs` to its own subcontract and read the price (the margin L-039 hides), and a contractor cannot add its domestic subcontractor as `pqs` on the main contract. The other checks: the contract exists in this tenant and project, the target participant belongs to the project, a fixed role set, contracting roles only at creation, and each function **returns the audit payload (ids and role only)**. The audit chain is written by application code (migration 0002), so the calling service writes the audit event in the same transaction. There is no SQL `audit_append`. **The creator path** works only inside the creating transaction, because `created_xid` is stamped by a trigger from `pg_current_xact_id()` and compared with it. A creator needs no party row of its own. Creating a contract is policy-gated (`contract:create`) and a deferred constraint requires at least one `employer` and one `contractor` row at commit. **Ending an appointment** removes the participant's **non-contracting** roles (`engineer`, `pmc`, `pqs`, `administrator`) in the same transaction. **The contracting rows (`employer`, `contractor`) stay for history.** Access ends through the participant status (Ended) and the revoked sessions, not by deleting contracting rows. `set_contract_party_authority` is the only writer of `contract_party_authority`.
- **`contract:create` is scoped by kind (ruling).** The creator must be on the employer side of the kind it creates. The `BEFORE INSERT` trigger above enforces it, and it checks the parent's tenant **and project and kind**, so a consultant cannot create a subcontract under its own consultancy contract.

  | Kind | Parent | Who may create it |
  | --- | --- | --- |
  | `main`, `other` | none | A participant of the owner tier: class `developer` (developer, PMC) |
  | `consultancy`, parentless | none | The owner tier, for a consultant it appoints directly |
  | `consultancy` with a parent | a `main` or `consultancy` contract (required) | The contractor party of the parent: the lead consultant for a sub-consultant (traditional contract, FIDIC Red), or the main contractor for a designer (FIDIC Yellow, design-and-build, EPC). The sub-consultant (class `consultant`) is the `contractor` party |
  | `subcontract`, `supply` | a `main` or `subcontract` contract (required) | The contractor party of the parent (the main contractor for a subcontract of the main contract, the subcontractor for a sub-subcontract) |

  This is what makes R-69 and AC-77 possible: a designer agreement is a `consultancy` contract with a parent, created by whoever appoints the designer.

- **PMC, PQS and a directly appointed consultant (ruling).** A PMC or PQS appointment is a parentless contract of **kind `other`**, created by the owner tier, with the owner as `employer` and the PMC or PQS as `contractor`. The `other` kind has no party-class rule, because both are class `developer`. An owner-appointed MEP consultant (party type `mep_consultant`, class `consultant`, L-045) is a parentless `consultancy`.
- **Stable error codes owned by this design.** Every `RAISE` in the definer and trigger functions carries an `ERRCODE` and a stable `HINT` code, so the API maps them without parsing messages. `42501` maps to `403 FORBIDDEN`. `23503` with `REFERENCE_INVALID` is a missing or hidden id (`404 NOT_FOUND` for a path id, `422 REFERENCE_INVALID` for a body id, with the same response for missing and hidden). `23514` and `22023` map to `422` with the `HINT` as the problem code. `55000` (`CONTEXT_REQUIRED`) is an internal error that fails closed.

  | `HINT` code | `ERRCODE` | Meaning |
  | --- | --- | --- |
  | `FORBIDDEN` | `42501` | Caller is not the employer side or creator, or not allowed to create this kind |
  | `REFERENCE_INVALID` | `23503` | Contract, participant, parent or role holder not found in this project |
  | `CONTRACT_ROLE_INVALID` | `22023` | Role outside the fixed set |
  | `CONTRACT_ROLE_FIXED` | `23514` | Contracting roles are set only at creation |
  | `CONTRACT_ROLE_CONFLICT` | `23514` | One participant would hold both contracting roles |
  | `CONTRACT_EMPLOYER_INVALID` | `23514` | The employer of a child contract is neither its creator nor the parent's contractor |
  | `CONTRACT_PARTY_CLASS_BARRED` | `23514` | Developer class (any contract with a parent) or consultant class (not a consultancy) |
  | `CONTRACT_PARTY_CLASS_MISMATCH` | `23514` | Party class does not match the contract kind |
  | `CONTRACT_PARENT_REQUIRED` | `23514` | The kind needs a parent contract |
  | `CONTRACT_PARENT_INVALID` | `23514` | The parent's kind cannot hold this kind |
  | `CONTRACT_PARTIES_REQUIRED` | `23514` | No employer or no contractor at commit |
  | `CONTRACT_COLUMN_IMMUTABLE` | `23514` | An immutable contract column was changed |
  | `CONTEXT_REQUIRED` | `55000` | A required `app.*` setting is null |

- **Class rules (ruling).** On every contract with a parent, a developer-class participant is rejected as a party, and a consultant-class participant is rejected unless the kind is `consultancy` (check 2a), so supply and manpower contracts under a main contract are hidden too. `add_contract_party` also checks that the party class matches the contract kind for the two contracting roles (check 2b): the contractor of a `main` contract must be class `contractor`, of a `subcontract` class `subcontractor`, of a `supply` contract class `supplier`, of a `consultancy` class `consultant`. Until the owner answers question m, subcontract money stays hidden from them by construction, not only by policy.
- **Orphan contracts.** The deferred constraint triggers fire from `contract` on `INSERT` as well as from `contract_party`, so a contract inserted with zero party rows cannot commit. `contract_requires_parties` is on the `SECURITY DEFINER` allow-list.
- The policy compares `uuid` values with plain equality, which is leakproof (Amendment 2). The semi-join uses `contract_party_participant_idx`.
- Foreign keys from CON tables to `contract_party` and to the contract are composite and include `tenant_id`, as Amendment 2 requires.
- If a CON list query misses its performance budget, it is tuned with indexes or a narrower projection. A CON table never moves to GRT, which carries no amounts (R9). The performance gate of Amendment 2 applies to CON tables too.

**4a. Commercial values follow the contract, site status follows the project (L-039).** CON rows hold prices, rates, contract sums, certified amounts, priced variations and anything from which a margin can be derived, so the consultants, the PMC, the cost consultant and the client never see subcontract, supplier or manpower-agency values. **Derived data obeys the same class:** a dashboard total, cost report, earned-value or S-curve widget, export, search snippet, notification or audit view computed over CON rows includes only contracts the viewer is a party to. Aggregates are built from rows already filtered by the CON policy, or are computed per contract and then filtered, never from a pre-aggregated cross-contract table. Site status (delays, progress, manpower on site, NCRs, WIRs, HSE events, snags) stays WSH and is visible up the chain under normal permissions, and a delay attributed to a subcontractor notifies the consultants and the client.

**4b. The split pattern.** A record that holds time and money is **two rows written in one transaction**: a **WSH row** with the time, impact, cause, evidence and status and **no amount, rate or margin-derivable column**, and a **CON row** with the cost and `contract_id`, linked by id. The fitness test fails if a WSH table has a money column (any `*_minor` column or `currency`). Record types that use it: spec 03 `delay_event`, spec 05 EoT claims, variations and back-charges, **spec 04 NCRs** (the NCR is WSH, its cost estimate and back-charge amount are CON, which closes the leak through `ncr:view_cost`; that permission is removed from the `consultant` class and is contract-scoped for the others), spec 06 labour costs. **A WSH row never carries the id of its CON cost row to a viewer who cannot see that row**: it shows `null` or a bare `has_cost` flag. Progress weights (W03, the S-curve) come from WSH baseline data, never from CON contract values.

**4c. Constraint on other ADRs.** Search, exports, notification payloads and scheduled reports (ADR-0016 and ADR-0017 paths) carry `contract_id` on every commercial row and filter CON through the policy service. A snippet, payload or file built from CON rows without that filter is a defect. A consultant reads the WSH row and gets `404` for the CON row.

**5. Where the data lives.** Contract records belong to the **project's host tenant**, so they are tenant-scoped like every other row. Each organisation's own books (payroll, accounting, tax, margins; specs 06 and 07) live in that organisation's **own tenant**, or as PRV rows owned by its organisation when it has none. The two sides meet through exports and projections, the pattern of Amendment 3 (partner statement). **No database read joins a party's own tenant to the host tenant** (Amendment 1).

**6. Exceptions, marked for the owner.**

- **Nominated subcontractor: hidden by default (L-039), owner question m.** The client, PMC and cost consultant do not see the NSC contract sum or certified amounts, like any other subcontract. A **per-project setting `nsc_client_visibility`, off by default**, stays off until the owner rules. If switched on it exposes through a projection row (a CON row on the main contract, never a role on the subcontract) only the nomination, the NSC contract sum, the amounts certified for the NSC inside the main contractor's IPC and the evidence-of-payment status, never the full main contractor to NSC account. **UNVERIFIED:** the FIDIC 1999 Red Book clause 5 position (5.3 payments and 5.4 evidence of payments). The clause structure is confirmed, the wording was not read because FIDIC texts are paid.
- **Escrow bank.** In R1 the bank is a record-only participant. When it gets read-only access it sees only the milestone and progress certificates submitted for escrow release, through a projection. **UNVERIFIED:** the article-level duties of Dubai Law No. (8) of 2007 and of the Abu Dhabi escrow law (Law No. 3 of 2015, amended by Law No. 2 of 2025). Counsel confirms them.
- **Record-only parties** (authorities, the escrow bank, and in R1 testing laboratories and TPI agencies) have no `user`, `project_member` or session rows. Their records are entered by the project team.

**7. Limits we accept.** A host-tenant database operator can read CON rows, as with every other row of the tenant (Amendment 2, section 7). Because only a `developer` or `consultant` class party can host (item 1a), the host's operators are on the client or consultant side, and subcontract prices sit in their tenant. The policy hides them from the client's and consultants' users, but not from the database operator. If that is unacceptable, a later ADR adds per-contract field encryption with keys held by the contract parties. Escrow and NSC visibility need the owner's confirmation.

**8. Migration and test obligations.**

- A migration that creates a CON table declares the class in the registry, adds `contract_id NOT NULL`, the restrictive policy and the index `(tenant_id, contract_id)`, and grants the minimum rights to `pm_app`. Existing tables follow expand and contract: add `contract_id` nullable, backfill, then `NOT NULL`, then the policy.
- The `participant` migration adds `party_type` nullable, backfills the default type from the old column, then makes it `NOT NULL`. `party_class` is a generated column. The unique key changes to `(project_id, organisation_id, party_type, specialism, authority_kind)` with nulls treated as equal.
- The fitness test adds: every CON table has `contract_id`; the restrictive policy references `app.participant_id` and `contract_party` in **both** `USING` and `WITH CHECK`; no policy contains `OR`; `pm_app` has no write grant on `contract_party` or `contract_party_authority`; no WSH table has a money column (`*_minor`, `currency`), except `project.currency`, exempted by name because it is a setting and not an amount; and `add_contract_party` and `remove_contract_party` are on the `SECURITY DEFINER` allow-list with their reasons.
- **Mutation tests** for the two functions: remove each check in turn (contract exists, participant in project, caller is employer side or creator, role set, creator-only contracting roles, returned audit payload) and prove a test fails. Attack and rule cases, each of which must fail on code without the corresponding check:
  - a domestic subcontractor adds a consultant to its own subcontract: raises;
  - a contractor adds a participant as `pqs` on the main contract: raises;
  - a contractor removes `engineer`: raises;
  - the main contractor adds its own quantity surveyor to its subcontract: succeeds;
  - an employer on contract A adds itself to contract B: raises;
  - a caller pre-claims `employer` on a random uuid: raises.
- **Registry and mutants.** `add_contract_party`, `remove_contract_party`, `set_contract_party_authority`, `contract_requires_parties`, `contract_stamp_creator`, `contract_creator_immutable` and every other definer or trigger function of this amendment are added to the **fitness-test registry** of Amendment 1 (the list under "Test obligations for the global tables and functions"). Each takes the five mutants of that list: the function without its pinned `search_path`; `EXECUTE` granted to `PUBLIC`; a version that accepts a tenant argument; the null-variable `RAISE` removed; a version that returns more than it should. The null-variable raise style is the one of `grant_record_access` (Amendment 2): the function raises if `app.tenant_id`, `app.project_id` or `app.participant_id` is null. `CON` joins the Amendment 2 section 9 fitness list: every CON table has `contract_id NOT NULL` and the restrictive policy that references `app.participant_id` and `contract_party` in `USING` and `WITH CHECK`.
- **Kind-scope tests**, one per rule, each failing on code without the rule:
  - a subcontractor creating `kind = 'main'` is refused;
  - a consultant creating a subcontract is refused;
  - a consultant creating a subcontract **under its own consultancy contract** is refused (parent kind);
  - a parent in another project of the same tenant is refused (parent project);
  - a lead consultant creating a `consultancy` contract under its own consultancy contract, with a sub-consultant as `contractor`, succeeds;
  - a main contractor creating a `consultancy` contract under the main contract (FIDIC Yellow designer) succeeds;
  - a developer-class participant added as a party on a contract with a parent raises, and a consultant-class participant on a `subcontract` or `supply` contract raises but not on a `consultancy`;
  - a `main` contract whose `contractor` is a `subcontractor`-class participant raises;
  - a main contractor creating a subcontract of the main contract succeeds, and a subcontractor creating a sub-subcontract of its own subcontract succeeds;
  - a contract inserted with zero party rows fails at commit;
  - the employer of a child contract is neither its creator nor the parent's contractor: raises `CONTRACT_EMPLOYER_INVALID`;
  - one participant added as both `employer` and `contractor` of a contract: raises `CONTRACT_ROLE_CONFLICT`;
  - a delegation set by a contractor-side caller on `contract_party_authority`: raises `FORBIDDEN`, and by the employer side for a participant that holds the role: succeeds;
  - a `reference` or `title` that contains an amount is refused by the platform money guard (`MONEY_IN_TEXT`);
  - each error code in the table above is returned with its `ERRCODE` and `HINT`.
- **Creator-column tests:** an `UPDATE` of `id`, `tenant_id`, `project_id`, `kind`, `parent_contract_id`, `created_xid` or `created_by_participant_id` raises; an `INSERT` with a forged `created_xid` is overwritten by the trigger; an insert without `app.participant_id` raises; the creator path fails in a later transaction.
- **Column grants:** `pm_app` has `UPDATE` only on `reference`, `title`, `contract_form` and `row_version`, and none on `id`, `tenant_id`, `project_id`, `kind`, `parent_contract_id`, `created_by_participant_id` or `created_xid` (checked from `information_schema.column_privileges`).
- **Aggregate and split tests:** seed a priced domestic subcontract and prove that no dashboard, cost report, earned-value widget, export, search result, notification or audit view for a consultant, PMC, cost consultant or client user contains the price, a sum including it or a count of its priced lines (AC-73). Prove that a WSH table has no money column (the fitness test above) and that a delay attributed to a subcontractor notifies the consultants and the client without any amount (AC-74, AC-75).
- **Foreign-contract writes:** the matrix asserts that an `INSERT` onto, and an `UPDATE` that moves a row onto, a contract the participant is not on both fail (`WITH CHECK`).
- A **cross-contract matrix** test: three contracts on one project (client to main contractor, main contractor to domestic subcontractor, client to cost consultant), each participant tries select, insert, update and delete on each, and the expected rows and errors (`404`, `422`, `403`) are asserted. A pooling test runs it under PgBouncer transaction pooling with one server connection. A test proves that a tenant administrator who is not on a contract cannot read it.

#### Consequences

- **Positive:** the client cannot read downstream subcontract prices even by id. One organisation can hold several appointments. A mechanical, testable rule covers every commercial table.
- **Negative:** four session variables per project-scoped request (Amendment 2 section 1 and its consequences count three, plus `app.participant_id`), one semi-join on commercial lists, and a membership table to keep in step with appointments.
- **Follow-ups:** the spec-edit pass for specs 02 to 07 (list in `docs/product/PARTIES.md` section 6). The policy generator reads the nine class columns. The registry gains the class `CON`.
- **Revisit when:** the performance gate fails, the owner rules differently on the NSC or escrow exceptions, or per-contract encryption is required.

### Amendment 5: one tenant per installation (2026-12-21)

- **Context:** in L-059 the owner decided that clients never share an installation.
- **Decision:** production has one tenant per installation. The tenant column, its keys and its policies stay as they are, because party scope, contract visibility and private rows are built on them. The identity discovery across tenants in Amendment 1 is not extended further.
- **Consequences:** row-level security now mainly separates the companies on one client's projects. That separation keeps its full test obligations. The physical separation of installations protects clients from each other.

### Amendment 6: no escrow bank, and record-only subcontractors (2026-12-22)

- **Context:** in L-055 the owner put escrow out of scope, and in L-061 the owner decided that subcontractors and suppliers have no login.
- **Decision:** the escrow bank bullet of Amendment 4 no longer applies: there is no escrow bank party, access or projection. The classes `subcontractor` and `supplier` join the record-only parties of that amendment. The main contractor enters and submits their records.
- **Consequences:** a record-only organisation has no membership, project seat or session. RULINGS §8 and §14 hold the detailed rules.

### Amendment 7: who manages a record-only employer's attendance devices (2026-12-22)

A record-only organisation has no login, so the project's active main contractor manages its devices (RULINGS section 14). It enrols and approves them only while the employer's participation is active. It sees, suspends and revokes them, the credential included, in every participation status, so a suspended or removed subcontractor's devices can be stopped. Punches from a device whose employer is not active are stored as evidence and flagged `employer_inactive`. A record-only organisation holds no membership: the services refuse it and database triggers back them.

**Known limit until P-CON-1.** Participants do not yet name who appointed them, so a second main contractor on the same project can manage the first one's subcontractor devices. P-CON-1 ties a subcontractor to its appointer and narrows this in the policy and in the trigger `attendance_device_acting_organisation`.

### Amendment 8: routes for a person's own data (2026-12-22)

- **Context:** some data belongs to a person, not to a project or a record, for example the notification feed, preferences and sessions. `decide()` judges a permission against a resource, so a member whose roles are all project roles would be refused their own feed.
- **Decision:** such a route declares `@RequireOwnData(permission)` instead of `@RequirePermission`. The policy guard decides it with `decideOwnData` in `@pm/policy`: an explicit deny on any assignment refuses; otherwise a live membership of the organisation the person acts for allows, with or without a role. The guard reads the membership on each request, and logs the decision as it does for `decide()`.
- **Limits:** the permissions are a closed, typed list (`OWN_DATA_PERMISSIONS`), all baseline permissions of spec 01 section 3.3.1. The routes live under `/v1/me/`, take the person from the principal only, and name no user, member or organisation in path, query or body. An architecture test enforces both. The data is still filtered by the person in the repository and by row security.
- **Consequences:** removing a membership closes these routes at once. A new own-data feature adds its permission to the list, under review.

### Amendment 9: a refused write on a `GRT` table is `403` (2026-12-22)

The write policies of a `GRT` table let only an `active` party with a login write (a marked system job
aside). A refused insert or update reaches the API as SQLSTATE `42501`; a refused delete matches no
row. The first route over a `GRT` table maps `42501` to `403 FORBIDDEN` (the problem rules of
Amendment 2 section 5), never to a `500`, and tests it with a suspended party.

### Amendment 10: conversations are reachable by their members (class `MBR`) (draft)

**Status:** draft, for the leader to accept with slice M21-1a (ADR-0020).

- **Context:** a chat conversation belongs to the people in it, not to a company: a colleague of a
  member must not read it. No existing class says that.
- **Decision:**
  - A new table class `MBR`: `tenant_id` and `project_id`, the canonical `tenant_project_scope`
    policy, and RESTRICTIVE `mbr_membership*` policies `TO pm_app` for every command, each of which
    asks about the signed-in person.
  - A sixth per-request setting, `app.user_id`, bound with the others. Without it no row of the
    class is reachable.
  - Membership is asked through `SECURITY DEFINER` functions owned by the `NOLOGIN` role `pm_chat`,
    which reads through its own tenant-and-project policies (ruling R10). Row security stays forced:
    no `FORCE` exception is made, although ADR-0020 allowed one.
  - The rule who may start a conversation with whom (L-055 j) is held in `@pm/policy` and again by a
    trigger on `chat_member`, which reads the caller from the settings. A test compares the two for
    every pair of party types.
  - In a channel only its administrator adds another person, and only the founder or an
    administrator makes an administrator. A direct message holds both its people from the start and
    is not left. A new member row starts with nothing read, muted or left. Somebody who is not in a
    conversation is told one thing only when they try to add to it: that they do not administer it.
  - A suspended company, or one without logins, writes nothing that reaches others: it opens no
    conversation, and adds, removes or names nobody. Its people still mark what they read and may
    leave.
  - In a channel that holds somebody of the client side, an administrator of a company that is
    neither the client side nor a consultant adds, removes, brings back, names and unnames only
    people of their own company. The consultant and the client side add and remove anyone they may reach. So a
    contractor is never left alone with the client in a channel it could not have started.
  - If every consultant has left such a channel, a contractor reads it but writes again only after
    the client side has written or a consultant is back. Held where messages are written (slice
    M21-2a).
  - A channel's last administrator neither leaves, nor is removed or demoted, before another is
    named, also when two try at once. Somebody who comes back is an ordinary member.
- **What the database does not check:** on reads it asks only for membership, not whether the
  company is suspended or the seat removed. The request does that (`principalFor`), and binds no
  scope for a person who may not act.
- **Consequences:** an administrator with no seat in a conversation cannot read it. Support and
  legal access need their own reviewed route (retention and hold, a later slice). A person who
  moves to another company on the project loses their conversations, as the history was that
  company's seat.
