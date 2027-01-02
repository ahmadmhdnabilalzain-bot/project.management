# Development guide

How to set up, run, test and debug the monorepo locally. The stack is decided in
[ADR-0004](decisions/0004-technology-stack-modular-monolith.md); the quality bar
is [ENGINEERING_STANDARDS.md](ENGINEERING_STANDARDS.md).

## Layout

| Path                 | What it is                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `apps/api`           | NestJS (Fastify) modular-monolith API. See its [README](../apps/api/README.md).                      |
| `packages/contracts` | Zod schemas and route contracts shared by every client; the OpenAPI document is generated from them. |
| `packages/config`    | Shared TypeScript, ESLint and Prettier presets.                                                      |
| `infra/docker`       | `docker-compose.yml` for the local stack and the Postgres role bootstrap script.                     |

## Prerequisites

- **Node.js 26.15.1** (the current LTS line, pinned in `.nvmrc` and `engines`). With nvm: `nvm install && nvm use`.
- **pnpm 12.26.0**, pinned by the `packageManager` field. With Corepack: `corepack enable`. Corepack then selects the right version automatically.
- **Docker** with the Compose plugin: needed for the local stack and for the integration tests (Testcontainers).
- **make** (optional but convenient). Every target is a thin wrapper over a `pnpm` or `docker compose` command.
- **Python 3.13 with the dev packages** for `make governance` (the Render Blueprint validator needs `pyyaml` and `jsonschema`). Install them from the hash-pinned lock file: `python3 -m pip install --require-hashes -r requirements-dev.txt`. `make governance` stops with that one command if they are missing. To change a dependency, edit `requirements-dev.in` and regenerate the lock with `pip-compile --generate-hashes --allow-unsafe --strip-extras -o requirements-dev.txt requirements-dev.in` (pip-tools). Use a virtual environment if your system Python is externally managed.

## One-command setup

```bash
make install dev-up
```

`make install` runs `pnpm install --frozen-lockfile`. `make dev-up` starts the
local stack and waits until every service reports healthy.

Then apply the database migrations and start the API:

```bash
export DATABASE_MIGRATION_URL=postgres://pm_migrator:pm_migrator_dev@localhost:5432/pm
pnpm --filter @pm/api db:migrate

export DATABASE_URL=postgres://pm_app:pm_app_dev@localhost:5432/pm
export DEPLOYMENT_PROFILE=local   # any other profile applies the production guards
pnpm --filter @pm/api dev
```

Check it is up:

```bash
curl -s localhost:3000/api/health     # {"status":"ok"}
curl -s localhost:3000/api/ready     # {"status":"ready","checks":{"database":"up"}}
curl -s localhost:3000/api/openapi.json  # OpenAPI 3.1 document
```

Swagger UI is at <http://localhost:3000/api/docs> in the `local` profile only.

## Local services

`make dev-up` starts these from `infra/docker/docker-compose.yml`. All ports bind
to `127.0.0.1` only, and all credentials in that file are throwaway local
defaults.

| Service   | Host port                 | Purpose                                                            |
| --------- | ------------------------- | ------------------------------------------------------------------ |
| postgres  | 5432                      | Primary database (roles `pm_migrator` and `pm_app`, database `pm`) |
| valkey    | 6379                      | Queues and timers (BullMQ)                                         |
| minio     | 9000 (S3), 9001 (console) | S3-compatible object storage                                       |
| keycloak  | 8080                      | Identity provider, dev mode (admin user `admin`)                   |
| mailpit   | 1025 (SMTP), 8025 (UI)    | Catches outgoing mail                                              |
| gotenberg | 3001                      | HTML to PDF/A (ADR-0017); `renderer` / `renderer_dev_only`         |

`make dev-down` stops the stack and keeps the data volumes. To wipe all local
data, run `docker compose -f infra/docker/docker-compose.yml down -v`.

## Generated documents

The renderer of ADR-0017 is Gotenberg, hardened so that a page can load only the files sent
with it. Its image and flags live in `infra/renderer/compose.yaml`; `make dev-up` runs it and
the integration tests start exactly that definition. It does not convert Office files (its
LibreOffice routes are off).

| To                       | Do                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| Add or change a template | `packages/doc-templates/README.md`                                                              |
| Render from a module     | `apps/api/src/platform/documents/renderer/README.md`                                            |
| See why a render failed  | The job's `DOCGEN_*` code; search the renderer's log for the correlation id (`Gotenberg-Trace`) |

Any deployment that adds the renderer (no Helm chart or `render.yaml` runs it yet) takes its
flags from that file, `HOME` included. Under an assigned user ID, as on OpenShift-like hosts,
`HOME` is otherwise `/`, and Chromium can abort at start when the root filesystem is read-only.

## Database model

- **`pm_migrator`** owns the schema and runs migrations. It is never used by the running API.
- **`pm_app`** is the runtime role. It has no `BYPASSRLS`, owns nothing and cannot run DDL, so row-level security always applies to it.
- **`pm_grant_definer`** is a `NOLOGIN`, `NOBYPASSRLS` role that owns the record-grant functions in the schema `pm_grants` and no table (see Declaring a GRT table). `02-grants.sql` creates it and the schema.
- The roles are created by the files in `infra/docker/postgres/init/` (`01-roles.sql`, then one file per area such as `02-grants.sql`), the same scripts the integration tests run. A real environment provisions them through infrastructure; the first migration grants privileges to `pm_app` and fails loudly if the role does not exist.
- Tenant-owned queries go through `Database.withTenant(tenantId, fn)`, which opens a transaction and binds `app.tenant_id` and `statement_timeout` (from `DATABASE_STATEMENT_TIMEOUT_MS`) for that transaction only. A query with no tenant context returns no rows.

### Request scope and table classes

Tables are classified by the area that owns them, in `<area>.table-classes.ts`, and composed in `apps/api/src/platform/database/table-classes.ts` (one class each: TEN, WSH, GRT, PRV, CON, TND; ADR-0005 Amendments 2 and 4, `docs/design/RULINGS.md` section 2). A table of class WSH, GRT, PRV or CON carries `tenant_id` and `project_id` and these policies: one PERMISSIVE `tenant_project_scope` policy `TO pm_app` (tenant AND project, no OR), plus RESTRICTIVE class policies that are explicitly `TO pm_app`.

- **Binding the scope.** `Database.withScope({ tenantId, projectId, partyOrgId, participantId, principalKeys }, fn)` (`scope-transaction.ts`) sets `app.tenant_id`, `app.project_id`, `app.party_org_id`, `app.participant_id` and `app.principal_keys` once per transaction with `set_config(..., true)`. Only the tenant is required; a setting that is not provided stays unset and every policy helper (`schema/current-scope.ts`) reads it as NULL, so a policy that needs it matches no row. Modules never call `set_config` themselves: the request context builds the scope from the session and memberships, never from a header or body. `withTenant` is `withScope` with a tenant-only scope (one code path) for tenant-level work that needs no project; against a WSH table it sees no rows. `NumberingService.allocateNumber` checks `app.project_id` first and fails with `SCOPE_MISMATCH` (500, a caller bug) when the transaction is not scoped to the project being numbered.
- **Principal keys** are opaque strings (`[A-Za-z0-9_.:-]`, 1 to 128 characters, at most 64) bound sorted and de-duplicated as one comma-separated value; `currentPrincipalKeys` reads them as a text array.
- **Registering a table.** Add it to your area's `<area>.table-classes.ts` in the same PR as its migration (see [How a module plugs in](#how-a-module-plugs-in)). The fitness rules in `test/support/table-class-fitness.ts` then check it against the live catalogue: no OR in any policy; restrictive policies `TO pm_app`; the table exists with the columns its class needs (PRV `owner_org_id`, CON `contract_id NOT NULL`); exactly the canonical `tenant_project_scope` policy, and no second PERMISSIVE policy unless it is on the reviewed policy allowlist (a job role with its own mutation tests). Every public table must be registered, global (the reviewed RLS allowlist) or on `UNCLASSIFIED_PENDING` in `test/support/reviewed-table-classes.ts` (`table-unclassified`); that list only shrinks, and `pending-entry-stale` fires for a line whose table is now classified or gone. GRT, PRV and CON tables must also carry the RESTRICTIVE policy named in `CLASS_RESTRICTIVE_POLICY` (`grt_record_grant`, `prv_owner_org`, `con_contract_party`; `class-restrictive-policy-missing`). `test/table-class-fitness.integration.test.ts` proves each rule fires on a bad table and mutates the real `record_number_counter` policy to show the live check notices.
- **Troubleshooting.** A WSH table that returns no rows is almost always a transaction opened with `withTenant` (or a `withScope` without `projectId`). A failing fitness rule names the table, the rule and the policy.

### One installation, one tenant

Every client has its own installation (ledger L-059), so a database holds one row in `tenants`.

- **The database enforces it.** A trigger on `tenants` refuses a second row (constraint `installation_single_tenant`). The one-row table `installation` says whether this database takes more. It is `false` unless somebody with the schema owner's rights sets it, and no runtime login can read or change it.
- **Processes check it.** Outside the `local` and `demo` profiles, the API, the relay and the worker ask at startup and every 5 minutes. On a bad answer they refuse to start, or stop with exit code 1. They learn only `none`, `one` or `many`.
- **More than one tenant, for local work or a demo only:** run `update installation set multiple_tenants_allowed = true` as `pm_migrator`. A demo deployment gets this from `migrate.mjs`, and the integration tests from `applyAllMigrations`.
- **An existing local database** needs the new role before the migration runs: run `create role pm_installation_definer nologin; grant pm_installation_definer to pm_migrator;` as the Postgres superuser, or recreate the database volume.
- The first-administrator function needs one more: `create role pm_provisioning_definer nologin; grant pm_provisioning_definer to pm_migrator;`. The command itself: [first administrator](runbooks/first-administrator.md).

| Log code                            | Meaning                                                   | What to do                                                                                                                          |
| ----------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `INSTALLATION_HAS_MANY_TENANTS`     | The database holds two or more tenants                    | Check that `DATABASE_URL` points at this client's database. If it does, restore the last backup with one tenant, or contact support |
| `INSTALLATION_ACCEPTS_MANY_TENANTS` | The database is set to take a second tenant               | As the schema owner: `update installation set multiple_tenants_allowed = false`                                                     |
| `INSTALLATION_UNVERIFIED`           | The check could not run; the message carries the SQLSTATE | Check that the database is reachable and fully migrated                                                                             |

While a process serves, `INSTALLATION_UNVERIFIED` is logged, the readiness body shows `installation: down` (the status stays `ready`), and the check runs again; only the first two stop it.

The migration that adds the guard refuses a database that already holds two tenants, and changes nothing. This includes a local or demo database: back up what you need, then either recreate the database (`docker compose ... down -v` locally, a new Neon database for the demo) and migrate it again, or delete the extra tenant and its records as a superuser first. A demo database is opted in only after its migrations have run.

`pm_migrator` is an inheriting member of `pm_installation_definer`, so the count policy lets it read every tenant row too. It owns the table, so this gives it nothing it could not already take.

### Declaring a GRT table

A GRT table holds records that only the organisations granted on them may see (ADR-0005 Amendment 2 section 4): a submittal, a meeting, a document revision. Who is granted is stored in `record_party_grant` (class WSH, readable by every party of the project, writable only by two `SECURITY DEFINER` functions). A module declares a GRT table in three steps and writes no policy SQL by hand.

1. **Schema.** The table needs `id`, `tenant_id` and `project_id` (all `uuid NOT NULL`). Spread `grtPolicies(table, 'record_type')` from `platform/grants` into its extra config and enable row-level security. The record type is lowercase snake_case, at most 63 characters, and is unique across modules. The helper generates the three policies: the PERMISSIVE `tenant_project_scope`, the RESTRICTIVE `grt_record_grant` (the calling organisation must hold a grant on this record), and `grt_definer_scope` (lets the grant functions see the record).

   ```ts
   export const submittals = pgTable(
     'submittals',
     {
       id: uuid('id').primaryKey(),
       tenantId: uuid('tenant_id').notNull(),
       projectId: uuid('project_id').notNull() /* ... */,
     },
     (table) => [...grtPolicies(table, 'submittal')],
   ).enableRLS();
   ```

2. **Migration.** Generate it with `pnpm --filter @pm/api db:generate`, then add `grtDeclarationSql('submittals', 'submittal')` at the end (it prints `FORCE ROW LEVEL SECURITY` and `SELECT public.grt_declare_table('submittals'::regclass, 'submittal');`) and `GRANT` the table rights to `pm_app` as usual. `grt_declare_table` verifies the table is empty (declare it in the migration that creates it), has the columns, the forced RLS and the three policies, and fails the migration if not. It gives `pm_grant_definer` a column-level `SELECT (id, tenant_id, project_id)` and installs the deferred trigger `grt_originator_required`, which registers the record type and fails a commit when a record has no `originator` grant.
3. **Registry.** Add the table to `TABLE_CLASSES` as `'GRT'`. The fitness rules then check the declaration, the policies (scope, class, definer and the three write checks), and that `grt_record_grant` is not a trivial predicate (`class-restrictive-policy-trivial`).

**Creating a record.** Inside `withScope` for the project and the acting organisation, generate the id in application code, `INSERT` the row **without `RETURNING`**, then call `RecordGrantService.grant(tx, actor, { recordType, recordId, orgId, grantRole: 'originator' })` for the creating organisation. The restrictive policy hides a row from its own inserter until the grant exists, and `RETURNING` reads it back through that policy, so it fails with a row-level-security error. Grant the other parties (`addressee`, `reviewer`, `copy`) in the same transaction. A seed loader does the same.

**What the functions check.** `grant_record_access` takes the tenant, project and calling organisation from the transaction (never from an argument), needs a `READ COMMITTED` transaction and a caller that is itself `active` on the project with a login, and checks that the record exists in this project, that the caller holds the `originator` grant on it (or the record has no grant yet and the caller makes itself the originator), and that the grantee is a participant of the project (`invited` or `active`) that can log in (its participation has `access_mode` `user`; subcontractors and suppliers are record-only, L-061, so grant the main contractor who acts for them). `revoke_record_access` needs the `originator` grant too and never removes the last originator. A caller that holds no grant on a record gets the same "not found" as for a record that does not exist. Both take a per-record advisory lock (which is why a stricter isolation level is refused: its snapshot predates the lock), return whether anything changed, and are called through `RecordGrantService`, which writes the audit event in the same transaction (the functions write none, so `record-grants.architecture.test.ts` fails on any other caller). **Who reads.** The policy `grant_live_reader` on the store lets only an organisation that takes part as `active` or `suspended`, with a login, read a grant, and so any GRT record. `invited` (nobody is seated yet) and `removed` read nothing, and an invited party's grants work from the moment it accepts. A table that looks empty to its grantee: check the participation first.

**When a party leaves**, its records must first be handed over: see [party hand-over](design/party-hand-over.md).

A grant gives sight of a record, not the right to act on it: what the party may do with it is the policy service's decision.

**Who writes.** The database backs that decision with three restrictive policies on every GRT table (`grt_writer_insert`, `_update`, `_delete`; `grtPolicies` includes them). Only a party that takes part as `active`, with a login, may write; a suspended party reads and does not write. A refused insert or update fails with `42501`; a refused delete matches no row. A job that writes for the system calls `markSystemWriter` inside its transaction, as the workflow timer tick does, so that a deemed outcome still falls due. Only the files listed in `system-writer.architecture.test.ts` may do so.

**GRT satellite tables.** The GRT workflow tables hold rows about another record, so they follow that record's grants and are not declared with `grt_declare_table`. They are listed in `GRT_SATELLITE_TABLES` (`apps/api/test/support/grt-class-fitness.ts`), and the fitness rule checks that each policy ties the caller's grant to the row's `tenant_id`, `record_type` and `record_id`.

**Troubleshooting.** A refusal carries a custom SQLSTATE of class `GR` and the service maps it to a stable problem code: `GR004` record not found or no grant on it (404), `GR005` caller holds a grant but does not control the record (403), `GR014` caller is not `active` on the project with a login (403), `GR006` grantee is not a participant (422 `REFERENCE_INVALID`), `GR007` grantee holds another role (422 `GRANT_ROLE_CONFLICT`), `GR008` last originator that is `active` or `suspended` with a login (422 `LAST_ORIGINATOR`), `GR012` record-only grantee (422 `RECORD_ONLY_PARTICIPANT`). Ending an appointment (removed, soft-deleted, deleted or moved) revokes all the organisation's grants on the project unless another of its appointments there is `active` or `suspended` with a login, so grants that vanished after a change to a participant are expected. `GR015` refuses that change while the organisation is the only originator of a record (`ParticipantService.remove` answers `RECORDS_TO_HAND_OVER`). `GR018` refuses a grant of a named-person record to a developer or consultant that does not employ the person (422 `REFERENCE_INVALID`, [named-people privacy](design/named-people-privacy.md) section 3). A timer on a contract step that fails or parks with `NO_ACCESS` means the appointment it runs under no longer counts (`WF001` from the work-item functions, whose message names the step). `GR001`, `GR002`, `GR003`, `GR009` and `GR013` (the transaction is stricter than `READ COMMITTED`) are caller bugs (500): the transaction was not scoped with `withScope` (project and party), an argument was malformed, the record type was never declared, or the record was inserted without an originator grant. A table that returns no rows to its own originator usually has no `grant` call in the inserting transaction, or runs under a scope with no `partyOrgId`. `role "pm_grant_definer" does not exist` or `schema "pm_grants" does not exist` while migrating means the database was created without `02-grants.sql`.

### Project structure

Every project has two trees (spec 01 §4.3): the work breakdown (`wbs_nodes`, node types `project`, `package`, `activity`) and the location breakdown (`location_nodes`, spec 01 `lbs_node`, node types `plot`, `zone`, `building`, `floor`, `unit`). Records hang off node ids. The code is in `apps/api/src/modules/project-structure`, the shared types and nesting rules in `packages/contracts/src/project-structure`.

- **Shape.** Each node has a `parent_id`, a `code` and a materialised `path` of codes such as `/P/Z1/B1/L3`. The policy service takes a location scope in exactly that form: a grant on `/P/Z1` covers the node and everything below it. Codes are 1 to 32 characters from `A-Z a-z 0-9 . -`, case-sensitive, unique among live siblings. A tree is at most 32 levels deep.
- **Why text paths, not `ltree`.** Neon documents `ltree` as available (`CREATE EXTENSION IF NOT EXISTS ltree;`, <https://neon.com/docs/extensions/ltree>, read 2026-12-07), so availability is not the reason. Two measured reasons: `ltree` treats `.` as a label separator (`'3.2.1'::ltree` is three labels), so WBS codes like `3.2.1` would need an encoding; and none of its comparison and subtree functions is leakproof (`select proname, proleakproof from pg_proc where proname like 'ltree_%'`, PostgreSQL 16), so under row-level security the planner cannot use them as index conditions. Text paths with a `(project_id, path text_pattern_ops)` index have a leakproof prefix predicate, `starts_with(path, '/P/Z7/')`.
- **Do not use `LIKE` for subtree queries.** `LIKE` is not leakproof either: on a 21,000-row tree the same subtree query was a sequential scan (7.4 ms) with `LIKE` under RLS and a bitmap index scan (0.4 ms) with `starts_with`. The integration test `project-structure-index.integration.test.ts` runs `EXPLAIN` and fails on a sequential scan.
- **Integrity.** The parent must be in the same tenant and project (a composite foreign key on `(tenant_id, project_id, parent_id)`). The service enforces the nesting table, cycle freedom, and a free path (hence a unique sibling code) under a per-project advisory lock, and the database backs it with a unique live path per project, a single WBS root, and check constraints on type, code, path and depth. A move or a rename rewrites the paths and depths of the whole subtree in the same transaction.
- **Archive, not delete.** `archiveNode` sets `deleted_at` on a leaf. A node with live children is refused (`HAS_CHILDREN`). An archived node leaves every read and frees its code.
- **`wbs_nodes.cost_code_id`** is a plain `uuid` with no foreign key: `cost_code` belongs to spec 07 and does not exist yet. The migration that creates it adds the foreign key.
- **Troubleshooting.** A failed operation throws `ProjectStructureError` with a stable `reason` (`NESTING_NOT_ALLOWED`, `CYCLE`, `DUPLICATE_SIBLING_CODE`, `PARENT_NOT_FOUND`, `HAS_CHILDREN`, ...). A node of another tenant reads as `NODE_NOT_FOUND`. Structure changes log `Structure node created`, `moved`, `renamed` or `archived` with `fromPath`, `toPath` and `actorUserId`. There is no HTTP layer yet.

## How a module plugs in

R1 is built by many workers at once, so every module adds its own files and edits at most one sorted line in each shared registry. A parallel PR that adds another module then conflicts on a line that is easy to resolve, and a test catches a mistake. Do not set `merge=union` on any registry file: a union merge can silently produce a duplicate or broken line.

| Part           | Your files (new)                                                                                                                                                                                                                                                      | The one shared line you add (sorted)                                                                                                                                                                                                                                                     | Guard test                                                                                                                                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| API module     | `apps/api/src/modules/<module>/<module>.module.ts`, its controllers, services and repositories                                                                                                                                                                        | An import line and an array entry in `apps/api/src/modules/registry.ts`. Only the `MODULES` array is kept sorted (by class name), not the import lines. A dynamic module built from config (wired conditionally in `app.module.ts`) is listed instead in `DYNAMIC_MODULES` with a reason | `registry.test.ts`: array sorted, no duplicate, and every `*.module.ts` in the tree, nested directories included, is in `MODULES` or `DYNAMIC_MODULES`. The failure names the file's path                                                                          |
| Table classes  | `apps/api/src/modules/<module>/<module>.table-classes.ts` exporting `tableClasses` (`Record<table, class>`, one class per table)                                                                                                                                      | An import line and an entry in `TABLE_CLASS_AREAS` in `apps/api/src/platform/database/table-classes.ts` (alphabetical by area)                                                                                                                                                           | `table-classes.test.ts`: sorted, every file composed, and composition throws at load when two areas claim one table                                                                                                                                                |
| Contracts      | `packages/contracts/src/<module>/` with an `index.ts`: routes, schemas, problem codes (`<NAME>_PROBLEM_CODES`) and events                                                                                                                                             | One `export * from './<module>/index.js';` line in `packages/contracts/src/index.ts` (alphabetical)                                                                                                                                                                                      | `barrel.test.ts`: sorted, no duplicate, no folder left out, no problem code defined twice                                                                                                                                                                          |
| Web route      | `apps/web/src/features/<module>/route-entry.ts` exporting `routeEntry` (`scope: 'project'` mounts under `/projects/$projectId/`, `scope: 'app'` at the root) and a lazy route file `route.lazy.tsx`                                                                   | None: `features/*/route-entry.ts` is discovered by glob                                                                                                                                                                                                                                  | `route-entries.test.ts`: a route entry has only `import type` statements (a bare `import './page'` fails too), so the page stays in its lazy chunk                                                                                                                 |
| Web navigation | `apps/web/src/features/<module>/nav-entry.ts` exporting `navEntry` with `scope: 'app'` or `scope: 'project'` (a project entry writes `to: '/projects/$projectId/<path>'`, and the side navigation fills in the current project and hides the entry outside a project) | None: discovered by glob                                                                                                                                                                                                                                                                 | `frame.test.tsx` (duplicate id throws), `side-nav-project-scope.test.tsx` (a project link is `/projects/<id>/...`, never a literal `$projectId`), `navigation-links.test.ts` (every nav `to` and every `to="/..."` literal in the source is a route of the router) |
| Web strings    | `apps/web/src/locales/en/<module>.json` and `apps/web/src/locales/ar/<module>.json`, and a `locale-types.ts` that merges the namespace type into `LazyNamespaces`                                                                                                     | None: discovered by glob. Only the shell owns `common.json`                                                                                                                                                                                                                              | `locale-parity.test.ts` covers every discovered namespace. `locale-files.test.ts` fails when a file other than the shell reads `common.json`                                                                                                                       |

Tests sit beside the code (`*.test.ts` next to the file). Integration tests that need the database go in `apps/api/test/<module>/`. A new table also needs its migration and its fitness entry (see [Request scope and table classes](#request-scope-and-table-classes)).

## Run, test and check

| Task                           | Command                                  |
| ------------------------------ | ---------------------------------------- |
| Lint (ESLint + Prettier check) | `make lint` or `pnpm lint`               |
| Type-check                     | `make typecheck` or `pnpm typecheck`     |
| All tests (unit + integration) | `make test` or `pnpm test`               |
| Unit tests only (no Docker)    | `pnpm --filter @pm/api test:unit`        |
| Integration tests only         | `pnpm --filter @pm/api test:integration` |
| Build                          | `make build` or `pnpm build`             |
| Format files                   | `pnpm format`                            |
| Everything CI runs             | `make check`                             |

**`pnpm test` (and `make test`, `make check`) needs Docker.** The integration
tests use Testcontainers to start a throwaway Postgres, and they deliberately do
not skip when Docker is missing: a silent skip would hide a broken tenant
isolation check. They do not touch the `make dev-up` database. With no Docker,
run `pnpm --filter @pm/api test:unit` and rely on CI for the integration tests.

## CI security checks

These jobs close threat-model gap T-34 (decision D-15). They run next to the
eight required jobs and are **not required checks yet**; the leader adds them
once they are stable. Tool versions and checksums are pinned in
`.github/workflows/ci.yml` and `.github/workflows/codeql.yml`.

| Job                                           | Runs on                                              | Blocks                                                                                                                                                                                                                                                                                                                           | Run locally                                                                                                                                                           |
| --------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dependency-audit` (ci.yml)                   | PR, push to `main`                                   | HIGH or CRITICAL advisories in `pnpm-lock.yaml`. Lower severities are printed, not blocking.                                                                                                                                                                                                                                     | `pnpm audit --audit-level=high`                                                                                                                                       |
| `dependency-review` (ci.yml)                  | PR only                                              | New dependencies with a HIGH+ advisory, or an AGPL, GPL or SSPL licence (the code is proprietary, L-021).                                                                                                                                                                                                                        | Not possible: needs GitHub's dependency graph. Check licences with `pnpm licenses list`.                                                                              |
| `codeql` (codeql.yml)                         | PR, push to `main`, weekly                           | Alerts from the `security-extended` JavaScript/TypeScript queries. Results also appear under Security, Code scanning.                                                                                                                                                                                                            | Not practical: use the CodeQL CLI only to reproduce one alert.                                                                                                        |
| `images` (ci.yml)                             | PR (code changes), push to `main`                    | Fixable HIGH or CRITICAL findings in the four images we ship.                                                                                                                                                                                                                                                                    | See [The images we ship](#the-images-we-ship).                                                                                                                        |
| `sbom` (ci.yml)                               | push to `main`                                       | Nothing. Uploads a CycloneDX SBOM (`sbom-cyclonedx`) as a workflow artifact kept 30 days.                                                                                                                                                                                                                                        | `trivy fs --format cyclonedx --output sbom.cdx.json .`                                                                                                                |
| `image-scan-dev-stack` (images-dev-stack.yml) | when the compose file or the scan changes, and daily | **Nothing (informational, never a required check).** Scans the third-party dev-stack images in `infra/docker/docker-compose.yml` for fixable HIGH or CRITICAL findings, uploads SARIF to code scanning (one category per image) and writes a per-image count table to the job summary. A pull or scan error still fails the job. | `docker compose -f infra/docker/docker-compose.yml config --images` lists the images; scan each with `trivy image --severity HIGH,CRITICAL --ignore-unfixed <image>`. |

When a job fails:

- **`dependency-audit`:** run `pnpm why <package>` to find the parent, upgrade it or add an `overrides` entry (`pnpm-workspace.yaml`) in a reviewed PR. Never lower `--audit-level` to get green.
- **`dependency-review`:** the job summary names the package and licence or advisory. Replace the dependency. A licence exception needs an ADR.
- **`image-scan-dev-stack`:** it never blocks. Read the job summary and the code-scanning alerts (tool Trivy). Findings clear when Dependabot proposes a rebuilt image digest. Bump the pinned tag and digest deliberately in a reviewed PR.
- **`images` (scan step):** the log names each package, the installed version and the fixed version. Bump the base image (tag and digest) or the dependency. See [Image scanning policy](#image-scanning-policy) for the only allowed exception.
- **`codeql`:** open the alert under Security, Code scanning. Fix it, or dismiss it with a written reason.
  A **neutral** `CodeQL` check with "configuration not found" means `main` holds results
  under a category that the pull request did not upload. The `/language:javascript-typescript`
  one is left over from the first version of the workflow, which set it explicitly. Delete it
  once, under Security, Code scanning, Tool status. Moving or renaming an upload leaves the
  same kind of leftover.

Compose images are pinned by tag **and** `sha256` digest (the multi-arch index
digest). To bump one, pick the new tag, read its index digest from the registry
(`docker buildx imagetools inspect <image>:<tag>`), update both in
`infra/docker/docker-compose.yml`, and let `image-scan-dev-stack` report on it. Dependabot
(`docker-compose` ecosystem, weekly) proposes these bumps. Trivy's version is
pinned in the Makefile (`TRIVY_VERSION`) and must match `ci.yml`.

### Tool downloads

gitleaks, actionlint, helm, kubeconform and Trivy come from their release pages, so
every workflow fetches them through `.github/actions/fetch-tool`
(`scripts/ci/fetch_tool.py`):

- the SHA-256 pinned in the workflow is checked on every run, cache hit or not;
- 403, 429, 408, server and network errors and a body shorter than its `Content-Length`
  are retried (five attempts, waits of 5 to 60 seconds); any other status fails at once,
  and so does a complete download with the wrong checksum, which is never retried;
- a cached file with the wrong checksum is reported as a warning and downloaded again;
- the verified file is cached under tool name, version and checksum. A pull request can
  only write caches that it alone can read, so it cannot change what `main` restores;
- `compose-images` (images-dev-stack.yml) fetches Trivy before the matrix scans start, so they find it cached.

To bump a tool, change its `_VERSION` and `_SHA256` together.

`dependency-review` uses the action's `deny-licenses` option, which upstream has
deprecated for possible removal in a later major release (see
[actions/dependency-review-action#938](https://github.com/actions/dependency-review-action/issues/938)).
The replacement is a config file (`config-file:`) with an `allow-licenses` list
of the licences we accept. Switch when the option is removed or when the
approved-licence list is decided.

### Which CI jobs run on a pull request

Most pull requests change only documents, and CI capacity is limited, so a
`changes` job (`scripts/ci_changes.py`, in `ci.yml`) diffs
the PR against its base and gates the heavy jobs. No third-party action is used.

| Flag   | True when                                                                                                                                                                                                                                                                                                                                                             | Jobs it gates                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `code` | any changed file is not a document: a document is any `*.md`, or an inert asset (`.txt`, `.svg`, `.png`, `.jpg`, `.gif`, `.webp`, `.pdf`, `.csv`) under `docs/`. YAML, JSON and any unknown type under `docs/` count as code, because prettier checks them, and so does every document that code or a test reads (`TEST_READ_DOCS`; a test fails when one is missing) | `lint`, `typecheck`, `test`, `build`, `images` (CodeQL filters documents in its own trigger) |
| `deps` | a `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml` changed anywhere                                                                                                                                                                                                                                                                                          | `dependency-audit` (also runs when `code` is true)                                           |
| `helm` | anything under `infra/helm/`, `scripts/tests/check_helm*`, `.github/workflows/`, `.github/actions/`, or the `Makefile` changed                                                                                                                                                                                                                                        | `helm-check`                                                                                 |

`markdown-lint`, `governance`, `secret-scan`, `workflow-lint` and
`dependency-review` always run. Pushes to `main` and scheduled runs set every
flag, so nothing is skipped there.

On a pull request, a newer push cancels the older run. Every other run has its own
concurrency group per commit, so each commit on `main` gets a full result. A group
shared by `main` would not be enough, because GitHub replaces a pending run in it.

The gate **fails closed**. GitHub counts a job skipped by `if` as a pass for a
required check, so a wrong skip would let an unchecked change merge. Each gated
job therefore runs unless `changes` succeeded _and_ said the group is not
needed: `!cancelled() && (needs.changes.result != 'success' || <flag> != 'false')`. Comparing with `!= 'false'` means an empty or unknown output also runs the job.
An empty diff counts as code, `git diff` runs with `--no-renames` (a file moved
into `docs/` still shows its deleted code path), and any error in the script
makes the gated jobs run. Job ids never change, so required checks still report.
Run `python3 -m unittest scripts/tests/test_ci_changes.py` to test the rules.

### What `secret-scan` scans

`secret-scan` (gitleaks 8.30.1) scans by event, because gitleaks' default scope
is `git log -p --all`, which covers every fetched branch. A false positive on one
open PR's branch would then turn the required check red on every other PR.

- **Pull request:** only the PR's own commits, `base.sha..head.sha`.
- **Push to `main`:** the full history of `main` only, never other branches.

A secret committed to a PR and then removed in a later commit is still found,
because the PR's commits are scanned, not its final tree. Rotate it, then clean
the history. Never add an allowlist entry for a real secret.

### Base image pins

The shipped Dockerfiles pin their base images in literal `FROM` lines, because
Dependabot (`docker` ecosystem) does not read `ARG` references.
`scripts/check_image_pins.py` (in `make governance` and the CI `governance` job)
requires every copy of the Node, Keycloak and Caddy pins to be identical, and
`.nvmrc` to match both the Node version and `engines` in `package.json`. A bare or
non-numeric tag of these images (`node`, `node:lts-slim`) is refused. A Dependabot bump that leaves a copy behind fails
on purpose. Finish it by hand in the same PR:

- **Node:** `.nvmrc`, `engines` in `package.json`, and the version in this guide.
- **Caddy:** `CADDY_IMAGE` in `.github/workflows/ci.yml`.
- **Keycloak:** the image in `infra/docker/docker-compose.yml`.

### Dev-stack version pins

Postgres and Keycloak majors are upgraded by hand, together with everything that
depends on them. Dependabot ignores major bumps of those two images (names in
`.github/dependabot.yml` follow the
[Dependabot options reference](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference):
`postgres` and `keycloak/keycloak`, the repository name without the registry
host). A Keycloak major also changes the realm import in
`infra/docker/keycloak/import/`.

**Postgres minor and patch bump policy.** `scripts/check_postgres_pin.py` (part
of `make governance` and the CI `governance` job) compares the tag of the
`postgres` image in `infra/docker/docker-compose.yml` with `POSTGRES_IMAGE` in
`apps/api/test/support/postgres-image.ts`, ignoring the `@sha256:` digest. Every
integration-test harness imports that constant. The check fails (exit 1) when
the tags differ, and exits 2 when a pin cannot be read or when another file
under `apps/api/test` pins its own `postgres:<tag>`. The image that is deployed
(`infra/render/admin/Dockerfile`) must carry the compose file's whole reference, tag and digest; a
new digest goes into both files.

So a Dependabot minor or patch bump of the compose tag (for example
`18.7-alpine` to `18.8-alpine`) fails `governance` until the test constant is
changed to the same tag. To bump, in one PR:

1. Change the compose tag and its digest (`docker buildx imagetools inspect postgres:<tag>`).
2. Change `POSTGRES_IMAGE` to the same tag.
3. Check the deployment targets that name the Postgres version (the demo and the
   client deployment notes) and change them in the same PR.
4. Run `make governance` and the integration tests.

A different major (for example 18 to 19) is never a bump PR: it needs an ADR,
a migration check and the same change in every place above.

### Image scanning policy

- `image-scan-dev-stack` covers third-party, dev-only images that we never ship. Their findings clear only when upstream rebuilds and change daily, so the job reports and never blocks. It must not be added to the required checks.
- The `images` job scans the images **we build and ship**. It blocks on HIGH or CRITICAL findings that have a fix available (`ignore-unfixed`).
- An exception is allowed only as an entry in `.trivyignore.yaml` with a `statement` (the reason) and an `expired_at` date at most 30 days out. A bare `.trivyignore` list is not allowed. A vulnerability entry also lists the files it covers in `paths`, literally (no globs), and each id appears once. `scripts/ci/check_trivyignore.py` enforces all of this in the `images` job, and fails on an expired entry until it is removed.
- Stages that run `apk upgrade`, and the `os-fixes` stage of the Keycloak image (`dnf upgrade`), are never taken from the build cache (`no-cache-filter` in `scripts/ci/docker-bake.hcl`), so a newly published fix arrives with the next build.
- The `images-weekly` workflow (Mondays, or run it by hand from the Actions tab) builds and scans `main` with the same steps, so that a new CVE shows without a code change.
- `sbom` shows as _skipped_ on pull requests because it runs only on pushes to `main`: one SBOM per merged commit. Its artifact appears on the `main` run.

### The images we ship

`scripts/ci/docker-bake.hcl` is the one list of them: API, web, auth edge and
Keycloak. The `images` job builds all four from a clean checkout and runs
`scripts/ci/smoke_images.py`, then `scripts/ci/scan_images.sh`, on the same build. A test fails if a `Dockerfile` under `apps/` or
`infra/` has no bake target.

The smoke test fails when:

- the Neon role scripts (`infra/neon/*.sql`) fail when run, or re-run, by a database owner that is not a superuser;
- `node migrate.mjs` in the API image cannot apply every migration;
- the relay's login (`pm_relay`) cannot log in or read the outbox after the migrations (the shipped relay must also publish an outbox event);
- the API image does not refuse to serve with the migrator's login, or with a login that merely inherits it;
- the API or web image does not become healthy as an arbitrary non-root uid (group 0) with a read-only root filesystem and no capabilities;
- `/api/health` or `/api/ready` through the web edge is not healthy, the app shell or its asset is not served, or a missing `/assets/` file is not a 404;
- Keycloak does not serve the demo realm through the auth edge, or the auth edge exposes an admin path.

Object storage is configured with placeholder values and is not started: nothing
calls it at start-up. Run it all locally (needs Docker):

```bash
docker buildx bake -f scripts/ci/docker-bake.hcl --load
python3 scripts/ci/smoke_images.py
scripts/ci/scan_images.sh pm-api:ci pm-web:ci pm-auth-edge:ci pm-keycloak:ci   # needs trivy
```

On failure the script prints the last log lines of every container it started,
then removes only those containers. Pushes to `main` write the build cache and
pull requests only read it.

### Private-repo fallback

The repo is public until the build is finished (L-008). `dependency-review` and
`codeql` use GitHub code scanning and the dependency graph, which need GitHub
Advanced Security on a private repo. If the repo goes private without it, replace
them (this is not implemented yet):

- `codeql` with Semgrep Community Edition (`semgrep scan --config p/typescript --config p/security-audit --error`), which runs without a GitHub licence.
- `dependency-review` with `osv-scanner` on `pnpm-lock.yaml` for advisories, plus a licence check with `pnpm licenses list --json` against the same AGPL, GPL and SSPL deny list.

`dependency-audit` and `sbom` need no GitHub licence and keep
working unchanged.

## Migrations

Migrations are forward-only SQL files in `apps/api/drizzle/`, reviewed like code (Standards §8).
Many slices add migrations in parallel, so a slice never claims a number. It writes a **draft**,
and the leader numbers it at merge.

### Add a migration (a slice author)

1. Write the SQL as `apps/api/drizzle/drafts/<slice-id>.sql`. The slice id is the id in the
   build plan and must match `^(P-[A-Z0-9]+|M\d{2}-\d+[ab]?)$` (`M02-4a`, `P-CAT`). Statements are
   separated by `--> statement-breakpoint`, as in a numbered migration.
2. If you changed the Drizzle schema in `apps/api/src/platform/database/schema/`, let drizzle-kit
   write the `CREATE TABLE` for you, then move it into the draft. Take **only the SQL**; discard
   the number, journal entry and snapshot it made:

   ```bash
   pnpm --filter @pm/api db:generate --name draft_tmp
   mv apps/api/drizzle/00*_draft_tmp.sql apps/api/drizzle/drafts/<slice-id>.sql
   git checkout -- apps/api/drizzle/meta && git clean -fq apps/api/drizzle/meta   # drop its journal entry and snapshot
   git status --short apps/api/drizzle   # only drafts/<slice-id>.sql (and your schema) may differ
   ```

3. Review the SQL. Add `GRANT`s for `pm_app` on any new table and a rollback or restore note. A
   draft must not depend on another draft: a slice that needs another slice's tables waits for
   it to merge.
4. Run the tests. The test harness (`applyAllMigrations` in `apps/api/test/support/`) applies every
   numbered migration and then every draft in slice-id order (digits compare as numbers, so
   `M02-4a` runs before `M02-10`). Your branch is green on its own, with no number.
   A database that a test creates itself is copied from `template1`, where `startPostgres` puts
   the area schemas of the init scripts (`pm_grants`); without them, migrating it fails.

While a draft waits, the check that the TS schema equals the latest snapshot
(`schema-snapshot.test.ts`) leaves out the tables the draft creates or alters (`CREATE TABLE` and
`ALTER TABLE`, RULINGS §11). Every other table must still match, and a draft that names a table the
TS schema does not define fails the test, naming it. So a slice that changes a table must say so
with an `ALTER TABLE` or `CREATE TABLE` in its draft.
The snapshot step also forgets those tables before it runs drizzle-kit, so a draft that renames or
replaces columns never stops at drizzle-kit's interactive "renamed or created?" prompt.
If a draft changes only a table's policy (`ALTER POLICY`), name the table with a no-op
`ALTER TABLE ... ENABLE ROW LEVEL SECURITY` line, as `ALTER POLICY` alone does not mark it as altered.

A branch adds a draft **or** a numbered migration, never both. `drafts/` holds only its
`README.md` on `main`. `make governance` and CI enforce both, and a draft file whose name is not a
slice id.

### Renumber at merge (the leader)

Migration PRs merge one at a time. On the PR branch, with a clean working tree:

```bash
git merge origin/main
scripts/renumber_migrations M02-4a                  # or: --name document_register
pnpm --filter @pm/api exec vitest run src/platform/database/migrations-journal.test.ts
git add -A && git commit -m "chore: renumber migration M02-4a"
```

`scripts/renumber_migrations` moves the draft to the next `NNNN_<name>.sql` (`<name>` is the slice
id in snake case unless `--name` is given), appends the journal entry with `when` equal to the
previous entry plus one (drizzle's migrator skips an entry whose `when` is older than the last
applied one), and writes the snapshot. It prints each file it changed. It refuses on a dirty
tree and changes nothing, and running it again after success prints "nothing to do".

Snapshots are not read by the migrator. They are read by `drizzle-kit generate`, which diffs the
Drizzle schema against the latest one, so each new migration still gets a snapshot: the state of
the Drizzle TS schema chained to the previous snapshot. The script computes it by running
`drizzle-kit generate` in a throw-away copy of the folder (it needs no database). If drizzle-kit
cannot decide without a prompt (for example a renamed table), the script stops with nothing
changed; run `pnpm --filter @pm/api db:generate` by hand to answer it.

If a draft fails in the harness, the error names the slice (`draft migration M02-4a failed`) and
the Postgres error is its cause. Production never applies drafts: `infra/render/migrate.mjs` and
the image read the journal only, and `drafts/` is empty on `main`.

### Generated migrations (platform work)

A change that is not a slice (a platform fix the leader numbers directly) can still use the
generated flow, on a branch that adds no draft:

```bash
# 1. Edit the schema in apps/api/src/platform/database/schema/
# 2. Generate the SQL migration
pnpm --filter @pm/api db:generate --name <short_description>
# 3. Review the SQL. Add GRANTs for pm_app on any new table, and a rollback/restore note.
# 4. Apply it as the owner role
DATABASE_MIGRATION_URL=postgres://pm_migrator:pm_migrator_dev@localhost:5432/pm \
  pnpm --filter @pm/api db:migrate
```

Never edit a migration that has been applied anywhere. Add a new one instead.

A new tenant-owned table needs a `tenant_id` column, an index on it, RLS
**enabled and forced**, a tenant policy, a `GRANT` to `pm_app`, and a
cross-tenant test. Template for the SQL (append it to the generated migration):

```sql
ALTER TABLE "<table>" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "<table>" FORCE ROW LEVEL SECURITY;
-- CREATE POLICY ... is generated from the Drizzle schema (see projects.ts)
GRANT SELECT, INSERT, UPDATE, DELETE ON "<table>" TO "pm_app";
```

`FORCE` makes the table owner (`pm_migrator`) subject to the policies as well,
so the owner sees no tenant rows without a tenant context. Consequences:

- Provisioning tenants and seeding fixtures needs a privileged role (the Postgres superuser locally; a dedicated provisioning role will arrive with tenant onboarding), never `pm_app` or `pm_migrator`.
- A **cross-tenant data migration** (backfill, merge, repair) needs a role that has been explicitly granted `BYPASSRLS` for that operation, reviewed in the PR and revoked afterwards.
- An integration test (the RLS fitness function) fails if any application table lacks `ENABLE` and `FORCE` RLS (with or without a `tenant_id` column), or if any policy's `USING` or `WITH CHECK` does not reference `app.tenant_id`. The only exemption is the reviewed allowlist at the top of that test, with a reason per entry.

### Tenancy model

Tables: `users`, `organisations`, `memberships`, `participants`, `project_members`,
`project_member_roles` (spec 01 §3, §4.2, §5.5), all tenant-owned with forced RLS.
Code: `apps/api/src/modules/tenancy/`; contracts: `packages/contracts/src/tenancy/`.

- An **organisation** has a legal name (English required, Arabic optional), party types (at least one of the 22 types of the party catalogue v2, `packages/contracts/src/tenancy/party-catalogue.ts`, described in `docs/product/PARTIES.md`; each type has a class, a tier and the access modes it allows, `user` (login) or `record_only`) and an optional parent in the same tenant.
- A **user** is a person who logs in (`identity_id` is the login subject, null until first sign-in). Labourers are not users (R-20).
- A **membership** links a user to an organisation; an organisation whose types are all record-only (subcontractors, suppliers and manpower agencies among them) has none. A **participant** puts an organisation on a project with a party type, an access mode (`user` or `record_only`, defaulting to the type's) and a status: invited, active, suspended or removed (accept, suspend, remove). One live row per project, organisation and party type, plus specialism or authority kind where the type has one (R-22).
- A **project member** seats a user on a project through an _active_ participant with `user` access, of an organisation the user belongs to. Its **role assignments** hold a `role_key` and ABAC conditions (JSON). The role catalogue and policy evaluation are later slices.
- Every reference between tenancy tables is a composite `(tenant_id, id)` foreign key, so the database refuses a row that points at another tenant, even for a privileged role. A project member's project must equal its participant's project.
- Services take an explicit `ActorContext { tenantId, actorUserId }` and read and write only through `Database.withTenant`. There are no HTTP routes until authentication (ADR-0011) exists. A row of another tenant behaves like a missing row (`NOT_FOUND`).
- **Errors.** A missing or hidden id in the URL path is 404 `NOT_FOUND`. A missing or hidden id in the request body is 422 with problem code `REFERENCE_INVALID`. Schema, shape and size failures stay 400 `VALIDATION_FAILED`.
- **Linking a login identity.** `createUser` makes an unlinked user and refuses `identityId`. `inviteUser` returns a single-use token (`<tenantId>.<secret>`, 7 days; only the SHA-256 of the secret is stored). `acceptInvitation(principal, token)` takes a `VerifiedPrincipal` (built only in `platform/auth`), sets `users.identity_id` and registers the login index row in one transaction. It has no HTTP route until ADR-0011 lands; an architecture test pins who may call it.
- Updating an organisation needs the `version` the caller read; a stale one fails with rule `STALE_VERSION` (409).
- Rows are tenant-scoped and linked to the global identity-provider `identity_id`. Provisional pending ADR-0005 Amendment 1; spec 01 §4.2 and §4.5 will be edited to match.
- A removed participant can be re-invited: the R-22 uniqueness is a partial unique index over live rows (not `removed`, not soft-deleted), so history stays and two live duplicates still fail.
- Not modelled yet: party-scope row filtering (D-05, waits for the ADR-0005 amendment), sharing one organisation across tenants, and the role catalogue.

## Environment variables (API)

The API reads these once at startup in `apps/api/src/config`. They are validated
with a Zod schema: if any is missing or invalid, the process exits with one
message listing **every** problem. Nothing else in the code reads `process.env`.

| Variable                                                                           | Required            | Default                                                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                                     | yes                 | none                                                                     | Postgres connection URL for the runtime role `pm_app` (`postgres://` or `postgresql://`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `NODE_ENV`                                                                         | no                  | `development`                                                            | `development`, `test` or `production`. Production disables Swagger UI, as does any `DEPLOYMENT_PROFILE` other than `local`.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `HOST`                                                                             | no                  | `0.0.0.0`                                                                | Interface to bind.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PORT`                                                                             | no                  | `3000`                                                                   | TCP port, 1 to 65535.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `LOG_LEVEL`                                                                        | no                  | `info`                                                                   | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `SECURITY_LOG_CLIENT_IP`                                                           | no                  | `true` in `production`, `false` in `local` and `demo`                    | `true` or `false` (blank means unset). Security-event log lines (failed sign-in, rate-limit rejection, policy denial, signature or QR verification failure), written by `securityEvent`, carry the client IP only when this is true. The client IP is personal data (ADR-0018 O6, T11): it is never on ordinary request lines, spans, metrics or the audit log. Any other value stops startup naming the variable.                                                                                                                                                       |
| `CLIENT_DIR`                                                                       | no                  | `client/`                                                                | The client folder (L-059, `client/README.md`); `/app/client` in the image. Read once at startup: an unknown file or key stops it, naming it. The web app reads the same folder when built.                                                                                                                                                                                                                                                                                                                                                                               |
| `CLIENT_MASTER_DIR`                                                                | no                  | `apps/web/src`                                                           | The product's labels and `tokens.css`, which the client folder is checked against at startup (`/app/master` in the image).                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `KEY_STORE_URL`                                                                    | with a store        | none                                                                     | Origin of the key store (OpenBao), `https` outside `local`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `KEY_STORE_CA_FILE`                                                                | no                  | system                                                                   | PEM of the authority that signed its certificate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `KEY_STORE_MOUNT`                                                                  | no                  | `transit`                                                                | Master keys' mount; signing keys are in `<mount>-signing` (`infra/key-store/README.md`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `KEY_STORE_TIMEOUT_MS`                                                             | no                  | `3000`                                                                   | Time limit of one call, at most 10000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `SESSION_KEY_STORE_TOKEN_FILE`                                                     | if `managed`        | none                                                                     | File with the token of the `pm-sessions` policy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `DATA_KEY_STORE_TOKEN_FILE`                                                        | if `transit`        | none                                                                     | File with the token of the `pm-person-data` policy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `CRYPTO_ESCROW_KEY_FILE`                                                           | if `production`     | none                                                                     | `escrow.key` from the key ceremony (`infra/key-store/README.md` section 8). Seals a second copy of each person data key; the API never holds the private key.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `TELEMETRY_MODE`                                                                   | in production       | `off` in `local` and `demo` (in `demo`, `otlp` when the endpoint is set) | `off`, `otlp` or `console` (`console` is refused in production). There is no default in the production profile: startup fails naming the key unless it is set, so `off` is a deliberate choice. The Helm chart sets `off` until the collector assets ship. ADR-0018 O3.                                                                                                                                                                                                                                                                                                  |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                                                      | when mode is `otlp` | none                                                                     | `http` or `https` URL. In production it must be `https`, except for a `localhost` sidecar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `OTEL_EXPORTER_OTLP_PROTOCOL`                                                      | no                  | `http/protobuf`                                                          | `http/protobuf` or `http/json`. gRPC is not supported.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `OTEL_EXPORTER_OTLP_HEADERS`                                                       | no                  | none                                                                     | `name=value,name2=value2`. A secret: never logged and never echoed in a startup error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `TELEMETRY_TRACE_SAMPLE_RATIO`                                                     | no                  | `1` (`local`, `demo`), `0.1` (`production`)                              | Head sampling ratio for root spans, 0 to 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `TELEMETRY_METRIC_INTERVAL_MS`                                                     | no                  | `30000`                                                                  | 5000 to 300000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `CLIENT_NAME`                                                                      | production profile  | `unset`                                                                  | Which client copy this installation is (L-059): the repository-name form (`a-z`, `0-9`, `-`). On every log line of the API, relay and worker. Must equal `client.slug` of the client folder when it names one; unset outside production, that slug is used.                                                                                                                                                                                                                                                                                                              |
| `APP_VERSION`                                                                      | production profile  | `0.0.0-dev`                                                              | Release tag, on every log line (`version`). If one of these three is missing or malformed, production does not start; `local` logs a placeholder. Baked into the image by the build.                                                                                                                                                                                                                                                                                                                                                                                     |
| `APP_COMMIT`                                                                       | production profile  | `unset`                                                                  | Commit the image was built from (7 to 40 hex characters), on every log line (`commit`). Baked in by the build.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `DATABASE_POOL_MAX`                                                                | no                  | `10`                                                                     | Maximum pooled connections, 1 to 100.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `DATABASE_CONNECT_TIMEOUT_MS`                                                      | no                  | `5000`                                                                   | Time allowed to obtain a connection, 100 to 60000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `DATABASE_STATEMENT_TIMEOUT_MS`                                                    | no                  | `10000`                                                                  | Server-side limit for one statement, 100 to 300000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `TRUST_PROXY_HOPS`                                                                 | no                  | `0`                                                                      | Reverse proxies whose `X-Forwarded-For` entries are trusted: `0` to `5`. Use `1` behind the ALB and as the start on the Render demo (`2` only if the first-deploy check shows Render's edge address). Anything else is rejected at startup. With `0` the header is ignored for the client address. With `1` or more the network must let only the load balancer reach the API, or a direct client could forge the header.                                                                                                                                                |
| `MODULES_DISABLED`                                                                 | no                  | none                                                                     | Modules switched off, comma-separated, for example `attendance`, the same for API, relay and worker. Or use `client/modules.json`, never both. See `docs/design/module-switch.md`.                                                                                                                                                                                                                                                                                                                                                                                       |
| `MODULES_ENABLED`                                                                  | no                  | none                                                                     | Modules that are off by default and switched on, comma-separated, for example `regulations`; the same for API, relay and worker. See `docs/design/module-switch.md`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `AI_CLIENT_SECTOR`                                                                 | no                  | `government`                                                             | `commercial` or `government`. AI is off for government clients, and an installation that says nothing is treated as one. Set `commercial` only for a client that is not a government body; the host administrator still has to accept the processing statement and set a budget. The budget starts at 0; switching on needs more (`AI_BUDGET_REQUIRED`).                                                                                                                                                                                                                 |
| `AI_PROCESSING_PROFILE`                                                            | no                  | `uae_only`                                                               | `uae_only` or `consented_global`. Only `consented_global`, the client's acceptance of processing outside the UAE, lets an outside model be asked.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AI_MODEL_ID`, `AI_MODEL_API_KEY`, `AI_MODEL_INPUT_PRICE`, `AI_MODEL_OUTPUT_PRICE` | no                  | none                                                                     | The outside model of the assistant: its id at the provider, the key (a secret), and the price in micro-US-dollars per million tokens. All four or none, else startup fails.                                                                                                                                                                                                                                                                                                                                                                                              |
| `READINESS_TIMEOUT_MS`                                                             | no                  | `2000`                                                                   | Upper bound for the `/api/ready` database check, 100 to 30000. A hung database returns 503 within this time.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `DEPLOYMENT_PROFILE`                                                               | no                  | `local` if `NODE_ENV=test`, else `production` (fail closed)              | `local`, `demo` or `production`. Logged at startup; `demo` marks a synthetic-data-only deployment. `local` enables dev-only shortcuts (no malware scan), logs a startup warning and is refused with `NODE_ENV=production`, so **set `DEPLOYMENT_PROFILE=local` explicitly for local development**. **With `NODE_ENV=production` the variable must be set explicitly to `demo` or `production`**: unset, `local`, blank or any other value stops startup with an error naming it (the API image bakes in `NODE_ENV=production`, so there is no default to fall back on).  |
| `S3_ENDPOINT`                                                                      | no                  | none                                                                     | `http(s)` endpoint of an S3-compatible store (Cloudflare R2, MinIO). Omit for AWS S3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`               | together            | none                                                                     | Generic S3 settings, read by the attachments storage adapter. If any `S3_*` variable is set, all four are required; blank means unset. They are also required in every profile except `local` and under `NODE_ENV=production` (startup fails, naming each missing variable). In `local` with none set, attachment uploads and downloads answer `503`. The local MinIO secrets are refused outside `local`. These two keys are the API identity: it reads, copies, lists and deletes. `S3_REGION=auto` suits R2; AWS and MinIO need the real region (MinIO: `us-east-1`). |
| `S3_UPLOAD_ACCESS_KEY_ID`, `S3_UPLOAD_SECRET_ACCESS_KEY`                           | outside `local`     | API identity (`local` only)                                              | A second identity that only signs uploads; give it `infra/storage/upload-policy.json` and the API identity `infra/storage/api-policy.json`. Set both or neither. Outside `local` both are required and each must differ from the API identity's.                                                                                                                                                                                                                                                                                                                         |
| `S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY`                                           | no                  | `false`                                                                  | `true` lets the `production` profile run on a store whose access keys cannot be limited to writing under `pending/` (detected for Cloudflare R2 endpoints only).                                                                                                                                                                                                                                                                                                                                                                                                         |
| `CRYPTO_DEV_RETIRED_ROOT_KEYS`                                                     | no                  | none                                                                     | Comma-separated base64 earlier root keys (same encoding, newest first), for rotating `CRYPTO_DEV_ROOT_KEY`. Data keys wrapped under a listed root still unwrap, and new ones use the current root. Run `PersonDataKeys.rewrap` for every person that `subjectsWrappedBy(<old key id>)` lists in each tenant, and drop the entry only when the list is empty (ADR-0019 D5.3). Refused without the `development` provider.                                                                                                                                                 |
| `S3_FORCE_PATH_STYLE`                                                              | no                  | `false`                                                                  | `true` or `false`; `true` for MinIO-style path addressing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `CRYPTO_KEY_PROVIDER`                                                              | no                  | none                                                                     | Key-management adapter (ADR-0012). `transit` uses the key store (`KEY_STORE_*`). `development` derives every key from `CRYPTO_DEV_ROOT_KEY` and is **refused in the production profile**. Production requires `transit`. Elsewhere, unset means no provider: encryption and signing answer `503` `SERVICE_UNAVAILABLE` (reason `PROVIDER_NOT_CONFIGURED` in the logs), never a default key.                                                                                                                                                                              |
| `CRYPTO_DEV_ROOT_KEY`                                                              | with `development`  | none                                                                     | Standard base64 of exactly 32 random bytes (`openssl rand -base64 32`). Required with the `development` provider, refused without it. Never committed, never logged, never echoed in a validation message. Losing or changing it makes everything sealed under it unreadable, so keep it stable for the life of a demo or local database.                                                                                                                                                                                                                                |
| `VALKEY_URL`                                                                       | no                  | none                                                                     | Valkey (Redis protocol) URL for the event relay and workers: `redis://` or `rediss://`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `EVENTS_RELAY_DATABASE_URL`                                                        | no                  | none                                                                     | Postgres URL for the relay role `pm_relay`. Never `pm_app`: the relay reads and updates outbox rows of every tenant through its own role-targeted policies.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `EVENTS_RELAY_BATCH_SIZE`                                                          | no                  | `200`                                                                    | Outbox rows claimed per cycle, 1 to 1000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `EVENTS_RELAY_LEASE_SECONDS`                                                       | no                  | `30`                                                                     | Lease on a claimed batch, 10 to 300. Must exceed `EVENTS_RELAY_PUBLISH_TIMEOUT_MS` by at least 6 seconds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `EVENTS_RELAY_POLL_INTERVAL_MS`                                                    | no                  | `500`                                                                    | Wait between cycles when the outbox is empty, 50 to 10000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `EVENTS_RELAY_PUBLISH_TIMEOUT_MS`                                                  | no                  | `5000`                                                                   | Upper bound for one publish to Valkey, 500 to 60000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `EVENTS_RELAY_MAX_CLAIMS`                                                          | no                  | `10`                                                                     | Claims after which a row that never publishes is quarantined, 2 to 100.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `EVENTS_RELAY_MAX_REFUNDED_FAILURES`                                               | no                  | `20`                                                                     | Consecutive refunded transport failures on one row after which a failure counts as a claim again, 1 to 1000. A safety net for a misclassified error; see "Publish failures".                                                                                                                                                                                                                                                                                                                                                                                             |
| `EVENTS_QUEUE_WAITING_LIMIT`                                                       | no                  | `5000`                                                                   | Waiting jobs in any one consumer queue above which the relay pauses, 100 to 1000000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `EVENTS_OUTBOX_RETENTION_DAYS`                                                     | no                  | `14`                                                                     | Days a published event stays in the outbox before the relay deletes it, 3 to 90. Relay only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `EVENTS_VALKEY_POLICY_CHECK_INTERVAL_MS`                                           | no                  | `300000`                                                                 | How often the running relay re-checks the Valkey memory policy, 1000 to 3600000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Outside the `local` profile (whatever `NODE_ENV` is) the API refuses to start if
`DATABASE_URL` uses the `pm_migrator` or `pm_relay` user or one of the
local-development default passwords. The error names the rule, never the value.
Hosts such as `localhost` stay allowed.

It also asks PostgreSQL what the connected login may do, and refuses one that is a
superuser, has `BYPASSRLS`, owns an application table or is the relay or a workflow engine role,
directly or through membership. It refuses too when it cannot ask (database
unreachable), so the platform restarts it. `/api/ready` repeats the check. In the
`local` profile it is only logged as a warning.

`DATABASE_MIGRATION_URL` is **not** read by the API. It is read only by
drizzle-kit (`pnpm --filter @pm/api db:migrate`) and must point at the
`pm_migrator` role.

## Attachments

Every record can carry files (L-016). The pipeline (ADR-0007) is the storage port, the
`attachments` table, the presigned upload and download flows, the malware-scan verdict, and the
abandoned-upload sweeper. Text extraction, previews and OCR are later slices.

Code: `apps/api/src/platform/storage` (the `ObjectStorage` port, the S3-compatible adapter and an
in-memory fake) and `apps/api/src/modules/attachments` (service, controller, state machine,
`scan/` for the scanner port and adapters, `sweeper/` for the cleanup job).

**Class and scope.** `attachments` is a **WSH** table (ADR-0005 Amendment 2): rows are visible
within one project of one tenant through the `tenant_project_scope` policy (`tenant_id` and
`project_id` from the transaction, one permissive policy `TO pm_app`, no OR). The repository opens
every transaction with `Database.withScope({ tenantId, projectId }, ...)` (see "Request scope and table classes"); the table is registered `WSH` in `TABLE_CLASSES`. Files on GRT, CON and PRV
records will live in sibling tables (one class per table); until those tables exist a record type
of another class cannot be registered.

**Record-type allow-list.** A module attaches files to its records by registering the type at
startup: inject `AttachableRecordRegistry` (exported by `AttachmentsModule`) and call
`register({ recordType, recordClass: 'WSH', parentWritePermission, resolve })`. `resolve(scope,
recordId)` returns the record's attributes (tenant, project, owner organisation, discipline,
location; never field values) or `undefined` when it does not exist or is hidden. An unregistered
type cannot carry attachments. `parentWritePermission` (for example `rfi:edit`) is the write action
the caller also needs, because `attachment:add` applies only to records the role can write (spec
01 section 3.3.1). A file or its metadata is served only through a parent record the caller can
read: the policy service decides `attachment:view` on the attributes `resolve` returned.

**Flow.** All routes are under `/v1/projects/{projectId}/attachments` behind the global policy
guard (no session: `401`). The route gate checks the caller's grant and project scope; the
record-level conditions (organisation, discipline, location) are decided on the parent record.

1. `POST /` with `recordType`, `recordId`, `filename`, `contentType`, `sizeBytes` returns an upload slot: a presigned `PUT` URL and the headers to send with it. The size and type are part of the signature. An optional `Idempotency-Key` header makes the create replay-safe (see "Idempotency and concurrency" below).
2. The client `PUT`s the bytes straight to storage.
3. `POST /{id}/complete` with `{"sha256": "<64 lowercase hex of the file>"}`. The server `HEAD`s the object and checks its size and type against the declaration and that it has no `Content-Encoding`. One completion of an attachment runs at a time, across replicas: a lease in `completion_lease_until`, which runs out by itself if the process dies. A second call gets `429`, and a large file (over 8 MiB) beyond the per-process cap gets `503`, both with `Retry-After`. It copies the ETag-pinned object to a new random `stored/` key, with the verified content type as its only metadata, hashes that copy, records `quarantined`, deletes the pending object and runs the scan, which records `clean`, `infected` or `scan_failed`. A mismatch sets `rejected` and then deletes the pending object. The call is safe to retry; calling it again on a `quarantined` or `scan_failed` file scans it again.
4. `GET /{id}/download` returns a presigned `GET` (at most 5 minutes, `Content-Disposition: attachment`, neutral content type) **only when the status is `clean`**. Anything else (pending, quarantined, infected, failed), and anything the caller may not see, is `404`.
5. `GET /{id}` returns the metadata and status, so a client can poll.

Status: `pending_upload` to `quarantined` to `clean`, `infected` or `scan_failed`, then `deleted`
(a pending upload can also be `rejected`). The legal transitions live in `attachment-status.ts`;
the database also CHECKs the value set. Only `clean` is ever served.

**Scanning.** The scanner is a port (`VirusScanner`). It answers clean, infected or encrypted, or
throws `ScanFailedError` when it cannot decide (error, too large, a limit): the file then stays
`scan_failed`, unserved, and is retried up to `ATTACHMENT_SCAN_MAX_ATTEMPTS`. When the scanner or
the storage is unavailable the file waits as `quarantined` and no attempt is counted. An infected
row is marked first, then its object is deleted; if that fails, the orphan sweep removes it. Removing a
draft file that never passed its scan (`quarantined`, `scan_failed` or `infected`) deletes its object
at once, because the sweeps keep the object of a removed file. A password-protected file is refused: `complete`
answers `422 ATTACHMENT_ENCRYPTED` and the row keeps `refusalReason: encrypted`. The scan runs
inline when the upload is confirmed; the worker's job `attachments.rescan` scans again what an
outage left `quarantined` or a cut-off scan left `scan_failed`, and retries a failed removal. `ATTACHMENT_SCANNER` selects what is bound:

- `clamav` streams the file to ClamAV (`CLAMAV_HOST`). Production accepts nothing else. Locally: `docker compose -f infra/docker/docker-compose.yml --profile scanner up -d clamav`, then `ATTACHMENT_SCANNER=clamav CLAMAV_HOST=127.0.0.1`. See [the runbook](runbooks/virus-scanner.md).
- `local-signature` recognises only the EICAR test string and calls everything else clean. It is **not an antivirus**, and it takes files up to 104857600 bytes. It is the default only in the `local` profile; the `demo` profile must opt in explicitly. A startup warning is logged whenever it is active.
- `none` binds a scanner that fails every scan, so no upload is ever served. It is the default in `demo`.

A record type that asks for canonical copies (`canonicalCopy`) is also listed in
`canonical-copy-record-types.ts`, which the worker reads; the API refuses to start otherwise.

**Sweeper.** A presigned slot that is never confirmed leaves a `pending_upload` row and possibly an
object. `pnpm --filter @pm/api sweep:attachments` (built: `node dist/modules/attachments/cli/sweep-attachments.js`)
closes rows older than `ATTACHMENT_PENDING_MAX_AGE_SECONDS` (marks them `deleted`) and exits
non-zero if any row or object failed. Unless `ATTACHMENT_ORPHAN_SWEEP` is `off` or no storage is set,
it then removes the orphaned objects of shared records (dry-run by default; see
`docs/runbooks/background-processes.md`). It refuses any other database login. The Helm
chart runs it as a CronJob; the demo does not run it until the worker's scheduler does. It needs
only its own login and connects as its own role, **`pm_attachment_sweeper`**
(`ATTACHMENT_SWEEPER_DATABASE_URL`), never as the API: the role is not BYPASSRLS, reads pending
uploads of every tenant through role-targeted policies (and `deleted` rows, because PostgreSQL
checks an UPDATE's new row against the SELECT policy), may only set `status`, `updated_at` and
`row_version`, and holds no privilege on any other table. A real environment provisions the role
through infrastructure like `pm_relay`; the migration grants privileges to it and fails if it does
not exist.

**Keys** are `pending/<tenant_id>/<project_id>/<uuid>` and `t/<tenant_id>/<project_id>/stored/<uuid>`: they
name the tenant and project and are random, with no filename and no content hash, so a key is never an existence oracle (threat model
D-16). There is no deduplication in this slice.

**Idempotency and concurrency.** `POST /` takes an optional `Idempotency-Key` (RFC 9651 quoted string,
8 to 64 characters) and uses the platform store (`IdempotencyService`, #107): the key row and the new
attachment commit in one `withScope` transaction (tenant and project), a retry with the same key and
body gets the first answer back with `Idempotent-Replayed: true`, the same key with another body is
`422 IDEMPOTENCY_KEY_REUSED`, and a failed create rolls the key back. Without a key the request simply
runs (the key is optional here because an unconfirmed slot is harmless and swept). The stored answer
holds the presigned `PUT` URL, which expires after at most 5 minutes; a client whose replayed URL has
expired requests a new slot with a new key. No attachment route is a `PATCH`, `PUT` or `DELETE` yet, so
`If-Match` has no route to guard: state changes are guarded by the row version (a lost race is
`422 ATTACHMENT_STATE_CHANGED`) and `complete` is idempotent by state.

**Configuration.** The `S3_*` and `DEPLOYMENT_PROFILE` variables are in the table above. The attachment-specific ones:

| Variable                                | Required      | Default                                            | Description                                                                                                                      |
| --------------------------------------- | ------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `ATTACHMENT_MAX_SIZE_BYTES`             | no            | `104857600`                                        | Largest file, 1 to 2097152000 bytes, the largest the scanner takes. The same in the API and the worker.                          |
| `ATTACHMENT_ALLOWED_CONTENT_TYPES`      | no            | PDF, JPEG, PNG, WebP, HEIC, text, CSV, Word, Excel | Comma-separated allow-list. SVG and HTML are deliberately absent.                                                                |
| `ATTACHMENT_URL_TTL_SECONDS`            | no            | `300`                                              | Lifetime of presigned URLs, 10 to 300 (threat model T-18).                                                                       |
| `ATTACHMENT_MAX_CONCURRENT_COMPLETIONS` | no            | `4`                                                | Files over 8 MiB hashed at once in one process, 1 to 64.                                                                         |
| `ATTACHMENT_SCANNER`                    | no            | `local-signature` in `local`, else `none`          | `clamav`, `local-signature` or `none`, in the API and the worker. Production accepts only `clamav`.                              |
| `CLAMAV_HOST`, `CLAMAV_PORT`            | with `clamav` | none, `3310`                                       | Where clamd listens.                                                                                                             |
| `CLAMAV_CONNECT_TIMEOUT_MS`             | no            | `5000`                                             | 100 to 60000.                                                                                                                    |
| `CLAMAV_IDLE_TIMEOUT_MS`                | no            | `60000`                                            | Longest clamd may take nothing in, 1000 to 600000.                                                                               |
| `CLAMAV_SCAN_TIMEOUT_MS`                | no            | `600000`                                           | One whole scan, 10000 to 1800000. A small file gets less.                                                                        |
| `CLAMAV_MAX_SCAN_BYTES`                 | no            | `2097152000`                                       | What clamd is configured to take; lower it only with clamd.                                                                      |
| `ATTACHMENT_SCAN_MAX_ATTEMPTS`          | no            | `3`                                                | Scan runs per file before it stays `scan_failed`, 1 to 10.                                                                       |
| `ATTACHMENT_PENDING_MAX_AGE_SECONDS`    | no            | `86400`                                            | Age after which an unconfirmed upload is swept, 600 to 2592000.                                                                  |
| `ATTACHMENT_SWEEPER_DATABASE_URL`       | sweeper only  | none                                               | Postgres URL for the role `pm_attachment_sweeper`. Never `pm_app` or `pm_migrator`; refused in production with the dev password. |
| `ATTACHMENT_SWEEPER_BATCH_SIZE`         | no            | `100`                                              | Uploads handled per run, 1 to 1000.                                                                                              |

**Orphan sweep.** `sweepOrphanedUploads` (`attachment.orphan-sweep.ts`) removes pending objects
whose upload was never confirmed and objects no row refers to, once older than 24 hours (never
less than 1 hour). It returns a cursor for the next batch and counts
`pm.attachments.orphan_sweep.objects`. The worker runs it every hour
(`attachment.orphan-sweep.job.ts`) as a dry run until `ATTACHMENT_ORPHAN_SWEEP=delete`; see
"Recurring jobs" in [the runbook](runbooks/background-processes.md), also before turning deletion
on and after restoring a database. The bucket lifecycle rule (`infra/storage/lifecycle.json`)
expires `pending/` objects after two days as a second net.

**Try it against the dev MinIO.** `make dev-up` creates the bucket `pm-files`, the three identities
with the shipped policies and the lifecycle rule (`infra/storage/minio-setup.sh`):

```bash
export DEPLOYMENT_PROFILE=local S3_ENDPOINT=http://localhost:9000 \
  S3_REGION=us-east-1 S3_FORCE_PATH_STYLE=true S3_BUCKET=pm-files \
  S3_ACCESS_KEY_ID=pm_api_dev S3_SECRET_ACCESS_KEY=minio_api_dev_password \
  S3_UPLOAD_ACCESS_KEY_ID=pm_upload_dev S3_UPLOAD_SECRET_ACCESS_KEY=minio_upload_dev_password
```

For the worker, use `S3_ACCESS_KEY_ID=pm_sweep_dev S3_SECRET_ACCESS_KEY=minio_sweep_dev_password`
and leave the upload pair unset. The document jobs use
`S3_DOCUMENT_ACCESS_KEY_ID=pm_document_dev S3_DOCUMENT_SECRET_ACCESS_KEY=minio_document_dev_password`.

**Implementation notes** (decisions and deferrals):

- **Key layout.** ADR-0007 describes content-addressed storage. Slice 1 uses `pending/<tenant>/<project>/<uuid>` and `t/<tenant>/<project>/stored/<uuid>` instead (pending keys start with a fixed prefix because bucket policies and lifecycle rules match literal prefixes): a random key carries no content hash, so it is no existence oracle and allows no dedup, inside or across tenants (D-16). `complete` checks the client's SHA-256 against the stored copy and does not persist it; a persisted hash would live in the database, never in the key.
- **Error mapping.** An attachment id in the URL that is missing or hidden is `404 NOT_FOUND` (D-04). A `recordId` in the request body that the caller cannot attach to is `422 REFERENCE_INVALID`. Each `complete` rule has its own stable 422 code: `UPLOAD_INCOMPLETE`, `UPLOAD_CONTENT_MISMATCH`, `ATTACHMENT_STATE_CHANGED`.
- **Not built yet.** (1) The sibling tables for GRT, CON and PRV records and the `security_invoker` UNION ALL views (slice 2b): the scope platform now binds `app.party_org_id` and `app.participant_id`, but the grant tables, `contract_party` and the PRV staff tables do not exist in code yet (ADR-0005 Amendments 2 and 4). A filename on a CON record is CON. (2) The per-tenant data key through the key-management port (D-07). (3) The SHA-256 recompute and the `locked/<version_id>` stage for S3 object lock. (4) EXIF stripping (T-19). (5) Running the first scan as a job too: a file of 1 GB takes over a minute inside `complete`. (6) Previews, text extraction and OCR. (7) An audit event on each infected detection (today it is a warning log with the signature). (8) Persisting the SHA-256.
- **Deployment.** `render.yaml` sets `ATTACHMENT_SCANNER=local-signature` for the demo (its profile is `demo`) and runs no row sweeper yet; `infra/neon/01-app-roles.sql` creates the `pm_attachment_sweeper` role (it must exist before the migration that grants to it). The Helm chart has the `attachmentSweeper` CronJob, its Secret and its NetworkPolicy. Production runs ClamAV (`infra/helm`).

**Tests.** Unit tests (service rules, scan service, scanners, state machine, registry, the parent-record
policy against the real policy service, the sweeper, filename handling, the HTTP surface, presigned URL
shape) run without Docker. The integration tests use Testcontainers like the rest of
`test:integration`: `attachments.rls.integration.test.ts` (project and tenant isolation,
constraints, composite foreign keys, the row-level security fitness function),
`attachments.policy-mutation.integration.test.ts` (weakens each policy and proves the probes
notice, then restores it), `attachments.sweeper.integration.test.ts` (the sweeper role's exact
privileges and store), `attachments.pipeline.integration.test.ts` (the whole pipeline on PostgreSQL
and MinIO, including an infected file and cross-tenant, cross-project and cross-organisation
reads), and `s3-object-storage.integration.test.ts` (the adapter, including signature checks).

**Troubleshooting.**

- `503` with "File storage is not available": local profile with no `S3_*` variables set.
- `429` from `complete`: another completion of the same attachment is running, or died less than a few minutes ago; retry after `Retry-After`.
- `503` with "temporarily unavailable": the provider call failed; the log line carries the SDK error as `cause` and the operation name (`head`, `copy`, ...). Check the endpoint, the path-style flag, the credentials and that each identity has its policy: a `403` on the client's `PUT` with `AccessDenied` means the upload identity lacks `PutObject` on `pending/`.
- The client's `PUT` gets `403 SignatureDoesNotMatch`: it must send exactly the returned `content-type` and `content-length`, and not after the URL expired.
- `complete` answers `422 UPLOAD_CONTENT_MISMATCH` and the attachment is `rejected`: the upload's size, type or SHA-256 differs from what was declared, or it was stored with a content encoding. The log line `Attachment upload rejected` has `reason` `declaration_mismatch` (size, type, encoding) or `content_mismatch` (bytes). Request a new slot. `422 UPLOAD_INCOMPLETE` means nothing reached storage yet (upload, then retry); `422 ATTACHMENT_STATE_CHANGED` means a concurrent request won (re-read and retry).
- Warnings `Could not delete an unreferenced object` and `Outcome of a status change is unknown; keeping the stored copy` leave an object to clean up. They name it by `objectRef`, the first 12 hex digits of the SHA-256 of its key (`printf %s "$key" | sha256sum | cut -c1-12`), never by the key.
- An upload stays `scan_failed` or `quarantined`: look for the "Attachment scan reached no verdict" warning (it names the engine and a reason such as `too_large` or `no_scanner_configured`). With `ATTACHMENT_SCANNER=none` nothing is ever served by design.
- Download answers `404` for a file you uploaded: it is not `clean` yet (poll `GET /{id}`), or you may not see its parent record.
- Logs never contain presigned URLs: the logger strips `X-Amz-*` values (`platform/logging/sensitive-data.ts`). Do not log a URL anyway.

## Device attendance (slice 1)

The device registry and the signed ingest endpoints (ADR-0010, ledger L-053, `docs/design/RULINGS.md` section 6, design 06). Code: `apps/api/src/modules/attendance-devices/`. Out of scope until later slices: the events projection with grants, the worker deployment record, muster and headcount APIs, the enrolment-code flow and kiosk keys (`managed_web`), pull adapters (`vendor_pull`), CSV import, the demo simulator and the web kiosk.

**Registry routes** (`/api/v1/projects/{projectId}/attendance-devices`): `POST` enrol, `GET` list (keyset `cursor`, `limit`, `status`), `GET /{deviceId}`, and `POST /{deviceId}/approve|suspend|resume|revoke`. Writes after enrolment need `If-Match: "<rowVersion>"` (`428 PRECONDITION_REQUIRED` without it, `409 STALE_VERSION` when old); responses carry `rowVersion` and an `ETag`. Enrolment takes a client-generated `clientId`: the same request repeated returns the same device with `credential: null`, never a second secret. A device has a `kind` (`kiosk`, `biometric`, `face`, `card_reader`, `turnstile`, `gateway`), a `mode` (`unattended` or `attended`), a `credentialClass` (`managed_web`, `managed`, `vendor_hmac`, `vendor_pull`), an owner organisation (the enroller's own; another organisation is `422 REFERENCE_INVALID` until the party catalogue lets a host enrol for others), `lastSeq` and `isSimulated`. Only `managed` and `vendor_hmac` get a secret in slice 1; the other two are registered and cannot ingest yet. Permissions: `attendance_device:view`, `:manage` (enrol, suspend, revoke) and `:approve` (approve, resume).

**Two-person activation.** A new device is `pending`. A different user approves it (`422 SEGREGATION_OF_DUTIES` for the enroller, `422 DEVICE_STATE_INVALID` for a device that is not pending). The database repeats the rule in a CHECK (`approved_by <> enrolled_by`). Kiosk, biometric, face and turnstile devices cannot skip it. A suspended device is resumed (`suspended` to `active`, same key) by a holder of `:approve` other than the person who suspended it (`422 SEGREGATION_OF_DUTIES`), with `If-Match` and an `Idempotency-Key`, and only while its employer is active; or it is revoked. Its buffered events upload after the resume, as ordinary ones. Suspending for `lost`, `stolen` or `compromised` retires the credential, and such a device is never resumed (`422 DEVICE_STATE_INVALID`): revoke it and register the device again. Revoking for `lost`, `stolen` or `compromised` also retires the credential, so that device cannot post at all. Any other reason (`decommissioned`, `faulty`, `investigation`, `other`) keeps it, because a revoked device may still post its buffered events to the quarantine route.

**Credential.** Enrolment returns `{ keyId, secret }` once. `keyId` is `pmd1.<tenantId>.<projectId>.<deviceId>` (lower-case UUIDs, each validated before use); `secret` is 32 random bytes in base64url. Only a sealed copy is stored (AES-256-GCM, bound to its row). Set `ATTENDANCE_DEVICE_SECRET_SEALING_KEY` or enrolment answers `503`. Enrolment is idempotent by `clientId`, a named exception to R6 (the platform store would persist the one-time secret). The credential row also has `enrolment_code_hash` and `enrolment_code_expires_at` (both or neither) for the enrolment-code flow of a later slice.

**Ingest** (`POST /api/v1/attendance-ingest`, and `POST /api/v1/attendance-quarantine-ingest` for a revoked device; no user session). Headers: `X-Device-Key-Id`, `X-Device-Timestamp` (Unix seconds), `X-Device-Nonce` (16 to 64 characters of `A-Za-z0-9_-`) and `X-Device-Signature` (base64url HMAC-SHA256, 43 characters). The MAC covers this string, lines joined by a line feed, where the last line is the lower-case hex SHA-256 of the RFC 8785 canonical JSON of the body:

```text
pm-attendance-ingest-v1
<keyId>
<timestamp>
<nonce>
<hex SHA-256 of the canonical JSON body>
```

The body is `{ "batchId", "sentAtDeviceTime", "events": [ { "deviceSeq", "workerRef", "deviceTime", "direction", "verificationMethod", "listState"? } ] }`. Times are UTC with a trailing `Z`; `direction` is `in` or `out`; `verificationMethod` is `device_verified`, `card`, `qr` or `manual`; `listState` is `fresh` or `stale`; `workerRef` matches `^[A-Za-z0-9._:-]{1,64}$`. The schema is strict: any other property (a template, an image, a name) is a `400` and nothing is stored. The response is `200` with `{ receivedAt, results: [ { deviceSeq, status: accepted|duplicate|rejected, code?, flags: [] | ["CLOCK_SKEW", "TIME_AFTER_SEND"] } ] }`, one result per event in request order.

- **One strict parse.** The route receives the raw bytes and parses them exactly once with `parseStrictJson`; that one value is canonicalised, verified, validated and applied. Invalid UTF-8, a byte order mark, malformed JSON, a repeated member name (at any depth), a lone surrogate escape, an integer beyond 2^53-1 and a fraction or exponent that a double would round (`1.0000000000000001`) are all the same generic `401`, because bytes that do not parse this way never authenticated as a message. (A `400` from the framework's parser never happens on these two routes.) Canonicalisation test vector: the body `{ "z": [1, 2.50, 1e2], "a": "x\u00e9", "m": { "b": true, "a": null } }` canonicalises to `{"a":"xé","m":{"a":null,"b":true},"z":[1,2.5,100]}`, whose SHA-256 is `5b3a7414b8784cffd4d5ea45e2b66292eb30fd721838318a8d7e2b26a8585963` (checked in `ingest-signature.test.ts`).
- **No time-based rejection.** A signature-valid batch is accepted whatever its timestamp (an offline device uploads old batches). When the batch `sentAtDeviceTime` is more than `ATTENDANCE_INGEST_SKEW_LIMIT_SECONDS` from the server's receive time, every event of the batch is stored flagged `CLOCK_SKEW`; an event later than `sentAtDeviceTime` is flagged `TIME_AFTER_SEND`. The age of an event alone flags nothing, and a time is never corrected. The server receive time is stored beside the device time.
- **Replay and idempotency** are the unique inbox key (device, `deviceSeq`) plus a stored payload hash (HMAC of the event, keyed with the device secret). The same event again is `duplicate`. A reused `deviceSeq` with different content is a per-event `rejected` with code `SEQUENCE_REUSED`; the rest of the batch applies. A rejected scan (this one, or a time that cannot be stored) is kept in `attendance_ingest_rejected`, one row per distinct payload, at most 10000 per device; the device view shows `rejectedScans`. Beyond the bound a new one is counted in `pm.attendance.rejected_scans.not_kept` and logged as `rejected attendance scans not kept: the device is at its bound`. The apply takes `SELECT ... FOR UPDATE` on the device row before it reads and moves `last_seq`, so batches of one device apply one after the other; the state check is repeated on that locked row.
- **Who may post.** A device in good standing on the normal route (`active`). `pending` and `suspended` get `403`; `revoked` gets `403 DEVICE_REVOKED` and may use only the quarantine route, which stores its events marked `quarantined`. A device that is not revoked is refused on the quarantine route. Revoking or suspending for `lost`, `stolen` or `compromised` also retires the secret, so that device cannot post at all (the generic `401`).
- **Failures and no oracle.** Every failed authentication is the same `401` with the same work done (missing or malformed headers, a key id that is not `pmd1.<uuid>.<uuid>.<uuid>`, an unknown tenant, an unknown device, a credential class that cannot ingest, a bad signature): an unknown device costs the same MAC computation as a known one. More than `ATTENDANCE_INGEST_RATE_PER_MINUTE` requests a minute from one proven device gets `429` with `Retry-After`. Before any database work, requests are limited per source address (IPv6 expanded and grouped by /64) and per (address, device id), so a stranger cannot spend a real device's budget.
- **Scope.** The tenant and project in the key id only choose which scope `Database.withScope` opens (the three tables are class WSH, with the one `tenant_project_scope` policy on tenant and project); the device and credential lookups then run under row-level security as normal, so a wrong claim finds nothing, and the signature is what authenticates.
- **Audit.** Enrolment, approval, suspension, revocation and every rejected ingest from a known device (`attendance_ingest.rejected`, with a reason code and no payload) and sequence reuse (`attendance_ingest.sequence_reused`), at most 10 a minute per device; the rest are only logged. Accepted events are not audited, for volume. Rate-limit state is per API process.

| Variable                                  | Required      | Default | Description                                                  |
| ----------------------------------------- | ------------- | ------- | ------------------------------------------------------------ |
| `ATTENDANCE_DEVICE_SECRET_SEALING_KEY`    | for enrolment | unset   | 32 random bytes, base64. Unset: enrolment answers `503`.     |
| `ATTENDANCE_DEVICE_SECRET_SEALING_KEY_ID` | no            | `v1`    | Name stored with each sealed secret.                         |
| `ATTENDANCE_INGEST_SKEW_LIMIT_SECONDS`    | no            | `300`   | Device clock difference that sets `CLOCK_SKEW`, 30 to 86400. |
| `ATTENDANCE_INGEST_RATE_PER_MINUTE`       | no            | `60`    | Ingest requests per device per minute, 1 to 6000.            |
| `ATTENDANCE_INGEST_MAX_EVENTS_PER_BATCH`  | no            | `100`   | Events in one request, 1 to 500.                             |

**Storage.** `attendance_devices` and `attendance_device_credentials` (class WSH), the `attendance_ingest` inbox, and `attendance_ingest_rejected` with the grants and row security of the inbox. `pm_app` can insert into the inbox and select only its key columns and the keyed payload hash, never the event content; the platform reads events back only through the slice 2 projection. The two ingest routes take their JSON body as raw bytes (`registerRawJsonRoutes`); every other route is unchanged.

**When it breaks.** A device gets `401`: check that it signs the canonical (RFC 8785) JSON of the exact message with the six-line string above, that the key id is the one shown at enrolment, and that its JSON has no repeated member names and no integer beyond 2^53-1. The server log line `attendance ingest rejected` carries the device id and the reason for a known device. `403`: the device is `pending` or `suspended`, or `DEVICE_REVOKED` (use the quarantine route). `503` on enrolment: the sealing key is missing. `device secret cannot be opened` in the log: the sealing key changed. A swipe is missing and the next event of the device says `SEQ_GAP`: a time that does not exist or is before 2000 was refused, which leaves no inbox row or event; the scan is in `attendance_ingest_rejected`, and the log line `attendance events ingested` has `refusedForTime` above 0 and `firstRefusedSeq`, the missing number. Set the clock of the device. `rejectedScans` rises on a device: read its rows in `attendance_ingest_rejected` with an administrative login; `SEQUENCE_REUSED` usually means the device restarted its counter. No route turns them into events yet. The log line `rejected attendance scans not kept` means the device is at its bound of 10000.

**Mutation checks** (done by hand, each must make tests fail, and did): signature comparison always true, separation-of-duties comparison removed, reused-sequence check removed, a time-based rejection added, the duplicate-member check removed from the strict parser, the quarantine route opened to non-revoked devices. See the PR for the counts.

## Observability

- Logs are JSON, one object per line: `timestamp` (UTC ISO 8601), `level`, `service`, `version`, `message`, `requestId`, plus `tenantId` once a tenant is bound. `authorization`, `cookie`, `password` and token fields are redacted by the logger.
- Every response carries `x-request-id`. Send your own `x-request-id` (letters, digits, `.`, `_`, `-`, up to 128 characters) to correlate a call end to end; anything else is replaced with a generated id.
- Errors are `application/problem+json` (RFC 9457) with a stable `code` and the same `requestId`. Take the `requestId` from the response and search the logs for it to find the full error, including the stack trace, which is never sent to clients.
- **No CORS.** The web app and the API share one origin (Vite proxy in development, ALB path routing in AWS; threat model D-03), so the API sends no `Access-Control-Allow-*` headers and does not register `@fastify/cors`. A test covers a cross-origin request and a preflight. Do not add CORS to make a cross-origin call work; route it through the same origin instead.
- Logs are scrubbed before they are written: field names in data classes S3 and S4 (identity documents, contact details, injury data, wages, bank details, and `*_enc` columns) are blanked at any depth, and the value of every `X-Amz-*` query parameter in a presigned URL is stripped. Database errors are logged without `detail`, `where`, `hint` or bound parameter values, and neither the logs nor any response ever carry them. Log errors under the `err` key so the error serializer applies.
- Responses carry security headers from `@fastify/helmet` (strict `default-src 'none'` CSP, `nosniff`, HSTS, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`). Only `/api/docs` (Swagger UI, `local` profile only) gets a relaxed CSP.
- Client errors caused by malformed requests (bad JSON, body too large, wrong media type, ...) get fixed, generic wording in `detail`. Framework messages are never echoed; the original error is in the logs under the same `requestId`.
- Every route is served under `/api` by the API itself (the Nest global prefix `api`, conventions §1.1), and every hop forwards the path unchanged: the Vite proxy, the Caddy edge and the AWS load balancer. A request without the prefix is a 404. `/api/health` is liveness (no dependency checks). `/api/ready` is readiness: it returns 503 with `{"status":"not_ready"}` when the database is unreachable or does not answer within `READINESS_TIMEOUT_MS`, and logs the cause.

### Redaction and telemetry attributes

- All redaction lives in `apps/api/src/platform/redaction/`: `sensitive-data.ts` (the S3 and S4 field classifier, `isSensitiveKey`, presigned-URL `scrubString` and the error sanitiser) and `telemetry-attributes.ts` (the attribute allow-list). `platform/logging/sensitive-data.ts` only re-exports it, so logs and telemetry cannot diverge. Import from `platform/redaction` in new code.
- Telemetry is deny by default. `scrubAttributes(attrs)` drops every key not in `DECLARED_ATTRIBUTES` and scrubs the values of the rest.
- To declare a new attribute key: add a row (key, class `S0`, what it holds and why it is safe) to the allow-list table in `docs/decisions/0018-observability.md`, add the same key to `DECLARED_ATTRIBUTES`, and run `pnpm --filter @pm/api run test:unit`. A test compares the code list with the ADR table and fails if they differ. Only `S0` keys are accepted, and project keys carry the `pm.` prefix.

### Telemetry startup

- The API starts with `node --import ./dist/platform/telemetry/register.js dist/main.js` (the `start` script, the Dockerfile and the Render demo already do). The loader reads the config module and, when `TELEMETRY_MODE` is not `off`, registers the OpenTelemetry provider with the process-role resource, the head sampler (a remote `traceparent` that says "sampled" is re-decided by `TELEMETRY_TRACE_SAMPLE_RATIO`), async context and W3C Trace Context (no baggage). `OTEL_SERVICE_NAME` and other stray `OTEL_*` variables are not read.
- Spans go to the configured exporter (`otlp` over `http/protobuf` or `http/json`, or `console`) only through `ScrubbingSpanExporter`, behind a bounded batch processor. The wrapper hands the exporter a copy of each span (the original is never changed): only declared attribute keys survive, a value that looks like a bearer token, JWT, email, UAE phone number, IBAN, Emirates ID, presigned signature or IP address drops its attribute (`server.address` may hold an IP: it names infrastructure, never a client), the status message and exception messages are removed, and the span name must be a route template or becomes `{METHOD} unmatched`. Event names and the instrumentation scope are checked too. If scrubbing throws, the span is dropped and a rate-limited `TelemetryWarning` names the error class only. A test sends canaries to a local collector and checks the bytes on the wire.
- Metrics: every instrument is created through the typed factories in `platform/telemetry/metrics/instruments.ts` (`createCounter`, `createHistogram`, `createGauge`) from a name in `metrics/registry.ts`, the code form of ADR-0018 O8's declared attribute list. The call site can pass only the declared labels, with values from a closed set (`pm.route.class`, `pm.reason`, `pm.outcome`, SQL operations, ...), from a registry in the code (`pm.consumer` is any name `defineConsumer` declared, `pm.event.type` any registered event contract type), or a strict pattern (`pm.queue`, table names). A view per metric drops anything else and sets the series bound (5,000 for `http.server.request.duration`, 2,000 otherwise), and the metric exporter drops any metric whose name is not registered. To add a metric: add it to the ADR table and to the registry in the same PR; a drift test compares them.
- `pm.telemetry.attributes_dropped{pm.telemetry.signal}` counts what the span wrapper, the metric views and the metric exporter removed.
- Instrumentations are named, not the auto-instrumentations package: HTTP, pg and undici with no header capture, no statement values and probes ignored, plus `@fastify/otel`, registered on the Fastify adapter in `configureHttpApp` before the routes. Spans created by hand use the `traced()` helper once it exists, and never build a span name from data.
- If telemetry is on and the loader did not run, startup stops with "telemetry enabled but SDK not registered (is `--import` missing?)". For a local `tsx` run, leave `TELEMETRY_MODE` at its default `off`.
- `main.ts` flushes the SDK on shutdown (bounded to 5 seconds). The startup log line shows `telemetryMode`.

### Audit log

`apps/api/src/platform/audit` is the append-only, tamper-evident audit log (spec 01 R-11 and R-12, threat model T-28).

- **Write it inside your business transaction:** `await auditWriter.record(tx, { actorType, actorId, action, recordType, recordId, ip, deviceId, appVersion, before, after })`, where `tx` is the transaction from `withTenant`. A failure throws and rolls back your write. Never catch and ignore it. `before` and `after` are hashed (SHA-256 of canonical JSON) and never stored. There is no free-text field: identifiers and codes only (D-14).
- **Chain:** one chain per tenant. `hash = SHA-256(prev_hash || canonical_json(event without hash))`, the first `prev_hash` is 64 zeros, and `seq` is gapless per tenant. A per-tenant `pg_advisory_xact_lock` keeps the chain linear under concurrency. The hashed body is pinned by golden vectors in `audit-hash.test.ts`: changing it breaks every stored hash, so add a new version instead.
- **Canonical JSON** (`canonical-json.ts`): sorted keys (UTF-16 order), no whitespace, ECMAScript number output, dates as ISO 8601 UTC with milliseconds, `null` for absence. `undefined`, `NaN`, `bigint` and class instances throw.
- **Privileges:** the migration gives `pm_app` SELECT and INSERT only and revokes UPDATE, DELETE and TRUNCATE. `actor_id` and `record_id` have no foreign key (the log outlives the rows it describes).
- **Verify a tenant's chain:** `pnpm --filter @pm/api audit:verify <tenant-uuid> [fromSeq | --anchors]` (needs `AUDIT_VERIFY_DATABASE_URL` for `pm_auditor`; in `local`, `postgres://pm_auditor:pm_auditor_dev@localhost:5432/pm`). It logs JSON lines and exits 0 (intact), 1 (broken, or not what was anchored) or 2 (could not run). Without `--anchors`, deleting the newest rows cannot be seen.
- **Daily job and anchors:** the worker's `tenancy.audit-chain-verification` walks the chain page by page (`chain-check.ts`) and writes its head once a day to a bucket with object lock (`s3-audit-anchor-store.ts`, `infra/storage/anchor-policy.json`; `make dev-up` creates `pm-audit-anchors`). See [the runbook](runbooks/audit-chain-verification.md).

## Idempotency and optimistic concurrency

Every state-changing route uses the same two platform helpers, so a module never
keeps its own idempotency table or version check. The rules are
[docs/api/conventions.md](api/conventions.md) sections 4 and 5. The code is in
`apps/api/src/platform/idempotency` and `apps/api/src/platform/concurrency`.

### A `POST` that creates or runs a command (`Idempotency-Key`)

```ts
const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required'); // 400 if missing or malformed
const input = parseInput(schema, body); // body shape (400) comes before the claim
const result = await idempotency.execute(
  {
    tenantId,
    userId, // the tenant-scoped users.id, never the global identity id
    key,
    fingerprint: fingerprintRequest({ method: 'POST', routeTemplate, pathParams, body }),
  },
  async (tx) => {
    const record = await service.createIn(tx, input); // same transaction as the key row
    return { status: 201, headers: { location, etag }, body: record };
  },
);
// result.replayed is true when the stored answer was returned and `work` did not run.
// Send result.response, and add `Idempotent-Replayed: true` when it was replayed.
```

- Call it after the guards (authenticate, authorise, step-up) and before any state check.
  A replay never re-runs preconditions, references or rules.
- `work` returns a **2xx** response with a small JSON body (at most 64 KiB). Throw a `DomainError`
  for any failure: the business change and the key roll back together, so the retry is a first use.
  Returning a non-2xx value or a larger body throws `IdempotentResponseNotStorableError`.
- Your service needs a variant that runs inside a given tenant transaction (`createNodeIn` in
  project-structure is the example). Do not open a second transaction inside `work`.
- The key is scoped to tenant and user. Tenant isolation is the RLS policy; the per-user scope rests on the
  query predicate and the primary key (the policy is tenant-only), and `test/idempotency.integration.test.ts`
  covers it. The same key with another method, route template, path value
  or body is `422 IDEMPOTENCY_KEY_REUSED`. A duplicate that waits longer than the lock timeout
  (2 seconds) is `409 IDEMPOTENCY_IN_PROGRESS`: set `Retry-After` from `error.retryAfterSeconds`.
- Keys and fingerprints are replay credentials: log them with `redactKey` or not at all.
- Expired rows (7 days) are treated as new, so purging only trims storage. A scheduled job calls
  `IdempotencyPurgeService.purgeTenant(tenantId)` for each tenant. The job itself is not built yet.

### A `PATCH` of a versioned record (`If-Match`)

1. Give the table `row_version integer NOT NULL DEFAULT 1` and a trigger
   `BEFORE UPDATE ... EXECUTE FUNCTION bump_row_version()` (see migration 0007). The database then
   increments the version on every update, whatever statement does it.
2. Return `rowVersion` in the body and `ETag: formatRowVersionEtag(rowVersion)`.
3. On the write: `const expected = parseIfMatch(headers['if-match'])` (`428` if missing, `400` if
   malformed or `*`), load the record under the lock your module already takes, then
   `assertRowVersionMatches(expected, record.rowVersion)` (`409 STALE_VERSION`). Repeat the check in the
   `UPDATE ... WHERE row_version = $expected` and treat zero rows as a lost race.
4. Never accept a version in a request body.
5. A rename that changes a node's code rewrites the path of every descendant, so the trigger bumps `row_version`, and
   therefore the ETag, of each of them. Clients should expect a stale ETag on descendants after an ancestor rename.

### Troubleshooting

| Symptom                                                    | Likely cause                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every retry is `409 IDEMPOTENCY_IN_PROGRESS`               | The first request is stuck holding its transaction. Look for a long-running statement or an open transaction in `pg_stat_activity` for the same tenant. |
| `500` with `IdempotentResponseNotStorableError` in the log | `work` returned a non-2xx value or a body over 64 KiB. Throw errors, and return a reference plus a few fields.                                          |
| A retry runs the work again                                | The first attempt failed (nothing is stored on failure), the key expired, or the client sent a new key.                                                 |
| `check_violation` on `idempotency_key_response_recorded`   | Something claimed a key without recording a response. Use `IdempotencyService.execute`, never the store directly.                                       |
| `STALE_VERSION` on a request that looks current            | The client sent the `ETag` of another response. Send the one from the last read of that record.                                                         |

## Events (outbox)

Modules talk to each other through events, never by calling each other's tables
(ADR-0013). A producer writes the event in the **same transaction** as its
business change, so the event exists if and only if the change commits. A relay
then publishes it to Valkey (BullMQ), and consumers handle it at least once.

The code lives in `apps/api/src/platform/events`. Event contracts live in
`packages/contracts/src/events`.

### Emit an event

```ts
await database.withTenant(tenantId, async (tx) => {
  await tx.insert(...).values(...);            // the business change
  await outbox.emit(tx, workflowClosedV1, {    // same transaction
    aggregateId,
    aggregateVersion,                          // bump it on the aggregate row first
    payload: { ... },
    actor: { type: 'user', id: userId },
  });
});
```

- `emit` refuses to run outside `withTenant` (`OUTBOX_OUTSIDE_TENANT_TRANSACTION`), refuses a contract that is not in the registry, and strict-validates the payload before the insert.
- Event types end in `.v1`, `.v2`, and so on. A new field is a new version, never an edit.
- Payloads are thin: ids, enums, codes, versions and dates only (data classes S0 and S1). Every field carries a `.meta({ sensitivity })` annotation. `contract-rules.test.ts` walks every contract and fails on free text, money, personal data, `any` and `unknown`, or a field that repeats an envelope field.
- `pm_app` can only INSERT into `outbox_event`. It cannot read, update or delete it.

### Add a contract

1. Create `packages/contracts/src/events/<module>/<name>.v1.ts` with `defineEventContract`.
2. Add it to `EVENT_CONTRACTS` in `packages/contracts/src/events/index.ts`.
3. Run `pnpm --filter @pm/contracts test`. The rules test names the rule and the field that broke it.

### Handle an event

```ts
export const submittalOutcome = defineConsumer({
  name: 'document-control.submittal-outcome', // module.kebab-name, unique
  subscribes: ['workflow.closed.v1'], // exact types, no wildcards
  ordering: 'none', // the handler must accept any arrival order
  runAs: { systemCapability: 'submittal.apply_workflow_outcome' },
  handler: async ({ tx, event, emit }) => {
    // Re-load what you need through the owning module, under RLS.
    // Do not trust the payload for authorisation. No network calls here.
  },
});
```

`runConsumerDelivery` is the wrapper every queue worker calls. In order it verifies
the envelope (signature, target consumer, age), checks the event type and payload
contract, binds the tenant **from the verified envelope**, inserts the inbox row
and runs the handler in that same transaction. A duplicate delivery does nothing.
If the handler throws, the transaction rolls back, including the inbox row.

- Handlers return nothing. A follow-up event goes through `emit`, which sets `causationId` to the consumed event.
- What leaves the wrapper on failure is only the reason code (for example `HANDLER_RETRYABLE`). The original error and its cause chain go to the structured log, never to Valkey.
- `TENANT_GONE` (the tenant was deleted) is acknowledged and counted, not retried.

#### Handle an effect outside the database

A handler runs inside its transaction, so it must not call the network. Rendering a
document or sending an email is a second consumer kind,
`defineOutsideEffectConsumer` (`consumers/outside-effect.ts`). It registers, retries
and dead-letters like any other consumer, but writes **no inbox row**: a job row of
the feature gives idempotency. The producer writes that row in the same transaction
as the event.

| Step      | Transaction                | What happens                                                                                |
| --------- | -------------------------- | ------------------------------------------------------------------------------------------- |
| Claim     | short                      | A `queued` job, or one whose lease ran out, becomes `running` under a new lease             |
| `prepare` | short                      | Reads what the effect needs                                                                 |
| `effect`  | none, no pooled connection | The network work, with an abort signal and a stable `effectId`                              |
| `record`  | short                      | Marks the job `succeeded` and writes the result, only if the lease is still this delivery's |

- **The effect happens at least once.** If the record is lost (the process died, or the lease was taken over), the effect runs again. Pass `effectId` to the other side as its idempotency key, object key or message id.
- **The effect must honour its abort signal.** Pass `signal` to every network call. The delivery fails at the timeout either way, so an effect that ignores the signal overlaps its own retry and exceeds the consumer's `concurrency`.
- **Lease and timeout.** `leaseMs` must be longer than `timeoutMs`, or the process does not start. Leave room for the two short transactions around the effect.
- **A live lease is not acknowledged.** A delivery that meets one is delayed until the lease can have run out, without spending an attempt. Acknowledging it would strand the job when the holder has died.
- **Failures.** Throw `EffectFailure`, or any error with a constant `code` and a boolean `retryable`. A transient one returns the job to `queued` and retries with backoff. A permanent one ends it `failed`. When the attempts are used up the job stays `queued` with its failure code, the event goes to the failed set with the usual dead-letter alert, and a replay (`dead-letters replay`) resumes it after the outage. The row and the log keep the code, never a message.
- **A lease that ran out `maxExpiredLeases` times** (default 3) ends the job `failed` with `LEASE_EXPIRED`, without running the effect again.
- **A job that is not visible is an error** (`JOB_NOT_FOUND`, dead-lettered): check the job id and that the consumer's scope (`projectBound`) lets it see the row. A job that can be read but not claimed (`JOB_NOT_CLAIMABLE`) has a write policy narrower than its read policy, or is `running` with no `lease_until`. A deleted tenant is acknowledged as `tenant_gone`.
- **A `failed` job is final.** Requeueing its event from the dead-letter queue only acknowledges it; the feature must create a new job. An event in the failed set whose job is still `queued` or `running` (an outage, or a stall) does resume on requeue.
- **The job table** has the columns of `leasedJobColumns()`, a check on `status`, its scope columns and row security, and grants `pm_app` SELECT and UPDATE. `createTableJobStore(table)` implements the port.

#### Register a consumer

1. Declare it with `defineConsumer` (above). `scope` defaults to `'project'`. A consumer
   that subscribes to an event about contract-scoped (CON) records must say
   `scope: 'contract_party'`. **That is only a start-up subscription guard today**:
   no party binding and no `runAs` party exist yet, so the declaration does not make a
   handler read through `contract_party` membership. Follow-up, in the slice that adds
   the first CON consumer: consumers of CON-class events bind a party and run as it
   before reading (ADR-0005 R9). `defineConsumer` throws at start-up for a CON
   subscription without the scope, and also when the name is malformed, a subscription
   is unregistered or repeated, or `maxAttempts` is above 8 (the ceiling the relay
   stamps on every job).
2. Give every new event type a class in `EVENT_SCOPE_CLASSES`
   (`consumers/event-scope.ts`). `event-scope.test.ts` fails for a contract without
   one, and a consumer cannot subscribe to an unclassified type. `Outbox.emit` also
   refuses a CON-class event whose contract carries a money field (R9: ids and status only).
3. Add the consumer to the list passed to `createConsumerRegistry`. The relay and the
   worker build their subscriptions from that one registry, so they cannot disagree.
4. The worker process calls `new ConsumerWorkers(registry, deps).start()` and
   `close()` on shutdown. `start()` first refuses a Valkey that is not `noeviction`
   with a non-zero `maxmemory`, then starts one BullMQ worker per consumer on
   `events.<consumer name>` with the consumer's own `concurrency`.

Retries and failures (`consumers/retry-policy.ts`, ADR-0013 D5):

| Failure                                                                                                                                           | What happens                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Retryable (`HANDLER_RETRYABLE`, `DB_UNAVAILABLE`, `VALKEY_UNAVAILABLE`, `UNKNOWN_EVENT_VERSION`)                                                  | Retried after 5 s, 10 s, 20 s ... (each wait random between 50 % and 100 % of that), up to the consumer's `maxAttempts` |
| Non-retryable (`HANDLER_NON_RETRYABLE`, `EVENT_CONTRACT_INVALID`, `INVALID_ENVELOPE_SIGNATURE`, `ENVELOPE_CONSUMER_MISMATCH`, `ENVELOPE_TOO_OLD`) | No retry: the job goes straight to the failed set                                                                       |
| Attempts used up                                                                                                                                  | The job goes to the failed set with the last reason code                                                                |

To fail an event for good from a handler, throw `new EventError(EVENT_ERROR_CODES.handlerNonRetryable)`.
The failed set of `events.<consumer>` is the dead-letter queue. The worker writes one
`error` line, `event dead-lettered` (with `consumer`, `eventId`, `code` and `attempt`),
from BullMQ's `failed` hook, and only when no further attempt will follow: the
reason is not retryable, or the consumer's attempts are used up. A retried failure
writes no such line. A job that BullMQ itself fails because its worker stopped
renewing the lock (a stall) is logged with the reason `JOB_STALLED`, never as a
handler error.

#### Inspect and requeue failed events

`DeadLetterQueue` (`consumers/dead-letter.ts`) is the operator's view. It returns
ids and reason codes only, never a payload. An operator reaches it through
`processes/dead-letters.ts`; the arguments are in the
[runbook](runbooks/background-processes.md#failed-events). Locally, with the worker's and the
relay's database URLs and `VALKEY_URL` set:

```sh
pnpm --filter @pm/api build
pnpm --filter @pm/api events:dead-letters list
pnpm --filter @pm/api events:dead-letters replay --consumer documents.canonical-copy --all
pnpm --filter @pm/api events:dead-letters replay --consumer documents.canonical-copy --all --execute
```

- **Paging.** The failed set is read 100 jobs at a time, oldest failure first, and reading stops as soon as `limit` jobs are found. No call loads the whole set.
- **Signature failures are refused.** `INVALID_ENVELOPE_SIGNATURE` is a security signal (an altered envelope, or a key that has retired). `requeue({ all: true })` leaves those jobs in place and lists their ids in `skipped`. Requeueing one by `eventId` throws. Pass `{ force: true }` only after finding out why it failed.
- **A bulk requeue returns the ids it moved.** If a retry fails partway, the thrown `PartialRequeueError` carries `requeued`, the ids already moved back to waiting, and the original error as `cause`. Nothing is rolled back: the moved events are simply waiting again, and a repeat is safe because the inbox drops duplicates.
- **A discard reason is logged**, so it must hold no business data: no names, amounts or document contents. Write "duplicate of a manual fix", not what the document said.

A requeue resets the attempts and moves the job back to waiting. The worker
verifies the envelope again, so a key retired since the event was signed makes it
fail again with `INVALID_ENVELOPE_SIGNATURE`, and the inbox drops a repeat, so a
requeue is safe to repeat.

### Run the relay and the worker

Both are processes of the API image (ADR-0013 D11). Build first, then:

```bash
pnpm --filter @pm/api start:relay    # node dist/relay.js, login pm_relay
pnpm --filter @pm/api start:worker   # node dist/worker.js, login pm_app
```

`node dist/worker.js --with-relay` runs both in one process, and is accepted only
when `DEPLOYMENT_PROFILE=demo`; its one health port (the worker's) then reports the
relay too. `EVENTS_RELAY_LEASE_SECONDS` must exceed `EVENTS_RELAY_PUBLISH_TIMEOUT_MS`
by at least 6 seconds, or the process refuses to start. Outside the `local` profile a
process also refuses a login it must not hold: `DATABASE_MIGRATION_URL` in either, and
`DATABASE_URL` in the relay. The API refuses `EVENTS_RELAY_DATABASE_URL` there. Each
process reads only its own settings:

| Variable                                                 | Process | Default        | Purpose                                                                                             |
| -------------------------------------------------------- | ------- | -------------- | --------------------------------------------------------------------------------------------------- |
| `VALKEY_URL`                                             | both    | required       | The queue instance.                                                                                 |
| `EVENTS_RELAY_DATABASE_URL`                              | relay   | required       | Login `pm_relay`. A worker that holds it refuses to start.                                          |
| `EVENTS_SIGNING_KEY_ID`, `EVENTS_SIGNING_PRIVATE_KEY`    | relay   | required       | Ed25519 key id and base64 PKCS#8 DER private key. A worker that holds the key refuses to start.     |
| `DATABASE_URL`                                           | worker  | required       | Login `pm_app`.                                                                                     |
| `EVENTS_VERIFY_PUBLIC_KEYS`                              | worker  | required       | `keyId:base64` SPKI DER public keys, comma separated: the active key and every one not yet retired. |
| `WORKFLOW_TIMERS`                                        | worker  | `on`           | `off` fires no reminder, due date or escalation; use it after a database restore (runbook).         |
| `WORKFLOW_TIMER_DATABASE_URL`                            | worker  | required       | Login `pm_timer`, only while the timers are on. In `local`, unset leaves the job unscheduled.       |
| `AUDIT_VERIFY_DATABASE_URL`                              | worker  | required       | Login `pm_auditor`, for the daily audit verification. In `local`, unset leaves it unscheduled.      |
| `AUDIT_ANCHOR_S3_*`                                      | worker  | unset          | `BUCKET` (with object lock), `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`: all or none (runbook).           |
| `WORKFLOW_DEEMED_WITHHOLD_BEFORE`                        | worker  | unset          | ISO 8601 with offset. Deemed outcomes that fell due before it are withheld; set after a restore.    |
| `EVENTS_RELAY_HEALTH_PORT`, `EVENTS_WORKER_HEALTH_PORT`  | each    | `3001`, `3002` | `GET /healthz` and `GET /readyz`. No other route.                                                   |
| `SHUTDOWN_TIMEOUT_MS`                                    | both    | `25000`        | Upper bound of a graceful stop on `SIGTERM`.                                                        |
| `ATTACHMENT_ORPHAN_SWEEP`                                | worker  | `dry-run`      | `delete`, `dry-run` or `off`.                                                                       |
| `S3_REGION`, `S3_BUCKET`                                 | worker  | required       | The store, as for the API; also `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`. Not needed in `local`.        |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`               | worker  | required       | The sweep identity (`infra/storage/sweep-policy.json`). The upload pair is refused.                 |
| `S3_DOCUMENT_ACCESS_KEY_ID`, `..._SECRET_ACCESS_KEY`     | worker  | required       | The document jobs' identity (`infra/storage/document-policy.json`), while that module is on.        |
| `RENDERER_URL`, `RENDERER_USERNAME`, `RENDERER_PASSWORD` | worker  | none           | The render instance. All three or none; without them documents stay queued.                         |
| `DRAWING_CONVERSION_ENABLED`                             | worker  | `false`        | With `true` (set it on the API too) a DXF drawing may be uploaded and is converted to PDF.          |
| `DRAWING_CONVERTER_PYTHON`                               | worker  | see runbook    | The interpreter with `apps/api/cad-converter/requirements.txt`. Default `/opt/pm-cad/bin/python`.   |

Make a key pair for one installation (keep the private half in the platform's secret store):

```bash
node -e 'const k=require("node:crypto").generateKeyPairSync("ed25519");
console.log("private", k.privateKey.export({type:"pkcs8",format:"der"}).toString("base64"));
console.log("public ", k.publicKey.export({type:"spki",format:"der"}).toString("base64"))'
```

To rotate, follow "Rotate the signing key" in `docs/runbooks/background-processes.md`.

Both processes **refuse to start** with a database login that could step around
row-level security, or unless Valkey reports `maxmemory-policy noeviction` and a
non-zero `maxmemory`. The `valkey` service in `docker-compose.yml` sets both.
The relay pauses publishing above 80 percent memory or above
`EVENTS_QUEUE_WAITING_LIMIT` waiting jobs, and resumes below 75 percent.

Consumers are listed in `platform/events/registered-consumers.ts`, which both
processes read. While it is empty the relay marks events published with no receiver.
Stuck or unready processes: `docs/runbooks/background-processes.md`.

### Add a recurring job

Declare it with `defineJob` (`platform/jobs/define-job.ts`) in a `*.job.ts` file of the owning
module: a name `module.kebab-name`, the module id, an interval, a time limit and `create`, which
returns the run or says why the job cannot run here. Add it to `platform/jobs/registered-jobs.ts`.
The fitness test (`registered-jobs.test.ts`) fails on an unregistered job, and on a `*sweep*` or
`*purge*` file that no job runs. A run must be safe to repeat and to overlap (a run past its time
limit is abandoned, not killed), stop between steps when `signal` aborts, and return numbers only.
Never call `upsertJobScheduler` elsewhere.

### Publish failures

The relay sorts a failed publish into one of two classes
(`relay/publish-errors.ts`, an ADR-0013 D5 clarification):

- **Transport**: Valkey is unreachable or not accepting writes. The closed list is the socket errors `ECONNREFUSED`, `ECONNRESET`, `ECONNABORTED`, `EPIPE`, `ETIMEDOUT`, `EHOSTUNREACH`, `ENETUNREACH`, `ENOTFOUND` and `EAI_AGAIN`, ioredis `MaxRetriesPerRequestError`, "Connection is closed.", the relay's own publish timeout, and Valkey replies starting `LOADING`, `READONLY`, `OOM`, `CLUSTERDOWN`, `TRYAGAIN` or `MASTERDOWN`. The relay stops the batch, releases the claim and refunds `claim_count`, so a short outage does not quarantine healthy rows.
- **Permanent**: everything else (a serialisation `TypeError`, an oversized payload, a rejected command). The claim is **not** refunded and the batch goes on, so the row behind it still publishes. `claim_count` reaches `EVENTS_RELAY_MAX_CLAIMS` and the row is quarantined.

An unknown error is permanent on purpose. As a second guard, after
`EVENTS_RELAY_MAX_REFUNDED_FAILURES` refunded failures in a row on the same row, the next
failure counts as a claim, so even a misclassified error ends in quarantine.

The streak counter is **in memory and per relay process**. It resets on restart, and
with N relays the effective limit is up to N times the setting. A long `READONLY` or
`OOM` state, where `INFO` works but publishing fails, can therefore quarantine a
healthy row after about 20 refunded failures plus `EVENTS_RELAY_MAX_CLAIMS` (roughly
13 minutes at the 30 second backoff cap). An operator releases a quarantined row with
`dead-letters quarantine-release` (runbook "Failed events").

### Events troubleshooting

| Symptom                                                            | Likely cause and fix                                                                                                                                                                                |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Relay exits with `VALKEY_POLICY_INVALID`                           | Valkey is not `noeviction`, or `maxmemory` is 0. Fix the server; do not weaken the check.                                                                                                           |
| `OUTBOX_OUTSIDE_TENANT_TRANSACTION`                                | `emit` was called outside `withTenant`, or the request context tenant differs from the transaction's.                                                                                               |
| Events pile up, `events_relay_paused` is 1                         | A consumer queue is over the waiting limit or Valkey memory is high. Find the slow consumer first.                                                                                                  |
| `events_outbox_quarantined_total` above 0                          | A row failed to sign or publish `EVENTS_RELAY_MAX_CLAIMS` times. Fix the cause, then `dead-letters quarantine-release` (runbook "Failed events").                                                   |
| `defineConsumer` throws "no declared scope class" or "ADR-0005 R9" | The event type is missing from `EVENT_SCOPE_CLASSES`, or a non-`contract_party` consumer subscribed to a CON event.                                                                                 |
| A worker will not start with `VALKEY_POLICY_INVALID`               | Same as for the relay: Valkey must be `noeviction` with a `maxmemory` limit.                                                                                                                        |
| `LEASE_EXPIRED` in a consumer's log line                           | A job's worker kept dying or outliving its lease. Check the worker's memory, and that `timeoutMs` leaves room inside `leaseMs`.                                                                     |
| `JOB_STALLED` in a dead-letter line                                | A worker died or blocked the event loop past the lock time. Look at the worker's CPU and memory, and at handlers that run long without yielding.                                                    |
| An event sits in the failed set                                    | `dead-letters list` shows the code. Fix, then `dead-letters replay`. No effect on a `failed` effect job: create a new one. `INVALID_ENVELOPE_SIGNATURE` is a security signal: refused unless forced |
| A job failed with `INVALID_ENVELOPE_SIGNATURE`                     | The envelope was altered, or the key that signed it is retired. Never retried. Treat as a security signal.                                                                                          |

### Test the events code

Unit tests (`pnpm --filter @pm/api test:unit`) need no services. The integration
tests (`test/events/*.integration.test.ts`) start Postgres and Valkey with
Testcontainers, so they need Docker: `pnpm --filter @pm/api test:integration`.

## Web app

`apps/web` (`@pm/web`) is the React/Vite client: app shell, English and Arabic
(with full right-to-left layout) and server-side sign-in. Stack: Vite, React,
TanStack Router and Query, Tailwind CSS v4, i18next.

```bash
docker compose -f infra/docker/docker-compose.yml up -d --wait keycloak
pnpm --filter @pm/web dev       # http://127.0.0.1:5173 (strict port)
```

The web app signs in through the API (ADR-0011), so the API must be running with
its browser-session settings and `PUBLIC_ORIGIN=http://127.0.0.1:5173`. An anonymous
visit then redirects to Keycloak. Sign in with the **dev-only** realm
user below, which exists only in the local `pm-dev` realm
(`infra/docker/keycloak/import/pm-dev-realm.json`, imported on first Keycloak start).
A local API needs `OIDC_CLIENT_ID=pm-web` and, as `OIDC_CLIENT_SECRET`, the
development-only value of that client's `secret` field in the same file.

Sign-in is switched on by setting any of `PUBLIC_ORIGIN`, `SESSION_VALKEY_URL`,
`SESSION_LOCAL_KEK` or `AUTH_IP_PEPPER`. Then all seven variables below must be
set, or the API refuses to start. The `OIDC_*` variables alone leave it off. It
is mandatory outside the `local` profile and in production. Local examples:

| Variable             | Local value                                                              |
| -------------------- | ------------------------------------------------------------------------ |
| `PUBLIC_ORIGIN`      | `http://127.0.0.1:5173`                                                  |
| `OIDC_ISSUER_URL`    | `http://localhost:8080/realms/pm-dev`                                    |
| `OIDC_CLIENT_ID`     | `pm-web`                                                                 |
| `OIDC_CLIENT_SECRET` | the realm file's value, see above                                        |
| `SESSION_VALKEY_URL` | `redis://127.0.0.1:6379` (the local `valkey` service)                    |
| `AUTH_IP_PEPPER`     | any text of at least 16 characters                                       |
| `SESSION_LOCAL_KEK`  | base64 of exactly 32 random bytes, for example `openssl rand -base64 32` |

Plain `http` addresses are accepted only with `DEPLOYMENT_PROFILE=local`.

| Realm    | Client                  | Username   | Password            |
| -------- | ----------------------- | ---------- | ------------------- |
| `pm-dev` | `pm-web` (confidential) | `dev.user` | `dev-only-password` |

The standalone `pnpm --filter @pm/web ...` commands (lint, typecheck, test, e2e) read `@pm/contracts` from its `dist`, so run `pnpm --filter @pm/contracts build` first. The root commands (`pnpm lint`, `pnpm test`, ...) build it for you.

To re-import the realm after editing the JSON, wipe the Keycloak volume:
`docker compose -f infra/docker/docker-compose.yml down -v`, then start it again.

| Task                                                                                                        | Command                       |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Unit and accessibility tests                                                                                | `pnpm --filter @pm/web test`  |
| End-to-end tests (need a Chromium only; run once: `pnpm --filter @pm/web exec playwright install chromium`) | `pnpm --filter @pm/web e2e`   |
| Production build, then the 200 KB gzip initial-JS budget check                                              | `pnpm --filter @pm/web build` |
| Lint, including the physical-direction check                                                                | `pnpm --filter @pm/web lint`  |

The e2e suite answers the API itself, at the network edge (`apps/web/e2e/support.ts`), so
it needs no Keycloak or API. It signs in and out, checks the frame in English and
Arabic (`dir=rtl`) at phone and desktop widths, and runs axe (including colour
contrast). It runs locally and in CI (next section).

### End-to-end tests in CI

The workflow `.github/workflows/web-e2e.yml` (job `web-e2e`) runs every spec in
`apps/web/e2e/` on each pull request and each push to `main`. It is not a
required check yet.

- **What it starts:** nothing but the tests. Playwright starts the Vite dev server
  itself.
- **Steps:** install from the frozen lockfile, build `@pm/web` and its
  dependencies, install Playwright Chromium with system
  dependencies, then run `playwright test --trace off`.
- **Security:** `contents: read` only, actions pinned by full commit SHA, no
  secrets.
- **On failure:** the HTML report and screenshots are uploaded as the artifact
  `web-e2e-report` (kept 7 days). There are no retries, so a flaky test fails the
  run and must be fixed. Download the artifact and run
  `pnpm --filter @pm/web exec playwright show-report <folder>`.
- **Reproduce locally:** `pnpm --filter @pm/web e2e`. Add `CI=1` to get the CI settings (HTML
  report, screenshots, a fresh dev server). Add `--trace on` to record a trace.

### Configuration

Read once at startup in `apps/web/src/config/env.ts` and validated with Zod; a
missing or invalid value stops the app with a message naming the key. Every
`VITE_*` value is **public** (Vite inlines it into the bundle): never put a
secret here.

| Variable                  | Required   | Description                                                                                                                                                                                            |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_BASE_PATH`      | production | Path the browser calls the API on. Development default: `/api`.                                                                                                                                        |
| `VITE_DEPLOYMENT_PROFILE` | no         | Build-time `local` (default), `demo` or `production`. `demo` shows the permanent "Demo: synthetic data only" banner (English and Arabic). Any other value stops the app with a message naming the key. |

In development, Vite proxies `/api/*` to the API on `127.0.0.1:3000` and forwards
the path unchanged, so no CORS is needed. See `apps/web/.env.example`.

### Rules the web app enforces

- **No token reaches the browser.** The API keeps them; the browser holds only the HttpOnly session cookie. Changes carry the `X-PM-CSRF` header, added by the API client.
- **Logical CSS only.** Use `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `rounded-s|e`, never `ml-`, `pr-`, `left-`, `text-left` and friends. `pnpm lint` fails otherwise, so the same markup mirrors for Arabic. A deliberate exception needs `physical-direction-ok: <reason>` on the line.
- **Strings live in locale files.** Add a key to both `src/locales/en/<namespace>.json` and `src/locales/ar/<namespace>.json`; a test fails if the key sets differ.
- **Numbers and dates** go through `src/i18n/format.ts` (`en-AE` / `ar-AE`, Latin digits by default, UAE time zone).
- **Fonts are self-hosted** (IBM Plex Sans and Alexandria for Arabic, OFL-licensed, exact-pinned `@fontsource` packages, licence texts in `public/licences/`). No runtime font CDN.
- **Colours come from tokens only.** See **Theme and brand** below.
- **The product name is written once**, in `src/brand.ts`.

### Theme and brand

The look follows MubinFlow. Full reference: `docs/design/brand-and-theme.md`.

- **Where tokens live:** `apps/web/src/styles/tokens.css` is the only place a colour is written (light in `@theme static`, dark in `:root[data-theme='dark']`). Components use names such as `bg-surface`, `text-text-muted` or `border-divider`. Tailwind's default palette is removed.
- **Add a colour:** add it to both theme blocks in `tokens.css`, name it by role, add its pairs to `src/theme/tokens.test.ts`, then use it by name. A hex, `rgb()`, `hsl()` or palette class outside `tokens.css` fails `src/theme/no-raw-colour.test.ts`.
- **Contrast test:** `src/theme/tokens.test.ts` checks every text and UI pair in both themes against WCAG 2.2 AA (4.5:1 text, 3:1 UI parts and the focus ring), plus the accent, status and chart rules. It runs in `pnpm --filter @pm/web test`.
- **Light and dark:** the person chooses System, Light or Dark in the account menu (and on the sign-in screens). The choice is kept under `pm.theme` (guarded storage) and applied as `data-theme` by `public/theme-boot.js` before first paint. It is a separate file because the CSP allows `script-src 'self'` only.
- **Name and logo:** `src/brand.ts` holds the product name and `documentTitle()`. `src/brand.test.ts` fails on a stray copy of the name. Logo files are in `public/brand/`.

### Web app troubleshooting

| Symptom                                              | Likely cause and fix                                                                                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The web app shows "Application cannot start"         | A `VITE_*` value is missing or invalid in a production build. The message names each key; see **Web app** above.                                                       |
| Sign-in fails with "Invalid parameter: redirect_uri" | `PUBLIC_ORIGIN` is not the dev address, or the realm is from before server sign-in: wipe the Keycloak volume.                                                          |
| Keycloak shows no `pm-dev` realm                     | The realm is imported only when Keycloak starts with an empty data volume. Run `docker compose -f infra/docker/docker-compose.yml down -v`, then start Keycloak again. |

## Troubleshooting

| Symptom                                                                        | Likely cause and fix                                                                                                                                                                      |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The API exits at start with `Invalid configuration: ...`                       | An environment variable is missing or invalid. The message names each one; see the table above.                                                                                           |
| `role "pm_grant_definer" does not exist` while migrating                       | The database was created without `02-grants.sql`. Run it as the superuser (or recreate the dev volume as above).                                                                          |
| `role "pm_contract_definer" does not exist` while migrating                    | An older local database. Wipe it as above, or run that role's statements from `01-roles.sql` as the superuser.                                                                            |
| `role "pm_app" does not exist` while migrating                                 | The database was created without the bootstrap script. Run `docker compose -f infra/docker/docker-compose.yml down -v`, then `make dev-up`, or run `01-roles.sql` as the superuser.       |
| `role "pm_notification_definer" does not exist` while migrating                | An older local database. Wipe it as above, or run that role's statements from `01-roles.sql` as the superuser.                                                                            |
| `role "pm_roster_definer" does not exist` while migrating                      | An older local database. Wipe it as above, or run that role's statements from `01-roles.sql` as the superuser.                                                                            |
| `role "pm_tender_party" does not exist` while migrating                        | An older local database. Wipe it as above, or run that role's statements from `01-roles.sql` as the superuser.                                                                            |
| `role "pm_assistant_purge" does not exist` while migrating                     | An older local database. Wipe it as above, or run that role's statements from `01-roles.sql` as the superuser.                                                                            |
| `/api/ready` returns 503                                                       | The API cannot reach Postgres. Run `docker compose -f infra/docker/docker-compose.yml ps`, check `DATABASE_URL`, and look for `Readiness check failed` in the logs: it carries the cause. |
| Integration tests fail to start (`Could not find a working container runtime`) | Docker is not running or not reachable. Start Docker, or set `DOCKER_HOST`. Unit tests do not need Docker.                                                                                |
| Image pull fails with `429 Too Many Requests`                                  | Docker Hub anonymous pull rate limit. Run `docker login`, or retry later.                                                                                                                 |
| `Unsupported engine` or version warnings from pnpm                             | Wrong Node.js. Run `nvm use` (reads `.nvmrc`) and `corepack enable`.                                                                                                                      |
| `ERR_PNPM_IGNORED_BUILDS` after adding a dependency                            | pnpm 12 stops on dependency install scripts that have not been reviewed. Decide in `allowBuilds` in `pnpm-workspace.yaml`.                                                                |
| ESLint reports a type error about a workspace package                          | Packages are consumed from `dist`. Run `pnpm build` (Turborepo does this for you when you use `pnpm lint`, `pnpm typecheck` or `pnpm test`).                                              |
| A `pm_*` volume holds stale data after schema changes in dev                   | `docker compose -f infra/docker/docker-compose.yml down -v`, then `make dev-up` and migrate again.                                                                                        |

## Deployment

The demo environment runs on Render (compute) and Neon (PostgreSQL). The runbook is
[deployment/demo-render-neon.md](deployment/demo-render-neon.md); the Blueprint is
`render.yaml`. Build the container images locally with `make docker-build-api` and
`make docker-build-web` (they need Docker). The API reads `DEPLOYMENT_PROFILE`
(`local`, `demo` or `production`; unset means `production`, except under `NODE_ENV=test`) and the generic S3 settings
`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and
`S3_FORCE_PATH_STYLE` (all-or-nothing, and required outside `local`); the web build reads `VITE_DEPLOYMENT_PROFILE`.
Demo data is synthetic only.

The client-production Helm chart (`infra/helm/pm-platform`) is checked by the
`helm-check` job, which is not a required check. It installs helm 3.22.2 and
kubeconform 0.8.0 from their official releases, verifies each SHA-256 against the
release checksum file, then runs `CI=true make helm-check` (helm lint, a render with
`ci/ci-values.yaml`, strict kubeconform validation, and the restricted-v2 and
secret-scope assertions). Locally, install both tools (versions at the top of the
`Makefile`) and run `make helm-check`; without them the checks skip, and with `CI=true`
they fail.

### Key guard (`node dist/platform/key-custody/main.js`)

Its own process with its own settings: `KEY_STORE_URL`, `KEY_STORE_CA_FILE`,
`KEY_STORE_BACKUP_TOKEN_FILE`, `KEY_BACKUP_DIR`, `KEY_ALERT_RECIPIENTS` and the `SMTP_*` variables.
Defaults: a snapshot every 24 hours (`KEY_BACKUP_INTERVAL_HOURS`), an alert when the newest is older
than 26 (`KEY_BACKUP_MAX_AGE_HOURS`), kept 180 days (`KEY_BACKUP_KEEP_DAYS`), a check every 60
seconds (`KEY_GUARD_CHECK_SECONDS`), a repeat alert every 60 minutes (`KEY_ALERT_REPEAT_MINUTES`).
Runbook: `infra/key-store/README.md` section 5.
