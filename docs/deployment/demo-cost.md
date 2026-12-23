# Demo host: what it costs per month

This page is what the owner decides on. Prices are from the vendors' own pages, read
on **2026-12-23**, without tax. They change; read them again before paying. The
memory figures that pick the server sizes are still being measured (see
[What is not confirmed](#what-is-not-confirmed)).

**Nothing has been created or changed at any vendor.**

## Short answer

- **A free hosted demo of the first story is not possible on Render.** The story needs a
  background worker and private services, and Render has no free plan for either
  ([free plans](https://render.com/docs/free)). The sign-in server does not fit a free
  instance (512 MB).
- **Cheapest on Render: about 73 USD a month.** Render bills by the second, so a demo
  that is switched on for three days costs about a tenth of that.
- **Cheaper still: one rented server** running everything, about 17 EUR a month. It is
  not what L-031 chose (Render and Neon), and it needs a new account.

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
| File storage | Cloudflare R2 free tier: 10 GB, no egress fee | 0 |
| Render workspace | Hobby | 0 |
| **Total** | | **73** |
| PDF renderer, when the review sheet and the stamp are merged | 512 MB, or 2 GB | plus 7 or 25 |

**The free database has a catch.** The relay asks the database for new events all the
time, so a free database never sleeps while the worker runs. Neon Free gives 100
compute hours per project; at its smallest size that is 400 hours, or about **16 days**
of running without a stop. Suspend the worker when nobody is showing the demo, or pay
about 20 USD a month.

## Set-up B: comfortable on Render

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

Our migrations have only run on PostgreSQL 18. We use no extensions.

| Host | PostgreSQL 18 | Free | Notes |
| --- | --- | --- | --- |
| Neon | Yes, the default ([version support](https://neon.com/docs/postgresql/postgres-version-policy)) | 100 compute hours, 1 GB | No Middle East region; Frankfurt is next to Render's |
| Supabase | Not found. New projects get 17 (secondary sources) | 500 MB, paused after a week idle, two active projects | Would need our migrations checked on 17 |
| Render Postgres | Yes, the default ([versions](https://render.com/docs/postgresql-upgrading)) | Expires after 30 days; paid from 6 USD | Not confirmed that its user may create our roles |

**Recommendation: Neon.** It has the version we test on, it is what L-031 chose, and the
role scripts are written for it.

## What is not confirmed

- That the 512 MB plans hold the API, the relay and the worker under the story (being
  measured), and the size the PDF renderer needs.
- How Render bills a suspended Key Value store.
- That one of the two stores can use Render's free plan (25 MB, not persistent, one per
  workspace). It would save 10 USD.
- Whether the owner's Render workspace already uses its free allowances for other apps.
- Domain price, taxes and card fees.
