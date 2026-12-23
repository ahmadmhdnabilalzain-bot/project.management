# Demo host: what it costs per month

This page is what the owner decides on. Prices are from the vendors' own pages, read
on **2026-12-23**, without tax. They change; read them again before paying. The
server sizes were measured on a local copy of the set-up, not at a vendor (see
[What was measured](#what-was-measured)).

**Nothing has been created or changed at any vendor.**

## Short answer

- **A free hosted demo of the first story is not possible on Render.** The story needs a
  background worker and private services, and Render has no free plan for either
  ([free plans](https://render.com/docs/free)). The sign-in server does not fit a free
  instance (512 MB).
- **Cheapest on Render: about 80 USD a month.** Render bills by the second, so a demo
  that is switched on for three days costs about a tenth of that, **about 8 USD**.
- **Cheaper still: one rented server** running everything, about 17 EUR a month. It is
  not what L-031 chose (Render and Neon), and it needs a new account.
- **Recommendation for the first showing: set-up A**, created shortly before it and switched
  off after it. It is written and tried locally, and it follows L-031.

## Set-up A: cheapest on Render

| Part | Plan | USD per month |
| --- | --- | --- |
| Web edge | Render 0.5 CPU, 512 MB | 7 |
| Sign-in edge | Render 0.5 CPU, 512 MB | 7 |
| API | Render 0.5 CPU, 512 MB, private | 7 |
| Worker with the relay in it | Render 0.5 CPU, 512 MB, background worker | 7 |
| Sign-in server (Keycloak) | Render 1 CPU, 2 GB, private | 25 |
| Queue store | Render Key Value 256 MB | 10 |
| Session store | Render Key Value 256 MB | 10 |
| Database | Neon Free or Supabase Free (see below) | 0 |
| PDF renderer (review sheet and stamp) | Render 0.5 CPU, 512 MB, private | 7 |
| File storage | Cloudflare R2 free tier: 10 GB, no egress fee | 0 |
| Render workspace | Hobby | 0 |
| **Total** | | **80** |

The review sheet and the stamped file are not merged yet. Until they are, the renderer can
stay suspended: 73.

**The free database has a catch.** The relay asks the database for new events all the
time, so a free database never sleeps while the worker runs. Neon Free gives 100
compute hours per project; at its smallest size that is 400 hours, or about **16 days**
of running without a stop. Suspend the worker when nobody is showing the demo, or pay
about 20 USD a month.

## Set-up B: comfortable on Render

The blueprint is set-up A. For B, change the plans and give the relay a service of its own.

| Part | Plan | USD per month |
| --- | --- | --- |
| Web edge, sign-in edge, API, relay | four times 512 MB | 28 |
| Worker (room for large PDF files) | 2 GB | 25 |
| Sign-in server | 2 GB | 25 |
| PDF renderer | 2 GB, private | 25 |
| Queue store and session store | twice 256 MB | 20 |
| Database, always on | Neon Launch, 0.25 compute unit: 0.106 USD per compute hour, 0.35 per GB | about 20 |
| File storage | R2 free tier | 0 |
| **Total** | | **about 143** |
| Virus scanner (pull request 369) | 2 GB, private | plus 25 |

Without the scanner the demo uses the stand-in of today's blueprint. It recognises the
antivirus test file only and calls every other file clean. That is acceptable for
synthetic files that we make ourselves, and for nothing else.

## Set-up C: one rented server (not what L-031 chose)

All parts on one virtual server, as the story stack of pull request 397 runs them, with
PostgreSQL 18 and the same file store the tests use.

| Server ([Hetzner](https://www.hetzner.com/cloud/regular-performance), Germany) | EUR per month | Holds |
| --- | --- | --- |
| CPX22, 2 vCPU, 4 GB | 16.99 | The story, without the virus scanner |
| CPX32, 4 vCPU, 8 GB | 30.49 | The story with the renderer and the virus scanner |

It also needs a domain name for the certificate (price not read). For: a quarter of the
price, one place to switch off, the database version we test on, and close to how a
client's installation runs (L-059). Against: a new account and card, we patch the
server ourselves, and the set-up for it is not written yet.

## The database

Our tests run on PostgreSQL 18, and we use no extensions. The role script, all migrations and
the demo seed also pass on 17, and on both with an owner that is not a superuser.

| Host | PostgreSQL 18 | Free | Notes |
| --- | --- | --- | --- |
| Neon | Yes, the default ([version support](https://neon.com/docs/postgresql/postgres-version-policy)) | 100 compute hours, 1 GB | No Middle East region; Frankfurt is next to Render's |
| Supabase | Not found. New projects get 17 (secondary sources) | 500 MB, paused after a week idle, two active projects | Our migrations pass on 17 (tried locally, not on Supabase) |
| Render Postgres | Yes, the default ([versions](https://render.com/docs/postgresql-upgrading)) | Expires after 30 days; paid from 6 USD | Not confirmed that its user may create our roles |

**Recommendation: Neon.** It has the version we test on, it is what L-031 chose, and the
role scripts are written for it.

## What was measured

The first demo story passed with the API, the worker (relay inside) and the web edge each held
to 512 MB and half a CPU.

| Part | Most memory used | Plan it gets |
| --- | --- | --- |
| API | 129 MB | 512 MB |
| Worker with the relay | 125 MB | 512 MB |
| Web edge | 24 MB | 512 MB |
| PDF renderer, a 600-row document | 234 MB | 512 MB |
| Sign-in server (development mode here) | 1.0 GB | 2 GB |

The story uses small PDF files. The blueprint limits an upload to 25 MB, because the worker
holds a whole file in memory; a large drawing may still need the 2 GB worker of set-up B.

## What is not confirmed

- Anything at Render, Neon, Supabase or Cloudflare themselves: nothing was created.
- How Render bills a suspended Key Value store.
- Whether the database sleeps while the API and the sign-in server stay on. If it does not,
  suspend them too between showings.
- That one of the two stores can use Render's free plan (25 MB, not persistent, one per
  workspace). It would save 10 USD.
- Whether the owner's Render workspace already uses its free allowances for other apps.
- Whether Render can reach Supabase's direct address (it is IPv6 only unless paid), and
  whether the sign-in server can have a second database there.
- Domain price, taxes and card fees.
