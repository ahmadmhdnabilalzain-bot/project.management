# Restore drill of an installation

For whoever has to show that an installation can be brought back after it is lost (ADR-0019 D7 and
D8). The drill runs on the story stack ([story-stack.md](story-stack.md)) with synthetic data, so it
needs no client, no host and no money.

## Run it

You need Docker, `pnpm install` and the Playwright browser of `apps/web`.

```bash
python3 scripts/ops/restore_drill.py --work ~/pm-drill/$(date +%F)
```

The folder must be empty and outside the repository: it receives the keys and the backups. The
drill removes the story stack's volumes and leaves the restored installation running. When the result
has been read, stop it with `python3 scripts/story/run.py down` and delete the folder.

## What it does

1. Installs the product from empty and walks the story, so that there are signed records, files,
   users and audit anchors. The identity provider keeps its data in PostgreSQL, as a database of
   its own.
2. Stops the product and takes a fingerprint: every table of the product, the users and their
   credentials, and every object with its size, checksum and content type.
3. Backs up the roles and both databases (logical export, D3), copies both buckets to a second
   object store (D4) and copies the keys (D5).
4. Removes every volume and the keys.
5. Restores keys, databases and files, in the order of D5.4.
6. Before anything of the product runs, compares what came back with the fingerprint and checks
   that the audit anchors are still locked.
7. Starts the identity provider, an empty queue filled again from the outbox (D11) and the
   product, runs the audit chain verification against the anchors, and reads the signed record back
   in a browser as the contractor and the consultant, who sign in with the restored accounts.

## Read the result

`<work>/drill.json` holds the commit, the counts, every step with its time, `restoreSeconds` and
what differs.

| Exit code | Meaning |
| --- | --- |
| 0 | Everything that was fingerprinted came back |
| 1 | Something differs or a step failed: the backup cannot be relied on |
| 2 | The data came back, but an audit anchor can now be deleted |

Keep `drill.json` as the evidence of the drill. It holds no key and no personal data.

## What it does not prove

- **Point-in-time recovery (D2).** The drill restores a logical export of a stopped product. It
  says nothing about WAL archiving or how much work would be lost, so it measures no RPO.
- **A client's hardware.** The time is that of this machine with a few megabytes of data. It does
  not show that the 4-hour target holds for a real installation.
- **Keys in a key manager, and escrow (D5.2).** The story stack has development keys in one file.
- **Another site.** The second object store is on the same machine.

## Restoring a real installation

The order is the one the drill walks. Two rules hold on top of it (ADR-0019): restore to a **new**
instance and never over the broken one, and set the sweep of orphaned files to `dry-run` or `off`
until someone has looked, because the database can be older than the file store.

## Last run

1 January 2027, on a cloud container, with 159 tables, 332 rows, 12 objects and 8 users:
everything fingerprinted came back and the audit anchor matched. Backup 32 s, restore 57 s, of
which databases 9 s, files 10 s, identity provider and product 35 s and start 3 s.
