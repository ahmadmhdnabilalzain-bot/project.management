# Demo host: what it costs

**For the owner, keeping the demo for client meetings:**

| The demo is | USD | |
| --- | --- | --- |
| Paused, a whole month | **under 1** | what it costs between meetings |
| Switched on, each day (24 hours) | **about 5** | the evening before and the meeting, a few hours, about 1 |
| Left on, a whole month | about 156 | if somebody forgets `demo.py off` |

Without tax, with a database that is billed as it is used (on Neon's free plan: 0, about 4 and
117). The database can add at most twice its part if it runs at its ceiling.

Prices are from the vendors' own pages, read on **2026-12-23**. They change; read them again
before paying. **Nothing has been created or changed at any vendor.**

## The set-up

Everything runs on Render except the database, which is on Neon, in accounts that are already
connected. No new account is needed.

| Part | Render plan | USD a month, always on | One day on | Paused, a month |
| --- | --- | --- | --- | --- |
| Web edge | 0.5 CPU, 512 MB | 7.00 | 0.23 | 0 |
| Sign-in edge | 0.5 CPU, 512 MB | 7.00 | 0.23 | 0 |
| API | 0.5 CPU, 512 MB | 7.00 | 0.23 | 0 |
| Worker with the event relay | 1 CPU, 2 GB | 25.00 | 0.82 | 0 |
| Sign-in server (Keycloak) | 1 CPU, 2 GB | 25.00 | 0.82 | 0 |
| PDF renderer | 1 CPU, 2 GB | 25.00 | 0.82 | 0 |
| File store (MinIO) | 0.5 CPU, 512 MB | 7.00 | 0.23 | 0 |
| File store's disk, 1 GB | 0.25 USD per GB | 0.25 | 0.01 | 0.25 |
| Queue store and session store (Valkey) | twice 0.5 CPU, 512 MB | 14.00 | 0.46 | 0 |
| Render workspace | Hobby | 0 | 0 | 0 |
| **Render total** | | **117.25** | **about 3.85** | **0.25** |
| Database, two computes at 0.25 CU, and storage | 0.106 USD per CU-hour, 0.35 per GB-month | about 39 | about 1.30 | under 0.40 |
| **Total** | | **about 156** | **about 5** | **under 1** |

**Paused** means `demo.py off`: every service suspended and both database computes asleep.
Render bills compute by the second ([billing](https://render.com/docs/faq)); that a suspended
service costs nothing follows from that, and we have not seen it on a bill: look at the first
one. A disk is billed for as long as it exists.

**Why the two stores are not Render Key Value.** That cost 20 USD a month, and whether a
suspended one is still billed is not stated. As two private services of the image our tests use
they are paused with everything else, and cost less while on. They keep nothing on disk: after a
pause people sign in again, and nothing else is lost, because events wait in the database. Render
allows one free Key Value store per workspace; we need two, and the workspace may hold other
apps.

**Included and not billed here:** 500 build minutes and 5 GB of traffic a month. A first deploy
and each new release build five images; many releases in a month can use up the minutes (then
5 USD per 1,000).

## Why these choices

**Database: Neon.** PostgreSQL 18, the version our tests run on. A new project gets the plan
of its organisation ([plans](https://neon.com/docs/introduction/plans.md), read 2026-12-23):

| | Pay-as-you-go (Launch) | Free |
| --- | --- | --- |
| Compute | 0.106 USD per CU-hour, no monthly minimum | 100 CU-hours a month per project |
| Storage | 0.35 USD per GB-month | 1 GB per project |
| Two computes at 0.25 CU, 72 hours (36 CU-hours) | about 4 USD | inside the allowance |
| The same, a whole month (365 CU-hours) | about 39 USD | not possible: the allowance ends after about 8 days |

There are two computes because the [reset](demo-render-neon.md#step-6-keep-the-prepared-state)
needs one for the sign-in server and one for the product. Both are limited to 0.5 CU, so the
most the database can cost is twice the figures above. The worker asks for new events all the
time, so a compute does not sleep while the worker runs: `demo.py off` suspends the services,
puts both computes to sleep and checks that they sleep. Render's own PostgreSQL has a free plan
that ends after 30 days and paid plans from 6 USD; we have not confirmed that its user may
create our roles.

**Files: MinIO on Render, the file store our tests use.** Render has no object storage.

| | MinIO on a Render disk | Neon object storage | Cloudflare R2 |
| --- | --- | --- | --- |
| New account | no | no | yes |
| Cost | 7.25 USD a month on, 0.25 paused | free up to 5 GB | free up to 10 GB |
| Tried with our product | yes, the story runs on it | no, it can only be tried on Neon | no |
| Our separate storage identities with limited rights | yes, the policies in `infra/storage` | not confirmed: it has no bucket policies over S3 | two identities, not limited |
| Signed links, ranges, CORS | yes | yes, by its [documentation](https://neon.com/docs/storage/s3-compatibility) | yes |

Neon object storage is worth trying later, on Neon itself. It offers Frankfurt, signed links,
range requests and CORS. MinIO is what we can prove before the showing.

The file store is a public Render web service, because a browser must reach the signed links
over HTTPS; Render provides the certificate. Only its file interface is reachable, not its
console, and every request needs a key or a signed link.

## Sizes

The worker and the renderer get 2 GB each: example drawings can be detailed A1 sheets, and a
crash in front of a client costs more than a few dollars. Measured on a local copy under the
story, with small files: API 129 MB, worker with relay 125 MB, web 24 MB, renderer 234 MB,
sign-in server 1.0 GB (in development mode).

## Without a virus scanner

The demo recognises the antivirus test file only and calls every other file clean. Upload only
files we made ourselves. Uploading needs one of the demo logins.

## If the connection fails on the day

The same product starts on a laptop with Docker: `scripts/story/run.py up`, which comes with
pull request 397. It costs nothing.

## Not confirmed

- Anything at Render or Neon themselves: nothing was created.
- That a suspended service is billed nothing: check the first bill.
- Which Neon plan the demo project will have, and whether the accounts already use their free
  allowances for other apps.
