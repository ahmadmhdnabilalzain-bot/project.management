# Audit chain verification

For the operator of an installation. The audit log is a hash chain (`audit_event`). Once a day the
worker checks it and anchors its head outside the database (threat model D-09, ADR-0019 Amendment 3,
job `tenancy.audit-chain-verification`).

## What a run does

1. Lists the anchor bucket once and reads the first version of every object under
   `audit-anchors/`, of every tenant.
2. Walks the whole chain in pages of 1,000 entries, as `pm_auditor`, which can write nothing. It
   checks every hash, link and number.
3. Checks that the entry at each anchor's `seq` exists with the anchored hash. Every anchor is
   compared, so an added object cannot take the place of an earlier one.
4. Only when all of that holds, writes today's anchor: `audit-anchors/<tenant>/<date>.json` with the
   tenant id, `seq`, `headHash` and `anchoredAt`. Hashes and ids only. The object is locked in
   compliance mode for 13 years. A day that has an anchor keeps it.

**It never repairs**, and after a failure it writes no anchor.

The anchors grow by one object a day: after ten years about 3,650, read eight at a time after four
list calls, a few megabytes in all. Nothing is sampled.

## What is and is not detected

| Change in the database | Detected |
| --- | --- |
| An entry changed, or removed from the middle | Yes, by the chain |
| Entries removed from the end, or rewritten from some entry on | Yes, by an anchor, for entries it covers |
| Entries written after the newest anchor and then removed | **No.** Up to a day of entries |
| An object added among the anchors, or anchors of another tenant | Yes (`anchor_fault`) |
| Anything removed from the end while no anchor bucket is set | **No** |

## Set up the anchor bucket

**Required before the first client goes live.** Until then the worker verifies the chain, logs
`AUDIT_ANCHOR_NOT_CONFIGURED` at start and shows `details.auditAnchor: "down"` in `/readyz`. Use a
bucket of this installation alone, never the file bucket.

1. Create a second bucket **with object lock**. It can only be switched on at creation.
2. Create a further access key and give it `infra/storage/anchor-policy.json` with `__BUCKET__`
   replaced: it writes and reads anchors and deletes nothing.
3. Set `AUDIT_ANCHOR_S3_BUCKET`, `AUDIT_ANCHOR_S3_ACCESS_KEY_ID` and
   `AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY` on the worker (Helm: `objectStorage.auditAnchorBucket` and
   `objectStorage.auditAnchorCredentialsSecretRef`). It uses the same `S3_ENDPOINT` and `S3_REGION`
   as the files.
4. Restart the worker. `/readyz` shows `details.auditAnchor: "up"`.

The demo runs without a bucket.

## Alerts

**An installation must set an alert on the log code `AUDIT_CHAIN_FAILED`** and treat it as a page.
The alert rules below are open: no rule file exists yet (ADR-0018 slice 8).

| Condition | Level |
| --- | --- |
| A log line with code `AUDIT_CHAIN_FAILED` | Page |
| `pm.audit.chain.checks` with an outcome other than `intact` or `no_anchor` increases | Page |
| A-15: the job has not succeeded for 26 hours (`pm.jobs.run.duration`) | Page |
| `AUDIT_CHAIN_UNANCHORED` (outcome `no_anchor`) after the first run with a bucket | Ticket, see below |
| `AUDIT_ANCHOR_SECOND_VERSION` | Ticket |
| `AUDIT_VERIFICATION_SLOW` | Ticket |
| `pm.audit.anchor.ready` is 0 on a production installation | Ticket |

## No anchor at all (`AUDIT_CHAIN_UNANCHORED`)

Expected once: the first run of an installation with a new anchor bucket. Any later time, the
anchors are gone or the worker reads another store. Check the bucket name, `S3_ENDPOINT`, that
object lock is on, and the store's own access log. Until it is explained, treat a removal of the
newest entries as not excluded.

## A second anchor for a day (`AUDIT_ANCHOR_SECOND_VERSION`)

The first version counts and the run does not fail. Something other than the worker's own writes
reached the bucket: find out who holds a key that writes to it.

## Check by hand

In the worker's container, or anywhere with the worker's variables:

```bash
node dist/platform/audit/cli/verify-chain.js <tenant-id> --anchors
```

From the repository: `pnpm --filter @pm/api audit:verify <tenant-id> --anchors`. Exit code 0: intact.
1: broken, not what was anchored, or an anchor fault. 2: could not run, or `--anchors` found no
anchor of this tenant. Without `--anchors` only the links are checked. `<tenant-id>` is on the job's log line.

## Send the log to security monitoring

A client's security team may want the audit log in its own monitoring (GOV-25). In the worker's
container, or anywhere with the worker's variables:

```bash
node dist/platform/audit/cli/export-chain.js <tenant-id> > audit.jsonl
node dist/platform/audit/cli/export-chain.js <tenant-id> --after <last-seq> >> audit.jsonl
```

From the repository: `pnpm --silent --filter @pm/api audit:export <tenant-id>`.

- One JSON object per line, in `seq` order: the hashed fields and `hash`. Identifiers, codes and
  hashes; no names, text or amounts.
- `hash` is SHA-256 over `prev_hash` followed by the canonical JSON (keys sorted) of the other
  fields, so the receiver can check each line and that `prev_hash` is the `hash` before it.
- For the next run, pass the `lastSeq` from the command's log line, which is on standard error.
- Exit code 0: written, links intact. 1: **the chain is broken**; what is there was written; see
  below. 2: not run, not finished, or no entry for this tenant.
- **It holds every company's entries**, including that records exist which some companies must not
  know of. It is for the operator's security monitoring. Do not hand it to anybody on a project.
- It runs when somebody runs it. Scheduling it and carrying the file to the receiver are the
  operator's.

## The chain failed (`AUDIT_CHAIN_FAILED`)

Treat it as a security incident until it is explained. The log line holds `outcome`, `headSeq`, and
for an anchor `anchorSeq`, `anchorHeadHash` and `anchoredAt`.

| `outcome` | Meaning |
| --- | --- |
| `broken` | The entry at `brokenAtSeq` fails (`reason`): changed, removed or out of order |
| `shorter_than_anchor` | The chain ends before an entry that was anchored |
| `differs_from_anchor` | The anchored entry has another hash: history was rewritten |
| `anchor_fault` | An object among the anchors is wrong: see `faults`, each with its `key` |

| `fault` | The object |
| --- | --- |
| `foreign_tenant` | An anchor of a tenant the database does not report: a shared bucket, or a database that was replaced |
| `tenant_mismatch`, `date_mismatch`, `bad_key`, `unreadable` | Not as the worker writes it |
| `future_date` | Dated after today |
| `second_anchor` | A second, different version of one day: reported only |

An added object without a lock can be removed by the store's administrator, version by version,
after it was kept as evidence. A locked one stays: keep the bucket and create a new one.

1. Do not edit `audit_event` and do not touch the anchor bucket. There is nothing to repair.
2. Keep the evidence: the log line, a database backup taken now, and the anchor objects.
3. Find out who could write the database: administrator logins, restores, migrations.
4. If it is not a recorded restore, inform the client and follow their incident procedure.

The job keeps failing on every run. That is intended.

## After a restore of the database

A restore to an earlier time drops entries, so the anchors are ahead of the chain
(`shorter_than_anchor`, and `differs_from_anchor` once new entries pass the anchored number). The
signed restore record that would explain this (ADR-0019) is not built, and a locked anchor cannot be
removed. By hand:

1. Confirm that the failure is the restore: the anchor's `anchoredAt` is after the restore target.
2. Check the restored chain without anchors (exit code 0 expected).
3. Write a record and keep it with the restore ticket: date, restore target, `anchorSeq`,
   `anchorHeadHash`, the restored `headSeq` and `headHash`, and who approved.
4. Keep the old bucket, unchanged, as evidence. Create a new locked bucket and point the worker at
   it. The next run anchors the restored chain there.

## The job fails for another reason

| `cause` on `job run finished` | Do |
| --- | --- |
| `ObjectStorageError` | The anchor store is down or refused the identity. Check the store and the policy. The chain is still walked first. |
| `AuditAnchorBucketNotLockedError` | The bucket has no object lock. Make one that has it; nothing is written to this one. |
| `AuditVerificationInterruptedError` | The time limit or a shutdown stopped the walk. See below. |

## The time limit

A run gets the time its chain needs at 500 entries a second, at least 1 hour and at most 12: 1 hour
up to 1.8 million entries, the ceiling at about 21.6 million. A run always starts at the first
entry: what an earlier run verified may have been changed since. The line `audit chain walked`
holds `entriesPerSecond`. `AUDIT_VERIFICATION_SLOW` means that more than half the limit was used:
report it before the chain outgrows the ceiling.
