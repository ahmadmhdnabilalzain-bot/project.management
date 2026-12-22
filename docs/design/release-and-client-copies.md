# Releases, client copies and upgrades (L59-RELEASE)

Status: proposed design, no tooling yet. Sources: L-059, L-060, RULINGS §13, ADR-0012, ADR-0019.

## 1. Releases of the master

- **Version.** `vMAJOR.MINOR.PATCH`. MAJOR needs a manual step, MINOR adds features or migrations, PATCH is a fix. One regular release a month; fixes any time.
- **Cut.** One manual workflow on a green `main` commit. It builds the four images, pushes them to a private container registry, then creates the tag and release notes. Today CI builds images but publishes none.
- **Manifest** (`release.json`, attached to the release): version, commit, image digests, SBOM, first and last migration, `minUpgradeFrom`, `codeRollbackSafe`, new settings.
- **Notes.** Changes from the commit messages, migrations, settings to add, and any step by hand.
- Tags are never moved. A wrong release gets a new PATCH.

## 2. A client copy

**Made** by one command from a release tag: a new **private** repository named after the client, the master's history pushed into it (not a GitHub fork), the master added as `upstream`, and `client/manifest.yaml` written (client, base release, hosting, contacts). Then: branch ruleset with the eight required checks, private image registry, deploy environment.

| In a copy | Allowed |
| --- | --- |
| `client/**`: settings, switched-off modules, theme tokens, logo, labels, rule-pack choice, deploy values | Yes |
| `client/code/**`: code for this client only, through the module registry | Yes, last resort |
| Shared code, master migrations and their journal, CI, checks | **Never.** Fix it in the master and take a release |

- **Client migrations** live in `client/migrations/`, with their own journal and history table, applied after the master's. They may create objects in a `client` schema only, never alter a master object, and pass the same isolation fitness tests. Master numbering therefore never collides.
- **Drift check**, a step inside the required `governance` job: every path that differs from the base release tag must be under `client/`. It fails naming each file. It also compares the manifest's base release with the merged tag.
- This needs settings, theme and labels to be read from `client/`. That is a slice before the first copy.

## 3. Upgrades

1. `upgrade <client> <version>` opens a PR in the copy that merges the release tag. CI and the drift check must pass. Merging builds that client's images.
2. `deploy <client> <version>`, in a window agreed with the client:
   1. check `minUpgradeFrom` and current health;
   2. stop the API and worker (maintenance page);
   3. back up: database dump plus a recorded recovery point; object versioning already on;
   4. migrate (master, then client);
   5. start, then smoke test: health, version, sign-in, one read per enabled module, tenant isolation;
   6. record client, version, time and result.
3. **Way back.** If `codeRollbackSafe` (expand, then contract: the old code runs on the new schema), redeploy the previous digests. If not, restore the backup into a **new** database and point the old release at it (ADR-0019 D2). Writes were stopped, so nothing is lost if the smoke test fails before reopening. After reopening, fix forward. Down migrations are not written.

A release with a destructive migration is rehearsed on a restored copy of that client's data first.

## 4. Security fixes

| Severity | Every copy we host, within |
| --- | --- |
| Actively exploited, or any leak between companies | 24 hours |
| Critical | 3 days |
| High | 7 days |
| Other | next monthly release |

- The fix lands in the master, becomes a PATCH release, and `upgrade` and `deploy` run per client. `upgrade --all` opens every PR at once.
- **Overview.** A private operations repository holds `clients.yaml`. `fleet status` prints, per client: deployed version, latest version, open upgrade PR, security deadline, last backup and last restore test. Deploys write the values; nothing reads across installations (RULINGS §13). The public master never names a client.
- **Client-hosted.** We cannot deploy or see them. The contract must say who applies fixes and by when; their health output shows the version.

## 5. Secrets, backups and support access

- **Secrets** are generated per client at install and kept in that client's server or secret store. The copy's deploy environment holds only a deploy credential for that one client. Nothing is reused. Key escrow follows ADR-0019 D5.
- **Backups** follow ADR-0019 D2 to D4, to storage in that client's own account. A restore test runs before go-live and then every quarter; `fleet status` shows its date.
- **Support access:** none standing. Time-limited, approved by the client, logged, then removed (ADR-0012).
- **No client reaches another:** separate repository, server, database, object store, identity provider, keys, registry and credentials. A client gets **images, not repository access**, unless the contract says otherwise: the history holds our ledger and internal notes.

## 6. GitHub Actions cost

Prices, read 2026-12-22: standard Linux 2-core is [$0.006 a minute](https://docs.github.com/en/billing/reference/actions-runner-pricing); [included use](https://docs.github.com/en/billing/concepts/product-billing/github-actions) is $12 (Free) or $18 (Pro, Team) a month, pooled across the owner's private repositories; public repositories are free. Private rulesets need [Pro or Team](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets). The plan fee itself was not checked.

**Measured with #192** (billed minutes; jobs round up): a full code PR 25 (33 on a PR that also touched workflows, at `aefda86`, less dev-stack and Helm jobs); a push to `main` 25 (32 at `3b90e0b`, less the 7 dev-stack jobs; Dependabot is free); a docs-only PR about 8. The daily dev-stack scan costs 7.

**Assumed:** 40 master changes a month, two PR runs and one merge each (75 minutes, 3,000 a month); each copy takes three releases a month at 50 minutes (150).

| Clients | Minutes a month | Usage | Charged on Pro (less $18) |
| --- | --- | --- | --- |
| 1 | 3,150 | $18.90 | $0.90 |
| 5 | 3,750 | $22.50 | $4.50 |
| 15 | 5,250 | $31.50 | $13.50 |

All fit in $50. Two things would not:

- **Today's build pace** (34 commits to `main` since 2026-12-20) in a private master would be over $100 a month. Keep the master public until the build slows (L-008 already says until finished).
- **Schedules left on in copies:** the daily scan alone is $1.26 a month per repository, about $19 at 15 clients.

**Switch off in copies:** the dev-stack scan, `images-weekly` (the master scans each release; rescan deployed digests from the master), CodeQL, Dependabot version updates and the SBOM job (the release carries it). Keep the eight required checks. Set a $50 spending limit with alerts.

**Private repositories lose features.** CodeQL, SARIF upload and dependency review need [GitHub Code Security](https://docs.github.com/en/code-security/concepts/code-scanning/code-scanning), a paid licence for organisation repositories. Before the master goes private, those steps must be removed or bought, or they fail.

## Open points and recommendations

| Point | Recommendation |
| --- | --- |
| Fix deadlines in §4 (business) | Accept them and put them in the client contract |
| Do clients get source code? (business) | No by default. Price it separately if asked |
| Plan for the owner's account | GitHub Pro. No Code Security; run the free scanners we already have (Trivy, gitleaks) |
| Who builds a copy's images | The copy, always: one path, with or without client code |
| Registry for client-hosted installs | Hand over images as a signed archive per release |

Next slices, before the first copy: settings read from `client/`; `release` workflow; `new-client`, `upgrade`, `deploy` and `fleet status`; drift check; client migration lane; restore test script.
