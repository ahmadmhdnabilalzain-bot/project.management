# Releases, client copies and upgrades

How to cut a release of the master, make one client's copy, and bring a release or a fix to the
copies. The reasons are in the [design](../design/release-and-client-copies.md).

The tools are `python3 scripts/release/run.py <command>`. Every command that publishes takes
`--dry-run`: it makes every check and shows every step, and pushes nothing. **Run it first.**

They never create a repository, push an image to a registry, deploy, or merge a pull request.

## Before you start

- A full clone of the master, with `git` and `gh` signed in to an account that can push to the
  master and to the copies.
- For `upgrade --clients`: `python3 -m pip install --require-hashes -r requirements-dev.txt`.
- For `new-client`: a checkout of the release you copy, with `pnpm install --frozen-lockfile` and
  `pnpm -r --filter './packages/*' run build` done.
- Give GitHub addresses as `https://github.com/owner/name.git` or `git@github.com:owner/name.git`.
  Any other address is refused for a copy, because the tool cannot tell whether it is private.

## Cut a release

Use the **release** workflow (GitHub, **Actions**, then **release**, then **Run workflow**), on
`main` for `x.y.0` or on `release/x.y` for a patch. Give the version, whether going back to the
older code is safe, and the settings the release adds. Run it first with **publish** off: it checks that the release may be cut,
builds the four images, scans them and keeps their lists of parts (`images-and-parts`, 90 days). Run it
again with **publish** on to create the tag. Its job `release-publish` is the only one that may write.

**Before the first real release, an administrator switches on the approval** (nothing does it for
you): **Settings**, **Environments**, `release` (create it if it is not there): tick **Required
reviewers** and name who may approve; under **Deployment branches and tags** choose **Selected
branches** and add `main` and `release/*`. Until then anyone who can run workflows can publish.

The same from a machine, for what the workflow has no box for (`--carried`,
`--min-upgrade-from`, an older `--commit`):

```sh
python3 scripts/release/run.py release --version v1.1.0 --code-rollback-safe yes --dry-run
```

- `x.y.0` is cut from the head of `main` and opens `release/x.y`. A patch `x.y.z` is cut from the
  head of `release/x.y`, so it ships no unreleased feature. `--commit` picks an older commit of the
  same branch.
- `--code-rollback-safe` has no default. Say `yes` only when the old images still work on the new
  database.
- `--new-setting NAME` for each new setting. A major release also needs `--min-upgrade-from`.
- `--out release.json` writes the record of the release to a file. The same record is in the
  message of the tag.
- Publish release notes by hand. Describe a security fix neutrally: the master is public.

It refuses when: a required check of the commit is not green; migrations are still in
`apps/api/drizzle/drafts/`; a migration of an earlier release was edited or removed (a database that
ran it never runs it again: put the change in a new migration); a release gate is open; the version skips or repeats one; or, for
`x.y.0`, a fix of a release branch is not on `main`. Carry the fix to `main` first. Where `main`
fixes it by a different change, add `--carried <commit of the branch>`.

### A patch that needs a migration

All releases form one line of migrations, so that a database that took one release never skips a
migration of a later one. `release` refuses a fork.

1. While no newer line has released a migration: write it on `release/x.y` and cut the patch. Then
   put the same commit on `main` **before** its unreleased migrations, and renumber those after it
   (`scripts/renumber_migrations`), with the same file and the same `when` for the patched one.
2. Once a newer line has released a migration, the older line cannot get one. Patch the newer line
   and upgrade those copies to it.

### Lines and fixes

An upgrade is refused when the release does not hold the fixes the copy already has. Cut a patch of
the newer line that carries them, and upgrade to that.

### Once, by the owner

Release tags must never move or be deleted. The step is in the
[local session brief](../research/local-session-brief.md) (tag ruleset).

## Make a client's copy

1. Create an **empty, private** repository on GitHub, named after the client.
2. Check out the release, install and build (above).
3. Run, first with `--dry-run`:

   ```sh
   python3 scripts/release/run.py new-client --version v1.0.0 \
     --to git@github.com:<owner>/<client>.git --slug <client> \
     --name-en "<name>" --name-ar "<name>" --hosting "<where it will run>" \
     --disable tendering,attendance
   ```

4. It writes `client/manifest.yaml`, `client/settings.json` and `client/modules.json`, checks them
   with the code the API starts with, and pushes `main` and the release tags.
5. In your own clone of the copy: `git remote add upstream <address of the master>`.
6. In the new repository, by hand: protect `main` with the eight required checks and **allow merge
   commits**; switch off the workflows a copy does not need (design §6).

The repository bears the client's short name (`--slug`), and `clients.yaml` calls it the same:
`new-client` and `upgrade` refuse otherwise, so that one client's release never reaches another's
repository.

"Trimmed" means modules are switched off. Their code stays, so that every release still merges.
Labels, colours and the logo are added in `client/` as `client/README.md` describes. Put no names,
addresses or keys of people there.

## Bring a release or a fix to the copies

```sh
python3 scripts/release/run.py upgrade --version v1.0.1 --clients clients.yaml --dry-run
```

`clients.yaml` lives in the private operations repository, never in the master:

```yaml
clients:
  - name: <client>
    repository: git@github.com:<owner>/<client>.git
```

Use `--copy <address>` for one copy. For each copy the tool opens `upgrade/<version>` with a merge
of the release and a pull request. **Merge it with a merge commit, never squash or rebase.** Then
deploy by the design §3: the tools do not deploy.

The exit status is 1 when any copy was not reached. Each line says why:

| Line | What to do |
| --- | --- |
| pull request opened / would open | Review, wait for CI, merge with a merge commit |
| already has it | Nothing |
| upgrade branch already pushed | Merge its pull request. A missing one is opened by the same run, which then says "pull request opened" |
| needs a patch of its own line | The copy is newer than this release: cut the patch on its `release/x.y` and run again |
| failed: shared files differ | Someone changed shared code in the copy. Move the change to the master, restore the files, run again |
| failed: upgrade it to vX first | Run this command with vX, merge, then run it again |

A security fix has a deadline (design §4). Cut one patch for each line a copy is on, then run
`upgrade` for each.

### An upgrade that was squashed or rebased

The release is then no longer in the history of `main`, and the next check says that shared files
differ. Give the history back without changing a file, in a clone of the copy:

```sh
git fetch upstream 'refs/tags/v*:refs/tags/v*'
git switch -c repair/vX.Y.Z origin/main
git diff --exit-code vX.Y.Z -- . ':!client'   # must print nothing: else do not go on
git merge --strategy ours --no-ff -m "chore: record the upgrade to vX.Y.Z" vX.Y.Z
git push origin repair/vX.Y.Z
```

Open a pull request and merge it **with a merge commit**.

## Rehearse an upgrade and its way back

On a machine with Docker, with synthetic data, before a release goes to a client:

```sh
python3 scripts/release/rehearse.py --old <checkout of the copy> --new <checkout of it, upgraded>
```

It installs the old version from empty and walks the first story, fingerprints every table, backs the
database up, upgrades, reads the record back, restores the backup into a new database instance and
compares every table. Both checkouts need `pnpm install --frozen-lockfile`. The story stack keeps
Keycloak's data in the container, so the Keycloak database is **not** part of the rehearsal.

## Roll an installation back

Only when `release` said the code cannot be rolled back alone, or the upgrade itself failed. What
was entered after the backup is lost.

1. Stop the API, the relay and the workers.
2. Restore the backup taken before the upgrade into a **new** database instance
   ([ADR-0019](../decisions/0019-backup-dr-and-data-lifecycle.md)).
3. Start Valkey **empty**. Never keep or restore the old queue: its jobs belong to the other state of
   the database.
4. Start the images of the old release.
5. Fill the queue from the outbox: `republish` with `--reason rollback`, once for **each** consumer
   ([background processes](background-processes.md)). Without this, a job that was waiting at the
   backup (a stamped file, an email) is never done.

### Releases that can only be rolled back by a restore

Cut such a release with `--code-rollback-safe no`, and say why in its notes.

- **Migration `0103_m14_1a_owner` (owner's tenders).** Once an owner's tender exists, code from
  before it cannot list the tenders: it requires a parent contract, which these rows do not have.

## Check a copy for drift

A copy's required `governance` job runs this on every pull request:

```sh
python3 scripts/release/run.py drift
```

In the master, which has no `client/manifest.yaml` and never had one, the command says so and
passes. In a copy whose manifest was removed it fails.

A copy could edit its own check away, so also run it from the operations side against the master's
tags: `run.py drift --repo <clone of the copy> --master <address of the master>`.

## Build the images of a commit

```sh
python3 scripts/release/run.py images --version v1.1.0 --out ../images --dry-run
```

It builds `api`, `web` (production profile), `auth-edge` and `keycloak` (without the demo realm and
its sign-in cards) from an export of the checked-out commit, scans them as CI does (a fixable high or
critical finding stops it), and writes `images.json` (client, commit, image ids) and one CycloneDX
list of parts per image. The version must be the tag of the checkout, or in a copy the release it
is made from; `--candidate` builds a master's commit before its tag. A copy's images are tagged
`pm-<client>-<name>:<version>`. It needs Docker with Buildx, and Trivy
(`TRIVY_BIN` if it is not on the path). `--repo` names a copy's checkout, `--bake-file` adds an
override such as a registry mirror. It refuses uncommitted changes and a list with no parts.

## Not built

Handing images over to a client, `deploy`, a product realm for a client's Keycloak, `fleet status`
and its daily job, the client migration lane, and the restore test script (design, "Next slices").

## When a command stops

Nothing is published after an error, and each push is all or nothing. One case needs a hand: the
upgrade branch was pushed but the pull request could not be opened. Open it on GitHub, or delete the
branch and run again.
