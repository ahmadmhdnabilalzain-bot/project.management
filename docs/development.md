# Development guide

How to set up, run, test and debug the monorepo locally. The stack is decided in
[ADR-0004](decisions/0004-technology-stack-modular-monolith.md); the quality bar
is [ENGINEERING_STANDARDS.md](ENGINEERING_STANDARDS.md).

## Layout

| Path | What it is |
| --- | --- |
| `apps/api` | NestJS (Fastify) modular-monolith API. See its [README](../apps/api/README.md). |
| `packages/contracts` | Zod schemas and route contracts shared by every client; the OpenAPI document is generated from them. |
| `packages/config` | Shared TypeScript, ESLint and Prettier presets. |
| `infra/docker` | `docker-compose.yml` for the local stack and the Postgres role bootstrap script. |

## Prerequisites

- **Node.js 26.14.0** (the current LTS line, pinned in `.nvmrc` and `engines`). With nvm: `nvm install && nvm use`.
- **pnpm 12.26.0**, pinned by the `packageManager` field. With Corepack: `corepack enable`. Corepack then selects the right version automatically.
- **Docker** with the Compose plugin: needed for the local stack and for the integration tests (Testcontainers).
- **make** (optional but convenient). Every target is a thin wrapper over a `pnpm` or `docker compose` command.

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
pnpm --filter @pm/api dev
```

Check it is up:

```bash
curl -s localhost:3000/health        # {"status":"ok"}
curl -s localhost:3000/ready         # {"status":"ready","checks":{"database":"up"}}
curl -s localhost:3000/openapi.json  # OpenAPI 3.1 document
```

Swagger UI is at <http://localhost:3000/docs> outside production.

## Local services

`make dev-up` starts these from `infra/docker/docker-compose.yml`. All ports bind
to `127.0.0.1` only, and all credentials in that file are throwaway local
defaults.

| Service | Host port | Purpose |
| --- | --- | --- |
| postgres | 5432 | Primary database (roles `pm_migrator` and `pm_app`, database `pm`) |
| valkey | 6379 | Queues and timers (BullMQ) |
| minio | 9000 (S3), 9001 (console) | S3-compatible object storage |
| keycloak | 8080 | Identity provider, dev mode (admin user `admin`) |
| mailpit | 1025 (SMTP), 8025 (UI) | Catches outgoing mail |
| gotenberg | 3001 | HTML/Office to PDF conversion |

`make dev-down` stops the stack and keeps the data volumes. To wipe all local
data, run `docker compose -f infra/docker/docker-compose.yml down -v`.

## Database model

- **`pm_migrator`** owns the schema and runs migrations. It is never used by the running API.
- **`pm_app`** is the runtime role. It has no `BYPASSRLS`, owns nothing and cannot run DDL, so row-level security always applies to it.
- Both roles are created by `infra/docker/postgres/init/01-roles.sql`, the same script the integration tests run. A real environment provisions them through infrastructure; the first migration grants privileges to `pm_app` and fails loudly if the role does not exist.
- Tenant-owned queries go through `Database.withTenant(tenantId, fn)`, which opens a transaction and binds `app.tenant_id` for that transaction only. A query with no tenant context returns no rows.

## Run, test and check

| Task | Command |
| --- | --- |
| Lint (ESLint + Prettier check) | `make lint` or `pnpm lint` |
| Type-check | `make typecheck` or `pnpm typecheck` |
| All tests (unit + integration) | `make test` or `pnpm test` |
| Unit tests only (no Docker) | `pnpm --filter @pm/api test:unit` |
| Integration tests only | `pnpm --filter @pm/api test:integration` |
| Build | `make build` or `pnpm build` |
| Format files | `pnpm format` |
| Everything CI runs | `make check` |

**`pnpm test` (and `make test`, `make check`) needs Docker.** The integration
tests use Testcontainers to start a throwaway Postgres, and they deliberately do
not skip when Docker is missing: a silent skip would hide a broken tenant
isolation check. They do not touch the `make dev-up` database. With no Docker,
run `pnpm --filter @pm/api test:unit` and rely on CI for the integration tests.

## CI security checks

Five jobs close threat-model gap T-34 (decision D-15). They run next to the
eight required jobs and are **not required checks yet**; the leader adds them
once they are stable. Tool versions and checksums are pinned in
`.github/workflows/ci.yml` and `.github/workflows/codeql.yml`.

| Job | Runs on | Blocks | Run locally |
| --- | --- | --- | --- |
| `dependency-audit` (ci.yml) | PR, push to `main` | HIGH or CRITICAL advisories in `pnpm-lock.yaml`. Lower severities are printed, not blocking. | `pnpm audit --audit-level=high` |
| `dependency-review` (ci.yml) | PR only | New dependencies with a HIGH+ advisory, or an AGPL, GPL or SSPL licence (the code is proprietary, L-021). | Not possible: needs GitHub's dependency graph. Check licences with `pnpm licenses list`. |
| `codeql` (codeql.yml) | PR, push to `main`, weekly | Alerts from the `security-extended` JavaScript/TypeScript queries. Results also appear under Security, Code scanning. | Not practical: use the CodeQL CLI only to reproduce one alert. |
| `sbom` (ci.yml) | push to `main` | Nothing. Uploads a CycloneDX SBOM (`sbom-cyclonedx`) as a workflow artifact kept 30 days. | `trivy fs --scanners none --format cyclonedx --output sbom.cdx.json .` |
| `image-scan` (ci.yml) | PR, push to `main` | HIGH or CRITICAL vulnerabilities **with a fix available** in any image listed in `infra/docker/docker-compose.yml`. | `docker compose -f infra/docker/docker-compose.yml config --images` lists the images; scan each with `trivy image --severity HIGH,CRITICAL --ignore-unfixed <image>`. |

When a job fails:

- **`dependency-audit`:** run `pnpm why <package>` to find the parent, upgrade it or add an `overrides` entry (`pnpm-workspace.yaml`) in a reviewed PR. Never lower `--audit-level` to get green.
- **`dependency-review`:** the job summary names the package and licence or advisory. Replace the dependency. A licence exception needs an ADR.
- **`image-scan`:** bump the image tag in `docker-compose.yml`. If no fixed tag exists yet, record the CVE and an expiry in the PR. Do not add `.trivyignore` entries without one.
- **`codeql`:** open the alert under Security, Code scanning. Fix it, or dismiss it with a written reason.

Images are pinned by tag; digest pinning is a later task.

### Private-repo fallback

The repo is public until the build is finished (L-008). `dependency-review` and
`codeql` use GitHub code scanning and the dependency graph, which need GitHub
Advanced Security on a private repo. If the repo goes private without it, replace
them (this is not implemented yet):

- `codeql` with Semgrep Community Edition (`semgrep scan --config p/typescript --config p/security-audit --error`), which runs without a GitHub licence.
- `dependency-review` with `osv-scanner` on `pnpm-lock.yaml` for advisories, plus a licence check with `pnpm licenses list --json` against the same AGPL, GPL and SSPL deny list.

`dependency-audit`, `sbom` and `image-scan` need no GitHub licence and keep
working unchanged.

## Migrations

Migrations are forward-only SQL files in `apps/api/drizzle/`, generated by
drizzle-kit and reviewed like code (Standards §8).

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
- An integration test (the RLS fitness function) fails if any table in `public` has RLS enabled but not forced, or has a `tenant_id` column without RLS.

## Environment variables (API)

The API reads these once at startup in `apps/api/src/config`. They are validated
with a Zod schema: if any is missing or invalid, the process exits with one
message listing **every** problem. Nothing else in the code reads `process.env`.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | none | Postgres connection URL for the runtime role `pm_app` (`postgres://` or `postgresql://`). |
| `NODE_ENV` | no | `development` | `development`, `test` or `production`. Production disables Swagger UI. |
| `HOST` | no | `0.0.0.0` | Interface to bind. |
| `PORT` | no | `3000` | TCP port, 1 to 65535. |
| `LOG_LEVEL` | no | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |
| `APP_VERSION` | no | `0.0.0-dev` | Version stamped on every log line and the OpenAPI document. Set to the release or commit in deployments. |
| `DATABASE_POOL_MAX` | no | `10` | Maximum pooled connections, 1 to 100. |
| `DATABASE_CONNECT_TIMEOUT_MS` | no | `5000` | Time allowed to obtain a connection, 100 to 60000. |
| `DATABASE_STATEMENT_TIMEOUT_MS` | no | `10000` | Server-side limit for one statement, 100 to 300000. |
| `READINESS_TIMEOUT_MS` | no | `2000` | Upper bound for the `/ready` database check, 100 to 30000. A hung database returns 503 within this time. |

With `NODE_ENV=production` the API refuses to start if `DATABASE_URL` uses the
`pm_migrator` user or one of the local-development default passwords. The error
names the rule, never the value. Hosts such as `localhost` stay allowed.

`DATABASE_MIGRATION_URL` is **not** read by the API. It is read only by
drizzle-kit (`pnpm --filter @pm/api db:migrate`) and must point at the
`pm_migrator` role.

## Observability

- Logs are JSON, one object per line: `timestamp` (UTC ISO 8601), `level`, `service`, `version`, `message`, `requestId`, plus `tenantId` once a tenant is bound. `authorization`, `cookie`, `password` and token fields are redacted by the logger.
- Every response carries `x-request-id`. Send your own `x-request-id` (letters, digits, `.`, `_`, `-`, up to 128 characters) to correlate a call end to end; anything else is replaced with a generated id.
- Errors are `application/problem+json` (RFC 9457) with a stable `code` and the same `requestId`. Take the `requestId` from the response and search the logs for it to find the full error, including the stack trace, which is never sent to clients.
- Responses carry security headers from `@fastify/helmet` (strict `default-src 'none'` CSP, `nosniff`, HSTS, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`). Only `/docs` (Swagger UI, never present in production) gets a relaxed CSP.
- Client errors caused by malformed requests (bad JSON, body too large, wrong media type, ...) get fixed, generic wording in `detail`. Framework messages are never echoed; the original error is in the logs under the same `requestId`.
- `/health` is liveness (no dependency checks). `/ready` is readiness: it returns 503 with `{"status":"not_ready"}` when the database is unreachable or does not answer within `READINESS_TIMEOUT_MS`, and logs the cause.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| The API exits at start with `Invalid configuration: ...` | An environment variable is missing or invalid. The message names each one; see the table above. |
| `role "pm_app" does not exist` while migrating | The database was created without the bootstrap script. Run `docker compose -f infra/docker/docker-compose.yml down -v`, then `make dev-up`, or run `01-roles.sql` as the superuser. |
| `/ready` returns 503 | The API cannot reach Postgres. Run `docker compose -f infra/docker/docker-compose.yml ps`, check `DATABASE_URL`, and look for `Readiness check failed` in the logs: it carries the cause. |
| Integration tests fail to start (`Could not find a working container runtime`) | Docker is not running or not reachable. Start Docker, or set `DOCKER_HOST`. Unit tests do not need Docker. |
| Image pull fails with `429 Too Many Requests` | Docker Hub anonymous pull rate limit. Run `docker login`, or retry later. |
| `Unsupported engine` or version warnings from pnpm | Wrong Node.js. Run `nvm use` (reads `.nvmrc`) and `corepack enable`. |
| `ERR_PNPM_IGNORED_BUILDS` after adding a dependency | pnpm 12 stops on dependency install scripts that have not been reviewed. Decide in `allowBuilds` in `pnpm-workspace.yaml`. |
| ESLint reports a type error about a workspace package | Packages are consumed from `dist`. Run `pnpm build` (Turborepo does this for you when you use `pnpm lint`, `pnpm typecheck` or `pnpm test`). |
| A `pm_*` volume holds stale data after schema changes in dev | `docker compose -f infra/docker/docker-compose.yml down -v`, then `make dev-up` and migrate again. |
