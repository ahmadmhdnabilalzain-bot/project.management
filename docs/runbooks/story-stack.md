# The story stack

The product as it ships, on one machine, with synthetic data, and a browser test that walks the
first demo story against it: a contractor sends a drawing, a consultant reviews, signs and returns
it, and the contractor revises it.

## Run it

Needs Docker with compose, Python 3, openssl, and the installed workspace (`pnpm install`).

```bash
python3 scripts/story/run.py up      # build, start and seed; then use it in a browser
python3 scripts/story/run.py test    # start afresh and walk the story (also `make story`)
python3 scripts/story/run.py down    # stop it and delete its data
```

The product is at `https://127.0.0.1:10443`. The users are `story.controller` (contractor's
document controller), `story.manager` (contractor's project manager) and `story.engineer`
(consultant's resident engineer). The password is `STORY_USER_PASSWORD` in `.story/env`. The
certificate is from an authority made for the run, so a browser warns once.

A second story walks the contract register in a second project (`infra/story/contracts-seed.sql`):
`contracts.client`, `contracts.consultant`, `contracts.main` and `contracts.second`, with the same
password. It writes five contracts through the screens, then proves that no party's browser is sent
an amount that is not its own to read (`apps/web/story/contract-parties.spec.ts`).

Each `up` starts from an empty database and makes every password and key afresh. `.story/` is
ignored by git.

The story takes about ten minutes, five of which are a deliberate wait: a signature asks for a
sign-in less than five minutes old, and the story lets the consultant's grow old to walk the
"Confirm it's you" step.

`python3 scripts/story/run.py set-up-test` starts the stack with the migrations only, makes the first
administrator with the operator's command, and walks the set-up of an installation on the screens
(`apps/web/story/set-up-story.spec.ts`): companies, a project, appointments, invitations and seats,
as the host, the consultant, the main contractor and an ordinary person who is refused. Nothing is
seeded.

## The acceptance walk

`python3 scripts/story/run.py acceptance-test` first runs the register, search and request for
information walks, which write records through the product, then has each person of the second project sign in, open every page of their navigation, and ask every
`GET` route that `/api/openapi.json` publishes. It fails on a page that shows an error, on an answer
of `500` or above, and on an answer that holds an amount its reader may not see. `contracts.pmc` and
`contracts.cost` take part only here and in the register's data: each holds a role that reads
contract values and is a party to no contract.

A new `GET` route is walked without being listed anywhere. The run ends with the routes it could not
reach because no list answered a record to name: they are not proven by it.

## What runs

| Service | What it is |
| --- | --- |
| `postgres`, `valkey`, `session-valkey`, `minio`, `keycloak` | The development stack's services, from `infra/docker` |
| `renderer` | The render instance of `infra/renderer`: review sheets and stamped files |
| `api`, `relay`, `worker`, `migrate` | The API image |
| `web` | The web image |
| `tls` | Caddy, giving https to the web, the identity provider and the object store |

The services share the host network, so the ports 10000, 10443, 3000 to 3002, 3100, 5432, 6379, 6380,
8080, 8443, 9000 and 9443 must be free. Linux only: Docker Desktop needs host networking
switched on.

## As the hosted demo is set up

`python3 scripts/story/run.py demo-test` lays `infra/story/demo/compose.yaml` over the stack and
walks the demo's one-click entry (`apps/web/story/demo-entry.spec.ts`): the private link, the
cards of the demo realm, changing sides, and confirming before a signature, with no user name or
password typed. `demo-up` leaves it running. Port 8090 must be free as well.

## When it fails

| Sign | Where to look |
| --- | --- |
| `Not ready after 180 s` | The log tail printed above it |
| The story fails | `.story/results/` (screenshot and page text) and `.story/services.log` |
| A file stays "being prepared" | The `worker` and `relay` logs |

A request's `requestId`, shown with the error on screen, is on every log line of that request.

## A machine behind its own proxy

Name a compose override in `STORY_COMPOSE_EXTRA` that adds what the image builds need (a
certificate authority, a registry mirror). Keep it outside the repository.
