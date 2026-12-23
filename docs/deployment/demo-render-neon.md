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

What it costs, and the choice between set-ups, is in [demo-cost.md](demo-cost.md). **Ask the
owner before creating anything that costs money** (L-070).

Written so that an agent can execute it once the accounts in
[Prerequisites](#prerequisites) exist. Every command below was checked for syntax;
what was and was not run is listed in [Verification status](#verification-status).

## Architecture

```text
browser --https--> pm-demo-files     MinIO on a disk: signed links for upload and download (public)

browser --https--> pm-demo-web        Caddy: serves the SPA, proxies /api/* (public)
                       |  private network, http
                       v
                   pm-demo-api        NestJS API (private service, no public address)
                       |  pooled URL (PgBouncer, transaction mode)      \
                       v                                                 v
                   Neon: database app                         pm-demo-valkey, pm-demo-session-valkey

browser --https--> pm-demo-auth       Caddy: allows only /realms/* (not /realms/master/*),
                       |                /resources/*, /.well-known/*; 404 for the rest (public)
                       |  private network, http
                       v
                   pm-demo-keycloak   Keycloak, realm pm-demo (private service: no public
                       |              address, so no admin console, metrics or health from outside)
                       |  direct URL
                       v
                   Neon: database keycloak

pm-demo-worker        event relay and worker in one process (background worker, no address)
                        |-> Neon (pooled, four logins), pm-demo-valkey, pm-demo-files
                        '-> pm-demo-renderer   PDF renderer (private service)

pm-demo-api --S3 API over https--> pm-demo-files
```

| Resource | Render type | Plan | Source |
| --- | --- | --- | --- |
| `pm-demo-web` | web service (Docker) | `0.5c-512mb` | `apps/web/Dockerfile`, `infra/edge/Caddyfile` |
| `pm-demo-api` | private service (Docker) | `0.5c-512mb` | `apps/api/Dockerfile`, `infra/render/migrate.mjs` |
| `pm-demo-auth` | web service (Docker) | `0.5c-512mb` | `infra/render/auth-edge/Dockerfile`, `infra/edge/Caddyfile.auth` |
| `pm-demo-keycloak` | private service (Docker) | `1c-2g` | `infra/render/keycloak/Dockerfile`, `infra/docker/keycloak/demo/pm-demo-realm.json` |
| `pm-demo-worker` | background worker (Docker) | `1c-2g` | `apps/api/Dockerfile` |
| `pm-demo-files` | web service (published image), 1 GB disk | `0.5c-512mb` | `pgsty/minio`, pinned in `render.yaml` |
| `pm-demo-renderer` | private service (published image) | `1c-2g` | `gotenberg/gotenberg`, pinned in `render.yaml` |
| `pm-demo-valkey` | private service (published image) | `0.5c-512mb` | `valkey/valkey`, pinned in `render.yaml` |
| `pm-demo-session-valkey` | private service (published image), sessions | `0.5c-512mb` | the same image |
| Neon project | PostgreSQL 18 | see [demo-cost.md](demo-cost.md) | `infra/neon/*.sql` |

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
  balancer's address as the client. The check in [Smoke test](#step-7-smoke-test)
  (step 7) settles it on the first deploy; if the logs show Render's edge address,
  set `TRUST_PROXY_HOPS=2` in `render.yaml` and redeploy `pm-demo-api`.

### Logs and personal data

The `clientIp` field in request logs is allowed: an IP address is personal data, and we
keep it for security and abuse handling. Demo log retention must be 30 days or less.
Production retention follows the client deployment profile. The IP address is never
written to the audit log.

## Other apps in the same accounts

The Render workspace and the Neon account may hold other apps. Do nothing outside the Render
project `mubinflow-project-management`, environment `demo`, and the Neon project `pm-demo`.
`scripts/demo/demo.py` names them and refuses anything else; in the consoles, read the project's
name before every change and every deletion.

## Prerequisites

Nothing new is opened: the Render workspace, its empty project `mubinflow-project-management`
with the environment `demo`, and the owner's Neon account exist. A person has to approve the
spending first.

1. Render: the GitHub repository connected to the workspace, and a payment method.
2. Neon: the free plan is enough.
3. On the machine that runs the steps: `psql` 16 or newer, Python 3, Docker (for the file
   store's set-up) and a password generator, for example `openssl rand -hex 20` (hex avoids
   characters that need URL encoding; MinIO accepts at most 40 of them).

### Pick names

The public addresses are `https://<service name>.onrender.com`, and a name that is
already taken gets a suffix. The Blueprint uses `pm-demo-web` and `pm-demo-auth`
as the public services (`pm-demo-keycloak` is private and needs no free address).
Before creating anything, check that both public names are free. If either is not,
rename the services consistently in `render.yaml` and use the same names below. After
creating the services, confirm the real addresses in the Dashboard: if one has a
suffix, correct the values that contain it (`OIDC_ISSUER_URL`,
`PUBLIC_ORIGIN`, `KC_HOSTNAME`, `DEMO_WEB_ORIGIN`) and redeploy the services that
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
   **PostgreSQL 18**.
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

| Used by | Host | Role | Database |
| --- | --- | --- | --- |
| Migrations (pre-deploy command) | direct | `pm_migrator` | `app` |
| API at runtime | **pooled** | `pm_app` | `app` |
| Worker: its jobs | **pooled** | `pm_app`, `pm_timer` | `app` |
| Worker: the relay | **pooled** | `pm_relay` | `app` |
| Worker: the audit verification | **pooled** | `pm_auditor` | `app` |
| Keycloak | direct | `keycloak` | `keycloak` |
| Running the role scripts | direct | project owner | `app`, `keycloak` |

Keycloak uses the direct host because its JDBC pool keeps long-lived sessions, and
Neon documents session-level features as unsupported through the pooler. The
migrations use the direct host because Neon says to (schema migrations and
`pg_dump` are its listed direct-connection cases). `migrate.mjs` refuses a URL with
`-pooler` in the host name.

### Roles

The role names are `pm_migrator`, `pm_app`, `pm_relay` and `pm_identity`, not `app_migrator` and
`app_runtime`: the migrations grant to `pm_app` and `pm_relay`, and the API's production
guard already refuses `pm_migrator` as a runtime role. The script also creates the
`pm_timer` login for the workflow timers, the `pm_auditor` login for the audit verification,
and nine roles that cannot log in: `pm_workflow_definer` for the workflow engine
(ADR-0014), `pm_identity` for the sign-in lookup (ADR-0005), `pm_installation_definer`,
which owns the functions that count tenants, `pm_grant_definer` for record grants (ADR-0005),
`pm_notification_definer` for notifications (ADR-0015), `pm_contract_definer` for contract
parties (ADR-0005), `pm_roster_definer` for the headcount, `pm_tender_party` for tender
membership and `pm_provisioning_definer` for the first administrator. With the `pm_attachment_sweeper` login
(ADR-0007), all fifteen must exist **before the first migration run**; the migrations do not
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
export PM_ATTACHMENT_SWEEPER_PASSWORD="$(openssl rand -hex 24)"
export PM_TIMER_PASSWORD="$(openssl rand -hex 24)"
export PM_AUDITOR_PASSWORD="$(openssl rand -hex 24)"
export KEYCLOAK_DB_PASSWORD="$(openssl rand -hex 24)"

# Direct (non-pooled) host and the PROJECT OWNER role, from the Neon Console "Connect" dialog.
export PGHOST='ep-<name>-<id>.eu-central-1.aws.neon.tech'
export PGUSER='neondb_owner'
export PGPASSWORD='<owner password>'
export PGSSLMODE=require

PGDATABASE=app psql -v ON_ERROR_STOP=1 -f infra/neon/01-app-roles.sql
PGDATABASE=keycloak psql -v ON_ERROR_STOP=1 -f infra/neon/02-keycloak-role.sql

unset PGPASSWORD PM_MIGRATOR_PASSWORD PM_APP_PASSWORD PM_RELAY_PASSWORD PM_ATTACHMENT_SWEEPER_PASSWORD PM_TIMER_PASSWORD PM_AUDITOR_PASSWORD KEYCLOAK_DB_PASSWORD
```

Copy the seven generated passwords into your password manager before the last line.
Each script ends with an `OK:` line. A missing or empty password stops it with a non-zero
exit code.

**Re-running a script sets the passwords it is given.** On an existing project, do not
generate new ones with the commands above: export the stored `PM_MIGRATOR_PASSWORD`,
`PM_APP_PASSWORD`, `PM_RELAY_PASSWORD`, `PM_ATTACHMENT_SWEEPER_PASSWORD`,
`PM_TIMER_PASSWORD` and `PM_AUDITOR_PASSWORD` (and `KEYCLOAK_DB_PASSWORD`) from your password
manager, or, to rotate
on purpose, update `DATABASE_URL`, `DATABASE_MIGRATION_URL` and `KC_DB_PASSWORD` in Render
at the same time and redeploy. A project set up before `pm_relay` was part of the script
needs `01-app-roles.sql` run again before the next deploy: reuse the two stored passwords
and generate only `PM_RELAY_PASSWORD`. A project set up before the workflow engine also
needs it run again before migration `0011_workflow_engine`, which grants to `pm_timer` and
`pm_workflow_definer`, and any project needs it before the notification migration that grants
to `pm_notification_definer`. A project set up before the one-tenant guard needs it run again
before the migration that creates the `installation` table, which grants to
`pm_installation_definer`, before the `attachments_slice2` migration, which grants to
`pm_attachment_sweeper`, before the contracts migration, which grants to `pm_contract_definer`,
before the migration that creates `roster_deployed_headcount`, which grants to
`pm_roster_definer`, before the tender migration, which grants to `pm_tender_party`, and before
migration `0064_p_firstadm`, which grants to `pm_provisioning_definer` (it cannot log in, so it
needs no new password): reuse the
stored passwords and generate only `PM_ATTACHMENT_SWEEPER_PASSWORD`. A project set up before the
workflow timer job needs it run again to give `pm_timer` its login: generate only
`PM_TIMER_PASSWORD`. A project set up before the audit verification needs it run again before the
migration that grants to `pm_auditor`: generate only `PM_AUDITOR_PASSWORD`. These runs need all the
stored passwords. Run
`02-keycloak-role.sql` again too, with the stored password: earlier versions left the
`keycloak` database open to every role for `CONNECT`. What
`01-app-roles.sql` sets up:

- `pm_migrator` owns the `app` database and the `public` schema and runs migrations.
- `pm_app` can connect and use the schema and gets table privileges from the
  migrations. It is not an owner, has no DDL rights and no `BYPASSRLS`.
- `pm_relay`, the event relay (ADR-0013), can connect and use the schema. It gets
  privileges on the outbox tables only, from the migrations, and has no `BYPASSRLS`. No
  worker (with the relay in it) connects as it.
- `pm_timer`, for the workflow timers (ADR-0014), may only read timers that are due. Only the
  worker connects as it.
- `pm_auditor`, for the daily audit verification, may only read the audit log. Only the worker
  connects as it.
- `pm_workflow_definer` owns the engine's work-item functions, and
  `pm_notification_definer` the planner's mute lookup. Neither can log in.
- `pm_installation_definer` owns the functions that tell the API whether the database holds
  none, one or many tenants. It cannot log in, so it has no password. The demo may hold more than one
  tenant: the pre-deploy step sets that itself when `DEPLOYMENT_PROFILE` is `demo`.
- `pm_roster_definer` owns the function that counts the people deployed on a project. It reads
  no name and cannot log in.
- `pm_tender_party` owns the functions that write and read tender membership. It cannot log in.
- `pm_grant_definer` owns the record-grant functions and their schema `pm_grants`. It cannot log in.
- `pm_contract_definer` owns the functions that write contract parties. It cannot log in.
- `pm_identity` is a `NOLOGIN` role that owns the identity lookup function. `pm_migrator` is a
  member of it so the auth-session migration can hand the function over. Without this role and
  membership that migration fails. A project set up before it needs `01-app-roles.sql` run again.
- `pm_app` and `pm_relay` have `statement_timeout = 10s` and `idle_in_transaction_session_timeout = 30s`
  set on the **role**; for `pm_app` they cover statements outside `withTenant`. Inside
  `withTenant` the API also sets `statement_timeout` for each transaction (see
  [Pooled connections](#pooled-connections)).
- `pm_relay` is the event-outbox relay's login (ADR-0013) and `pm_attachment_sweeper` the abandoned-upload sweeper's (ADR-0007; the demo does not run it yet). Both are `NOBYPASSRLS` with no table privileges of their own: migration 0004 grants the relay its outbox access and the `attachments_slice2` migration grants the sweeper column-level access to `attachments` only. They must exist **before** the first deploy, or the pre-deploy migration fails.
- A closing check fails the script if one of the thirteen roles is a superuser, has
  `BYPASSRLS`, `CREATEROLE` or `CREATEDB`, belongs to any other role (except `pm_migrator`, a member of `pm_workflow_definer`, `pm_grant_definer`, `pm_identity`, `pm_installation_definer`, `pm_notification_definer` and `pm_roster_definer`), cannot connect or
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

| Name | Value |
| --- | --- |
| `DATABASE_URL` | `postgresql://pm_app:<PM_APP_PASSWORD>@ep-<name>-<id>-pooler.eu-central-1.aws.neon.tech/app?sslmode=require` |
| `DATABASE_MIGRATION_URL` | `postgresql://pm_migrator:<PM_MIGRATOR_PASSWORD>@ep-<name>-<id>.eu-central-1.aws.neon.tech/app?sslmode=require` |
| `KC_DB_URL` | `jdbc:postgresql://ep-<name>-<id>.eu-central-1.aws.neon.tech/keycloak?sslmode=require` |
| `KC_DB_PASSWORD` | `<KEYCLOAK_DB_PASSWORD>` |
| `EVENTS_RELAY_DATABASE_URL` | as `DATABASE_URL`, with `pm_relay` and `<PM_RELAY_PASSWORD>` |
| `WORKFLOW_TIMER_DATABASE_URL` | as `DATABASE_URL`, with `pm_timer` and `<PM_TIMER_PASSWORD>` |
| `AUDIT_VERIFY_DATABASE_URL` | as `DATABASE_URL`, with `pm_auditor` and `<PM_AUDITOR_PASSWORD>` |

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

## Step 2: The file store

`pm-demo-files` is part of the Blueprint: MinIO on a disk, served by Render over HTTPS. Its web
console is off. Choose these values now, keep them in your password manager, and type them into
the Blueprint of Step 3:

| Service | Variable | Value |
| --- | --- | --- |
| `pm-demo-files` | `MINIO_ROOT_PASSWORD` | `openssl rand -hex 20` |
| `pm-demo-files` | `MINIO_API_CORS_ALLOW_ORIGIN` | `WEB` |
| `pm-demo-api` | `S3_ENDPOINT` | `https://pm-demo-files.onrender.com` (`FILES` below) |
| `pm-demo-web` | `STORAGE_PUBLIC_ORIGIN` | `FILES`. Without it the page blocks file links |
| `pm-demo-api` | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `pm_demo_api`, `openssl rand -hex 20` |
| `pm-demo-api` | `S3_UPLOAD_ACCESS_KEY_ID`, `S3_UPLOAD_SECRET_ACCESS_KEY` | `pm_demo_upload`, another one |
| `pm-demo-worker` | `S3_DOCUMENT_ACCESS_KEY_ID`, `S3_DOCUMENT_SECRET_ACCESS_KEY` | `pm_demo_document`, another one |

`S3_REGION`, `S3_BUCKET` and `S3_FORCE_PATH_STYLE` are fixed in the Blueprint, and the worker
copies the endpoint from the API.

**After the first deploy**, once `FILES/minio/health/live` answers, make the bucket, the three
identities with the policies of `infra/storage/` and the clean-up rule for abandoned uploads:

```bash
export STORE_URL=https://pm-demo-files.onrender.com
read -rs MINIO_ROOT_PASSWORD; export MINIO_ROOT_PASSWORD
read -rs S3_SECRET_ACCESS_KEY; export S3_SECRET_ACCESS_KEY
read -rs S3_UPLOAD_SECRET_ACCESS_KEY; export S3_UPLOAD_SECRET_ACCESS_KEY
read -rs S3_DOCUMENT_SECRET_ACCESS_KEY; export S3_DOCUMENT_SECRET_ACCESS_KEY
scripts/demo/storage-setup.sh
```

It ends with `bucket pm-demo-files ready` and is safe to run again.

## Queue and session stores

`pm-demo-valkey` and `pm-demo-session-valkey` are two private services. Choose a password for
each (`openssl rand -hex 20`) and type it as that service's `VALKEY_PASSWORD`. After Render has
created them, take each service's private address from its Dashboard page and set on
`pm-demo-api`:

| Variable | Value |
| --- | --- |
| `VALKEY_URL` | `redis://:<queue password>@<address of pm-demo-valkey>:6379` |
| `SESSION_VALKEY_URL` | `redis://:<session password>@<address of pm-demo-session-valkey>:6379` |

The worker copies `VALKEY_URL` from the API. The two addresses are different, as the API
requires.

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

Expected: `OK: render.yaml is valid (9 resources: ...)`.

### Create the Blueprint

In the Render Dashboard: **New** > **Blueprint**, pick the repository and branch
`main`, and keep the file path `render.yaml`. The file names the project
`mubinflow-project-management` and its environment `demo`; check that the preview puts the
services there and offers no second project of the same name (not tried). Render lists the nine resources and
prompts for every `sync: false` value (they are asked only now, at creation). **From this
click on, Render charges.** To spread the cost over less time, have every value ready first.

Auto-deploys are **off** in the Blueprint (`autoDeployTrigger: "off"`). A push to
`main` never changes the demo. Deploy deliberately: Dashboard > service > **Manual
Deploy**, or the Render API or MCP `trigger_deploy`.

### Every value to set

Nothing below is stored in the repository.

| Service | Variable | Source |
| --- | --- | --- |
| `pm-demo-api` | `DATABASE_URL` | Step 1, pooled, role `pm_app` |
| `pm-demo-api` | `DATABASE_MIGRATION_URL` | Step 1, direct, role `pm_migrator` |
| `pm-demo-api`, `pm-demo-web`, `pm-demo-files`, `pm-demo-worker` | the storage values | [Step 2](#step-2-the-file-store), all mandatory |
| `pm-demo-api` | `ATTENDANCE_DEVICE_SECRET_SEALING_KEY` | [Attendance sealing key](#attendance-sealing-key) |
| `pm-demo-api` | `PUBLIC_ORIGIN` | `WEB` (no path, no trailing slash) |
| `pm-demo-api` | `OIDC_ISSUER_URL` | `AUTH/realms/pm-demo` |
| `pm-demo-api` | `OIDC_CLIENT_SECRET` | The `pm-web` client secret in the Keycloak realm |
| `pm-demo-api` | `SESSION_LOCAL_KEK` | `openssl rand -base64 32`, kept in your password manager |
| `pm-demo-api` | `CRYPTO_DEV_ROOT_KEY` | [Personal data root key](#personal-data-root-key) |
| `pm-demo-keycloak` | `KC_HOSTNAME` | `AUTH`, the full URL the browser uses |
| `pm-demo-keycloak` | `KC_DB_URL` | Step 1, JDBC, direct |
| `pm-demo-keycloak` | `KC_DB_PASSWORD` | Step 1 |
| `pm-demo-keycloak` | `DEMO_WEB_ORIGIN` | `WEB` (no trailing slash) |
| `pm-demo-keycloak` | `DEMO_OIDC_CLIENT_SECRET` | The same value as `OIDC_CLIENT_SECRET` on `pm-demo-api` (`openssl rand -hex 32`) |

| `pm-demo-worker` | `DATABASE_URL`, `EVENTS_RELAY_DATABASE_URL`, `WORKFLOW_TIMER_DATABASE_URL`, `AUDIT_VERIFY_DATABASE_URL` | Step 1, pooled, roles `pm_app`, `pm_relay`, `pm_timer`, `pm_auditor` |
| `pm-demo-worker` | `EVENTS_SIGNING_PRIVATE_KEY`, `EVENTS_VERIFY_PUBLIC_KEYS` | [Event signing keys](#event-signing-keys) |
| `pm-demo-worker` | `RENDERER_URL` | `http://` and the private address of `pm-demo-renderer` with `:3000`, from its Dashboard page |

The worker copies `CRYPTO_DEV_ROOT_KEY`, `S3_ENDPOINT`, `S3_REGION` and `S3_BUCKET` from the
API, and `RENDERER_PASSWORD` from the renderer (`fromService`): type none of them twice.

`DEMO_API_HOSTPORT` on `pm-demo-keycloak` is filled in by the blueprint: the realm posts
back-channel logout to the API over the private network.

Created by Render (`generateValue: true`; read them in the Dashboard under the
service's **Environment** tab, never commit them): `KC_BOOTSTRAP_ADMIN_PASSWORD`,
`DEMO_PASSWORD_CONSULTANT`, `DEMO_PASSWORD_CONTRACTOR`,
`DEMO_PASSWORD_MANAGER`, `DEMO_PASSWORD_CLIENT`, the API's `AUTH_IP_PEPPER` and the renderer's
`GOTENBERG_API_BASIC_AUTH_PASSWORD`. Render keeps them; copy the four demo passwords to your
password manager. They are in no file of the repository.

Wired by the Blueprint: `API_UPSTREAM` (private address of the API) and `KEYCLOAK_UPSTREAM`
(private address of Keycloak, for `pm-demo-auth`). The two store addresses are typed, see
[Queue and session stores](#queue-and-session-stores).

Fixed in the Blueprint: `NODE_ENV=production`, `DEPLOYMENT_PROFILE=demo`,
`VITE_DEPLOYMENT_PROFILE=demo`, `TRUST_PROXY_HOPS=1`, `PORT`, `KC_HTTP_PORT`, pool and
log settings, `CRYPTO_KEY_PROVIDER=development`, and `CLIENT_NAME=demo` with `APP_VERSION=0.0.0-demo`. Those two are on every
API log line; the commit is baked in from Render's `RENDER_GIT_COMMIT`.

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

### Personal data root key

The demo encrypts personal data with keys derived from `CRYPTO_DEV_ROOT_KEY`. Without it the
API does not start. Generate it on your own machine, paste it into the Render prompt, and keep a
copy in your password manager:

```bash
openssl rand -base64 32
```

It must decode to exactly 32 bytes. **If it is lost or changed, stored personal data cannot be
read again.** It is never stored in the repository. If the Blueprint already exists, Render does
not prompt for a new `sync: false` variable: add it under `pm-demo-api` > **Environment**, then
redeploy. This provider is for the demo only; the production profile refuses it.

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

### Event signing keys

The relay signs every event and the worker verifies it. Make one Ed25519 pair on your own
machine and keep it in your password manager:

```bash
openssl genpkey -algorithm ed25519 -outform DER -out events.der
base64 < events.der | tr -d '\n'; echo                                   # EVENTS_SIGNING_PRIVATE_KEY
printf 'demo:'; openssl pkey -inform DER -in events.der -pubout -outform DER | base64 | tr -d '\n'; echo
                                                                         # EVENTS_VERIFY_PUBLIC_KEYS
rm events.der
```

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
5. `pm-demo-web` builds the SPA and starts Caddy.
6. `pm-demo-renderer` starts. It needs nothing else.
7. `pm-demo-worker` needs the migrations of step 2. Started before them it fails and Render
   starts it again; if it stays failed, deploy it once more. A healthy start logs
   `worker started` and `relay started`.

## Step 4: Keycloak first start and realm import

- The image (`infra/render/keycloak/Dockerfile`) is the official Keycloak
  `26.8.4` image, pinned by digest, built with the PostgreSQL vendor and health
  endpoints, started with `start --optimized --import-realm`.
- On the first start Keycloak imports `pm-demo-realm.json` (realm `pm-demo`, confidential
  client `pm-web` (the API signs in with it), three party roles, three demo users). `${NAME}` placeholders in
  the file are replaced from the container environment: the client's redirect URI
  (`WEB/api/auth/callback`) comes from `DEMO_WEB_ORIGIN`, its secret from
  `DEMO_OIDC_CLIENT_SECRET` and each user's password from its `DEMO_PASSWORD_*` variable
  (Keycloak documents placeholders in realm files, accessed 2026-12-07,
  <https://www.keycloak.org/server/importExport>). No password is in the repository.
- **An existing realm is never overwritten.** Changing the realm file or a password
  variable later has no effect on a running demo. To re-import, create a fresh
  `keycloak` database (drop and recreate it, re-run `02-keycloak-role.sql`) and
  redeploy Keycloak, or change the realm in the admin console.
- Demo users (addresses use `example.com`, so no mail is ever sent). Their ids are fixed, so
  that the seed of Step 5 can link them:

| Username | Person in the demo | Company | Password variable |
| --- | --- | --- | --- |
| `anouk.farouk@alderfinch.example.com` | Anouk Farouk, resident engineer and document controller | Alder and Finch Architects | `DEMO_PASSWORD_CONSULTANT` |
| `dina.karlsson@ironbark.example.com` | Dina Karlsson, document controller | Ironbark Contracting | `DEMO_PASSWORD_CONTRACTOR` |
| `faris.delacroix@ironbark.example.com` | Faris Delacroix, project manager (checks before sending) | Ironbark Contracting | `DEMO_PASSWORD_MANAGER` |
| `nadia.voss@cedarplateau.example.com` | Nadia Voss, the developer's representative | Cedar Plateau Developments | `DEMO_PASSWORD_CLIENT` |

Subcontractors have no login (ledger L-061): a subcontractor company is a record only. A realm
imported when the demo still had `demo.subcontractor@example.com` keeps that user: delete it in
the admin console, or recreate the `keycloak` database.

- Admin console: **not reachable from the internet.** Keycloak is a private service and
  the auth edge answers 404 for `/admin/*` and `/realms/master/*`, as Keycloak's
  reverse-proxy guide recommends. The bootstrap admin (`demo-admin`, password
  `KC_BOOTSTRAP_ADMIN_PASSWORD`) exists only for emergencies. If a realm change is ever
  needed, prefer recreating the `keycloak` database with a new realm file. Otherwise
  open a shell on `pm-demo-keycloak` from the Render Dashboard and use
  `/opt/keycloak/bin/kcadm.sh` against `http://localhost:10000` (UNVERIFIED: the
  Dashboard shell was not tried here).
- A demo whose realm was imported before the web app moved to server-side sign-in still
  has the public browser client. Recreate its `keycloak` database (above).
- A realm imported before step-up names no authentication levels, so a step-up there is
  always refused. Recreating the `keycloak` database fixes it; to keep the realm, sign in with
  `kcadm.sh` as below and run:

  ```bash
  $K update realms/pm-demo -s 'attributes."acr.loa.map"="{\"pm-password\":1,\"pm-mfa\":2}"'
  ```

- A realm imported before sign-in began to follow the identity provider needs rotating refresh
  tokens and the back-channel logout address. Recreating the `keycloak` database does it. To
  keep the realm, run this in the shell above (`<api host:port>` is `DEMO_API_HOSTPORT`; the
  commands were run against the pinned image, the Dashboard shell was not tried):

  ```bash
  K=/opt/keycloak/bin/kcadm.sh
  KC_CLI_PASSWORD="$KC_BOOTSTRAP_ADMIN_PASSWORD" $K config credentials \
    --server http://localhost:10000 --realm master --user demo-admin
  $K update realms/pm-demo -s revokeRefreshToken=true -s refreshTokenMaxReuse=0
  ID=$($K get clients -r pm-demo -q clientId=pm-web --fields id --format csv --noquotes)
  $K update "clients/$ID" -r pm-demo \
    -s 'attributes."backchannel.logout.url"=http://<api host:port>/api/auth/backchannel-logout' \
    -s 'attributes."backchannel.logout.session.required"=true'
  rm /opt/keycloak/.keycloak/kcadm.config
  ```

## Step 5: Demo project and people

A new demo database holds no company and no linked user, so every sign-in is refused. Once the
API has deployed (the migrations ran), load the demo project from your own machine, over the
**direct** host, as the project owner:

```bash
export PGHOST='ep-<name>-<id>.eu-central-1.aws.neon.tech' PGUSER='neondb_owner' PGSSLMODE=require
export PGPASSWORD='<owner password>' PGDATABASE=app
psql -v ON_ERROR_STOP=1 -c 'GRANT pm_migrator TO CURRENT_USER WITH INHERIT TRUE'
psql -v ON_ERROR_STOP=1 -v issuer='https://pm-demo-auth.onrender.com/realms/pm-demo' \
  -f infra/render/demo/seed.sql
unset PGPASSWORD
```

The issuer must equal `OIDC_ISSUER_URL` of the API, or every sign-in is refused. The seed runs
in one transaction: it loads everything or nothing, and a second run fails without changing
anything. To start again, drop and recreate the `app` database, run `01-app-roles.sql` again
and redeploy the API.

**Why SQL.** No command or screen links demo logins to people yet. A real
installation never does this (RULINGS section 28); it uses the
[first-administrator command](../runbooks/first-administrator.md) and invitations.

### Contracts and the calendar

In the shell of `pm-demo-api` (Render Dashboard), once the seed above has run:

```bash
node dist/demo-host/seed-records.js
```

It writes the working calendar, the demo contracts and the responsibility matrix through the
product's own modules, and refuses any database that does not hold the demo tenant. A second run
adds nothing. The site roster is not written: its trades are a list that nothing fills yet.

### Drawings, submittals and meetings

Then, **once the branch of [Step 6](#step-6-keep-the-prepared-state) exists**, put the example
records in through the product, as the demo people, from your own machine:

```bash
export DEMO_WEB_URL=https://pm-demo-web.onrender.com
read -rs DEMO_PASSWORD_CONSULTANT; export DEMO_PASSWORD_CONSULTANT
read -rs DEMO_PASSWORD_CONTRACTOR; export DEMO_PASSWORD_CONTRACTOR
read -rs DEMO_PASSWORD_MANAGER; export DEMO_PASSWORD_MANAGER
read -rs DEMO_ACCESS_KEY; export DEMO_ACCESS_KEY   # the key of the private link
python3 scripts/demo/data.py
```

What it loads is what `docs/design/demo-seed/03-documents-submittals-rfis.yaml` holds, with the
sheets of `apps/api/demo-files/drawings/manifest.json`; `python3 scripts/demo/data.py --plan`
lists it without loading, and names what the product cannot take (specifications, method
statements, a record without a sheet). It shows each record with the time spent and the time
left, and can be stopped and run again.

**How long.** Measured on the laptop stack: 43 drawings, 62 submittals and 4 meeting series in
about four and a half minutes (some 4 seconds for a submittal, most of it waiting for its review
copy); a later run that finds everything there takes 10 seconds. Over the internet allow 10 to 15
minutes (an estimate, not measured). What limits it: the worker makes one review copy at a time,
and a person may sign ten times a minute, after which the program waits as the server asks. No
virus scanner runs in the demo.

The answered submittals carry real signatures. Meetings start in the coming days, because the
product starts no series in the past. All names are invented.

**Still missing:** progress and money figures, site records, blockers, the client folder with a
name and logo, and a late submittal (the product dates a record when it is made).

The inspection screen is switched off (`MODULES_DISABLED=quality`), as it has nothing to show.
The landing page, "My work", is empty in the product itself and cannot be switched off.

**No virus scanner.** `ATTACHMENT_SCANNER=local-signature` recognises the antivirus test file
only and calls every other file clean. Upload only files made for the demo.

**Not yet on the demo until merged:** the stored review sheet and the stamped file.

## Step 6: Keep the prepared state

The reset puts the database back to a copy that holds the project and its people, and then
enters the example records again, so that they are always dated the day of the reset.

1. Do Steps 1 to 5 up to the seed on the project's first branch, `main`. **Do not run
   `data.py` yet.**
2. In the Neon console, create a branch `showing` from `main`, with its own compute. Set
   **both** computes to 0.25 CU at least and **0.5 CU at most**, so that the bill has a ceiling
   ([demo-cost.md](demo-cost.md#why-these-choices)).
3. Change the host in the database addresses of `pm-demo-api` and `pm-demo-worker` (five
   variables, and `DATABASE_MIGRATION_URL`) to the hosts of `showing`, and deploy both. The
   role passwords are the same on a branch. Keycloak stays on `main`, so a reset never touches
   the logins.
4. Now run `data.py` (Step 5): the records go into `showing`.

From then on nothing but a new release touches `main`. Files of earlier showings stay in the file
store and are no longer listed; each reset adds about 2 MB to its 1 GB.

**Connections.** The smallest compute allows 112 connections
([Neon](https://neon.com/docs/connect/connection-pooling.md), read 2026-12-23), and the two
computes count their own. Keycloak connects directly to `main` with at most 20
(`KC_DB_POOL_MAX_SIZE` in the Blueprint). The product goes through Neon's pooler to `showing`
with at most 5 per pool.

## Step 7: Smoke test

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

```bash
code() { curl -s -o /dev/null -w '%{http_code}\n' "$@"; }

# A. An unauthenticated call to a protected route is 401, never 403 or 500
code WEB/api/auth/projects                                 # 401

# B. Unknown routes: 404 with a problem+json body and no stack trace
curl -s -D - WEB/api/no-such-route | grep -iE '^HTTP|^content-type'   # 404, application/problem+json
curl -s WEB/api/no-such-route | grep -ciE 'stack|node_modules|\.ts:[0-9]'   # 0

# C. The sign-in routes (ADR-0011)
curl -s WEB/api/auth/session                               # {"authenticated":false}
code WEB/api/auth/login                                    # 302, to AUTH
code WEB/api/auth/callback                                 # 302, to /login-failed (no parameters)
code -X POST WEB/api/auth/backchannel-logout               # 404: the web edge never forwards it
for p in /api/auth /api/auth/ /api/auth/token /api/auth/admin /api/auth/callback/x /api/auth/session/x; do
  printf '%s %s\n' "$(code "WEB$p")" "$p"                   # each 404
done
```

Then check the worker: the logs of `pm-demo-worker` show `worker started` and `relay started`,
and no line with `"level":"error"`. The real check is the story: sign in as
`dina.karlsson@ironbark.example.com`, make a submittal with a small PDF and wait until the file leaves
"being prepared" (under a minute). If it stays, the relay or the worker is not working.

Then sign in with a browser:

1. Open `WEB`. You are redirected to Keycloak (`AUTH/realms/pm-demo/...`).
2. Sign in as `dina.karlsson@ironbark.example.com` with the generated password.
3. You land in the app. This needs Step 5: without it the sign-in is refused. The amber banner "Demo: synthetic data only" is visible
   on every page and cannot be dismissed. Switch to Arabic: the banner and layout turn
   right-to-left.
4. Open **System status**: both liveness and readiness are green.

In the Render logs of `pm-demo-api`, find one line with `"message":"API started"` and
`"deploymentProfile":"demo"`. If it says anything else, stop: the demo is mis-configured.

### If something fails

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| API deploy fails in pre-deploy: `password authentication failed` | wrong `DATABASE_MIGRATION_URL` or role script not run | re-run `01-app-roles.sql`, correct the URL, redeploy |
| Pre-deploy: `role "pm_relay" does not exist` | the project was set up before `pm_relay` was in the role script | re-run `01-app-roles.sql` with the stored `pm_migrator` and `pm_app` passwords and a new relay password, redeploy |
| `permission denied for schema public` in pre-deploy | `pm_migrator` does not own the schema | re-run `01-app-roles.sql` |
| `points at a pooled (PgBouncer) endpoint` | `-pooler` in `DATABASE_MIGRATION_URL` | use the direct host |
| API exits at start with `Invalid configuration` | a variable is missing or malformed; the message lists every one | fix the named variables; a blank `S3_*` value is one cause |
| `/api/ready` is 503 `not_ready` | database unreachable or wrong `DATABASE_URL` | check the API log; Neon autosuspend can delay the first connection |
| API exits at start: `DATABASE_MIGRATION_URL must be unset` | the start command no longer unsets it | restore the `dockerCommand` in `render.yaml` |
| Pre-deploy: `migrations must run as pm_migrator` | `DATABASE_MIGRATION_URL` uses another role | use the `pm_migrator` direct URL |
| Web build fails: `VITE_DEPLOYMENT_PROFILE` | the build argument is missing or not `local`, `demo` or `production` | set it on `pm-demo-web` |
| `/api/*` returns 502 from the edge | API not running or `API_UPSTREAM` wrong | check `pm-demo-api` logs and its private address |
| `AUTH/realms/pm-demo` returns 502 | Keycloak still starting, or not running | read the `pm-demo-keycloak` logs; the first start takes minutes |
| Keycloak does not start | database unreachable, wrong `KC_DB_URL`, or realm import error | read the Keycloak logs; Neon autosuspend can delay the first connection |
| Discovery document shows `http://` or an internal host | `KC_HOSTNAME` is not the full `AUTH` URL | set it and redeploy `pm-demo-keycloak` |
| Sign-in loops or "Invalid redirect URI" | `DEMO_WEB_ORIGIN` differs from the real web address | the realm is already imported: fix it in the Keycloak console, or recreate the `keycloak` database |
| Sign-in page cannot be reached from the app | `OIDC_ISSUER_URL` wrong on `pm-demo-api` | correct it and redeploy `pm-demo-api` |
| No demo banner | `VITE_DEPLOYMENT_PROFILE` is not `demo` at build time | set it and redeploy `pm-demo-web` with a fresh build |

## Before and after a meeting

The presenter's page, with the sign-ins and the steps of the story, is
[demo-showing.md](demo-showing.md). Have these in the environment of one terminal, from your
password manager:

```bash
read -rs RENDER_API_KEY; export RENDER_API_KEY     # Render: Account settings > API keys
read -rs NEON_API_KEY; export NEON_API_KEY         # Neon: Account settings > API keys
export NEON_PROJECT_ID=<the id on the Neon project's settings page>
export DEMO_WEB_URL=https://pm-demo-web.onrender.com
for who in CONSULTANT CONTRACTOR MANAGER; do read -rs "DEMO_PASSWORD_$who"; export "DEMO_PASSWORD_$who"; done
```

### The evening before

1. `python3 scripts/demo/demo.py on`. It resumes every part, checks each, signs in once and
   says how long it took.
2. `python3 scripts/demo/demo.py reset`. A fresh story, dated today.
3. Walk the ten steps of [demo-showing.md](demo-showing.md) once, sending
   `ARC-SD-501-B.pdf`: it proves the worker and the file store too.
4. `python3 scripts/demo/demo.py reset` again, then `off`.

### On the day

| When | Command or action | Check |
| --- | --- | --- |
| 30 minutes before | `python3 scripts/demo/demo.py on` | three `ok` lines, a sign-in, the time taken |
| then | sign in as the three people, each in its own browser profile | the lists open, the amber demo banner shows |
| between two showings | `python3 scripts/demo/demo.py reset`, then sign out and in | the lists are as before |

### After a meeting

`python3 scripts/demo/demo.py off`: every part is paused and it ends with
`ok   the database sleeps`.

A part that does not come up: `python3 scripts/demo/demo.py status`, then its log in Render. The
commands were tried against a stand-in for Render and Neon, never against the real services:
**run `status`, `off`, `on` and `reset` once before the first meeting.**

## A new release, keeping the prepared state

1. `python3 scripts/demo/demo.py on`.
2. In Render, **Manual Deploy** the API first (it migrates `showing`), then the worker, web,
   sign-in edge and Keycloak if they changed.
3. Migrate `main` as well, or the next reset brings back an old database under a new product.
   From a checkout of the released commit, with the **direct** host of `main`:

   ```bash
   docker build -f apps/api/Dockerfile -t pm-demo-migrate .
   read -rs DATABASE_MIGRATION_URL; export DATABASE_MIGRATION_URL    # pm_migrator on main
   docker run --rm -e DATABASE_MIGRATION_URL -e DEPLOYMENT_PROFILE=demo pm-demo-migrate node migrate.mjs
   ```

   If the release added a database login (`infra/neon/01-app-roles.sql` changed), run that
   script against **both** branches first ([Roles](#roles)).
4. `python3 scripts/demo/demo.py reset` and walk the story once.

A release that changes the demo seed cannot be applied to `main` in place: drop and recreate its
`app` database, then repeat Step 1's roles, the migration above and Step 5's seed.

### If the connection is bad

Show the same product from a laptop with Docker, started before the meeting:
`python3 scripts/story/run.py up --demo`, then `python3 scripts/demo/data.py` (Linux, or
Docker Desktop with host networking). Same people and data as above.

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
  the matching Render variable, then redeploy. A new value
  for a file store identity needs the identity removed with `mc admin user rm` first, then
  `scripts/demo/storage-setup.sh` and the matching variable. The sealing key has the consequence
  described under [Attendance sealing key](#attendance-sealing-key).
- **Switch the demo off:** see [Switch everything off](#switch-everything-off).

## Monthly cost

See [demo-cost.md](demo-cost.md): under 1 USD a month paused, about 5 USD for a day on.

## Time each step takes

For a person who has the accounts. The waiting times of the vendors were not measured.

| Step | Time | Basis |
| --- | --- | --- |
| 1. Neon project and roles | 10 minutes | estimate; the scripts themselves take seconds |
| 2. Storage values, then the set-up script | 10 minutes | estimate; the script takes seconds locally |
| 3. Keys, then the Blueprint and its values | 20 minutes | estimate |
| First build and deploy | 10 to 25 minutes | not measured on Render |
| 4. Realm import | 1 to 3 minutes | seen locally |
| 5. Seed, then drawings and submittals | 5 minutes | seen locally: about one minute |
| 6. Keep the prepared state | 10 minutes | estimate, without entering the example data |
| 7. Smoke test and the story once | 20 minutes | the automated story takes 6 minutes |

## Keep it cheap between demos

Run `python3 scripts/demo/demo.py off` after every meeting: the running worker is what keeps the
database awake and billed. Keep the demo; delete it only when there will be no more meetings.

## Switch everything off

`python3 scripts/demo/demo.py off` stops the compute charges, Render's and the database's. To
leave **no cost at all**, delete everything. Only inside our two projects:

- [ ] Render: the Blueprint. Deleting a Blueprint alone leaves its services running.
- [ ] Render, project `mubinflow-project-management`, environment `demo`: `pm-demo-web`
- [ ] `pm-demo-auth`
- [ ] `pm-demo-api`
- [ ] `pm-demo-worker`
- [ ] `pm-demo-renderer`
- [ ] `pm-demo-keycloak`
- [ ] `pm-demo-files` (its disk goes with it)
- [ ] `pm-demo-valkey`
- [ ] `pm-demo-session-valkey`
- [ ] Neon: the project `pm-demo`, with both branches (**Settings** > **Delete project**)
- [ ] Render **Billing**: nothing of the demo is running or has a disk
- [ ] Your password manager: the values made above, and the API keys made for the commands

Keep the empty Render project.

## Teardown and data hygiene

- Never load real data. Seed scripts and test data for the demo must be synthetic
  and use `example.com` addresses.
- The repository is public until the build is finished (L-008): nothing in this
  folder contains a secret, and nothing may be added that does.
- To remove the demo: [Switch everything off](#switch-everything-off).

## Verification status

What was run while writing this, and what was not (no Render or Neon
resources were created):

Checked on 2026-12-23, without creating anything at any vendor:

| Check | Result |
| --- | --- |
| The file store started as in the Blueprint, then `scripts/demo/storage-setup.sh` | bucket and identities made; CORS answered for the web origin only; an anonymous request refused |
| `scripts/demo/data.py` on the laptop stack, twice; then the ten steps of demo-showing.md in a browser | 8 drawings and 13 submittals, the second run adding none; both signatures valid at the end |
| `scripts/demo/demo.py` against a stand-in for Render and Neon | its tests pass |
| The first demo story on the API, worker-with-relay and web images, each limited to 512 MB and 0.5 CPU, on PostgreSQL 18 | passed; most memory used: API 129 MB, worker with the relay 125 MB, web 24 MB, sign-in server 1.0 GB (development mode, 2 GB limit) |
| The pinned Gotenberg image (with its spare fonts removed) at 512 MB and 0.5 CPU | a 600-row table in two scripts, rendered three times in 1.5 s each, peak 234 MB |
| `infra/neon/*.sql`, the migrations and `infra/render/demo/seed.sql` on PostgreSQL 18 and 17, with an owner that is not a superuser | passed |
| The demo realm with four logins and fixed ids, imported by the pinned Keycloak | passed |

Not checked: anything on Render or Neon themselves; the Keycloak and auth-edge images of
this blueprint (CI builds and starts them).

Checked earlier:

| Check | Result |
| --- | --- |
| `render.yaml` against Render's published JSON Schema, plus cross-reference checks (`infra/render/validate-blueprint.py`, now offline with a vendored schema) and its unit tests | passed |
| API production dependency tree (`pnpm deploy --prod`) built from the lockfile in a clean copy; no dev dependencies present; compiled app started against a Postgres with the Neon role model and answered its liveness and readiness probes (at the time, served as `/health` and `/ready`; they are now `/api/health` and `/api/ready`) | passed |
| `infra/render/migrate.mjs` against PostgreSQL 16: missing URL, pooled URL, wrong password and success are all handled; second run is a no-op; runtime role cannot create tables | passed |
| `infra/neon/*.sql` against PostgreSQL 16 simulating a non-superuser project owner with `BYPASSRLS`; re-run rotates; missing variables stop the script | passed |
| `apps/api/test/tenant-isolation-pooler.integration.test.ts` assertions against PostgreSQL 16 and PgBouncer 1.22 in transaction mode on the host | 8 of 8 passed |
| The same test as written (Testcontainers: PostgreSQL 18 plus the pinned PgBouncer 1.26 image) | typechecks and lints; **not run** here, there is no Docker daemon in the build session; CI runs integration tests |
| `docker build` of the three images | **not run** (no Docker daemon). The install, build, prune and start steps were executed on the host; image digests were verified against the registries; the Dockerfiles were reviewed by hand; `hadolint` is not installed here |
| `infra/edge/Caddyfile`, `infra/edge/Caddyfile.auth` | **not validated** with `caddy validate` (binary not available, and downloading one was not permitted in the build session); reviewed by hand. Run `docker build` for `apps/web` and `infra/render/auth-edge`, then the smoke test, before relying on them |
| `statement_timeout` through PgBouncer 1.22 (transaction mode) on PostgreSQL 16, with the compiled API code | passed: the old startup parameter was rejected (`unsupported startup parameter: statement_timeout`); `withTenant` cancelled `pg_sleep(5)` at 300 ms (`canceling statement due to statement timeout`); a following bare query saw the role default (10 s), so the setting is transaction-local |
| `infra/neon/*.sql` with `\getenv` on PostgreSQL 16: missing, empty and valid passwords | passed (stops with a message; valid run ends with the `OK:` line) |
| Keycloak path allow-list and option names | from Keycloak's reverse-proxy and hostname guides (accessed 2026-12-07); the live auth edge was not exercised |
| Client address chain (Render load balancer appending to `X-Forwarded-For`) | **UNVERIFIED**; check with the smoke test, client address steps |
| Neon-specific behaviour (role attributes created by `CREATE ROLE`, startup parameters through its pooler) | from Neon's documentation only; confirm on the first deploy using the checks above |
