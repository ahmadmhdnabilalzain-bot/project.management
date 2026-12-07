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

browser --https--> pm-demo-keycloak   Keycloak, realm pm-demo (public, OIDC sign-in)
                       |  direct URL
                       v
                   Neon: database keycloak

pm-demo-api --S3 API--> Cloudflare R2 bucket (config only; attachments are not built yet)
```

| Resource | Render type | Plan | Source |
| --- | --- | --- | --- |
| `pm-demo-web` | web service (Docker) | `0.5c-512mb` | `apps/web/Dockerfile`, `infra/edge/Caddyfile` |
| `pm-demo-api` | private service (Docker) | `0.5c-512mb` | `apps/api/Dockerfile`, `infra/render/migrate.mjs` |
| `pm-demo-keycloak` | web service (Docker) | `1c-2g` | `infra/render/keycloak/Dockerfile`, `infra/docker/keycloak/demo/pm-demo-realm.json` |
| `pm-demo-valkey` | Key Value | `256mb` | `render.yaml` |
| Neon project | PostgreSQL | see [Cost](#monthly-cost) | `infra/neon/*.sql` |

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
unreachable from the internet, which is also what `TRUST_PROXY_HOPS=1` assumes.
Caddy forwards cookies and all other headers unchanged, strips the `/api` prefix
(the API has no prefix), and adds `X-Forwarded-For`. Keycloak is a separate public
host on purpose: the admin console and the realm never share an origin with the app.

## Prerequisites

These need a person, because they create accounts or spend money. Do not create
them from an automated session.

1. A **Render** workspace with the GitHub repository connected. The `Hobby`
   workspace plan is enough on paper (see [Cost](#monthly-cost)); the first deploy
   shows whether pre-deploy commands and private services need more.
2. A **Neon** account.
3. A **Cloudflare** account with R2 enabled (R2 must be purchased before API
   tokens can be created; the free tier applies).
4. A password generator on the machine that runs the commands, for example
   `openssl rand -hex 24` (hex avoids characters that need URL encoding).
5. `psql` 16 or newer on that machine.

### Pick names

The public addresses are `https://<service name>.onrender.com`, and a name that is
already taken gets a suffix. The Blueprint uses `pm-demo-web` and `pm-demo-keycloak`.
Before creating anything, check that both are free. If either is not, rename the
services consistently in `render.yaml` and use the same names below. After creating
the services, confirm the real addresses in the Dashboard: if one has a suffix,
correct the four values that contain it (`VITE_OIDC_AUTHORITY`, `KEYCLOAK_ORIGIN`,
`KC_HOSTNAME`, `DEMO_WEB_ORIGIN`) and redeploy the services that use them.

In the rest of this document:

- `WEB` is `https://pm-demo-web.onrender.com`
- `KC` is `https://pm-demo-keycloak.onrender.com`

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

| Used by | Host | Role | Database |
| --- | --- | --- | --- |
| Migrations (pre-deploy command) | direct | `pm_migrator` | `app` |
| API at runtime | **pooled** | `pm_app` | `app` |
| Keycloak | direct | `keycloak` | `keycloak` |
| Running the role scripts | direct | project owner | `app`, `keycloak` |

Keycloak uses the direct host because its JDBC pool keeps long-lived sessions, and
Neon documents session-level features as unsupported through the pooler. The
migrations use the direct host because Neon says to (schema migrations and
`pg_dump` are its listed direct-connection cases). `migrate.mjs` refuses a URL with
`-pooler` in the host name.

### Roles

The role names are `pm_migrator` and `pm_app`, not `app_migrator` and
`app_runtime`: migration 0000 already grants to `pm_app`, and the API's production
guard already refuses `pm_migrator` as a runtime role. Using the same names as local
development and the integration tests keeps one role model (ADR-0005).

Do **not** create these roles in the Neon Console or API. Roles made there are
members of `neon_superuser`, which carries `BYPASSRLS`, and row-level security
would silently stop applying to the API (<https://neon.com/docs/manage/roles>,
accessed 2026-12-07). The scripts use `CREATE ROLE`, which does not grant that
membership, and fail if the result is not what the application relies on.

Set the passwords once, in the shell that runs the scripts. Do not paste them into a
file in the repository or into a chat.

```bash
export PM_MIGRATOR_PASSWORD="$(openssl rand -hex 24)"
export PM_APP_PASSWORD="$(openssl rand -hex 24)"
export KEYCLOAK_DB_PASSWORD="$(openssl rand -hex 24)"
# Direct URLs of the PROJECT OWNER role, from the Neon Console "Connect" dialog:
export NEON_OWNER_DIRECT_URL_APP='postgresql://neondb_owner:<owner password>@ep-<name>-<id>.eu-central-1.aws.neon.tech/app?sslmode=require'
export NEON_OWNER_DIRECT_URL_KEYCLOAK='postgresql://neondb_owner:<owner password>@ep-<name>-<id>.eu-central-1.aws.neon.tech/keycloak?sslmode=require'

psql "$NEON_OWNER_DIRECT_URL_APP" -v ON_ERROR_STOP=1 \
  -v migrator_password="$PM_MIGRATOR_PASSWORD" \
  -v runtime_password="$PM_APP_PASSWORD" \
  -f infra/neon/01-app-roles.sql

psql "$NEON_OWNER_DIRECT_URL_KEYCLOAK" -v ON_ERROR_STOP=1 \
  -v keycloak_password="$KEYCLOAK_DB_PASSWORD" \
  -f infra/neon/02-keycloak-role.sql
```

Each script ends with an `OK:` line. Re-running a script rotates the password. What
`01-app-roles.sql` sets up:

- `pm_migrator` owns the `app` database and the `public` schema and runs migrations.
- `pm_app` can connect and use the schema and gets table privileges from the
  migrations. It is not an owner, has no DDL rights and no `BYPASSRLS`.
- `pm_app` has `statement_timeout = 10s` and `idle_in_transaction_session_timeout = 30s`
  set on the **role**. This is deliberate: PgBouncer in transaction mode does not apply a
  client's `statement_timeout` startup parameter (see [Pooled connections](#pooled-connections)),
  so the server-side bound lives on the role, which applies to new pooled server
  connections too.
- A closing check fails the script if either role is a superuser, has `BYPASSRLS`,
  `CREATEROLE` or `CREATEDB`, belongs to any other role, or if `pm_migrator` does not
  own the database.

Check it yourself from the pooled host as the runtime role:

```bash
psql "postgresql://pm_app:${PM_APP_PASSWORD}@ep-<name>-<id>-pooler.eu-central-1.aws.neon.tech/app?sslmode=require" \
  -c "select current_user, rolbypassrls, rolsuper from pg_roles where rolname = current_user"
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
- **Startup parameter risk.** `createPool` sends `statement_timeout` as a connection
  startup parameter. A default PgBouncer rejects it with `unsupported startup
  parameter: statement_timeout` (reproduced with PgBouncer 1.22), and Neon's
  documentation does not say how its pooler treats it. The first deploy settles this:
  if `/api/ready` returns `not_ready` and the API log shows that message, set
  `DATABASE_URL` to the **direct** host instead (the pool is capped at 5 connections,
  well below the Neon compute's limit) and open a follow-up so the pool settings stop
  sending the parameter. Row-level security is unaffected by that choice.

## Step 2: Cloudflare R2

The API reads generic S3 settings only; R2 is the demo choice. No upload code exists
yet (attachments are a separate phase), so this step can wait, but doing it now avoids
a second redeploy.

1. In R2, create a bucket named `pm-demo-attachments`. Leave public access off.
2. Create an **API token** with **Object Read & Write**, scoped to that bucket
   (<https://developers.cloudflare.com/r2/api/s3/tokens/>, accessed 2026-12-07). The
   dashboard shows the Access Key ID and the Secret Access Key **once**; copy both.
3. Values for the API service:

| Variable | Value |
| --- | --- |
| `S3_ENDPOINT` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` (the account id is on the R2 overview page; a bucket created in a jurisdiction needs that jurisdiction's endpoint instead) |
| `S3_REGION` | `auto` (the value R2 documents for S3 clients; confirm on first use) |
| `S3_BUCKET` | `pm-demo-attachments` |
| `S3_ACCESS_KEY_ID` | from the token |
| `S3_SECRET_ACCESS_KEY` | from the token |

Either set all five or leave all five blank. The API refuses a partial set at startup
and names the missing variables. Rotating the token later is a Render environment
change and a redeploy; no value is stored anywhere else.

## Step 3: Render

### Validate the Blueprint first

`render.yaml` is checked against Render's published JSON Schema (the same schema
editors use), plus two repository-specific rules: every `fromService` must point at a
service defined in the file, and no variable may hold a literal that looks like a
secret.

```bash
pip install pyyaml jsonschema
curl -sSfo /tmp/render.schema.json https://render.com/schema/render.yaml.json
python3 infra/render/validate-blueprint.py render.yaml /tmp/render.schema.json
```

Expected: `OK: render.yaml is valid (4 resources: ...)`.

### Create the Blueprint

In the Render Dashboard: **New** > **Blueprint**, pick the repository and branch
`main`, and keep the file path `render.yaml`. Render lists the four resources and
prompts for every `sync: false` value (they are asked only now, at creation).

Auto-deploys are **off** in the Blueprint (`autoDeployTrigger: "off"`). A push to
`main` never changes the demo. Deploy deliberately: Dashboard > service > **Manual
Deploy**, or the Render API or MCP `trigger_deploy`.

### Every value to set

Nothing below is stored in the repository.

| Service | Variable | Source |
| --- | --- | --- |
| `pm-demo-web` | `VITE_OIDC_AUTHORITY` | `KC/realms/pm-demo` |
| `pm-demo-web` | `KEYCLOAK_ORIGIN` | `KC` (no path, no trailing slash) |
| `pm-demo-api` | `DATABASE_URL` | Step 1, pooled, role `pm_app` |
| `pm-demo-api` | `DATABASE_MIGRATION_URL` | Step 1, direct, role `pm_migrator` |
| `pm-demo-api` | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Step 2, all or none |
| `pm-demo-keycloak` | `KC_HOSTNAME` | `KC` |
| `pm-demo-keycloak` | `KC_DB_URL` | Step 1, JDBC, direct |
| `pm-demo-keycloak` | `KC_DB_PASSWORD` | Step 1 |
| `pm-demo-keycloak` | `DEMO_WEB_ORIGIN` | `WEB` (no trailing slash) |

Created by Render (`generateValue: true`; read them in the Dashboard under the
service's **Environment** tab, never commit them): `KC_BOOTSTRAP_ADMIN_PASSWORD`,
`DEMO_PASSWORD_DEVELOPER`, `DEMO_PASSWORD_CONSULTANT`, `DEMO_PASSWORD_CONTRACTOR`,
`DEMO_PASSWORD_SUBCONTRACTOR`.

Wired by the Blueprint: `API_UPSTREAM` (private address of the API) and `VALKEY_URL`
(connection string of `pm-demo-valkey`).

Fixed in the Blueprint: `NODE_ENV=production`, `DEPLOYMENT_PROFILE=demo`,
`VITE_DEPLOYMENT_PROFILE=demo`, `TRUST_PROXY_HOPS=1`, `PORT`, `KC_HTTP_PORT`, pool and
log settings.

How the pieces use these values:

- The `VITE_*` variables are **build-time**: Render passes service environment
  variables to `docker build` as build arguments, and `apps/web/Dockerfile` bakes
  them into the bundle. They are public by nature. Changing one needs a redeploy
  with a fresh build.
- `DATABASE_MIGRATION_URL` exists for the pre-deploy command only. The API's start
  command (`sh -c 'unset DATABASE_MIGRATION_URL; exec node dist/main.js'`) removes it
  from the running process's environment. It is still visible in the Dashboard, so
  treat the Render workspace as holding schema-owner credentials.

### Deploy order and first deploy

Render builds the resources in parallel; what matters is what must be true when each
starts:

1. Neon roles exist (Step 1). Otherwise the API's pre-deploy command fails and the
   deploy is cancelled, leaving nothing running.
2. `pm-demo-api` builds, then Render runs the pre-deploy command `node migrate.mjs`
   in the new image. It logs `Applying migrations` and `Migrations are up to date`,
   and exits non-zero on any error, which aborts the deploy. Migrations are
   forward-only and idempotent.
3. `pm-demo-keycloak` starts, creates its schema in the `keycloak` database and
   imports the demo realm. This takes a few minutes the first time; its health check
   (`/realms/pm-demo`) passes only after the import.
4. `pm-demo-web` builds the SPA with the Keycloak address baked in, and starts Caddy.

## Step 4: Keycloak first start and realm import

- The image (`infra/render/keycloak/Dockerfile`) is the official Keycloak
  `26.8.2` image, pinned by digest, built with the PostgreSQL vendor and health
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

| Username | Party type | Password variable |
| --- | --- | --- |
| `demo.developer@example.com` | developer | `DEMO_PASSWORD_DEVELOPER` |
| `demo.consultant@example.com` | consultant | `DEMO_PASSWORD_CONSULTANT` |
| `demo.contractor@example.com` | contractor | `DEMO_PASSWORD_CONTRACTOR` |
| `demo.subcontractor@example.com` | subcontractor | `DEMO_PASSWORD_SUBCONTRACTOR` |

- Admin console: `KC/admin`, user `demo-admin`, password `KC_BOOTSTRAP_ADMIN_PASSWORD`.
  It is publicly reachable; the password is generated, but disable or restrict it
  before showing the demo to people outside the team if that matters.
- When the browser session model (ADR-0011) lands, the web app signs in through the
  API as a confidential client with the redirect URI `WEB/api/auth/callback`. The realm
  file will need a confidential client and, because import skips an existing realm, the
  demo's Keycloak database must be recreated or the client added in the console.

## Step 5: Smoke test

Replace `WEB` and `KC` with the real addresses.

```bash
# 1. Edge is up (served by Caddy, does not touch the API)
curl -fsS WEB/healthz                         # ok

# 2. API through the public origin: liveness, then readiness (database reachable)
curl -fsS WEB/api/health                      # {"status":"ok"}
curl -fsS WEB/api/ready                       # {"status":"ready","checks":{"database":"up"}}

# 3. The API is NOT public: this host does not exist
#    (private services have no onrender.com address)

# 4. Keycloak discovery document for the demo realm
curl -fsS KC/realms/pm-demo/.well-known/openid-configuration | head -c 200

# 5. Response headers on the app shell: CSP, no-cache, nosniff
curl -fsSI WEB/ | grep -iE 'content-security-policy|cache-control|x-content-type-options'
```

Then sign in with a browser:

1. Open `WEB`. You are redirected to Keycloak (`KC/realms/pm-demo/...`).
2. Sign in as `demo.developer@example.com` with the generated password.
3. You land on the dashboard. The amber banner "Demo: synthetic data only" is visible
   on every page and cannot be dismissed. Switch to Arabic: the banner and layout turn
   right-to-left.
4. Open **System status**: both liveness and readiness are green.

In the Render logs of `pm-demo-api`, find one line with `"context":"API started"` and
`"deploymentProfile":"demo"`. If it says anything else, stop: the demo is mis-configured.

### If something fails

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| API deploy fails in pre-deploy: `password authentication failed` | wrong `DATABASE_MIGRATION_URL` or role script not run | re-run `01-app-roles.sql`, correct the URL, redeploy |
| `permission denied for schema public` in pre-deploy | `pm_migrator` does not own the schema | re-run `01-app-roles.sql` |
| `points at a pooled (PgBouncer) endpoint` | `-pooler` in `DATABASE_MIGRATION_URL` | use the direct host |
| API exits at start with `Invalid configuration` | a variable is missing or malformed; the message lists every one | fix the named variables; a partial `S3_*` set is one cause |
| `/api/ready` is 503 `not_ready` | database unreachable, or `unsupported startup parameter: statement_timeout` | see [Pooled connections](#pooled-connections) |
| `/api/*` returns 502 from the edge | API not running or `API_UPSTREAM` wrong | check `pm-demo-api` logs and its private address |
| Keycloak health check never passes | database unreachable, wrong `KC_DB_URL`, or realm import error | read the Keycloak logs; Neon autosuspend can delay the first connection |
| Sign-in loops or "Invalid redirect URI" | `DEMO_WEB_ORIGIN` differs from the real web address | the realm is already imported: fix it in the Keycloak console, or recreate the `keycloak` database |
| Sign-in page cannot be reached from the app | `VITE_OIDC_AUTHORITY` wrong (baked at build time) | correct it and redeploy `pm-demo-web` |
| No demo banner | `VITE_DEPLOYMENT_PROFILE` is not `demo` at build time | set it and redeploy `pm-demo-web` with a fresh build |

## Rollback

- **Application (api, web, keycloak):** in the Dashboard, open the service's
  **Events** or **Deploys** list and **Rollback** to the previous successful deploy.
  Render keeps the old version running while a new one fails its health check or
  pre-deploy command, so a failed deploy needs no rollback.
- **Database schema:** migrations are forward-only. A rollback of the API image does
  not undo a migration that already ran, so a migration that old code cannot live with
  needs a corrective forward migration, or a restore. Every migration carries its own
  rollback or restore note (docs/development.md, "Migrations"). For a restore use
  Neon's restore and branching features within the plan's history window (check the
  window for your plan in the Neon documentation before relying on it). Demo data is
  synthetic and can also simply be recreated.
- **Keycloak realm:** see Step 4; recreate the `keycloak` database to start clean.
- **Secrets:** rotate a database password by re-running the role script and updating
  the matching Render variable, then redeploy. Rotate an R2 token in Cloudflare and
  update the five `S3_*` variables.
- **Switch the demo off:** suspend the three services and the Key Value instance in
  the Dashboard (or delete the Blueprint's resources). Suspending stops the Render
  charges; the Neon project can be deleted separately.

## Monthly cost

Prices as published on the vendors' pricing pages, in US dollars, accessed
**2026-12-07**. They change; check before committing budget. Sources: Render
<https://render.com/pricing>, Neon <https://neon.com/pricing>, Cloudflare R2
<https://developers.cloudflare.com/r2/pricing/>.

| Item | Plan | USD per month |
| --- | --- | --- |
| `pm-demo-web` | Render `0.5c-512mb` | 7 |
| `pm-demo-api` | Render `0.5c-512mb` (private services have no free plan) | 7 |
| `pm-demo-keycloak` | Render `1c-2g` (Keycloak needs about 1.25 GB) | 25 |
| `pm-demo-valkey` | Render Key Value `256mb` | 10 |
| Render workspace | Hobby (1 seat, 500 build minutes, 5 GB bandwidth included) | 0 |
| **Render total** | | **49** |
| Neon | Free: 100 CU-hours, 1 GB storage per project, autosuspend after 5 minutes (cannot be turned off) | 0 |
| Cloudflare R2 | free tier: 10 GB-month, 1 M Class A and 10 M Class B operations; egress free | 0 |
| **Total with Neon Free** | | **about 49** |

If Keycloak's database connections suffer from Neon Free's autosuspend, the paid
Neon Launch plan is usage-based (compute 0.106 per CU-hour, storage 0.35 per
GB-month). An estimate, not a quote: one always-on 0.25 CU compute is
0.25 x 730 h x 0.106, about **19** per month plus well under 1 for storage, so the
total becomes **about 69**. Render's Pro workspace plan (25 per month) would add to
this only if the first deploy shows that Hobby cannot run private services or
pre-deploy commands (not stated on the pricing page); that case totals about 94.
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

| Check | Result |
| --- | --- |
| `render.yaml` against Render's published JSON Schema, plus cross-reference checks (`infra/render/validate-blueprint.py`), and a negative control with a bad plan and service type | passed; control rejected |
| API production dependency tree (`pnpm deploy --prod`) built from the lockfile in a clean copy; no dev dependencies present; compiled app started against a Postgres with the Neon role model and answered `/health` and `/ready` | passed |
| `infra/render/migrate.mjs` against PostgreSQL 16: missing URL, pooled URL, wrong password and success are all handled; second run is a no-op; runtime role cannot create tables | passed |
| `infra/neon/*.sql` against PostgreSQL 16 simulating a non-superuser project owner with `BYPASSRLS`; re-run rotates; missing variables stop the script | passed |
| `apps/api/test/tenant-isolation-pooler.integration.test.ts` assertions against PostgreSQL 16 and PgBouncer 1.22 in transaction mode on the host | 8 of 8 passed |
| The same test as written (Testcontainers: PostgreSQL 18 plus the pinned PgBouncer 1.26 image) | typechecks and lints; **not run** here, there is no Docker daemon in the build session; CI runs integration tests |
| `docker build` of the three images | **not run** (no Docker daemon). The install, build, prune and start steps were executed on the host; image digests were verified against the registries; the Dockerfiles were reviewed by hand; `hadolint` is not installed here |
| `infra/edge/Caddyfile` | **not validated** with `caddy validate` (binary not available); reviewed by hand. Run `docker build` for `apps/web` and a smoke request before relying on it |
| Neon-specific behaviour (role attributes created by `CREATE ROLE`, startup parameters through its pooler) | from Neon's documentation only; confirm on the first deploy using the checks above |
