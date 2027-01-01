# Demo deployment: Render

The runbook for the **demo**: the product on Render with one Render PostgreSQL instance, for
showing it to prospective clients (ledger L-031, L-079, L-080). It is the `demo` profile of the
deployment targets, not a client production design.

**Synthetic data only.** No real people, projects, contracts, wages, identity documents or prices.
The data leaves the UAE (the region is Frankfurt), which is acceptable only because it is
invented. The web app shows a permanent "Demo: synthetic data only" banner.

What it costs is in [demo-cost.md](demo-cost.md). The presenter's page is
[demo-showing.md](demo-showing.md).

## What runs

```text
browser -https-> pm-demo-web   (Caddy: the app, /api/* proxied) -> pm-demo-api -> pm-demo-db (app)
browser -https-> pm-demo-auth  (Caddy: sign-in paths only)      -> pm-demo-keycloak -> pm-demo-db (keycloak)
browser -https-> pm-demo-files (MinIO on a disk: signed links)
pm-demo-worker (event relay and worker) -> pm-demo-db, pm-demo-valkey, pm-demo-files, pm-demo-renderer
pm-demo-admin  (sleeps; database work runs on it as one-off jobs)
```

Only `pm-demo-web`, `pm-demo-auth` and `pm-demo-files` have a public address. The database takes
no connection from outside Render (`ipAllowList: []`). The sizes are in `render.yaml`.

Everything is inside the Render project `mubinflow-project-management`. **The same account may hold other
apps: do nothing outside that project.** The commands refuse anything outside it.

## Make the demo

Needs, where the commands run: Python 3 with PyYAML, `openssl`, Docker (for the file store's
identities only; behind a proxy it uses the host's network and the proxy's certificate), and the Render API key (`RENDER_API_KEY`; leave it out where a proxy adds it).
Render builds the branch `claude/p4-demo-host-final` (`DEMO_BRANCH` names another) from the
public repository. A payment method is on the Render workspace.

```bash
python3 scripts/demo/render_up.py --plan   # every request, without values; calls nothing
python3 scripts/demo/render_up.py --yes    # makes and deploys; safe to run again
python3 scripts/demo/demo.py check         # web, API, sign-in and file store answer
python3 scripts/demo/demo.py data          # drawings, submittals and meetings, through the product
python3 scripts/demo/demo.py age           # some waiting submittals were sent weeks ago
python3 scripts/demo/demo.py save          # this is the prepared state
```

The order matters: deploy, seed (part of `render_up.py`), `data`, `age`, then `save`. Without `--yes`
the script shows what each part costs, with the totals, and calls nothing. The first thing it
makes is the cheapest part, so that a request Render refuses costs as little as it can. It stops
if Render says it made something outside our environment.

`render_up.py` does this, and stops at the first failure:

1. Makes the database, then each service of `render.yaml`, then fills their variables.
2. Deploys the queue stores and `pm-demo-admin`.
3. Jobs on `pm-demo-admin`: the databases `app` and `keycloak`, then the role scripts
   (`infra/neon/*.sql`; the folder keeps its old name, tests and migrations refer to it).
4. Deploys the API, whose pre-deploy command migrates.
5. Jobs: `seed.sql` (project, companies, people), then `node dist/demo-host/seed-records.js` on
   the API (calendar, contracts, responsibility matrix).
6. Deploys sign-in and the file store, makes the store's identities, then renderer, worker, web.

Each public address is asked until it answers 200 three times in a row, at most ten minutes,
before it is used: Render's edge may answer 502 for a while after a part is live. A run that
stopped goes on with `--yes --from <step>`, one of `stores`, `database`, `api`, `seed`, `signin`,
`storage`, `apps`: the jobs and deploys before that step are not run again.

**An update** that touches only some parts is pushed to the branch and deployed with
`render_up.py --only pm-demo-keycloak,pm-demo-web`: no job, no variable and no password is
touched. Web and sign-in have no disk, so Render keeps the old instance until the new one is
ready. Reload browsers that were open. A changed file of the sign-in theme needs a new name.

**Keep a copy of the state file.** `python3 scripts/demo/demo.py where` says where it is. When
parts of the demo exist and the file holds no passwords, `render_up.py` stops rather than make
new ones over a living demo.

**Passwords and keys** are made by the script and kept in `~/.config/mubinflow-demo/state.json`
(`DEMO_STATE_FILE`), mode 600, never printed, never in the repository. Keep a copy of it in a
password manager: without it a later run makes new ones, which no longer fit the data.

**How the owner's database address stays private.** A one-off job gets the variables its service
has at the moment it is made
([Render](https://render.com/docs/one-off-jobs), read 2026-12-23). The address and the role
passwords are set on the service, the job is made, and they are removed. No running process ever
has them.

### What the demo holds

Larkspur Heights Tower, invented companies, the drawings and submittals of
`docs/design/demo-seed/03-documents-submittals-rfis.yaml` (`python3 scripts/demo/data.py --plan`
lists them and names what the product cannot take), contracts and meetings. `data` shows each
record with the time spent and left, and can be stopped and run again. On a laptop it took about
five minutes; over the internet allow 10 to 15 (an estimate).

**Dates.** A record dates itself when it is made, and a signature covers that date. So the
answered submittals (twenty are kept) are all dated the day of `data`. `age` then moves the
dates of waiting, unsigned, first-round submittals back by 1 to 23 days, four of them past the
14 days of a review. It is demo only: it refuses a database without the demo's mark,
and switches off, for one transaction, the three guards that keep a sent revision, its files and the checker's unsigned decision as they
are. Signed
records and the audit log are untouched; the log still says the day each was typed in.

**Missing:** progress and money figures, site records, and a virus scanner: the demo recognises the antivirus
test file only. Upload only files made for the demo.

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
  balancer's address as the client. The check in [Smoke test](#smoke-test)
  settles it on the first deploy; if the logs show Render's edge address,
  set `TRUST_PROXY_HOPS=2` in `render.yaml` and redeploy `pm-demo-api`.

### Logs and personal data

The `clientIp` field in request logs is allowed: an IP address is personal data, and we
keep it for security and abuse handling. Demo log retention must be 30 days or less.
Production retention follows the client deployment profile. The IP address is never
written to the audit log.

## The people

| Card | Person | Company |
| --- | --- | --- |
| Sends the drawing | Dina Karlsson, document controller | Ironbark Contracting LLC |
| Checks it before it leaves | Faris Delacroix, project manager | Ironbark Contracting LLC |
| Reviews and signs it | Anouk Farouk, resident engineer | Alder and Finch Architects |
| Follows the project | Nadia Voss, developer representative | Cedar Plateau Developments LLC |

## The private link

Nobody types a user name or a password in the demo: its sign-in page shows one card per person
(ledger L-080). That page therefore holds the demo's passwords, so **the whole demo is behind a
private link**. Without the key in it, the web app, the API and the sign-in page answer `404`.

- The link is `WEB/?key=<DEMO_ACCESS_KEY>`. Opening it once remembers the key on both hosts for
  seven days and takes it out of the address bar.
- **To change the key** (it leaked, or a showing is over): `python3 scripts/demo/demo.py key`.
  It sets a new one on both edges, deploys them and prints the new link. The old link and every
  remembered key stop working once both are live.
- Whoever holds the link can be any of the demo's people. Send it to nobody you would not let
  click through the demo, and keep it out of chat histories that others read.
- Only the API's own calls to the sign-in server pass without the key (token, logout, signing
  keys, discovery). None of them gives out a password.
- The demo's passwords are generated per deployment, exist only in the demo realm and belong to
  invented people, none of them an administrator. Checks keep the theme and the passwords out of
  every production image, chart and realm (`scripts/tests/test_demo_entry_guards.py`).

## Before and after a meeting

```bash
python3 scripts/demo/demo.py on       # resumes every part, checks, says how long it took
python3 scripts/demo/demo.py reset    # the prepared state again
python3 scripts/demo/demo.py off      # pauses every part, the database included
python3 scripts/demo/demo.py status
```

`off` needs only the account's key, not the state file, so it works from any session that reaches
Render. It goes on past a part that is missing or refuses, names what is still running, and then
exits with 1: run it again.

**Schedule `demo.py off` for every evening the demo is on.** Nothing inside Render switches it
off: that would need the account's key in there.

| When | Do | See |
| --- | --- | --- |
| The evening before | `on`, `reset`, walk the story once, `reset`, `off` | the ten steps of [demo-showing.md](demo-showing.md) pass |
| 30 minutes before | `on` | three `ok` lines |
| Between two showings | `reset`, then sign in again | the lists as before |
| After | `off` | `The demo is paused.` |

`save` and `reset` suspend what uses the database, run one job, and resume, also when the job
fails. The job waits up to three minutes for every session to end. `save` copies both databases
before it replaces the old prepared state; `reset` refuses a database that does not hold the
demo's own tenant. A copy takes under a second; most of the time is the services starting.
Files uploaded during a showing stay in the store and are no longer listed.

## A new release

1. `python3 scripts/demo/demo.py on`
2. `python3 scripts/demo/render_up.py --yes`: redeploys everything; the API first migrates.
3. `python3 scripts/demo/demo.py save` once the data is as wanted: the old prepared state has
   the old schema.

**When a release cannot migrate what is there** (for example a migration that was a draft when
the demo was filled and got its number later, or a changed seed):

```bash
python3 scripts/demo/render_up.py --rebuild-data --yes   # drops app and the prepared state
python3 scripts/demo/demo.py data
python3 scripts/demo/demo.py age
python3 scripts/demo/demo.py save
```

A demo seeded before the progress figures existed has no planned progress: seeding it again only
says that the project is there, and the claims of `data` then fail. It needs the same
`--rebuild-data`, so that the new `seed.sql` runs.

The sign-ins stay. A changed realm file needs the `keycloak` database recreated; an existing
realm is never overwritten.

One account serves every visitor, so the realm file switches off every change a person could make
to their own account. A realm imported without that keeps the old setting: recreate its
`keycloak` database.

## If the connection is bad

The same product on a laptop with Docker: `python3 scripts/story/run.py demo-up`, then
`python3 scripts/demo/data.py`. The link's key and the passwords are in `.story/env`.

## Smoke test

Replace `WEB` and `AUTH` with the real addresses. Without the key of the
[private link](#the-private-link) every address but the health check and the API's own calls
answers `404`: add `-b "pm_demo_key=$DEMO_ACCESS_KEY"` to each call to `WEB`.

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
and no line with `"level":"error"`. The real check is the story: choose the
contractor's card, make a submittal with a small PDF and wait until the file leaves
"being prepared" (under a minute). If it stays, the relay or the worker is not working.

Then sign in with a browser:

1. Open `WEB`. You are redirected to Keycloak (`AUTH/realms/pm-demo/...`).
2. Choose a person's card.
3. You land in the app. The amber banner "Demo: synthetic data only" is visible
   on every page and cannot be dismissed. Switch to Arabic: the banner and layout turn
   right-to-left.
4. Open **System status**: both liveness and readiness are green.

In the Render logs of `pm-demo-api`, find one line with `"message":"API started"` and
`"deploymentProfile":"demo"`. If it says anything else, stop: the demo is mis-configured.

## If something fails

`render_up.py` and `demo.py` name the service and what failed; its log is in the Render
Dashboard. A job's log is under the service's **One-Off Jobs**. Run the command again after the
cause is fixed: it repeats nothing that is there.

| Symptom | Look at |
| --- | --- |
| A deploy ends `build_failed` | the build log; the month's build minutes may be used up |
| `pre_deploy_failed` on `pm-demo-api` | the migration's log: the roles job, or `DATABASE_MIGRATION_URL` |
| The job `save` or `reset` reports open sessions | a service that uses the database is still running |
| `/api/ready` is 503 | the API log, `DATABASE_URL` |
| Sign-in does not load | `pm-demo-keycloak` takes some minutes to start |
| Sign-in says "Invalid redirect URI" | the realm was imported with another web address: recreate the `keycloak` database |

## Switch everything off

`demo.py off` stops the compute charges. The disks of the database and the file store are billed
for as long as they exist. To leave **no cost at all**, delete, in `mubinflow-project-management` only:
`pm-demo-web`, `pm-demo-auth`, `pm-demo-api`, `pm-demo-worker`, `pm-demo-renderer`,
`pm-demo-keycloak`, `pm-demo-files`, `pm-demo-admin`, `pm-demo-valkey`,
`pm-demo-session-valkey` and the database `pm-demo-db`. Keep the project.

## When a run stops half way

- `render_up.py` names what is there, on and billed, with its price a day. Switch it off with
  `python3 scripts/demo/demo.py off`, or put the fault right and run it again: what is there is
  used, not made twice.
- `off` tries every part whatever one of them does, and names what still runs. Run it again.
- One person, on one machine: `render_up.py --yes`, `save`, `reset`, `age` and `key` refuse to run
  while another of them runs there. Nothing guards two machines.
- Two parts of one name in the project stop a run. Delete the one that is not the demo's.
- A message that variables are still on a service names them: delete them there, in the Dashboard.
- The passwords are in the state file alone (`demo.py where`). Copy it into a password manager
  after the first run.

## Verification status

Run on 2026-12-23, with nothing created at any vendor:

| Check | Result |
| --- | --- |
| Databases, role scripts, every migration and `seed.sql` on PostgreSQL 18, with an owner that may only log in and create databases and roles | passed |
| `admin.sh` save, spoil, reset on that server; a save with a session open | restored; refused with a message |
| API and worker with the variables of `render.yaml` on the reset database | ready |
| `data.py` on the laptop stack, three times | everything loaded, the later runs add nothing |
| `render_up.py` and `demo.py` against a stand-in for Render | tests pass |
| The file store started as in the Blueprint, then `storage-setup.sh` | identities made; an anonymous request refused |

**Not checked:** anything at Render itself. The requests are written from its published API
schema. Most likely to need a correction on the first run: field names, the private host names of
services, and whether a job sees a variable removed right after the job was made.
