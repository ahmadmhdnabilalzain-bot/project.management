# Demo host: what it costs

**For the owner: about 13 USD for three days switched on. About 124 USD if somebody
forgets and it runs a whole month.** Without tax. After the showing, delete it
([switch everything off](demo-render-neon.md#switch-everything-off)) and nothing more is billed.

Prices are from the vendors' own pages, read on **2026-12-23**. They change; read them again
before paying. **Nothing has been created or changed at any vendor.**

## The set-up

Everything runs on Render except the database, which is on Neon's free plan, in accounts that
are already connected. No new account is needed.

| Part | Render plan | USD a month, always on | Three days | Suspended, a month |
| --- | --- | --- | --- | --- |
| Web edge | 0.5 CPU, 512 MB | 7.00 | 0.70 | 0 |
| Sign-in edge | 0.5 CPU, 512 MB | 7.00 | 0.70 | 0 |
| API | 0.5 CPU, 512 MB | 7.00 | 0.70 | 0 |
| Worker with the event relay | 1 CPU, 2 GB | 25.00 | 2.50 | 0 |
| Sign-in server (Keycloak) | 1 CPU, 2 GB | 25.00 | 2.50 | 0 |
| PDF renderer | 1 CPU, 2 GB | 25.00 | 2.50 | 0 |
| File store (MinIO) | 0.5 CPU, 512 MB | 7.00 | 0.70 | 0 |
| File store's disk, 5 GB | 0.25 USD per GB | 1.25 | 0.13 | 1.25 |
| Queue store and session store | Key Value, twice 256 MB | 20.00 | 2.00 | 20.00 (assumed) |
| Database | Neon Free | 0 | 0 | 0 |
| Render workspace | Hobby | 0 | 0 | 0 |
| **Total** | | **124.25** | **about 12.40** | **about 21** |

**What is billed while suspended.** Render bills services and datastores by the second
([billing](https://render.com/docs/faq)), so a suspended service costs nothing for that
time. A disk is billed for as long as it exists. Whether a suspended Key Value store is still
billed is not confirmed, so it is counted. Deleting both removes the cost.

**Included and not billed here:** 500 build minutes and 5 GB of traffic a month. A first
deploy builds five images; repeated deploys can use up the minutes (then 5 USD per 1,000).

## Why these choices

**Database: Neon Free.** PostgreSQL 18, the version our tests run on. It has 100 compute hours
a month and 1 GB. The worker asks for new events all the time, so the database does not sleep
while the worker runs. The [reset](demo-render-neon.md#step-6-keep-the-prepared-state) needs two
computes, one for the sign-in server and one for the product, so at the smallest size the free
hours last about **8 days** of running a month. A three-day showing is well inside that. Run
`demo.py off` when nobody is showing the demo. Render's own PostgreSQL has a free plan that ends after 30 days
and paid plans from 6 USD; we have not confirmed that its user may create our roles.

**Files: MinIO on Render, the file store our tests use.** Render has no object storage.

| | MinIO on a Render disk | Neon object storage | Cloudflare R2 |
| --- | --- | --- | --- |
| New account | no | no | yes |
| Cost | 8.25 USD a month | free up to 5 GB | free up to 10 GB |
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
- Billing of a suspended Key Value store.
- Whether the Neon account or the Render workspace already uses its free allowances for other
  apps.
