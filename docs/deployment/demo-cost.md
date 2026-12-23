# Demo host: what it costs

**For the owner, keeping the demo for client meetings** (approved: up to 50 USD a month):

| The demo is | USD | |
| --- | --- | --- |
| Paused, a whole month | **about 1.75** | what it costs between meetings |
| Switched on, each day (24 hours) | **about 4.20** | a few hours cost under 1 |
| Left on, a whole month | about 127 | if somebody forgets `demo.py off` |

So a month with up to about eleven whole days switched on stays within 50 USD. Without tax.
Prices from Render's pages, read on **2026-12-23**; read them again before paying.
**Nothing has been created or changed at any vendor.**

## The parts

Everything is on Render. No other vendor and no new account.

| Part | Render plan | USD a month, always on | Paused, a month |
| --- | --- | --- | --- |
| Web edge, sign-in edge, API | three of 0.5 CPU, 512 MB | 21 | 0 |
| Worker with the event relay | 1 CPU, 2 GB | 25 | 0 |
| Sign-in server (Keycloak) | 1 CPU, 2 GB | 25 | 0 |
| PDF renderer | 0.5 CPU, 512 MB | 7 | 0 |
| File store (MinIO) | 0.5 CPU, 512 MB | 7 | 0 |
| File store's disk, 1 GB | 0.25 USD per GB | 0.25 | 0.25 |
| Queue store and session store (Valkey) | two of 0.5 CPU, 512 MB | 14 | 0 |
| Database admin, for the one-off jobs | 0.5 CPU, 512 MB | 7 | 0 |
| Database | 0.5 CPU, 1 GB | 19 | 0 (assumed) |
| Database disk, 5 GB | 0.30 USD per GB | 1.50 | 1.50 |
| **Total** | | **about 127** | **about 1.75** |

One-off jobs are billed by the second they run: cents.

**Assumed, not seen on a bill:** that a suspended service and a suspended database cost nothing
but their disks. Render bills compute by the second
([billing](https://render.com/docs/faq)); it does not say this of a suspended database. Look at
the first bill.

**The renderer's size** follows a measurement on a local copy: 234 MB at its peak, on a page of
600 rows. If a very large sheet makes it restart, set it to 1 CPU, 2 GB (18 USD a month more).

**Why the two stores are not Render Key Value.** As private services of the image our tests use
they are paused with everything else. They keep nothing on disk: after a pause people sign in
again.

**Included and not billed:** 500 build minutes and 5 GB of traffic a month. One deploy builds
five images; many releases in a month can use up the minutes (then 5 USD per 1,000).
