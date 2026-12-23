# Audit chain verification

For the operator of an installation. The audit log is a hash chain (`audit_event`). Once a day the
worker checks it and anchors its head outside the database (threat model D-09, ADR-0019 Amendment 3,
job `tenancy.audit-chain-verification`).

## What a run does

1. Reads the newest anchor from the anchor bucket.
2. Walks the whole chain in pages of 1,000 entries, as `pm_auditor`, which can write nothing. It
   checks every hash, link and number.
3. Checks that the entry at the anchor's `seq` exists with the anchored hash.
4. Only when all of that holds, writes today's anchor: `audit-anchors/<tenant>/<date>.json` with the
   tenant id, `seq`, `headHash` and `anchoredAt`. Hashes and ids only. The object is locked in
   compliance mode for 13 years. A day that has an anchor keeps it.

**It never repairs**, and after a failure it writes no anchor.

## What is and is not detected

| Change in the database | Detected |
| --- | --- |
| An entry changed, or removed from the middle | Yes, by the chain |
| Entries removed from the end, or rewritten from some entry on | Yes, by an anchor, for entries it covers |
| Entries written after the newest anchor and then removed | **No.** Up to a day of entries |
| Anything removed from the end while no anchor bucket is set | **No** |

## Set up the anchor bucket

**Required before the first client goes live.** Until then the worker verifies the chain, logs
`AUDIT_ANCHOR_NOT_CONFIGURED` at start and shows `details.auditAnchor: "down"` in `/readyz`.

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

Set these up in the client's alerting; the rule files do not exist yet (ADR-0018 slice 8).

| Condition | Level |
| --- | --- |
| `pm.audit.chain.checks` with an outcome other than `intact` increases | Page |
| A-15: the job has not succeeded for 26 hours (`pm.jobs.run.duration`) | Page |
| `pm.audit.anchor.ready` is 0 on a production installation | Ticket |

## Check by hand

In the worker's container, or anywhere with the worker's variables:

```bash
node dist/platform/audit/cli/verify-chain.js <tenant-id> --anchors
```

From the repository: `pnpm --filter @pm/api audit:verify <tenant-id> --anchors`. Exit code 0: intact.
1: broken, or not what was anchored. 2: could not run. Without `--anchors` only the links are
checked. `<tenant-id>` is on the job's log line.

## The chain failed (`AUDIT_CHAIN_FAILED`)

Treat it as a security incident until it is explained. The log line holds `outcome`, `headSeq`, and
for an anchor `anchorSeq`, `anchorHeadHash` and `anchoredAt`.

| `outcome` | Meaning |
| --- | --- |
| `broken` | The entry at `brokenAtSeq` fails (`reason`): changed, removed or out of order |
| `shorter_than_anchor` | The chain ends before an entry that was anchored |
| `differs_from_anchor` | The anchored entry has another hash: history was rewritten |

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
| `AuditVerificationInterruptedError` | The time limit (1 hour) or a shutdown stopped the walk. If it repeats, the chain has outgrown the limit: report it. |
