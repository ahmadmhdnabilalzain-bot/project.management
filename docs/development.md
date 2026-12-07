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

| Service   | Host port                 | Purpose                                                            |
| --------- | ------------------------- | ------------------------------------------------------------------ |
| postgres  | 5432                      | Primary database (roles `pm_migrator` and `pm_app`, database `pm`) |
| valkey    | 6379                      | Queues and timers (BullMQ)                                         |
| minio     | 9000 (S3), 9001 (console) | S3-compatible object storage                                       |
| keycloak  | 8080                      | Identity provider, dev mode (admin user `admin`)                   |
| mailpit   | 1025 (SMTP), 8025 (UI)    | Catches outgoing mail                                              |
| gotenberg | 3001                      | HTML/Office to PDF conversion                                      |

`make dev-down` stops the stack and keeps the data volumes. To wipe all local
data, run `docker compose -f infra/docker/docker-compose.yml down -v`.

## Database model

- **`pm_migrator`** owns the schema and runs migrations. It is never used by the running API.
- **`pm_app`** is the runtime role. It has no `BYPASSRLS`, owns nothing and cannot run DDL, so row-level security always applies to it.
- Both roles are created by `infra/docker/postgres/init/01-roles.sql`, the same script the integration tests run. A real environment provisions them through infrastructure; the first migration grants privileges to `pm_app` and fails loudly if the role does not exist.
- Tenant-owned queries go through `Database.withTenant(tenantId, fn)`, which opens a transaction and binds `app.tenant_id` for that transaction only. A query with no tenant context returns no rows.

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

Five jobs close threat-model gap T-34 (decision D-15). They run next to the
eight required jobs and are **not required checks yet**; the leader adds them
once they are stable. Tool versions and checksums are pinned in
`.github/workflows/ci.yml` and `.github/workflows/codeql.yml`.

| Job                             | Runs on                    | Blocks                                                                                                                                                                                                                                                                                                                           | Run locally                                                                                                                                                           |
| ------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dependency-audit` (ci.yml)     | PR, push to `main`         | HIGH or CRITICAL advisories in `pnpm-lock.yaml`. Lower severities are printed, not blocking.                                                                                                                                                                                                                                     | `pnpm audit --audit-level=high`                                                                                                                                       |
| `dependency-review` (ci.yml)    | PR only                    | New dependencies with a HIGH+ advisory, or an AGPL, GPL or SSPL licence (the code is proprietary, L-021).                                                                                                                                                                                                                        | Not possible: needs GitHub's dependency graph. Check licences with `pnpm licenses list`.                                                                              |
| `codeql` (codeql.yml)           | PR, push to `main`, weekly | Alerts from the `security-extended` JavaScript/TypeScript queries. Results also appear under Security, Code scanning.                                                                                                                                                                                                            | Not practical: use the CodeQL CLI only to reproduce one alert.                                                                                                        |
| `sbom` (ci.yml)                 | push to `main`             | Nothing. Uploads a CycloneDX SBOM (`sbom-cyclonedx`) as a workflow artifact kept 30 days.                                                                                                                                                                                                                                        | `trivy fs --format cyclonedx --output sbom.cdx.json .`                                                                                                                |
| `image-scan-dev-stack` (ci.yml) | PR, push to `main`         | **Nothing (informational, never a required check).** Scans the third-party dev-stack images in `infra/docker/docker-compose.yml` for fixable HIGH or CRITICAL findings, uploads SARIF to code scanning (one category per image) and writes a per-image count table to the job summary. A pull or scan error still fails the job. | `docker compose -f infra/docker/docker-compose.yml config --images` lists the images; scan each with `trivy image --severity HIGH,CRITICAL --ignore-unfixed <image>`. |

When a job fails:

- **`dependency-audit`:** run `pnpm why <package>` to find the parent, upgrade it or add an `overrides` entry (`pnpm-workspace.yaml`) in a reviewed PR. Never lower `--audit-level` to get green.
- **`dependency-review`:** the job summary names the package and licence or advisory. Replace the dependency. A licence exception needs an ADR.
- **`image-scan-dev-stack`:** it never blocks. Read the job summary and the code-scanning alerts (tool Trivy). Findings clear when Dependabot proposes a rebuilt image digest. Bump the pinned tag and digest deliberately in a reviewed PR.
- **`codeql`:** open the alert under Security, Code scanning. Fix it, or dismiss it with a written reason.

Compose images are pinned by tag **and** `sha256` digest (the multi-arch index
digest). To bump one, pick the new tag, read its index digest from the registry
(`docker buildx imagetools inspect <image>:<tag>`), update both in
`infra/docker/docker-compose.yml`, and let `image-scan-dev-stack` report on it. Dependabot
(`docker-compose` ecosystem, weekly) proposes these bumps. Trivy's version is
pinned in the Makefile (`TRIVY_VERSION`) and must match `ci.yml`.

`dependency-review` uses the action's `deny-licenses` option, which upstream has
deprecated for possible removal in a later major release (see
[actions/dependency-review-action#938](https://github.com/actions/dependency-review-action/issues/938)).
The replacement is a config file (`config-file:`) with an `allow-licenses` list
of the licences we accept. Switch when the option is removed or when the
approved-licence list is decided.

### Which CI jobs run on a pull request

Most pull requests change only documents, and CI capacity is limited, so a
`changes` job (`scripts/ci_changes.py`, in both `ci.yml` and `codeql.yml`) diffs
the PR against its base and gates the heavy jobs. No third-party action is used.

| Flag     | True when                                                                    | Jobs it gates                                      |
| -------- | ---------------------------------------------------------------------------- | -------------------------------------------------- |
| `code`   | any changed file is not under `docs/` and does not end in `.md`              | `lint`, `typecheck`, `test`, `build`, `codeql`     |
| `deps`   | a `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml` changed anywhere | `dependency-audit` (also runs when `code` is true) |
| `docker` | anything under `infra/docker/` or `.github/workflows/` changed               | `compose-images`, `image-scan-dev-stack`           |

`markdown-lint`, `governance`, `secret-scan`, `workflow-lint` and
`dependency-review` always run. Pushes to `main` and scheduled runs set every
flag, so nothing is skipped there.

The gate **fails closed**. GitHub counts a job skipped by `if` as a pass for a
required check, so a wrong skip would let an unchecked change merge. Each gated
job therefore runs unless `changes` succeeded _and_ said the group is not
needed: `!cancelled() && (needs.changes.result != 'success' || <flag> == 'true')`.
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

### Dev-stack version pins

Postgres and Keycloak major versions are upgraded by hand, together with
everything that depends on them. `scripts/check_postgres_pin.py` (part of
`make governance` and the CI `governance` job) fails when the Postgres tag in
`infra/docker/docker-compose.yml` differs from `POSTGRES_IMAGE` in
`apps/api/test/tenant-isolation.integration.test.ts`. Dependabot ignores major
bumps of those two images for the same reason. A Keycloak major also changes the
realm import in `infra/docker/keycloak/import/`.

### Image scanning policy

- `image-scan-dev-stack` covers third-party, dev-only images that we never ship. Their findings clear only when upstream rebuilds and change daily, so the job reports and never blocks. It must not be added to the required checks.
- The job name `image-scan` is reserved for the images **we build and ship**. It is added with the first Dockerfiles.
- When it exists it blocks on HIGH or CRITICAL findings that have a fix available (`ignore-unfixed`).
- An exception is allowed only as an entry in `.trivyignore.yaml` with a `statement` (the reason) and an `expired_at` date at most 30 days out. A bare `.trivyignore` list is not allowed.
- `sbom` shows as _skipped_ on pull requests because it runs only on pushes to `main`: one SBOM per merged commit. Its artifact appears on the `main` run.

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
- An integration test (the RLS fitness function) fails if any application table lacks `ENABLE` and `FORCE` RLS (with or without a `tenant_id` column), or if any policy's `USING` or `WITH CHECK` does not reference `app.tenant_id`. The only exemption is the reviewed allowlist at the top of that test, with a reason per entry.

## Environment variables (API)

The API reads these once at startup in `apps/api/src/config`. They are validated
with a Zod schema: if any is missing or invalid, the process exits with one
message listing **every** problem. Nothing else in the code reads `process.env`.

| Variable                        | Required | Default       | Description                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | -------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | yes      | none          | Postgres connection URL for the runtime role `pm_app` (`postgres://` or `postgresql://`).                                                                                                                                                                                                                            |
| `NODE_ENV`                      | no       | `development` | `development`, `test` or `production`. Production disables Swagger UI.                                                                                                                                                                                                                                               |
| `HOST`                          | no       | `0.0.0.0`     | Interface to bind.                                                                                                                                                                                                                                                                                                   |
| `PORT`                          | no       | `3000`        | TCP port, 1 to 65535.                                                                                                                                                                                                                                                                                                |
| `LOG_LEVEL`                     | no       | `info`        | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`.                                                                                                                                                                                                                                                      |
| `APP_VERSION`                   | no       | `0.0.0-dev`   | Version stamped on every log line and the OpenAPI document. Set to the release or commit in deployments.                                                                                                                                                                                                             |
| `DATABASE_POOL_MAX`             | no       | `10`          | Maximum pooled connections, 1 to 100.                                                                                                                                                                                                                                                                                |
| `DATABASE_CONNECT_TIMEOUT_MS`   | no       | `5000`        | Time allowed to obtain a connection, 100 to 60000.                                                                                                                                                                                                                                                                   |
| `DATABASE_STATEMENT_TIMEOUT_MS` | no       | `10000`       | Server-side limit for one statement, 100 to 300000.                                                                                                                                                                                                                                                                  |
| `TRUST_PROXY_HOPS`              | no       | `0`           | Reverse proxies whose `X-Forwarded-For` entries are trusted: `0` to `2`. Use `1` behind the ALB. Anything else is rejected at startup. With `0` the header is ignored for the client address. With `1` or more the network must let only the load balancer reach the API, or a direct client could forge the header. |
| `READINESS_TIMEOUT_MS`          | no       | `2000`        | Upper bound for the `/ready` database check, 100 to 30000. A hung database returns 503 within this time.                                                                                                                                                                                                             |

With `NODE_ENV=production` the API refuses to start if `DATABASE_URL` uses the
`pm_migrator` user or one of the local-development default passwords. The error
names the rule, never the value. Hosts such as `localhost` stay allowed.

`DATABASE_MIGRATION_URL` is **not** read by the API. It is read only by
drizzle-kit (`pnpm --filter @pm/api db:migrate`) and must point at the
`pm_migrator` role.

## Attachments

Every record can carry files (L-016). Slice 1 of the pipeline (ADR-0007) is the storage
port, the `attachments` table and the presigned upload and download flows. Virus scanning and
processing arrive in slice 2, after the event outbox.

Code: `apps/api/src/platform/storage` (the `ObjectStorage` port, the S3-compatible adapter and
an in-memory fake) and `apps/api/src/modules/attachments` (service, controller, state machine).

**Flow.** All routes are under `/v1/attachments`.

1. `POST /` with `recordType`, `recordId`, `filename`, `contentType`, `sizeBytes` returns an upload slot: a presigned `PUT` URL and the headers to send with it. The size and type are part of the signature.
2. The client `PUT`s the bytes straight to storage.
3. `POST /{id}/complete`. The server `HEAD`s the object, checks size and type against the declaration, copies exactly the inspected bytes (pinned by etag) to a server-owned key, deletes the client-writable one and sets the status to `quarantined`. A mismatch deletes the object and sets `rejected`.
4. `GET /{id}/download` returns a presigned `GET` (at most 5 minutes, `Content-Disposition: attachment`, neutral content type) **only when the status is `clean`**. Anything else, and anything the caller may not see, is `404`.
5. `GET /{id}` returns the metadata and status, so a client can poll.

Status: `pending_upload` to `quarantined` to `clean` or `rejected` to `deleted`. The legal
transitions live in `attachment-status.ts`; the database also CHECKs the value set.

**Keys** are `t/<tenant_id>/pending/<uuid>` and `t/<tenant_id>/stored/<uuid>`: tenant-prefixed,
random, no filename and no content hash, so a key is never an existence oracle (threat model
D-16). There is no deduplication in this slice.

**Not wired yet (deny by default).** Until `@pm/policy` and the session module land, the module
binds `DenyAllAttachmentAccessPolicy` and `UnauthenticatedCallerResolver`, so every route answers
`401`. Replace those two providers in `attachments.module.ts` (or override them in a test).
`POST /{id}/mark-clean` is a dev-only stand-in for the scanner and answers `403` unless
`DEPLOYMENT_PROFILE=local`.

**Configuration** (read in `apps/api/src/config`, like every variable):

| Variable                           | Required           | Default                                                     | Description                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------- | ------------------ | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYMENT_PROFILE`               | no                 | `local` if `NODE_ENV=test`, else `production` (fail closed) | `local`, `demo` or `production` (ADR-0012). `local` enables dev-only shortcuts (no malware scan) and is refused with `NODE_ENV=production`; **set `DEPLOYMENT_PROFILE=local` explicitly for local development**. A startup warning is logged whenever it is active. Every profile except `local` needs the `STORAGE_*` credentials or the API refuses to start. |
| `STORAGE_BUCKET`                   | with the two below | none                                                        | Bucket name. Set `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID` and `STORAGE_SECRET_ACCESS_KEY` together. Required outside the `local` profile and under `NODE_ENV=production` (startup fails, naming each missing variable). In `local` with none set, uploads and downloads answer `503`.                                                                          |
| `STORAGE_ACCESS_KEY_ID`            | with the bucket    | none                                                        | Access key id.                                                                                                                                                                                                                                                                                                                                                  |
| `STORAGE_SECRET_ACCESS_KEY`        | with the bucket    | none                                                        | Secret key. Never logged. The local MinIO password is refused in production.                                                                                                                                                                                                                                                                                    |
| `STORAGE_ENDPOINT_URL`             | no                 | AWS S3                                                      | Endpoint of any S3-compatible service (MinIO, Cloudflare R2).                                                                                                                                                                                                                                                                                                   |
| `STORAGE_REGION`                   | no                 | `auto`                                                      | Signing region. `auto` suits R2; AWS and MinIO need the real one (MinIO: `us-east-1`).                                                                                                                                                                                                                                                                          |
| `STORAGE_FORCE_PATH_STYLE`         | no                 | `false`                                                     | `true` for MinIO (`host/bucket/key` URLs).                                                                                                                                                                                                                                                                                                                      |
| `ATTACHMENT_MAX_SIZE_BYTES`        | no                 | `104857600`                                                 | Largest accepted file, 1 to 5368709120.                                                                                                                                                                                                                                                                                                                         |
| `ATTACHMENT_ALLOWED_CONTENT_TYPES` | no                 | PDF, JPEG, PNG, WebP, HEIC, text, CSV, Word, Excel          | Comma-separated allow-list. SVG and HTML are deliberately absent.                                                                                                                                                                                                                                                                                               |
| `ATTACHMENT_URL_TTL_SECONDS`       | no                 | `300`                                                       | Lifetime of presigned URLs, 10 to 300 (threat model T-18).                                                                                                                                                                                                                                                                                                      |

**Try it against the dev MinIO** (`make dev-up`; create the bucket once with the MinIO console on
port 9001, or `mc mb`):

```bash
export DEPLOYMENT_PROFILE=local STORAGE_ENDPOINT_URL=http://localhost:9000 \
  STORAGE_REGION=us-east-1 STORAGE_FORCE_PATH_STYLE=true STORAGE_BUCKET=pm-files \
  STORAGE_ACCESS_KEY_ID=minio_dev STORAGE_SECRET_ACCESS_KEY=minio_dev_password
```

**Implementation notes, slice 1** (decisions and deferrals, so slice 2 starts from facts):

- **Key layout.** ADR-0007 describes content-addressed storage. Slice 1 uses `t/<tenant>/<stage>/<uuid>` instead: a random key carries no content hash, so it is no existence oracle and allows no dedup, inside or across tenants (D-16). Content hashing, if wanted, is slice 2's SHA-256 recompute and lives in the database, never in the key.
- **Error mapping.** An attachment id in the URL that is missing or hidden is `404 NOT_FOUND` (D-04). A `recordId` in the request body that the caller cannot attach to is `422 REFERENCE_INVALID`. Each `complete` rule has its own stable 422 code: `UPLOAD_NOT_FOUND`, `UPLOAD_MISMATCH`, `ATTACHMENT_STATE_CHANGED`.
- **Deferred to slice 2:** the per-tenant data key through the key-management port (D-07); the SHA-256 recompute; the `locked/<version_id>` stage for S3 object lock; EXIF stripping (T-19); a sweeper for abandoned `pending_upload` rows and orphaned `pending` objects; project scope (a nullable `project_id` with a composite `(tenant_id, project_id)` foreign key, before the policy service lands).
- **Also deferred.** (R5) Routes move under `/v1/projects/{projectId}` once `project_id` lands in slice 2, before the policy wiring. (R7, L-039) An attachment inherits its parent record's class: one on a CON record lives in a CON sibling table (ruling R9: one class per table, no nullable `contract_id` with a conditional policy) and the policy port checks it. (R2) There is no `rowVersion` or ETag in responses yet; mutating routes take `If-Match` when slice 2 adds client-visible state changes.
- **Migration follow-ups.** `0001` is renumbered when the API core slice lands. Any foreign key on `uploaded_by` to a tenant-scoped `users` table must be composite `(tenant_id, id)`.

**Tests.** Unit tests (service rules, state machine, filename handling, HTTP surface, presigned
URL shape) run without Docker. `attachments.integration.test.ts` (row-level security, constraints,
optimistic transitions) and `s3-object-storage.integration.test.ts` (the adapter against MinIO,
including signature checks) use Testcontainers like the rest of `test:integration`.

**Troubleshooting.**

- `503` with "File storage is not available": local profile with no `STORAGE_*` variables set.
- `503` with "temporarily unavailable": the provider call failed; the log line carries the SDK error as `cause` and the operation name (`head`, `copy`, ...). Check the endpoint, the path-style flag and the credentials.
- The client's `PUT` gets `403 SignatureDoesNotMatch`: it must send exactly the returned `content-type` and `content-length`, and not after the URL expired.
- `complete` answers `422 UPLOAD_MISMATCH` and the attachment is `rejected`: the stored size or type differs from the declaration. Request a new slot. `422 UPLOAD_NOT_FOUND` means nothing reached storage yet (upload, then retry); `422 ATTACHMENT_STATE_CHANGED` means a concurrent request won (re-read and retry).
- Logs never contain presigned URLs: the logger strips `X-Amz-*` values (`platform/logging/sensitive-data.ts`). Do not log a URL anyway.

## Observability

- Logs are JSON, one object per line: `timestamp` (UTC ISO 8601), `level`, `service`, `version`, `message`, `requestId`, plus `tenantId` once a tenant is bound. `authorization`, `cookie`, `password` and token fields are redacted by the logger.
- Every response carries `x-request-id`. Send your own `x-request-id` (letters, digits, `.`, `_`, `-`, up to 128 characters) to correlate a call end to end; anything else is replaced with a generated id.
- Errors are `application/problem+json` (RFC 9457) with a stable `code` and the same `requestId`. Take the `requestId` from the response and search the logs for it to find the full error, including the stack trace, which is never sent to clients.
- **No CORS.** The web app and the API share one origin (Vite proxy in development, ALB path routing in AWS; threat model D-03), so the API sends no `Access-Control-Allow-*` headers and does not register `@fastify/cors`. A test covers a cross-origin request and a preflight. Do not add CORS to make a cross-origin call work; route it through the same origin instead.
- Logs are scrubbed before they are written: field names in data classes S3 and S4 (identity documents, contact details, injury data, wages, bank details, and `*_enc` columns) are blanked at any depth, and the value of every `X-Amz-*` query parameter in a presigned URL is stripped. Database errors are logged without `detail`, `where`, `hint` or bound parameter values, and neither the logs nor any response ever carry them. Log errors under the `err` key so the error serializer applies.
- Responses carry security headers from `@fastify/helmet` (strict `default-src 'none'` CSP, `nosniff`, HSTS, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`). Only `/docs` (Swagger UI, never present in production) gets a relaxed CSP.
- Client errors caused by malformed requests (bad JSON, body too large, wrong media type, ...) get fixed, generic wording in `detail`. Framework messages are never echoed; the original error is in the logs under the same `requestId`.
- `/health` is liveness (no dependency checks). `/ready` is readiness: it returns 503 with `{"status":"not_ready"}` when the database is unreachable or does not answer within `READINESS_TIMEOUT_MS`, and logs the cause.

## Web app

`apps/web` (`@pm/web`) is the React/Vite client: app shell, English and Arabic
(with full right-to-left layout) and Keycloak sign-in. Stack: Vite, React,
TanStack Router and Query, Tailwind CSS v4, i18next, `oidc-client-ts`.

```bash
docker compose -f infra/docker/docker-compose.yml up -d --wait keycloak
pnpm --filter @pm/web dev       # http://127.0.0.1:5173 (strict port)
```

An anonymous visit redirects to Keycloak. Sign in with the **dev-only** realm
user below, which exists only in the local `pm-dev` realm
(`infra/docker/keycloak/import/pm-dev-realm.json`, imported on first Keycloak start):

| Realm    | Client                  | Username   | Password            |
| -------- | ----------------------- | ---------- | ------------------- |
| `pm-dev` | `pm-web` (public, PKCE) | `dev.user` | `dev-only-password` |

The standalone `pnpm --filter @pm/web ...` commands (lint, typecheck, test, e2e) read `@pm/contracts` from its `dist`, so run `pnpm --filter @pm/contracts build` first. The root commands (`pnpm lint`, `pnpm test`, ...) build it for you.

To re-import the realm after editing the JSON, wipe the Keycloak volume:
`docker compose -f infra/docker/docker-compose.yml down -v`, then start it again.

| Task                                                                                                                 | Command                       |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Unit and accessibility tests                                                                                         | `pnpm --filter @pm/web test`  |
| End-to-end smoke (needs Keycloak and a Chromium; run once: `pnpm --filter @pm/web exec playwright install chromium`) | `pnpm --filter @pm/web e2e`   |
| Production build, then the 200 KB gzip initial-JS budget check                                                       | `pnpm --filter @pm/web build` |
| Lint, including the physical-direction check                                                                         | `pnpm --filter @pm/web lint`  |

The e2e test runs locally only. It signs in through Keycloak, checks the
shell, switches to Arabic (`dir=rtl`), runs axe (including colour contrast) in
both directions, and signs out. CI e2e arrives with the staging environment.

### Configuration

Read once at startup in `apps/web/src/config/env.ts` and validated with Zod; a
missing or invalid value stops the app with a message naming the key. Every
`VITE_*` value is **public** (Vite inlines it into the bundle): never put a
secret here.

| Variable              | Required   | Description                                                                     |
| --------------------- | ---------- | ------------------------------------------------------------------------------- |
| `VITE_OIDC_AUTHORITY` | production | Keycloak realm URL. Development default: `http://127.0.0.1:8080/realms/pm-dev`. |
| `VITE_OIDC_CLIENT_ID` | production | Public OIDC client id. Development default: `pm-web`.                           |
| `VITE_API_BASE_PATH`  | production | Path the browser calls the API on. Development default: `/api`.                 |

In development, Vite proxies `/api/*` to the API on `127.0.0.1:3000` (stripping
`/api`), so no CORS is needed. See `apps/web/.env.example`.

### Rules the web app enforces

- **Tokens stay in memory.** The access, refresh and ID tokens are never written to `localStorage`, `sessionStorage` or a cookie. A reload signs in again silently through Keycloak's session. Only the short-lived sign-in request state (no tokens) uses `sessionStorage`.
- **Logical CSS only.** Use `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `rounded-s|e`, never `ml-`, `pr-`, `left-`, `text-left` and friends. `pnpm lint` fails otherwise, so the same markup mirrors for Arabic. A deliberate exception needs `physical-direction-ok: <reason>` on the line.
- **Strings live in locale files.** Add a key to both `src/locales/en/<namespace>.json` and `src/locales/ar/<namespace>.json`; a test fails if the key sets differ.
- **Numbers and dates** go through `src/i18n/format.ts` (`en-AE` / `ar-AE`, Latin digits by default, UAE time zone).
- **Fonts are self-hosted** (Inter and Noto Sans Arabic, OFL-licensed). No runtime font CDN.

### Web app troubleshooting

| Symptom                                              | Likely cause and fix                                                                                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The web app shows "Application cannot start"         | A `VITE_*` value is missing or invalid in a production build. The message names each key; see **Web app** above.                                                       |
| Sign-in fails with "Invalid parameter: redirect_uri" | The page is not on `http://127.0.0.1:5173` or `http://localhost:5173`, the only redirect URIs the dev realm allows. Vite uses a strict port for this reason.           |
| Keycloak shows no `pm-dev` realm                     | The realm is imported only when Keycloak starts with an empty data volume. Run `docker compose -f infra/docker/docker-compose.yml down -v`, then start Keycloak again. |

## Troubleshooting

| Symptom                                                                        | Likely cause and fix                                                                                                                                                                      |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The API exits at start with `Invalid configuration: ...`                       | An environment variable is missing or invalid. The message names each one; see the table above.                                                                                           |
| `role "pm_app" does not exist` while migrating                                 | The database was created without the bootstrap script. Run `docker compose -f infra/docker/docker-compose.yml down -v`, then `make dev-up`, or run `01-roles.sql` as the superuser.       |
| `/ready` returns 503                                                           | The API cannot reach Postgres. Run `docker compose -f infra/docker/docker-compose.yml ps`, check `DATABASE_URL`, and look for `Readiness check failed` in the logs: it carries the cause. |
| Integration tests fail to start (`Could not find a working container runtime`) | Docker is not running or not reachable. Start Docker, or set `DOCKER_HOST`. Unit tests do not need Docker.                                                                                |
| Image pull fails with `429 Too Many Requests`                                  | Docker Hub anonymous pull rate limit. Run `docker login`, or retry later.                                                                                                                 |
| `Unsupported engine` or version warnings from pnpm                             | Wrong Node.js. Run `nvm use` (reads `.nvmrc`) and `corepack enable`.                                                                                                                      |
| `ERR_PNPM_IGNORED_BUILDS` after adding a dependency                            | pnpm 12 stops on dependency install scripts that have not been reviewed. Decide in `allowBuilds` in `pnpm-workspace.yaml`.                                                                |
| ESLint reports a type error about a workspace package                          | Packages are consumed from `dist`. Run `pnpm build` (Turborepo does this for you when you use `pnpm lint`, `pnpm typecheck` or `pnpm test`).                                              |
| A `pm_*` volume holds stale data after schema changes in dev                   | `docker compose -f infra/docker/docker-compose.yml down -v`, then `make dev-up` and migrate again.                                                                                        |
