# Releases, client copies and upgrades (L59-RELEASE)

Status: proposed design. The tools for a release, a client copy, an upgrade and the drift check are in `scripts/release/` ([runbook](../runbooks/release-and-client-copies.md)); the rest is not built. Sources: L-059, L-060, RULINGS §13, ADR-0012, ADR-0019.

## 1. Releases of the master

- **Version.** `vMAJOR.MINOR.PATCH`. MAJOR needs a manual step, MINOR adds features or migrations, PATCH is a fix. One regular release a month; fixes any time.
- **Cut.** One manual workflow (`release.yml`) on a green commit builds the four images and lists the parts of each, then, only when asked, creates the tag with its record. MAJOR and MINOR come from `main` and open `release/X.Y`. A PATCH is cut from that branch, so it ships no unreleased feature, and the fix is then carried to `main`.
- **Manifest** (`release.json`): version, commit, first and last migration, `minUpgradeFrom`, `codeRollbackSafe`, new settings. It lists no image digests and no SBOM: each copy builds its own images, and records their digests and SBOM when it deploys them (not built). The workflow keeps the parts lists it made for 90 days, as evidence that the release builds; the `images` command makes a copy's own. A `deploy` command follows in its own slice.
- **Notes** list changes, migrations, settings and hand steps. Tags never move.
- **Security fixes** are described neutrally in the public master. Details are published only after every copy is patched.

**Release gates.** A release is not cut while one of these is open. Remove a gate only in the PR that closes it.

No gate is open.

## 2. A client copy

**Made** by one command from a release tag: a new **private** repository named after the client, the master's history pushed into it (not a GitHub fork), the master added as `upstream`, and `client/manifest.yaml` written (client, base release, hosting). It holds no contacts: `client/README.md` forbids personal data there, so they stay in the operations repository. Then: a branch ruleset with the eight required checks that **allows merge commits**, and a deploy environment.

| In a copy | Allowed |
| --- | --- |
| `client/**`: settings, switched-off modules, theme tokens, logo, labels and translations, rule-pack choice, deploy values | Yes |
| `client/code/**`: code for this client only, through the module registry | Yes, last resort |
| Shared code, master migrations and their journal, CI, checks | **Never.** Fix it in the master and take a release |

- **Extra fields** a client asks for are **data, not code**: forms and fields defined in the forms builder (`@pm/forms`, `docs/design/forms-builder.md`) and kept in the client's database.
- **Client migrations** live in `client/migrations/`, with their own journal and history table, applied after the master's. They may create objects in a `client` schema only, never alter a master object, and pass the same isolation fitness tests.
- **Drift check:** every path that differs from the base release tag must be under `client/`. It runs in the required `governance` job, and again from the operations repository against the master's tags, because a copy could edit its own check away.
- Reading settings, theme, labels and switches from `client/` is a slice before the first copy.

## 3. Upgrades

1. `upgrade <client> <version>` opens a PR that merges the release tag. CI and the drift check must pass. It is merged with a **merge commit, never squash or rebase**, or the tag's ancestry is lost and every later upgrade conflicts. Merging builds that client's images.
2. The copy's deploy workflow pushes those images to a registry in **that client's own hosting account**, or produces a signed archive where there is none. No server holds a GitHub token: GitHub's registry is pulled with a classic token, which could reach other clients' packages.
3. `deploy <client> <version>`, in a window agreed with the client:
   1. check `minUpgradeFrom` and current health;
   2. show the maintenance page; stop the API, worker and Keycloak;
   3. back up: dumps of the application **and Keycloak** databases plus a recorded recovery point; object versioning already on;
   4. run the database role script (`infra/neon/01-app-roles.sql`, as an administrator), because a release may add a role the migrations need; then migrate (master, then client);
   5. start and smoke test behind the maintenance page: health, version, sign-in, one read per enabled module, tenant isolation;
   6. remove the maintenance page; record client, version, time and result.
4. **Way back.** Redeploying old images is allowed only if **every release since the running one** has `codeRollbackSafe` (expand, then contract) and the client migrations in the range are safe too. Otherwise restore both databases into **new** instances and point the old release at them (ADR-0019 D2). The maintenance page is still up until the smoke test passes, so nothing is lost; after it, fix forward. Down migrations are not written.

Destructive migrations are first rehearsed on a restored copy of the client's data.

**Restores after reopening** (a disaster, not an upgrade): files uploaded after the backup stay in versioned storage but have no database row. A reconciliation lists them for the client to re-attach or discard. The orphan sweep (#200) stays off until that is signed off.

## 4. Security fixes

| Severity | Every copy we host, within |
| --- | --- |
| Actively exploited, or any leak between companies | 24 hours |
| Critical | 3 days |
| High | 7 days |
| Other | next monthly release |

- Working targets; the owner confirms them with the first contract.

- The fix becomes a PATCH release; `upgrade` and `deploy` run per client. `upgrade --all` opens every PR at once.
- **Overview.** A private operations repository holds `clients.yaml`. `fleet status` prints, per client: deployed and latest version, open upgrade PR, security deadline, last backup and restore test. Nothing reads across installations (RULINGS §13). The public master never names a client.
- **Alerts.** A daily job there raises every failed or overdue security upgrade. A client-hosted version counts as upgraded only once the client confirms it; the contract says who applies fixes and by when.

## 5. Secrets, backups and support access

- **Secrets** are generated per client at install and kept in that client's server or secret store. The copy's deploy environment holds only credentials for that one client. Nothing is reused. Key escrow follows ADR-0019 D5.
- **Backups** follow ADR-0019 D2 to D4, both databases, to storage in that client's own account. A restore test runs before go-live and then every quarter; `fleet status` shows its date.
- **Restore approval.** ADR-0019 D7 (amended 2026-12-22): the **client's named contact** is the second approver, in writing, of the target time. Only if they cannot be reached does the founder proceed alone; the restore record gives the reason, and the contact is told afterwards, within 24 hours.
- **Renderer network isolation (condition for production).** The network enforces that the document renderer has **no egress**: a network policy or an isolated network that denies all outbound traffic and allows only the API to reach it. The browser's own deny flags are a second layer, not this one (ADR-0017 D1, threat T-20). Check it at install: an outbound connection from the renderer's container must fail.
- **Support access:** none standing. Time-limited, approved by the client, logged, then removed (ADR-0012). Health output and every log line carry client, release version and commit.
- **No client reaches another:** separate repository, server, database, object store, identity provider, keys, registry and credentials. Clients get **images, not source code**, by default (the history holds our ledger and notes); the owner can sell source separately.

## 6. GitHub Actions cost

Prices, read 2026-12-22: standard Linux 2-core is [$0.006 a minute](https://docs.github.com/en/billing/reference/actions-runner-pricing); [included use](https://docs.github.com/en/billing/concepts/product-billing/github-actions) is $12 (Free) or $18 (Pro, Team) a month, pooled across the owner's private repositories; public repositories are free. Private rulesets need [Pro or Team](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets). Pro's monthly fee: not verified.

**Measured with #192** (billed minutes; jobs round up): a full code PR 25 (33 at `aefda86`, less dev-stack and Helm jobs); a push to `main` 25 (32 at `3b90e0b`, less dev-stack; Dependabot is free); a docs-only PR about 8. The daily dev-stack scan costs 7.

**Assumed:** 40 master changes a month, two PR runs and one merge each (3,000 minutes); each copy takes three releases a month at 50 minutes (150).

| Clients | Master public (now): copy minutes, charged | Master private: all minutes, usage, charged on Pro |
| --- | --- | --- |
| 1 | 150, nothing | 3,150, $18.90, $0.90 |
| 5 | 750, nothing | 3,750, $22.50, $4.50 |
| 15 | 2,250, nothing | 5,250, $31.50, $13.50 |

**Dependabot in copies, on top of the table.** At most three grouped PRs a week, about 13 a month; at 25 minutes each that is 325 billed minutes ($1.95) per copy. An upper bound, not measured. Dependabot's own runs are free; the CI on its PRs is not.

| Clients | Master public: copy minutes with Dependabot, charged on Pro | Master private: all minutes with Dependabot, charged on Pro |
| --- | --- | --- |
| 1 | 475, nothing | 3,475, $2.85 |
| 5 | 2,375, nothing | 5,375, $14.25 |
| 15 | 7,125, $24.75 | 10,125, $42.75 |

The charged amounts stay under $50, unless:

- at **today's build pace** (34 commits to `main` since 2026-12-20) the master were private (over $100 a month), so **it stays public until the build is finished** (L-008);
- schedules were left on in copies: the daily scan alone is $1.26 a month per repository, about $19 at 15 clients.

**Switch off in copies, without changing a shared file.** Whole workflows are disabled in the repository's GitHub settings: CodeQL, the dev-stack scan, `images-weekly` (the master scans each release). Single jobs in `ci.yml` (`sbom`, `dependency-review`) are skipped by a repository variable; adding that condition is a next slice. The **eight required checks always run**. `dependabot.yml` is shared and stays: we found no repository setting that turns its version updates off, and the [documented ways](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/configure-version-updates) edit the file. Its PRs are closed unmerged (dependencies arrive with releases). Set a $50 spending limit with alerts.

## 7. Making the master private

A step of its own, after the build, with a checklist:

- [ ] Remove or buy CodeQL, SARIF upload and dependency review. Private repositories need [GitHub Code Security](https://github.com/security/plans): $30 per active committer a month, [organisation on Team or Enterprise only](https://docs.github.com/en/code-security/concepts/supply-chain-security/dependency-review).
- [ ] A plan that allows rulesets on private repositories; re-check the eight required checks.
- [ ] Check the history for private data.
- [ ] Re-cost §6 at the then-current pace, and set the spending limit.

## Open points and recommendations

| Point | Recommendation |
| --- | --- |
| Plan for the owner's account | GitHub Pro. No Code Security; keep the free scanners we have (Trivy, gitleaks) |
| Dependabot PRs in copies | Accept them for now; measure on the first copy |

Next slices, before the first copy: settings read from `client/`; job switches by repository variable; `new-client`, `upgrade`, `deploy` and `fleet status`; drift check; client migration lane; restore test script. Before the first installation: a product realm for a client's Keycloak (its image imports none).
