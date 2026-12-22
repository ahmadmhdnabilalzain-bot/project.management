# Demo deployment: Render and Neon

This is the runbook for the **demo** environment: the app running on Render
(compute) with PostgreSQL on Neon, for showing the product to prospects. It
follows the owner's decision "we will use render and neon for demos" (ledger
L-031, 2026-12-07). It is the `demo` profile of the deployment targets; it is not
a client production design, and it does not replace ADR-0009 (AWS, UAE region)
for production.

**Synthetic data only.** Nothing real may be entered into a demo: no real
people, projects, contracts, wages, identity documents or prices. The data leaves
the UAE (see [Region](#region)), which is acceptable only because it is synthetic.
The API logs its profile at startup and the web app shows a permanent
"Demo: synthetic data only" banner (English and Arabic) when built with
`VITE_DEPLOYMENT_PROFILE=demo`.

Written so that an agent can execute it once the accounts in
[Prerequisites](#prerequisites) exist. Every command below was checked for syntax;
what was and was not run is listed in [Verification status](#verification-status).

## Architecture

```text
browser --https--> pm-demo-web        Caddy: serves the SPA, proxies /api/* (public)
                       |  private network, http
                       v
                   pm-demo-api        NestJS API (private service, no public address)
                       |  pooled URL (PgBouncer, transaction mode)      \
                       v                                                 v
                   Neon: database app                         pm-demo-valkey (Key Value)

browser --https--> pm-demo-auth       Caddy: allows only /realms/* (not /realms/master/*),
                       |                /resources/*, /.well-known/*; 404 for the rest (public)
                       |  private network, http
                       v
                   pm-demo-keycloak   Keycloak, realm pm-demo (private service: no public
                       |              address, so no admin console, metrics or health from outside)
                       |  direct URL
                       v
                   Neon: database keycloak

pm-demo-api --S3 API--> Cloudflare R2 bucket (config only; attachments are not built yet)
```

| Resource                 | Render type              | Plan                      | Source                                                                              |
| ------------------------ | ------------------------ | ------------------------- | ----------------------------------------------------------------------------------- |
| `pm-demo-web`            | web service (Docker)     | `0.5c-512mb`              | `apps/web/Dockerfile`, `infra/edge/Caddyfile`                                       |
| `pm-demo-api`            | private service (Docker) | `0.5c-512mb`              | `apps/api/Dockerfile`, `infra/render/migrate.mjs`                                   |
| `pm-demo-auth`           | web service (Docker)     | `0.5c-512mb`              | `infra/render/auth-edge/Dockerfile`, `infra/edge/Caddyfile.auth`                    |
| `pm-demo-keycloak`       | private service (Docker) | `1c-2g`                   | `infra/render/keycloak/Dockerfile`, `infra/docker/keycloak/demo/pm-demo-realm.json` |
| `pm-demo-valkey`         | Key Value                | `256mb`                   | `render.yaml`                                                                       |
| `pm-demo-session-valkey` | Key Value (sessions)     | `256mb`                   | `render.yaml`                                                                       |
| Neon project             | PostgreSQL               | see [Cost](#monthly-cost) | `infra/neon/*.sql`                                                                  |

All Render resources are in `frankfurt`. A region cannot be changed after
creation, and private-network traffic is limited to one region.

## Same origin

The browser must see one origin for the web app and the API. ADR-0009 requires
it, and the browser session model drafted in ADR-0011 (a backend-for-frontend with
an HttpOnly `__Host-` cookie, which has no `Domain` and so is bound to exactly one
host) makes it mandatory.

**Question:** can a Render static site rewrite `/api/*` to another Render service,
with cookies and headers passed through?

**Answer: no, not in a way that works here.** Evidence (Render documentation,
accessed 2026-12-07):

- Redirects and rewrites (<https://render.com/docs/redirects-rewrites>): a rule's
  destination "can be either a path or a full, publicly accessible URL". Cookie and
  header handling is not documented. The page says nothing about reaching another
  Render service.
- Private services (<https://render.com/docs/private-services>): they "aren't
  reachable via the public internet" and get no `onrender.com` address. A rewrite
  to a public URL would force the API to be public.
- Blueprint spec (<https://render.com/docs/blueprint-spec>): static sites take
  `routes` entries of type `redirect` or `rewrite` with a `source` and a
  `destination`; there is no service reference.

**Decision:** a small Caddy edge (`pm-demo-web`) serves the built SPA and
reverse-proxies `/api/*` to the private API over Render's private network
(`API_UPSTREAM` comes from `fromService ... property: hostport`). The API stays
unreachable from the internet. Caddy forwards the path, cookies and all other headers
unchanged (it does not strip `/api`: the API itself serves every route under the global
prefix `api`), limits request bodies to 1 MB, and passes the client address on (see
[Client address](#client-address)). Files under `/assets/*` are hashed and cached for a
year; a missing one is a 404 that is not cached. Every other path that is not a file gets
the app shell.
Keycloak is on a separate public host (`pm-demo-auth`) on purpose: the realm never
shares an origin with the app, and Keycloak itself is not public at all.

## Client address

Per-IP rate limits and request logs need the real browser address, not the address
of a proxy. The chain is browser, Render's load balancer, Caddy (`pm-demo-web`), API.
Each proxy that appends the address it saw to `X-Forwarded-For` is a hop the API can
trust. The Blueprint starts with **one** hop (`TRUST_PROXY_HOPS=1`): the number of
proxies in front of the API on Render. Whether Render's load balancer appends the
address decides if it must be **two** (see the check below). Anything a browser puts in the header sits further left and is
ignored.

- Caddy drops incoming `X-Forwarded-*` headers unless the peer is a trusted proxy.
  The Caddyfile sets `servers { trusted_proxies static 0.0.0.0/0 ::/0 }` so it keeps
  Render's. Trusting every peer is acceptable only if the load balancer is the only
  way in. **Verified in Render's documentation** (<https://render.com/docs/web-services>,
  accessed 2026-12-07): a web service "is not _directly_ reachable via the public
  internet" and Render's load balancer forwards inbound requests to it. Services in the
  same workspace can reach it over the private network, which is acceptable here
  because only this project's own services live there.
- Caddy sets `X-Forwarded-Proto: https` on every proxied request, because Render
  terminates TLS and redirects plain HTTP (same page). The API therefore sees `https`.
- **UNVERIFIED:** Render's public documentation pages read for this change do not
  say that the load balancer appends the client address to `X-Forwarded-For` (they do
  not mention the header at all). If it does not, the API would read the load
  balancer's address as the client. The check in [Smoke test](#step-5-smoke-test)
  (step 6) settles it on the first deploy; if the logs show Render's edge address,
  set `TRUST_PROXY_HOPS=2` in `render.yaml` and redeploy `pm-demo-api`.

### Logs and personal data

The `clientIp` field in request logs is allowed: an IP address is personal data, and we
keep it for security and abuse handling. Demo log retention must be 30 days or less.
Production retention follows the client deployment profile. The IP address is never
written to the audit log.

## Prerequisites

These need a person, because they create accounts or spend money. Do not create
them from an automated session.

1. A **Render** workspace with the GitHub repository connected. The `Hobby`
   workspace plan is enough on paper (see [Cost](#monthly-cost)); the first deploy
   shows whether pre-deploy commands and private services need more.
2. A **Neon** account.
3. **Object storage**, before the first deploy: the API does not start without it
   ([Step 2](#step-2-cloudflare-r2)). For the demo this is a **Cloudflare** account with R2
   enabled (R2 must be purchased before API tokens can be created; the free tier applies).
4. A password generator on the machine that runs the commands, for example
   `openssl rand -hex 24` (hex avoids characters that need URL encoding).
5. `psql` 16 or newer on that machine.

### Pick names

The public addresses are `https://<service name>.onrender.com`, and a name that is
already taken gets a suffix. The Blueprint uses `pm-demo-web` and `pm-demo-auth`
as the public services (`pm-demo-keycloak` is private and needs no free address).
Before creating anything, check that both public names are free. If either is not,
rename the services consistently in `render.yaml` and use the same names below. After
creating the services, confirm the real addresses in the Dashboard: if one has a
suffix, correct the four values that contain it (`VITE_OIDC_AUTHORITY`,
`KEYCLOAK_ORIGIN`, `KC_HOSTNAME`, `DEMO_WEB_ORIGIN`) and redeploy the services that
use them.

In the rest of this document:

- `WEB` is `https://pm-demo-web.onrender.com`
- `AUTH` is `https://pm-demo-auth.onrender.com`, the public address of Keycloak
  (through the auth edge)

## Step 1: Neon

### Region

Neon has no Middle East region. Its supported regions (accessed 2026-12-07,
<https://neon.com/docs/introduction/regions>) are `aws-us-east-1`, `aws-us-east-2`,
`aws-us-west-2`, `aws-eu-central-1` (Frankfurt), `aws-eu-west-2` (London),
`aws-ap-southeast-1` (Singapore), `aws-ap-southeast-2` (Sydney) and
`aws-sa-east-1` (Sao Paulo); there is no Mumbai region. The nearest to the UAE is
**`aws-eu-central-1` (Frankfurt)**: about 4,800 km from Dubai against about
5,800 km for Singapore (great-circle estimate; Neon publishes no latency figures).
Render's `frankfurt` region sits next to it, which keeps API-to-database latency low.

### Create the project

In the Neon Console:

1. Create a project named `pm-demo`, region **AWS Europe (Frankfurt) `aws-eu-central-1`**,
   the current default PostgreSQL version.
2. Create two databases in that project, both owned by the default owner role
   (`neondb_owner`): `app` and `keycloak`.
3. Note the owner role's password; it is only used to run the role scripts below.

### URLs

Neon gives every compute endpoint two hosts (accessed 2026-12-07,
<https://neon.com/docs/connect/connection-pooling>):

- **Direct:** `ep-<name>-<id>.eu-central-1.aws.neon.tech`
- **Pooled:** the same host with `-pooler` appended to the endpoint id,
  `ep-<name>-<id>-pooler.eu-central-1.aws.neon.tech`. PgBouncer runs in
  `pool_mode=transaction` there.

| Used by                         | Host       | Role          | Database          |
| ------------------------------- | ---------- | ------------- | ----------------- |
| Migrations (pre-deploy command) | direct     | `pm_migrator` | `app`             |
| API at runtime                  | **pooled** | `pm_app`      | `app`             |
| Keycloak                        | direct     | `keycloak`    | `keycloak`        |
| Running the role scripts        | direct     | project owner | `app`, `keycloak` |

Keycloak uses the direct host because its JDBC pool keeps long-lived sessions, and
Neon documents session-level features as unsupported through the pooler. The
migrations use the direct host because Neon says to (schema migrations and
`pg_dump` are its listed direct-connection cases). `migrate.mjs` refuses a URL with
`-pooler` in the host name.

### Roles

The role names are `pm_migrator`, `pm_app`, `pm_relay` and `pm_identity`, not `app_migrator` and
`app_runtime`: the migrations grant to `pm_app` and `pm_relay`, and the API's production
guard already refuses `pm_migrator` as a runtime role. The script also creates four roles
that cannot log in: `pm_timer` and `pm_workflow_definer` for the workflow engine
(ADR-0014), `pm_identity` for the sign-in lookup (ADR-0005) and `pm_installation_definer`,
which owns the functions that count tenants. All seven must exist **before the first migration run**; the migrations do not
create them. Using the same names as local
development and the integration tests keeps one role model (ADR-0005).

Do **not** create these roles in the Neon Console or API. Roles made there are
members of `neon_superuser`, which carries `BYPASSRLS`, and row-level security
would silently stop applying to the API (<https://neon.com/docs/manage/roles>,
accessed 2026-12-07). The scripts use `CREATE ROLE`, which does not grant that
membership, and fail if the result is not what the application relies on.

Set the passwords once, in the shell that runs the scripts. Do not paste them into a
file in the repository or into a chat.

The scripts read the passwords from the environment with psql's `\getenv` (needs a
PostgreSQL 15 or newer client), and `psql` takes the connection from the standard `PG*`
variables. Nothing secret is ever a command-line argument, so nothing shows in `ps`
output or in a shell history of the command line. The owner role's password in
`PGPASSWORD` is the one from the Neon Console "Connect" dialog.

```bash
export PM_MIGRATOR_PASSWORD="$(openssl rand -hex 24)"
export PM_APP_PASSWORD="$(openssl rand -hex 24)"
export PM_RELAY_PASSWORD="$(openssl rand -hex 24)"
export KEYCLOAK_DB_PASSWORD="$(openssl rand -hex 24)"

# Direct (non-pooled) host and the PROJECT OWNER role, from the Neon Console "Connect" dialog.
export PGHOST='ep-<name>-<id>.eu-central-1.aws.neon.tech'
export PGUSER='neondb_owner'
export PGPASSWORD='<owner password>'
export PGSSLMODE=require

PGDATABASE=app psql -v ON_ERROR_STOP=1 -f infra/neon/01-app-roles.sql
PGDATABASE=keycloak psql -v ON_ERROR_STOP=1 -f infra/neon/02-keycloak-role.sql

unset PGPASSWORD PM_MIGRATOR_PASSWORD PM_APP_PASSWORD PM_RELAY_PASSWORD KEYCLOAK_DB_PASSWORD
```

Copy the four generated passwords into your password manager before the last line.
Each script ends with an `OK:` line. A missing or empty password stops it with a non-zero
exit code.

**Re-running a script sets the passwords it is given.** On an existing project, do not
generate new ones with the commands above: export the stored `PM_MIGRATOR_PASSWORD`,
`PM_APP_PASSWORD` and `PM_RELAY_PASSWORD` (and `KEYCLOAK_DB_PASSWORD`) from your password
manager, or, to rotate
on purpose, update `DATABASE_URL`, `DATABASE_MIGRATION_URL` and `KC_DB_PASSWORD` in Render
at the same time and redeploy. A project set up before `pm_relay` was part of the script
needs `01-app-roles.sql` run again before the next deploy: reuse the two stored passwords
and generate only `PM_RELAY_PASSWORD`. A project set up before the workflow engine also
needs it run again before migration `0011_workflow_engine`, which grants to `pm_timer` and
`pm_workflow_definer`; that run needs all three stored passwords. A project set up before the
one-tenant guard needs it run again, with all three stored passwords, before the migration that
creates the `installation` table, which grants to `pm_installation_definer`. Run
`02-keycloak-role.sql` again too, with the stored password: earlier versions left the
`keycloak` database open to every role for `CONNECT`. What
`01-app-roles.sql` sets up:

- `pm_migrator` owns the `app` database and the `public` schema and runs migrations.
- `pm_app` can connect and use the schema and gets table privileges from the
  migrations. It is not an owner, has no DDL rights and no `BYPASSRLS`.
- `pm_relay`, the event relay (ADR-0013), can connect and use the schema. It gets
  privileges on the outbox tables only, from the migrations, and has no `BYPASSRLS`. No
  process connects as it yet, so Render needs no variable for it; keep the password.
- `pm_timer`, for the workflow timer (ADR-0014), may only read timers that are due.
  `pm_workflow_definer` owns the engine's work-item functions. Neither can log in, so
  neither has a password.
- `pm_installation_definer` owns the functions that tell the API whether the database holds
  none, one or many tenants. It cannot log in, so it has no password. The demo may hold more than one
  tenant: the pre-deploy step sets that itself when `DEPLOYMENT_PROFILE` is `demo`.
- `pm_identity` is a `NOLOGIN` role that owns the identity lookup function. `pm_migrator` is a
  member of it so the auth-session migration can hand the function over. Without this role and
  membership that migration fails. A project set up before it needs `01-app-roles.sql` run again.
- `pm_app` and `pm_relay` have `statement_timeout = 10s` and `idle_in_transaction_session_timeout = 30s`
  set on the **role**; for `pm_app` they cover statements outside `withTenant`. Inside
  `withTenant` the API also sets `statement_timeout` for each transaction (see
  [Pooled connections](#pooled-connections)).
- A closing check fails the script if one of the seven roles is a superuser, has
  `BYPASSRLS`, `CREATEROLE` or `CREATEDB`, belongs to any other role (except `pm_migrator`, a member of `pm_workflow_definer`, `pm_identity` and `pm_installation_definer`), cannot connect or
  use the schema, or if `pm_migrator` does not own the database.
- A failed migration logs the SQLSTATE and the server's message (`code`, `cause`); a
  missing role is also named in `missingRole`.

Check it yourself from the pooled host as the runtime role (the password goes in the
environment, not on the command line):

```bash
PGHOST='ep-<name>-<id>-pooler.eu-central-1.aws.neon.tech' PGUSER=pm_app \
PGPASSWORD="$PM_APP_PASSWORD" PGDATABASE=app PGSSLMODE=require \
  psql -c "select current_user, rolbypassrls, rolsuper from pg_roles where rolname = current_user"
```

Expected: `pm_app | f | f`. (Before the first deploy the database has no tables; the
migration creates them.)

The project owner role keeps `BYPASSRLS` and is the role to use later for tenant
provisioning and demo seeding, because tables use `FORCE ROW LEVEL SECURITY`
(docs/development.md, "Database model"). It has no table privileges of its own until
that work grants them, which is out of scope here.

### Connection strings to keep for Render

| Name                     | Value                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`           | `postgresql://pm_app:<PM_APP_PASSWORD>@ep-<name>-<id>-pooler.eu-central-1.aws.neon.tech/app?sslmode=require`    |
| `DATABASE_MIGRATION_URL` | `postgresql://pm_migrator:<PM_MIGRATOR_PASSWORD>@ep-<name>-<id>.eu-central-1.aws.neon.tech/app?sslmode=require` |
| `KC_DB_URL`              | `jdbc:postgresql://ep-<name>-<id>.eu-central-1.aws.neon.tech/keycloak?sslmode=require`                          |
| `KC_DB_PASSWORD`         | `<KEYCLOAK_DB_PASSWORD>`                                                                                        |

### Pooled connections

How the API stays safe through PgBouncer:

- **Tenant binding.** `withTenant` runs `select set_config('app.tenant_id', $1, true)`
  inside the transaction. The third argument makes it transaction-local, so the setting
  disappears at commit or rollback and a shared server connection never carries one
  tenant's context to the next client. Do not change it to a session-level setting;
  `apps/api/test/tenant-isolation-pooler.integration.test.ts` proves why (a control
  test shows a session-level setting leaking through the pooler).
- **No session state elsewhere.** Neon lists `SET`/`RESET`, `LISTEN`/`NOTIFY`,
  `WITH HOLD` cursors, SQL-level `PREPARE`, session advisory locks and `LOAD` as
  unsupported on pooled connections. Keep new code and queue libraries away from them
  on the pooled URL.
- **No startup parameters.** PgBouncer in transaction mode rejects a connection
  that sends `statement_timeout` as a startup parameter (`unsupported startup
parameter: statement_timeout`, reproduced with PgBouncer 1.22). `createPool`
  therefore sends none. `withTenant` binds the statement timeout per transaction with
  `select set_config('statement_timeout', $1, true)`, from `DATABASE_STATEMENT_TIMEOUT_MS`
  (default 10 s), which behaves the same on a pooled host, a direct host and local
  development. The role defaults in `01-app-roles.sql` cover queries outside
  `withTenant`. The pooler integration test no longer lists `statement_timeout` in
  `ignore_startup_parameters` and proves a `pg_sleep` longer than the timeout is
  cancelled through the pooler. Neon's own pooler configuration is not documented in
  detail: confirm with the smoke test below.

## Step 2: Cloudflare R2

**Mandatory, and before Step 3.** The API reads generic S3 settings only; R2 is the demo
choice. Outside the `local` profile the API refuses to start without a region, a bucket and
both key pairs. Render runs the migration before it starts the API, so a deploy without them
migrates the database and then fails.

1. In R2, create a bucket named `pm-demo-attachments`. Leave public access off.
2. Create **two API tokens**, each with **Object Read & Write** scoped to that bucket
   (<https://developers.cloudflare.com/r2/api/tokens/>, accessed 2026-12-22): one for the
   API, one that only signs uploads. The dashboard shows the Access Key ID and the Secret
   Access Key **once**; copy both of each.

   **A static R2 token cannot be restricted further.** It is limited to a bucket, not to
   writing or to a prefix, so the demo has two identities but not the separation that
   `infra/storage/upload-policy.json` enforces on AWS S3 and MinIO. That is acceptable for
   synthetic data only: the `production` profile refuses to start on R2 unless
   `S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY=true`.

3. In the bucket's **Settings**, add an **object lifecycle rule**: prefix `pending/`, delete
   objects 2 days after upload (the rule in `infra/storage/lifecycle.json`).
4. Values for the API service:

| Variable                      | Value                                                                                                                                                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `S3_ENDPOINT`                 | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` (the account id is on the R2 overview page; a bucket created in a jurisdiction needs that jurisdiction's endpoint instead) |
| `S3_REGION`                   | `auto` (the value R2 documents for S3 clients; confirm on first use)                                                                                                       |
| `S3_BUCKET`                   | `pm-demo-attachments`                                                                                                                                                      |
| `S3_ACCESS_KEY_ID`            | from the API token                                                                                                                                                         |
| `S3_SECRET_ACCESS_KEY`        | from the API token                                                                                                                                                         |
| `S3_UPLOAD_ACCESS_KEY_ID`     | from the upload token                                                                                                                                                      |
| `S3_UPLOAD_SECRET_ACCESS_KEY` | from the upload token                                                                                                                                                      |

Set all seven. The API refuses to start and names each missing variable (`S3_ENDPOINT` is
optional only for AWS S3 itself, so R2 needs it). Rotating a token later is a Render environment
change and a redeploy; no value is stored anywhere else.

## Step 3: Render

### Validate the Blueprint first

`render.yaml` is checked against Render's published JSON Schema, vendored in
`infra/render/schema/render.yaml.json` (source URL and fetch date in `SOURCE.txt`
next to it), so the check runs offline. Repository-specific rules on top of the schema:
every `fromService` must point at a service of that type in the file, no variable may
hold a literal that looks like a credential, and any variable whose name matches
`PASSWORD`, `SECRET`, `TOKEN`, `KEY` or `_URL` must use `sync: false`,
`generateValue` or `fromService`, never a literal. `make governance` runs it together
with its unit tests.

```bash
pip install pyyaml jsonschema
python3 infra/render/validate-blueprint.py
```

Expected: `OK: render.yaml is valid (5 resources: ...)`.

### Create the Blueprint

In the Render Dashboard: **New** > **Blueprint**, pick the repository and branch
`main`, and keep the file path `render.yaml`. Render lists the five resources and
prompts for every `sync: false` value (they are asked only now, at creation).

Auto-deploys are **off** in the Blueprint (`autoDeployTrigger: "off"`). A push to
`main` never changes the demo. Deploy deliberately: Dashboard > service > **Manual
Deploy**, or the Render API or MCP `trigger_deploy`.

### Every value to set

Nothing below is stored in the repository.

| Service            | Variable                                                                                                                                      | Source                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `pm-demo-web`      | `VITE_OIDC_AUTHORITY`                                                                                                                         | `AUTH/realms/pm-demo`                                    |
| `pm-demo-web`      | `KEYCLOAK_ORIGIN`                                                                                                                             | `AUTH` (no path, no trailing slash)                      |
| `pm-demo-api`      | `DATABASE_URL`                                                                                                                                | Step 1, pooled, role `pm_app`                            |
| `pm-demo-api`      | `DATABASE_MIGRATION_URL`                                                                                                                      | Step 1, direct, role `pm_migrator`                       |
| `pm-demo-api`      | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_UPLOAD_ACCESS_KEY_ID`, `S3_UPLOAD_SECRET_ACCESS_KEY` | Step 2, all mandatory                                    |
| `pm-demo-api`      | `ATTENDANCE_DEVICE_SECRET_SEALING_KEY`                                                                                                        | [Attendance sealing key](#attendance-sealing-key)        |
| `pm-demo-api`      | `PUBLIC_ORIGIN`                                                                                                                               | `WEB` (no path, no trailing slash)                       |
| `pm-demo-api`      | `OIDC_ISSUER_URL`                                                                                                                             | `AUTH/realms/pm-demo`                                    |
| `pm-demo-api`      | `OIDC_CLIENT_SECRET`                                                                                                                          | The `pm-web` client secret in the Keycloak realm         |
| `pm-demo-api`      | `SESSION_LOCAL_KEK`                                                                                                                           | `openssl rand -base64 32`, kept in your password manager |
| `pm-demo-keycloak` | `KC_HOSTNAME`                                                                                                                                 | `AUTH`, the full URL the browser uses                    |
| `pm-demo-keycloak` | `KC_DB_URL`                                                                                                                                   | Step 1, JDBC, direct                                     |
| `pm-demo-keycloak` | `KC_DB_PASSWORD`                                                                                                                              | Step 1                                                   |
| `pm-demo-keycloak` | `DEMO_WEB_ORIGIN`                                                                                                                             | `WEB` (no trailing slash)                                |

Created by Render (`generateValue: true`; read them in the Dashboard under the
service's **Environment** tab, never commit them): `KC_BOOTSTRAP_ADMIN_PASSWORD`,
`DEMO_PASSWORD_DEVELOPER`, `DEMO_PASSWORD_CONSULTANT`, `DEMO_PASSWORD_CONTRACTOR`,
`DEMO_PASSWORD_SUBCONTRACTOR`, and the API's `AUTH_IP_PEPPER`.

Wired by the Blueprint: `API_UPSTREAM` (private address of the API), `KEYCLOAK_UPSTREAM`
(private address of Keycloak, for `pm-demo-auth`) and `VALKEY_URL` (connection string of
`pm-demo-valkey`), and `SESSION_VALKEY_URL` (connection string of `pm-demo-session-valkey`, a separate instance).

Fixed in the Blueprint: `NODE_ENV=production`, `DEPLOYMENT_PROFILE=demo`,
`VITE_DEPLOYMENT_PROFILE=demo`, `TRUST_PROXY_HOPS=1`, `PORT`, `KC_HTTP_PORT`, pool and
log settings.

How the pieces use these values:

- The `VITE_*` variables are **build-time**: Render passes service environment
  variables to `docker build` as build arguments, and `apps/web/Dockerfile` bakes
  them into the bundle. They are public by nature. Changing one needs a redeploy
  with a fresh build.
- `DATABASE_MIGRATION_URL` exists for the pre-deploy command only. The API's start
  command (`sh -c 'unset DATABASE_MIGRATION_URL; exec node --import ./dist/platform/telemetry/register.js dist/main.js'`) removes it
  from the running process's environment, and the API refuses to start in production if
  the variable is still set, so a broken start command cannot go unnoticed. The migration
  script itself refuses to run unless it is connected as `pm_migrator`. The URL is still
  visible in the Dashboard, so treat the Render workspace as holding the schema owner's
  login.
- Keycloak builds every URL from `KC_HOSTNAME` (a full URL fixes scheme and host) with
  `KC_PROXY_HEADERS=xforwarded`, as described in Keycloak's hostname and reverse-proxy
  guides (<https://www.keycloak.org/server/hostname>,
  <https://www.keycloak.org/server/reverseproxy>, accessed 2026-12-07). The option
  names `hostname` and `proxy-headers` (environment `KC_HOSTNAME`, `KC_PROXY_HEADERS`)
  were confirmed there; with a full-URL hostname and `xforwarded`, the forwarded headers
  are only used to identify the request origin.

### Attendance sealing key

The API seals each attendance device secret with this key before storing it. Generate it
on your own machine, paste it into the Render prompt, and keep a copy in your password
manager:

```bash
openssl rand -base64 32
```

It must decode to exactly 32 bytes, or the API refuses to start. Left blank, the API starts
but device enrolment answers 503. If the Blueprint already exists, Render does not prompt
for a new `sync: false` variable: add it under `pm-demo-api` > **Environment**, then redeploy.

The key id is `ATTENDANCE_DEVICE_SECRET_SEALING_KEY_ID` (default `v1`) and is stored with
every sealed secret. The API holds one key at a time: a device enrolled under another key
cannot send events until it is enrolled again. So do not change the key casually, and give
a replacement key a new id.

### Deploy order and first deploy

Render builds the resources in parallel; what matters is what must be true when each
starts:

1. Neon roles exist (Step 1). Otherwise the API's pre-deploy command fails and the
   deploy is cancelled, leaving nothing running. The object storage values exist too (Step 2),
   or the migration runs and the API then refuses to start.
2. `pm-demo-api` builds, then Render runs the pre-deploy command `node migrate.mjs`
   in the new image. It logs `Applying migrations` and `Migrations are up to date`,
   and exits non-zero on any error, which aborts the deploy. Migrations are
   forward-only and idempotent.
3. `pm-demo-keycloak` (private) starts, creates its schema in the `keycloak` database
   and imports the demo realm. This takes a few minutes the first time. A private service
   has no Render health check path; its container health check (management port 9000)
   covers readiness.
4. `pm-demo-auth` starts Caddy in front of it; `AUTH/realms/pm-demo` answers once the
   import has finished.
5. `pm-demo-web` builds the SPA with the Keycloak address baked in, and starts Caddy.

## Step 4: Keycloak first start and realm import

- The image (`infra/render/keycloak/Dockerfile`) is the official Keycloak
  `26.8.4` image, pinned by digest, built with the PostgreSQL vendor and health
  endpoints, started with `start --optimized --import-realm`.
- On the first start Keycloak imports `pm-demo-realm.json` (realm `pm-demo`, public
  PKCE client `pm-web`, four party roles, four demo users). `${NAME}` placeholders in
  the file are replaced from the container environment: the client's redirect URI comes
  from `DEMO_WEB_ORIGIN` and each user's password from its `DEMO_PASSWORD_*` variable
  (Keycloak documents placeholders in realm files, accessed 2026-12-07,
  <https://www.keycloak.org/server/importExport>). No password is in the repository.
- **An existing realm is never overwritten.** Changing the realm file or a password
  variable later has no effect on a running demo. To re-import, create a fresh
  `keycloak` database (drop and recreate it, re-run `02-keycloak-role.sql`) and
  redeploy Keycloak, or change the realm in the admin console.
- Demo users (addresses use `example.com`, so no mail is ever sent):

| Username                         | Party type    | Password variable             |
| -------------------------------- | ------------- | ----------------------------- |
| `demo.developer@example.com`     | developer     | `DEMO_PASSWORD_DEVELOPER`     |
| `demo.consultant@example.com`    | consultant    | `DEMO_PASSWORD_CONSULTANT`    |
| `demo.contractor@example.com`    | contractor    | `DEMO_PASSWORD_CONTRACTOR`    |
| `demo.subcontractor@example.com` | subcontractor | `DEMO_PASSWORD_SUBCONTRACTOR` |

- Admin console: **not reachable from the internet.** Keycloak is a private service and
  the auth edge answers 404 for `/admin/*` and `/realms/master/*`, as Keycloak's
  reverse-proxy guide recommends. The bootstrap admin (`demo-admin`, password
  `KC_BOOTSTRAP_ADMIN_PASSWORD`) exists only for emergencies. If a realm change is ever
  needed, prefer recreating the `keycloak` database with a new realm file. Otherwise
  open a shell on `pm-demo-keycloak` from the Render Dashboard and use
  `/opt/keycloak/bin/kcadm.sh` against `http://localhost:10000` (UNVERIFIED: the
  Dashboard shell was not tried here).
- When the browser session model (ADR-0011) lands, the web app signs in through the
  API as a confidential client with the redirect URI `WEB/api/auth/callback`. The realm
  file will need a confidential client and, because import skips an existing realm, the
  demo's Keycloak database must be recreated or the client added in the console.

## Step 5: Smoke test

Replace `WEB` and `AUTH` with the real addresses.

```bash
# 1. Edge is up (served by Caddy, does not touch the API)
curl -fsS WEB/healthz                         # ok

# 2. API through the public origin: liveness, then readiness (database reachable)
curl -fsS WEB/api/health                      # {"status":"ok"}
curl -fsS WEB/api/ready                       # {"status":"ready","checks":{"database":"up"}}

# 3. The API is NOT public: this host does not exist
#    (private services have no onrender.com address)

# 4. Keycloak discovery document for the demo realm, through the auth edge
curl -fsS AUTH/realms/pm-demo/.well-known/openid-configuration | head -c 200
#    Every URL in it starts with AUTH (KC_HOSTNAME): none with http:// or an internal host
curl -fsS AUTH/realms/pm-demo/.well-known/openid-configuration | grep -o '"issuer":"[^"]*"'

# 5. Response headers on the app shell: CSP, no-cache, nosniff
curl -fsSI WEB/ | grep -iE 'content-security-policy|cache-control|x-content-type-options'

# 6. Keycloak's admin surface is NOT public: each of these must print 404
for path in /admin/ /admin/master/console/ /realms/master /realms/master/.well-known/openid-configuration /metrics /health /health/ready /; do
  printf '%s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' "AUTH$path")" "$path"
done
#    and the public paths must answer 200
curl -s -o /dev/null -w '%{http_code}\n' AUTH/realms/pm-demo/.well-known/openid-configuration
```

Client address (run it from a machine whose public address you know, for example
`curl -s https://ifconfig.me`; the web edge's own log is one JSON line per request):

1. Call an API route through the edge that the API logs. Probes (`/api/health`, `/api/ready`)
   are not logged, so use a route that does not exist: `curl -s -o /dev/null WEB/api/ip-check`
   (a 404).
2. In the Render logs of `pm-demo-api`, find the `request completed` line for
   `/api/ip-check`. Its `clientIp` field (the address Fastify resolved with
   `TRUST_PROXY_HOPS`, `1` at first) must equal **your own public address**.
3. If it shows Render's edge address instead of yours (a private range such as
   `10.x`, or any address that is not your public one), the API is one hop short: set
   `TRUST_PROXY_HOPS=2` in `render.yaml`, redeploy `pm-demo-api` and repeat step 1 and 2.
   Never go above the number of proxies that really append the header. If it shows your address, you are done. Also confirm a
   forged header does not help:
   `curl -s -o /dev/null -H 'X-Forwarded-For: 203.0.113.9' WEB/api/ip-check` must still log
   your own address in `clientIp`, not `203.0.113.9`.

API and auth-edge probes (run after the deploy; `WEB` is the public app address).
The authentication module of ADR-0011 is not in this tree yet, so the probes marked
"after ADR-0011" return 404 until it lands. Reconcile the two auth paths with the ADR
when it merges: the callback is `/api/auth/callback`, and the session endpoint must be
the one path the ADR names.

```bash
code() { curl -s -o /dev/null -w '%{http_code}\n' "$@"; }

# A. After ADR-0011: an unauthenticated call to a protected route is 401, never 403 or 500
code WEB/api/v1/projects                                   # 401

# B. Unknown routes: 404 with a problem+json body and no stack trace
curl -s -D - WEB/api/no-such-route | grep -iE '^HTTP|^content-type'   # 404, application/problem+json
curl -s WEB/api/no-such-route | grep -ciE 'stack|node_modules|\.ts:[0-9]'   # 0

# C. After ADR-0011: auth endpoints exist only on the paths the ADR names
code WEB/api/auth/callback                                 # not 404 (400 without parameters)
code WEB/api/auth/session                                  # not 404 (401 without a cookie)
for p in /api/auth /api/auth/ /api/auth/login /api/auth/token /api/auth/admin /api/auth/callback/x /api/auth/session/x; do
  printf '%s %s\n' "$(code "WEB$p")" "$p"                   # each 404
done
```

Then sign in with a browser:

1. Open `WEB`. You are redirected to Keycloak (`AUTH/realms/pm-demo/...`).
2. Sign in as `demo.developer@example.com` with the generated password.
3. You land on the dashboard. The amber banner "Demo: synthetic data only" is visible
   on every page and cannot be dismissed. Switch to Arabic: the banner and layout turn
   right-to-left.
4. Open **System status**: both liveness and readiness are green.

In the Render logs of `pm-demo-api`, find one line with `"context":"API started"` and
`"deploymentProfile":"demo"`. If it says anything else, stop: the demo is mis-configured.

### If something fails

| Symptom                                                          | Likely cause                                                                     | Fix                                                                                                               |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| API deploy fails in pre-deploy: `password authentication failed` | wrong `DATABASE_MIGRATION_URL` or role script not run                            | re-run `01-app-roles.sql`, correct the URL, redeploy                                                              |
| Pre-deploy: `role "pm_relay" does not exist`                     | the project was set up before `pm_relay` was in the role script                  | re-run `01-app-roles.sql` with the stored `pm_migrator` and `pm_app` passwords and a new relay password, redeploy |
| `permission denied for schema public` in pre-deploy              | `pm_migrator` does not own the schema                                            | re-run `01-app-roles.sql`                                                                                         |
| `points at a pooled (PgBouncer) endpoint`                        | `-pooler` in `DATABASE_MIGRATION_URL`                                            | use the direct host                                                                                               |
| API exits at start with `Invalid configuration`                  | a variable is missing or malformed; the message lists every one                  | fix the named variables; a blank `S3_*` value is one cause                                                        |
| `/api/ready` is 503 `not_ready`                                  | database unreachable or wrong `DATABASE_URL`                                     | check the API log; Neon autosuspend can delay the first connection                                                |
| API exits at start: `DATABASE_MIGRATION_URL must be unset`       | the start command no longer unsets it                                            | restore the `dockerCommand` in `render.yaml`                                                                      |
| Pre-deploy: `migrations must run as pm_migrator`                 | `DATABASE_MIGRATION_URL` uses another role                                       | use the `pm_migrator` direct URL                                                                                  |
| Web build fails: `VITE_DEPLOYMENT_PROFILE`                       | the build argument is missing or not `local`, `demo` or `production`             | set it on `pm-demo-web`                                                                                           |
| `/api/*` returns 502 from the edge                               | API not running or `API_UPSTREAM` wrong                                          | check `pm-demo-api` logs and its private address                                                                  |
| `AUTH/realms/pm-demo` returns 502                                | Keycloak still starting, or not running                                          | read the `pm-demo-keycloak` logs; the first start takes minutes                                                   |
| Keycloak does not start                                          | database unreachable, wrong `KC_DB_URL`, or realm import error                   | read the Keycloak logs; Neon autosuspend can delay the first connection                                           |
| Discovery document shows `http://` or an internal host           | `KC_HOSTNAME` is not the full `AUTH` URL                                         | set it and redeploy `pm-demo-keycloak`                                                                            |
| Sign-in loops or "Invalid redirect URI"                          | `DEMO_WEB_ORIGIN` differs from the real web address                              | the realm is already imported: fix it in the Keycloak console, or recreate the `keycloak` database                |
| Sign-in page cannot be reached from the app                      | `VITE_OIDC_AUTHORITY` wrong (baked at build time) or CSP `KEYCLOAK_ORIGIN` wrong | correct it and redeploy `pm-demo-web`                                                                             |
| No demo banner                                                   | `VITE_DEPLOYMENT_PROFILE` is not `demo` at build time                            | set it and redeploy `pm-demo-web` with a fresh build                                                              |

## Rollback

- **Application (api, web, auth, keycloak):** in the Dashboard, open the service's
  **Events** or **Deploys** list and **Rollback** to the previous successful deploy.
  Render keeps the old version running while a new one fails its health check or
  pre-deploy command, so a failed deploy needs no rollback.
- **Database schema:** migrations are forward-only. A rollback of the API image does
  not undo a migration that already ran, so a migration that old code cannot live with
  needs a corrective forward migration, or a restore. Every migration carries its own
  rollback or restore note (docs/development.md, "Migrations"). For a restore use
  Neon's restore and branching features within the plan's history window (check the
  window for your plan in the Neon documentation before relying on it). Demo data is
  synthetic and can also simply be recreated. After a point-in-time restore, keep the orphan
  sweep off until the restore is reconciled (docs/development.md, "Orphan sweep").
- **Keycloak realm:** see Step 4; recreate the `keycloak` database to start clean.
- **Secrets:** rotate a database password by re-running the role script and updating
  the matching Render variable, then redeploy. Rotate an R2 token in Cloudflare and
  update the five `S3_*` variables. The sealing key has the consequence described under
  [Attendance sealing key](#attendance-sealing-key).
- **Switch the demo off:** suspend the four services and the Key Value instance in
  the Dashboard (or delete the Blueprint's resources). Suspending stops the Render
  charges; the Neon project can be deleted separately.

## Monthly cost

Prices as published on the vendors' pricing pages, in US dollars, accessed
**2026-12-07**. They change; check before committing budget. Sources: Render
<https://render.com/pricing>, Neon <https://neon.com/pricing>, Cloudflare R2
<https://developers.cloudflare.com/r2/pricing/>.

| Item                     | Plan                                                                                             | USD per month |
| ------------------------ | ------------------------------------------------------------------------------------------------ | ------------- |
| `pm-demo-web`            | Render `0.5c-512mb`                                                                              | 7             |
| `pm-demo-api`            | Render `0.5c-512mb` (private services have no free plan)                                         | 7             |
| `pm-demo-auth`           | Render `0.5c-512mb`                                                                              | 7             |
| `pm-demo-keycloak`       | Render `1c-2g` (Keycloak needs about 1.25 GB)                                                    | 25            |
| `pm-demo-valkey`         | Render Key Value `256mb`                                                                         | 10            |
| `pm-demo-session-valkey` | Render Key Value `256mb`                                                                         | 10            |
| Render workspace         | Hobby (1 seat, 500 build minutes, 5 GB bandwidth included)                                       | 0             |
| **Render total**         |                                                                                                  | **66**        |
| Neon                     | Free: 100 CU-hours, 1 GB storage per project, autosuspend after 5 minutes (cannot be turned off) | 0             |
| Cloudflare R2            | free tier: 10 GB-month, 1 M Class A and 10 M Class B operations; egress free                     | 0             |
| **Total with Neon Free** |                                                                                                  | **about 66**  |

If Keycloak's database connections suffer from Neon Free's autosuspend, the paid
Neon Launch plan is usage-based (compute 0.106 per CU-hour, storage 0.35 per
GB-month). An estimate, not a quote: one always-on 0.25 CU compute is
0.25 x 730 h x 0.106, about **19** per month plus well under 1 for storage, so the
total becomes **about 86**. Render's Pro workspace plan (25 per month) would add to
this only if the first deploy shows that Hobby cannot run private services or
pre-deploy commands (not stated on the pricing page); that case totals about 111.
Bandwidth beyond the included amounts is 0.15 per GB on Render. For comparison, the
production estimate in ADR-0009 is a separate, much larger figure.

To trim cost, `pm-demo-valkey` could use the `free` Key Value plan (25 MB, not
persistent) while nothing uses queues yet; the Blueprint keeps `256mb` so BullMQ
works on day one.

## Teardown and data hygiene

- Never load real data. Seed scripts and test data for the demo must be synthetic
  and use `example.com` addresses.
- The repository is public until the build is finished (L-008): nothing in this
  folder contains a secret, and nothing may be added that does.
- To remove the demo: delete the Blueprint's resources in Render, the Neon project,
  and the R2 bucket and token.

## Verification status

What was run while writing this, and what was not (no Render, Neon or Cloudflare
resources were created):

| Check                                                                                                                                                                                                                                                                                                                                    | Result                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `render.yaml` against Render's published JSON Schema, plus cross-reference checks (`infra/render/validate-blueprint.py`, now offline with a vendored schema) and its unit tests                                                                                                                                                          | passed                                                                                                                                                                                                                                                                                        |
| API production dependency tree (`pnpm deploy --prod`) built from the lockfile in a clean copy; no dev dependencies present; compiled app started against a Postgres with the Neon role model and answered its liveness and readiness probes (at the time, served as `/health` and `/ready`; they are now `/api/health` and `/api/ready`) | passed                                                                                                                                                                                                                                                                                        |
| `infra/render/migrate.mjs` against PostgreSQL 16: missing URL, pooled URL, wrong password and success are all handled; second run is a no-op; runtime role cannot create tables                                                                                                                                                          | passed                                                                                                                                                                                                                                                                                        |
| `infra/neon/*.sql` against PostgreSQL 16 simulating a non-superuser project owner with `BYPASSRLS`; re-run rotates; missing variables stop the script                                                                                                                                                                                    | passed                                                                                                                                                                                                                                                                                        |
| `apps/api/test/tenant-isolation-pooler.integration.test.ts` assertions against PostgreSQL 16 and PgBouncer 1.22 in transaction mode on the host                                                                                                                                                                                          | 8 of 8 passed                                                                                                                                                                                                                                                                                 |
| The same test as written (Testcontainers: PostgreSQL 18 plus the pinned PgBouncer 1.26 image)                                                                                                                                                                                                                                            | typechecks and lints; **not run** here, there is no Docker daemon in the build session; CI runs integration tests                                                                                                                                                                             |
| `docker build` of the three images                                                                                                                                                                                                                                                                                                       | **not run** (no Docker daemon). The install, build, prune and start steps were executed on the host; image digests were verified against the registries; the Dockerfiles were reviewed by hand; `hadolint` is not installed here                                                              |
| `infra/edge/Caddyfile`, `infra/edge/Caddyfile.auth`                                                                                                                                                                                                                                                                                      | **not validated** with `caddy validate` (binary not available, and downloading one was not permitted in the build session); reviewed by hand. Run `docker build` for `apps/web` and `infra/render/auth-edge`, then the smoke test, before relying on them                                     |
| `statement_timeout` through PgBouncer 1.22 (transaction mode) on PostgreSQL 16, with the compiled API code                                                                                                                                                                                                                               | passed: the old startup parameter was rejected (`unsupported startup parameter: statement_timeout`); `withTenant` cancelled `pg_sleep(5)` at 300 ms (`canceling statement due to statement timeout`); a following bare query saw the role default (10 s), so the setting is transaction-local |
| `infra/neon/*.sql` with `\getenv` on PostgreSQL 16: missing, empty and valid passwords                                                                                                                                                                                                                                                   | passed (stops with a message; valid run ends with the `OK:` line)                                                                                                                                                                                                                             |
| Keycloak path allow-list and option names                                                                                                                                                                                                                                                                                                | from Keycloak's reverse-proxy and hostname guides (accessed 2026-12-07); the live auth edge was not exercised                                                                                                                                                                                 |
| Client address chain (Render load balancer appending to `X-Forwarded-For`)                                                                                                                                                                                                                                                               | **UNVERIFIED**; check with the smoke test, client address steps                                                                                                                                                                                                                               |
| Neon-specific behaviour (role attributes created by `CREATE ROLE`, startup parameters through its pooler)                                                                                                                                                                                                                                | from Neon's documentation only; confirm on the first deploy using the checks above                                                                                                                                                                                                            |
