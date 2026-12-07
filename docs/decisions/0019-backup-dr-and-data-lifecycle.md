# 0019. Back up, recover and retire data: backup, disaster recovery and the tenant data lifecycle

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session. Business-impacting points go to the owner, see the end of this ADR.

## Context

Everything a project produces lives in this platform: records, files, chat, drawing markups, stamps, approvals and the audit trail (L-016, L-041). After handover the platform stops being used, but the records must stay retrievable for the guarantee period (L-042, L-043). Four earlier decisions leave the details of recovery open:

- **Spec 01** sets the numbers the product must meet: RPO 15 minutes or less, RTO 4 hours or less, and a restore drill every quarter. ADR-0009 designed backups for AWS only (RDS point-in-time recovery, AWS Backup vault lock, S3 versioning and Object Lock).
- **ADR-0012** (in PR #52) replaced AWS-only hosting with a portability contract. Demos run on Render and Neon. Each signed client gets its own deployment on a provider the client chooses (L-031). Who runs that deployment is open owner question g.
- **The threat model** fixes per-tenant data keys under one master key per deployment (D-07), key custody in a managed KMS (D-08), a daily audit anchor in write-once storage (D-09) and the rule that the audit log holds identifiers and hashes only (D-14).
- **ADR-0013** (in PR #52) makes Valkey a transport, not a system of record. Anything that must not be lost lives in PostgreSQL first.

If nothing is decided, each client deployment invents its own backups. A backup that was never restored is a hope, a lost key is lost data, and a deleted tenant can reappear from an old backup. Government clients (L-030) will ask for numbers, evidence and in-country recovery before they sign.

Claims we could not confirm from an official source are marked **UNVERIFIED**. Sources are listed at the end, accessed 2026-12-07.

### What exists and where it is recovered from

| Data | System of record | Recovery source | Notes |
| --- | --- | --- | --- |
| Project records, approvals, RFIs, blockers (cross-party blockers) | PostgreSQL | PITR, logical export | RLS tables (ADR-0005) |
| Chat messages, edit revisions, holds | PostgreSQL | PITR, logical export | Hash-chained rows, `ADR-0020` (PR #66) |
| Drawing markups per revision | PostgreSQL rows, plus a flattened PDF per revision in object storage | PITR and objects | Each revision's markup is immutable once the revision is issued |
| Company stamps and stamp applications | PostgreSQL rows. Stamp images in object storage | PITR and objects | A stamp application records who, when and which document version |
| AI hint records | PostgreSQL | PITR | Ids and metadata only: kind, model id, document version id, prompt version hash, counts, adopted or dismissed. No hint text, no document content (`ADR-0008` Amendment 1, PR #64) |
| Documents and all other attachments | Object storage, content-addressed (ADR-0007) | Versioning, replica, manifest | The database row (hash, size, status) is the index |
| Audit log and chat chain anchors | PostgreSQL, anchored daily to write-once storage | PITR plus the anchors | D-09 |
| Wrapped data keys (D-07), key canaries | PostgreSQL | PITR | The master key is outside the database |
| Master keys and signing keys | The key-management port (KMS, Vault, OpenBao or an HSM) | Provider durability plus escrow (D5) | Cannot be rebuilt |
| Identity (users, realm, sessions' identity) | Keycloak database | PITR of its database, realm export | ADR-0009 L3 allows a shared instance with a separate database and role |
| Queues, delayed jobs, rate-limit counters, browser sessions | Valkey | **Not backed up** (D11) | Rebuilt from PostgreSQL |
| Configuration and infrastructure | Git (non-secret), the target's secret store | Git, and the secret store's own recovery | Images are rebuilt from a git SHA |

## Decision

**Every client deployment backs up PostgreSQL by continuous WAL archiving plus periodic base backups into a separate, encrypted, write-protected repository, keeps a versioned and replicated object store, escrows its keys, and proves all of it by restoring on a schedule.** Recovery targets are numbers in a contract with two tiers: Tier S (single site, for the R1 pilot and private clients) and Tier G (in-country disaster recovery, for government clients). A deployment's tier is recorded in its deployment sheet. The tenant data lifecycle is: export, archive, retain, then delete, with legal holds and the retention floor stopping the last step.

The decisions below are D1 to D13. The code depends on the contract, not on a tool: the backup tool, the KMS and the object store are adapters, as in ADR-0012.

### D1. Backup scope by deployment profile

| Profile | PostgreSQL | Objects | Keys | Commitment |
| --- | --- | --- | --- | --- |
| **local** | None. Disposable | None | A dev key in the environment | None |
| **demo** (Render, Neon) | Neon instant restore inside its history window, for mistakes only. Recovery of record is **rebuild from seed** | The demo bucket holds synthetic files and is rebuilt from the seed | Environment key. Never used in production, which refuses it (ADR-0012) | **None.** No RPO or RTO is promised for a demo. No client data may ever enter it |
| **client production, Tier S** | D2 and D3 | D4 | D5 | Spec 01 numbers (D6) |
| **client production, Tier G** | D2 and D3 plus an in-country replica | D4 plus an in-country second site | D5 | Spec 01 numbers also hold when a whole site is lost (D6) |
| **reference** (AWS `me-central-1`) | RDS PITR and AWS Backup as in ADR-0009, mapped to the D2 contract | S3 as in ADR-0009 | KMS | Tier S only. AWS has one UAE region, so it cannot give Tier G |

Neon facts for the demo (Neon documentation, accessed 2026-12-07):

- Instant restore reverts a branch to any point inside the **history window**. It overwrites all databases on that branch and keeps the pre-restore state as an automatic backup branch.
- The history window is 6 hours on the Free plan (capped at 1 GB of history), 1 day by default and at most 7 days on Launch, and 1 day by default and at most 30 days on Scale. A longer window costs more storage.
- Branching creates a copy-on-write clone, which a demo can use for "reset to a known state".
- Neon documents `pg_dump` and `pg_restore` and a GitHub Actions recipe for scheduled dumps to S3 as the way to get backups outside Neon. We do not need that for a demo, which holds nothing worth keeping.
- A branch and its parent can generate the same sequence values, so a demo branch is never merged back.
- **Limits that matter for us.** Instant restore is not supported on a branch created from a snapshot restore. A database restore does not revert Neon's object storage or functions, because they are not part of the database timeline. The demo therefore never relies on a restore to undo file changes: the seed rebuilds both.
- Which Neon plan the demo uses, and its price, are not decided here. **Whether Neon restore also covers roles created with SQL is UNVERIFIED**: the demo smoke test re-checks `rolbypassrls` after any restore.

### D2. PostgreSQL: point-in-time recovery for client production

The contract the target must meet. How it is met differs per target, and the conformance run proves it.

| Item | Rule |
| --- | --- |
| Mechanism | Continuous WAL archiving to an object store, plus base backups. PostgreSQL's own mechanism: `wal_level` at `replica` or higher, `archive_mode` on, and an archive command or library. Base backups with `pg_basebackup` or a tool built on it (PostgreSQL documentation, chapter on continuous archiving and PITR) |
| Where it is met | **Managed services** (RDS, Azure Database for PostgreSQL, OCI): the provider's PITR, with its retention set to the window below, plus our own logical export (D3) because a provider's backups usually die with the account or instance. **Self-run PostgreSQL** (VMs, OpenShift, a client data centre): a backup tool with a repository on S3-compatible storage. **pgBackRest** is the reference tool. It supports S3-compatible repositories, several repositories at once (needed for Tier G) and client-side repository encryption (`aes-256-cbc`), per its documentation. Barman or CloudNativePG's backup are acceptable if they meet this table |
| Backup shape | Weekly full backup, daily differential or incremental, WAL continuously. `archive_timeout` of 60 seconds, so an idle database still ships a segment each minute |
| Window (PITR reach) | **14 days for Tier S** (as ADR-0009). **35 days for Tier G**: a defect found at a month-end review still has margin. These are product defaults, not legal figures |
| Encryption | The repository is encrypted **client-side** before upload, with a repository key held through the key-management port and escrowed (D5). Provider-side encryption (SSE-KMS) is a second layer, not a replacement. **pgBackRest reads a static repository passphrase from its configuration** (`repo-cipher-pass`), so a small wrapper starts the tool: it fetches the passphrase through the key port at run time, hands it over in the process environment or a private file on a memory-backed volume, and never writes it to the image, the repository or a log. **Rotation means a new repository or stanza**: the passphrase of an existing repository cannot be changed in place, so a rotation starts a new full backup chain under the new passphrase. The old repository stays readable, with its passphrase kept as a retired key (D5.3), until its last backup expires |
| Separate failure domain | The repository lives in a **different account, project or site** from the database's own storage, with write-only credentials for the database host. A database host that is compromised cannot delete its backups |
| Write protection | The repository bucket uses object versioning and a retention lock sized to the window, in the strongest mode the target supports and the tool tolerates (D4). Whether the chosen tool tolerates a locked repository, because its expiry step deletes files, is **UNVERIFIED**. The conformance run proves it. If it fails, the fallback is the separate account plus a delete-denying policy, recorded in the deployment sheet as a known weaker control |
| Monitoring | Alarm when WAL archive lag exceeds 5 minutes (warning) or 10 minutes (page), **on the primary repository and, for Tier G, separately on the second-site repository** (so the 15-minute site-loss RPO is never the alarm threshold itself), when any archive command fails, when the latest successful base backup is older than 36 hours, and when the database disk passes 70%. A failing archive makes PostgreSQL keep WAL and can fill the disk, so these alarms are part of the control |
| Restore target | Always to a **new** instance. Restoring over the live one is refused by the runbook, so evidence is never destroyed |
| Roles | Roles are cluster objects. The bootstrap job (ADR-0009) creates `pm_migrator`, `pm_app` and the Keycloak role. A restore runs the bootstrap first, then checks `pm_app` has no `BYPASSRLS`, is not the owner and has no DDL rights |
| Schema level | Migrations are forward-only (Standards section 8). A restore uses an image at or above the backup's migration level. Downgrades are not supported, so a bad migration is recovered by restoring to just before it and re-applying a corrected one |

### D3. PostgreSQL: periodic logical exports

A physical backup can carry a silent corruption forward and can only restore the same major version on a compatible platform. A logical export covers both and is what makes a provider change possible (question g).

- `pg_dump` in custom format (`-F c`) per database, **weekly** and **before every migration release and every major PostgreSQL upgrade**. It uses the direct connection, never a pooler (ADR-0012 and Neon's guidance).
- Written to the same repository class as D2, encrypted the same way, kept **8 weeks** for Tier S and **13 weeks** for Tier G.
- Each export is restored into a scratch instance on the lowest PostgreSQL version we support, by the drill (D8). An export that was never restored is not counted.
- The export excludes cluster roles. Roles come from the bootstrap job.
- **What it is not:** it is not the long-term archive. Records are retained in the live database and in the tenant export (D9), not in a pile of old dumps.

### D4. Object storage: versioning, write-once, replication

Objects are content-addressed and immutable (ADR-0007), which makes replication safe: a stored object is never rewritten.

| Control | Rule |
| --- | --- |
| Versioning | On, for every bucket that holds tenant data. Object Lock needs it (AWS documentation) |
| Noncurrent versions | Kept 30 days after replacement, then expired by lifecycle. The 30-day soft-delete restore window of spec 01 section 8 is a database state, and this keeps a mistaken overwrite or delete recoverable at the storage layer too |
| **Audit anchors and restore records** | Written to a **compliance-mode** locked bucket (nobody can delete or shorten, including the account root, per AWS documentation). They hold hashes and ids only, so irreversibility costs nothing and erasure is not affected (D-14). **Retention is chosen deliberately: 13 years per object.** Audit retention is the longest of 10 years, the project's `retention_floor_until` and any legal hold (D10.2), and the longest floor in the product is 13 years from handover. A compliance lock cannot be shortened, so the lock is set to the longest period any tenant can need, from the day the anchor is written. An anchor outliving a shorter-retention tenant costs a few kilobytes and carries no personal data. A hold that outlasts 13 years is covered by the database, which is the authority, and a new anchor is written for the same chain head |
| **Per-tenant escrow entries** | The escrow-wrapped DEK set (D5.2) lives in a **separate governance-mode bucket**, one object per tenant, so that erasure is possible (D10.4). Only the purge role holds `s3:BypassGovernanceRetention` and the legal-hold actions. Every other principal, including account administrators, gets an explicit deny in the bucket policy |
| **Published and signed documents** | Protected by an **integrity hold**: the S3 Object Lock *legal hold* flag, which has no expiry. Only the dedicated purge role holds `s3:PutObjectLegalHold`, so it alone can place or remove the flag. Every other principal gets an explicit deny. Not compliance mode, because compliance mode cannot be undone before its date and would block offboarding and lawful erasure |
| **Documents under a tenant legal hold** | The platform sets the same legal-hold flag on every version of every object the hold covers, through an idempotent job that runs as the purge role's hold function. The database hold is the authority (spec 01 R-16, AC-19). The flag is a second barrier |
| Backup repository | See D2. Compliance mode is allowed only if the whole window can be written off for erasure requests. Otherwise governance mode, with the bypass right held only by the client's break-glass role |
| Replica | A second copy in a **different account or site, inside the UAE**: provider-native replication where it exists (same-region replication to another bucket in another account), or a tool-driven mirror. Amazon S3 documents that replication applies the source object's Object Lock retention to the replica. **Whether it also carries legal-hold flags is UNVERIFIED**, so the hold-apply job sets the flag on the replica itself and the manifest audit checks both copies. Tier G puts the second copy at the DR site. Replication lag alarm at 15 minutes. Cross-border replication is forbidden (ADR-0005, L-020) |
| Manifest audit | Weekly job compares the database's list of document versions (hash and size) with the primary bucket and the replica, **by listing**, without reading content. It reads and hashes a random 1% sample (at least 1,000 objects) from each. Any missing or mismatched object is an alarm and is repaired from the other copy |
| Targets without object lock | WORM is a portability-contract capability (ADR-0012). A target that fails the WORM check is not offered for production. Whether each UAE provider supports legal-hold semantics, and in which regions, is **UNVERIFIED** in the matrix and is checked in the conformance run |

Object Lock availability in `me-central-1` is still an ADR-0009 staging step (step 4). This ADR does not change that.

### D5. Keys: loss impact, escrow, rotation and restore order

**Lost keys mean lost data.** The design has to survive the loss of a KMS key, a KMS account, a key custodian and the database at the same time, without letting any one person decrypt everything.

#### D5.1 Keys by what their loss costs

| Key | Loss means | Rule |
| --- | --- | --- |
| **Master key** per deployment (D-07). Wraps tenant data keys (DEKs) | Every encrypted column and the repository key stored under it is unreadable. **Permanent data loss** | Escrowed (D5.2). Deletion-protected. A retired version is kept until every backup that could need it has expired (D5.3) |
| **Tenant DEKs**, wrapped in PostgreSQL | One tenant's encrypted fields are unreadable | Backed up with the database. Escrow-wrapped copies kept (D5.2) |
| **Backup repository key** | Every backup is unreadable | Held in the key-management port. Escrowed. It is the first item of the bootstrap set (D7) |
| **Audit anchor and document signing keys** (D-08) | New anchors and signatures cannot be made. Old ones stay verifiable if the **public** keys are kept | Public key history is written to the locked bucket at every rotation. Private key loss triggers a new key and an audit event, not data loss |
| **Export signing key** | Cannot sign new export manifests | Same as above |
| **Session key** (ADR-0011) and **event envelope HMAC keys** (ADR-0013) | Everyone signs in again. In-flight envelopes fail verification and are republished | **Not escrowed.** Regenerate on loss. This is by design |
| **Keycloak realm signing keys** | Tokens already issued stop verifying. Users sign in again | In the Keycloak database, so recovered with it. Realm export kept with the logical export |

#### D5.2 Escrow

- **Cloud KMS keys cannot be exported.** AWS states KMS never deletes a key unless it is scheduled for deletion and a mandatory waiting period passes. We therefore protect the key itself (dual control for disable and schedule-deletion, alarm on any such call, an explicit deny in policy for the application roles) **and** keep an independent way to recover the data keys.
- **Escrow-wrapped DEK set (mandatory in production).** At key creation and at every rotation, each tenant DEK is also wrapped to an **escrow public key** using a vetted scheme (HPKE, RFC 9180, or RSA-OAEP from a reviewed library). Each tenant's entry is written as its own object to the **governance-mode escrow bucket** (D4), never to the compliance-locked anchor bucket, so a tenant's entry can be deleted at offboarding (D10.4). The escrow **private key** is generated offline at a key ceremony and split with Shamir's secret sharing, **3 of 5** by default, among named custodians. It is never stored online.
- **Custodians.** At least three of the five hold shares for the **data controller** (the client). At most one share is held by us. We alone can never decrypt, and the client can always recover or leave. Each share is held by a named person, recorded in the deployment sheet, and reconfirmed at the yearly ceremony dry run (D8).
- **Self-run key managers (Vault, OpenBao, an HSM).** Also keep the product's own backup of the master key: Vault or OpenBao unseal shares and storage snapshots, or the HSM vendor's key backup, in a separate location. The escrow-wrapped DEK set still applies, so a failed key manager is a restore, not a loss.
- **A government client** that keeps its own HSM or Vault (ADR-0012) runs the same escrow with its own custodians. Our code never sees the escrow private key.
- **Key canary.** Each tenant gets a canary row at creation: a known plaintext encrypted under its DEK. A restore decrypts every canary. This proves "the right key is present" without reading real data.

#### D5.3 Rotation

- The master key and the tenant DEKs rotate on a schedule (default: master key yearly, DEK on the tenant's request or after a suspected compromise) and on demand. Rotation **adds a new key version and re-wraps lazily**. It never re-encrypts the data in one step.
- **A retired key version stays usable until every backup that could need it has expired**, that is the longest window (35 days for Tier G) plus the logical export retention (13 weeks), plus 30 days margin. A retirement job refuses earlier.
- Whether a ciphertext made before a rotation still unwraps after it depends on the provider. We do not rely on the provider's wording: **the conformance run wraps with the old version, rotates, and unwraps**, and a target that fails is not offered.
- Rotation writes an audit event with key ids, never key material.
- **What the code implements (P-KEY, `apps/api/src/platform/crypto/`).** There is **no tenant-level data key**: the D5.1 "tenant DEK" row is realised as **per-person data keys**, wrapped by the deployment's master key, with the tenant, the person and the key id bound into the wrap context (a wrapped key copied to another person, tenant or version fails to unwrap). Both rotations above are lazy: `KeyPort.rewrapDataKey` plus `PersonDataKeys.rewrap` move a person's keys to the current master key without touching any ciphertext, and `PersonDataKeys.rotate` starts a new data-key version (new writes use it, the envelope names its key, so older values stay readable). Tenant offboarding (D10) destroys every person row of the tenant, and erasure of one person tombstones every version of their key. The tombstone is one-way in the database. The escrow-wrapped DEK set and the canary row of D5.2 are not part of this slice.

#### D5.4 Restore ordering

A restore needs things in this order. The runbook and the restore tool follow it (D7 uses it).

1. The **bootstrap set** is reachable: the escrow shares (only if the key manager is lost), the backup repository key, and the deployment's non-secret configuration from git.
2. The key manager is reachable and **every key version named by the backup's key table is enabled**.
3. The database is restored to a new instance.
4. DEK unwrap and canary checks pass for every tenant.
5. Only then do objects, the application and the rest come back.

### D6. Recovery targets as numbers

**Contract numbers are those of spec 01.** The design targets are tighter, so a normal drill passes with room. Every number is a target to be **measured** in a drill. A number that has not been measured is not a promise.

| Scenario | Tier S (R1 pilot, private clients) | Tier G (government, in-country DR) |
| --- | --- | --- |
| S1. Process, container or node failure | RPO 0, RTO 15 minutes | RPO 0, RTO 15 minutes |
| S2. Loss of a zone or a database host, with a standby in another zone | RPO 1 minute or less (0 with a synchronous standby), RTO 30 minutes | Same |
| S3. Logical damage: bad migration, mistaken delete, ransomware, operator error. Restore to a chosen time | **RPO 5 minutes** to the chosen point (contract 15), **RTO 4 hours** | **RPO 5 minutes, RTO 4 hours** |
| S4. Loss of the whole site or region | **Not covered.** Recovery waits for the provider. No RPO or RTO is promised. Accepted only if the owner answers business question 1 "yes" | **RPO 15 minutes, RTO 4 hours**, restored at the second in-country site. Design target RPO 5 minutes, RTO 2 hours |
| S5. Loss of the master key or the key manager | Recovery from escrow: **RTO 24 hours** (needs 3 custodians) | Same, **RTO 24 hours** |
| S6. Planned move to another provider or host | Read-only cut-over: RPO 0, RTO 1 day, from the logical export and objects | Same |
| Objects (all scenarios) | Replica lag alarm at 15 minutes. Recovery follows the database | Replica at the DR site |
| Valkey | Not backed up. Empty at start. RTO 15 minutes. Work is rebuilt from PostgreSQL (D11) | Same |

#### D6.1 RTO budget for S3 (the 4-hour case)

The budget shows where the time goes, so a drill can show which step breaks it. The sizes are the planning assumptions of ADR-0009 (about 500 GB database) and are **UNVERIFIED** until the pilot.

| Step | Budget |
| --- | --- |
| Detect, decide the restore point, approve (two people) | 30 minutes |
| Provision a new instance and restore the base backup | 90 minutes |
| WAL replay to the chosen time | 30 minutes |
| Verification (D8 checks C1 to C10) | 45 minutes |
| Cut-over and smoke test | 15 minutes |
| Margin | 30 minutes |
| **Total** | **4 hours** |

If a drill's provision-and-restore step passes 2 hours, the deployment adds a **continuously restored standby** (a warm copy rebuilt from the archive), and the ADR is revisited.

#### D6.2 What "in-country" means for each hosting answer

Both the primary and the recovery copy must be in the UAE, together with their backups, logs and keys (ADR-0005, L-020). A cross-border copy is never an option, however attractive for recovery.

| Hosting answer (question g) | In-country DR means | Tier |
| --- | --- | --- |
| **g1. The client runs it in its own cloud or data centre** | The client names two UAE sites in the deployment sheet. The conformance run and the drill restore **at the second site**. A client with one site gets Tier S only, written into the contract | S, or G if two sites |
| **g2. We run it in a UAE environment we operate** | We need two UAE sites. **AWS cannot provide this** (one UAE region). Azure UAE North plus UAE Central, or Oracle UAE East plus UAE Central, or a local provider with two sites (**UNVERIFIED**: ask the provider). A pair across two providers is allowed: because a managed database cannot replicate to another provider, the second site is a **warm standby rebuilt continuously from the archive** (slower, so its RTO is measured, not assumed) | S on AWS. G on a two-site pair |
| **g3. It depends on the client** | The deployment sheet records the answer per client. The code and the Helm chart are the same | Per client |

### D7. Restore procedure and the audit chain

The runbook is a script, not prose, so it is the same in the drill and in an incident. Two people approve starting it. It records every step as a structured log line with a restore id (Standards section 5).

1. Freeze writes (the application is taken out of service) and record the incident reference.
2. Write a signed **restore record** to the locked bucket **before** anything is restored. It holds the restore id, the chosen target time, the backup label, the reason, and the identities of both approvers. This record is what lets the audit verifier explain a gap afterwards.
3. Follow D5.4 (keys first), then restore PostgreSQL to a new instance at the target.
4. Run the bootstrap role check, then the checks C1 to C10 below.
5. Re-apply the **erasure ledger** (D10), so a person or tenant erased after the backup does not reappear.
6. Start Valkey **empty**. Replay from the outbox exactly the rows that **have no inbox entry**, inside the outbox's 14-day retention and the inbox's 35-day memory (ADR-0013). Consumers are idempotent, so a repeat does nothing. There is no fixed "target minus N hours" window: the inbox, restored with the database, says what was already applied.
7. Restore objects from the replica for any version the manifest shows missing.
8. **Reconcile side effects of rolled-back state.** The restore rewinds the database, but emails, push notifications, chat deliveries and any feed to an authority already left the system. The runbook lists them from the outbox and delivery logs for the lost range `(T, failure]`, and for each one decides: send a correction, or mark it as superseded. Affected users get one plain notice that some recent changes may need to be entered again, with the time range. A message about a record that no longer exists is withdrawn where the channel allows it.
9. Run the smoke test, then open the application and write a `restore.completed` audit event with the measured RPO and RTO.

#### D7b. Restoring one tenant without touching the others

A restore of the whole instance rewinds **every** tenant on it. When only one tenant suffered logical damage, the instance restore is the wrong tool (threat model T-44 and ST-25). The procedure is a ticketed break-glass operation (T-27), approved by two people:

1. Restore the instance to the chosen time into an **isolated environment**, in an isolated account with no route to development or staging. It is destroyed after use. This is the D7 restore, run on the side, so the live database is never overwritten.
2. **Export only that tenant's rows**, filtered by `tenant_id`, from the isolated copy, in the D9 package format. The export runs under RLS as `pm_app` with that tenant bound, or as a registered export role. **Never a superuser session**, which ignores RLS and could carry another tenant's rows (T-44).
3. **Import into the live database** through a reviewed procedure that **inserts missing rows only** and never overwrites another row. The import runs as a registered role, never as a superuser. Rows that exist in live and not in the export are kept.
   - **Conflicts.** A live row with the **same id and different content** is **skipped and reported as a conflict**. It is replaced only if the ticket names that exact row for replacement, and **never on audit, chat or any other insert-only table**.
   - **One transaction per tenant.** Each tenant's import runs in a single transaction, so a hash-mismatch stop (rule 4 below) rolls that tenant's import back completely.
4. **Audit and chat rows keep their original hashes, and live rows are never overwritten.** The import does not recompute them. The audit log is append-only, so the live database normally still holds every audit row for the tenant, and the isolated copy holds only a prefix of it. The **import policy for audit and chat rows** is therefore:
   - **Insert only rows whose position is missing in live.** For the audit log the position is `(tenant_id, seq)`. For chat it is the conversation and its `seq` (ADR-0020).
   - **Seq collision rule.** If the live database already has a row at that position with the **same hash**, the import skips it. If it has a row with a **different hash**, the import **stops, imports nothing more for that tenant, and raises a tamper alarm**: two histories exist for the same position, which a restore must never resolve by choosing one.
   - Imported rows fill gaps only, so the per-tenant chain stays continuous and the verifier still passes. No row is renumbered, and no rows are appended with a new `seq` that would pretend to be original.
   - A `restore.imported` audit event in the **live** chain records the restored time range, the source chain head, the number of rows imported, skipped and refused, and the approvers, so the join between the two chains can be checked later by the verifier.
5. **Money stays classed (leader ruling R7, L-039).** Anything derived from a CON record keeps its `contract_id` and the `contract_party` policy (ADR-0005 Amendment 4, PR #62). A tenant export or import run on a user's behalf contains CON rows only for contracts that user is party to. A break-glass import by the approvers moves CON rows only as part of the ticketed tenant scope, and is audited with contract ids and counts, never amounts.
   - **How CON rows are written.** `pm_app`, bound to a tenant, **cannot** write CON rows under the CON restrictive policy, and a superuser session is forbidden. The import therefore runs as a **registered import role**, `pm_restore_import`. It is created by the bootstrap job, has `INSERT` on the registered tenant tables, and `UPDATE` only on the registered tables that allow a ticketed replacement. It has **no `UPDATE` on `audit_event` or on chat messages**, no `DELETE`, no DDL and no `BYPASSRLS`, and is subject to RLS: its policies allow a write only when the transaction names the ticketed tenant, and a CON row only when the import's ticket lists that `contract_id`. It is **listed in the RLS fitness registry** as an allowed non-`pm_app` writer, with its table and policy list, so a new tenant table that it can reach fails the build until a person reviews it.
   - **Mutation tests (slice 4).** The test suite breaks each guard on purpose and expects a failure: removing the tenant-binding clause lets a write to another tenant through, and the C11 hash check fails. Removing the ticket's `contract_id` clause lets a CON row of an unlisted contract through, and the CON test fails. Granting `DELETE`, `BYPASSRLS` or `UPDATE` on `audit_event` or chat messages to the role fails the fitness registry check. A conflicting live row is left unchanged and reported, a same-id row on an insert-only table is never replaced even when the ticket names it, and a hash mismatch rolls the whole tenant import back. Using `pm_app` for the import fails with a CON policy violation, which proves the role is needed and the policy is not weakened for it.
   - Until the `CON` class and `contract_party` policy land on `main` (PR #62), the role and its tests are written against the policy's documented shape, and its CON clauses are enabled when it merges.
6. Run check **C11** (below) and the checks that apply (C3 to C6, C9, C10) on the live database before closing the ticket. The isolated copy is deleted and the deletion is recorded.

**Audit chain after a restore.** A restore to time T drops audit events after T from the database, while the daily anchor may name a chain head later than T. The verifier treats "anchor newer than the restored chain" as **explained** only when a signed restore record covers the gap. Without one it is a tamper alarm. Events between T and the failure are lost: RPO is the honest bound, and the WAL archive makes it minutes, not a day. The same rule covers the chat chain (hourly `chat.chain_anchored` events).

### D8. Restore drills and evidence

**A backup is not proven until it is restored.** Three loops, each with evidence.

| Loop | When | Where | What |
| --- | --- | --- | --- |
| **Round-trip test in CI** | Nightly on `main` and before every release tag | CI, with Postgres and an S3-compatible container, synthetic data only | Our backup scripts, the archive settings, a restore to a target time, the role check, a key canary and a manifest check, all end to end. Tests our code, not the client's infrastructure |
| **Monthly restore verification** | Monthly, automatic | Each deployment, into a scratch instance, then destroyed | Restore the newest backup and a random earlier point. Run checks C1 to C10. Write one `drill-result.json` |
| **Full drill** | **Quarterly** (spec 01), led by a person and timed | The deployment's **real target**. Tier G restores at the second site at least once a year | Scenario S3 every quarter, **including a single-tenant restore and import (D7b) on synthetic multi-tenant data, checked by C11**. S4 yearly for Tier G. S5, a key-escrow recovery in a scratch environment with the custodians, yearly. Also after a PostgreSQL major upgrade, a change of backup tool or KMS, and for each new target's conformance run |

**Checks the verifier and the drill run (C1 to C10 on every restore, C11 after a single-tenant import):**

- **C1.** The restore completes to the latest point and to a random point inside the window. Elapsed times are recorded.
- **C2.** `pg_amcheck` finds no corruption (the quarterly drill and the CI fixture. On a large database the monthly run checks a sample).
- **C3.** Tenant isolation holds: `pm_app` has no `BYPASSRLS` and is not the owner, and the RLS fitness test passes on the restored database.
- **C4.** The audit chain verifies for every tenant, or each gap is explained by a restore record.
- **C5.** The chat chain verifies (ADR-0020).
- **C6.** Every tenant key canary decrypts.
- **C7.** The object manifest agrees with the primary and the replica (D4).
- **C8.** The migration level matches, `/healthz` and `/readyz` pass, and the smoke test passes.
- **C9.** Anchor comparison: the newest locked anchor for every tenant is not ahead of the restored chain, or a restore record explains it.
- **C10.** The erasure ledger has zero pending entries after re-application, and every legal hold still blocks purge.
- **C11.** After a single-tenant import (D7b), every **other** tenant's rows in the live database are byte-identical to a hash taken just before the import. The check hashes each other tenant's rows per table in a consistent snapshot, before and after. It also asserts, for the imported tenant, that no live row changed except rows the ticket named for replacement (none on insert-only tables), and that a forced hash mismatch leaves the tenant's rows exactly as before.

**Evidence recorded.** A machine-readable `drill-result.json` (scenario, backup label, target time, start and end, **measured RPO and RTO**, each check's result, tool versions, approver ids, deviations) and a short human report. For the reference and demo environments the report goes under `docs/operations/drills/` in this repository. For a client deployment it stays in the client's evidence store, and the JSON summary is shared under the supplier security pack (GOV-07, GOV-13). No tenant data appears in either.

**Failing a drill.** A missed RPO or RTO, a red check, or an unrestorable backup is an incident-class finding with an owner and a 14-day fix, followed by a repeat drill. No government client goes live without one passing drill on its real target. No new tenant is onboarded onto a deployment whose failed-drill finding is older than 30 days.

### D9. Tenant data export

An export is how data leaves the platform: at project close (to the host, L-042, L-043), at tenant offboarding (to the tenant's administrators) and for a legal request. It is also the exit plan for question g.

**Who receives what.**

- **Project close:** the package goes to the **host** of the project, the consultant or the project owner (L-043). The host's right is the platform's record of the project. It is a decision for the host, not for us, whom to share it with.
- **Other parties** may request an **organisation export** of the records they own or hold a grant on (the GRT and PRV classes of ADR-0005). It runs under the requester's policy view, with the same permission checks as the screen. **Money keeps its class (leader ruling R7, L-039):** anything derived from a contract-scoped (CON) record is CON, with its `contract_id` and the `contract_party` policy (ADR-0005 Amendment 4, PR #62). An export run on a user's behalf contains CON rows only for contracts that user is party to, so a consultant's package holds no subcontract prices. It cannot include another party's private records or fields the requester may not see. S2, S3 and S4 fields are included only if the requester holds the permission, and follow the tenant classification ceiling (`docs/security/data-classification.md`, PR #53).
- **Tenant offboarding:** the tenant administrators receive the whole tenant.
- Permission names, proposed for the spec 01 catalogue follow-up: `project:export_archive`, `organisation:export` and `tenant:export`. Each export is two-person approved when it covers more than one organisation's records, as chat export already is (ADR-0020 D8).

**Format: the export package, version 1.**

```text
export-<tenant>-<project|tenant>-<utc-date>/
  manifest.json          schema version, tenant and project ids, created time (UTC), tool version,
                         row counts per entity, SHA-256 of every file, hold list, audit and chat chain
                         heads, the key-history and anchor references
  manifest.sig           detached signature over manifest.json (key port sign, export signing key)
  keys/public-keys.json  public key history: export, audit anchor, document signing
  data/<entity>.jsonl    one canonical JSON object per line, per entity. UTF-8, UTC times,
                         lowercase UUIDs, money as minor units and a currency (glossary C-33)
  registers/             human-readable registers as PDF and CSV (document generation, ADR-0017)
  files/<sha256>         original files, content-addressed, with their versions
  documents.jsonl        which file is which document, revision, status, name, links to records
  markups/<revision>/    markup layers as JSON, and the flattened PDF per revision
  stamps/                stamp definitions (image hashes), and every stamp application
  chat/                  the ADR-0020 e-discovery package for the covered conversations
  audit/                 audit events (ids and hashes only) and the locked anchors that cover them
  ai/                    AI hint records: ids and metadata only. Never hint text, never document content
  blockers.jsonl         cross-party blockers with parties, states and dates
  README.txt             how to read, verify and re-import the package (bilingual)
```

**Completeness is checked, not assumed.**

- The export reads one **consistent snapshot** of the database (`REPEATABLE READ`, or an exported snapshot), so the counts agree.
- Every table in the table-class registry (ADR-0005 amendments, PR #42) must have an exporter or a written exclusion with its reason. **A fitness test fails the build** when a new tenant table has neither. A new module cannot ship data that the export forgets.
- The job compares each entity's exported count with `count(*)` under the same snapshot, and checks that every document version referenced by any row has its file in `files/` with the matching hash. A mismatch fails the export and nothing is delivered.
- The delivered package is **verifiable offline**: anyone with the public keys can check `manifest.sig`, every file hash and the anchors.
- **Signing.** The manifest is signed with the export signing key (D5). An audit event `tenant.exported` records the manifest hash and the approvers. A second, external timestamp (RFC 3161) is an option for a client who asks (D-09).
- **Delivery.** Through the ADR-0007 download rules: short-lived signed URL, audited. The package is encrypted at rest. A tenant at the `SENSITIVE` classification ceiling gets S3 and S4 fields only if it enabled them.
- **The platform operator has no export path of its own** (as chat, ADR-0020 TB7). An operator who must produce data does so through the tenant's administrators.

### D10. Offboarding, retention, legal hold and erasure

#### D10.1 Project lifecycle after handover

```text
active -> handed_over -> closed -> archived (read-only) -> purge_eligible -> purged
            |                         ^                        |
            +---- legal hold at any point stops anything after "archived" ----+
```

The state names are an outline for the spec 01 and spec 04 follow-up. Depending on owner question l (whether the defects liability period, final account and bond return stay in the app), the lifecycle may need a `defects_period` state between `handed_over` and `closed`. `handed_over` records the **handover date**, which starts the legal clock. `closed` means the close export was delivered to the host. A closed project is read-only (spec 01 shows "Closed: read-only, retention clock starts").

#### D10.2 Retention floors

Two retention rules apply, and the longer one wins. Both are **product defaults, not statements of law**. Counsel confirms (business question 4).

| Record set | Default retention | Basis |
| --- | --- | --- |
| **Handover record set**: design and approved drawings, as-built, material approvals, inspections, NCRs, test results, handover documents, approvals and the chat and markups attached to them | **13 years from the recorded handover date.** A tenant may lengthen it, **never shorten it** | The 10-year joint liability of contractor and engineer runs from handover to the employer (Civil Transactions Law, Federal Decree-Law No. 25 of 2025, Art. 821(3)). A claim must then be brought within 3 years of the collapse or the discovery of the defect (Art. 824), so a claim can be filed up to about 13 years after handover. Contracts signed before 1 June 2026 probably stay under old Arts 880 to 883, with the same periods. All from `docs/product/research/regulatory-verifications.md` item 1. The pre-June-2026 reading is **not verified** and needs UAE counsel |
| **All other project records** | **10 years after project closure** (spec 01 section 7 note), tenant policy may change it | Product default |
| **Audit log** | **The longest of 10 years (spec 01), the project's `retention_floor_until`, and any legal hold.** Not a flat 10 years: an audit trail must outlive the records it proves. Append-only | Spec 01, and the floor above |
| **Anything on a legal hold** | Until the hold is lifted | Spec 01 R-16 |

The floor is stored per project as `retention_floor_until`, computed from the handover date. **The purge job refuses to purge before it**, and refuses while any hold applies. No rule in this ADR lets a user mark the guarantee waived or capped (research item 1, Art. 823).

#### D10.3 Legal hold, now including chat

- A hold names a project, a record set, a conversation or a user within a project. It blocks purge, tombstone purge and revision purge for everything it covers, **including messages and records not yet created**, and it survives the end of the project. This extends spec 01 `document:legalhold` and the chat hold of ADR-0020 D8 to every data type in the inventory above: records, chat (messages, revisions, attachments), markups, stamp applications, AI hint records and blockers.
- The database hold is the authority. The object store flag is a second barrier (D4).
- **A hold never extends backup retention.** Backups are operational, short and rolled forward by time. The live database and the export are the archive. A record held for six years is in the live database for six years.
- Placing and lifting a hold are audit events with ids only.

#### D10.4 Offboarding and deletion

- **Archive first.** A closed project stays archived (read-only, cold storage tier, ADR-0007 lifecycle) for its retention period. This is the normal end state, and it is what the host pays for.
- **Early deletion** is possible only for records **outside** the floor and any hold. Inside the floor it needs the host's administrator plus a second approver, a written reason and a **hash-verified export receipt**, that is, the host confirmed that the downloaded package matches the manifest hash. The platform is a processor: the legal duty to keep the records sits with the host, and the receipt is the evidence that the host holds the copy. For government tenants this override is **off by default**.
- **The purge** runs as a dedicated database role and a dedicated object-store role, under dual control. It deletes rows, all object versions and delete markers, and removes the integrity hold on each object just before deletion. It then **destroys the tenant's wrapped DEKs in the live database and deletes the tenant's escrow entry** from the governance-mode escrow bucket (D4, using the purge role's bypass right).
- **What this does, and does not, achieve.** This is **crypto-shredding with a delay, not instant erasure.** Backups that still hold the tenant's wrapped DEKs, and the retired master-key versions needed to unwrap them (D5.3), can still decrypt the tenant's encrypted S3 and S4 fields until the last such backup expires (at most 35 days, or 13 weeks for a logical export, plus the repository's own expiry). Non-encrypted fields remain in those backups until they expire. **Erasure is complete when the tenant's escrow entry is deleted and the last backup holding its wrapped DEKs has expired.** The signed purge record (erasure ledger, below) states that date, computed from the backups' expiry times at purge time, so the tenant and counsel can see exactly when it is complete.
- **Requirement on the audit-log migration: the audit table must be partitioned per tenant, without reopening the tamper path that `0002_audit_event.sql` closed.** Converting a populated table later is hard, so this is a requirement now. Main's `0002` creates `audit_event` as an **ordinary, unpartitioned table**, so it does not meet it yet. **Follow-up:** a new forward-only migration, numbered next after main's latest at the time, which is slice 7's first task. It must:
  - **Convert** `audit_event` to `PARTITION BY LIST (tenant_id)`, with one partition per tenant created by the tenant-creation function. The primary key becomes **`(tenant_id, id)`**, because PostgreSQL requires the partition key inside every unique constraint. `(tenant_id, seq)` stays unique.
  - **Refuse to run if `audit_event` already has rows.** The migration starts with a check that raises an exception on any existing row, so it can never silently drop or reshape evidence. It lands before any production data exists, when the table is empty everywhere.
  - **Re-create every control of `0002` on the parent and on each partition**, because they do not carry over by themselves. PostgreSQL clones **row-level** triggers from a partitioned table to its partitions, but a **statement-level trigger on the parent fires only for statements that name the parent**. `TRUNCATE` is a **statement-level event**, so a `TRUNCATE` aimed directly at a partition would skip the parent's trigger (PostgreSQL documentation, `CREATE TRIGGER`). So **every partition gets both the row trigger (blocks `UPDATE` and `DELETE`) and its own statement-level `TRUNCATE` trigger, each `ENABLE ALWAYS`**, and the same `REVOKE` and `GRANT` as the parent (`pm_app`: `SELECT`, `INSERT` only; nothing for `PUBLIC`). Whether a cloned trigger keeps the `ENABLE ALWAYS` state is not relied on: the migration sets it explicitly. RLS stays enabled and forced, with the same policies.
  - **A fitness test over `pg_inherits`** lists every child of `audit_event` and fails the build unless each has the row trigger, the `TRUNCATE` trigger, both `ENABLE ALWAYS` (`tgenabled = 'A'`), and the exact privileges of the parent. A **mutation test** creates a partition without the triggers and expects the test to fail, and truncates a partition directly and expects the refusal.
- **The audit log is append-only, and its triggers block row deletes and `TRUNCATE` for every role. This partition drop supersedes the retirement path that the `0002` comment describes** (a deployment migration that disables the triggers, deletes, and re-enables them). That path is withdrawn: disabling the triggers is never part of retirement. The default for tenant retirement, which slice 7 may refine but starts from, is a **per-tenant partition `DROP` in one transaction (no `DETACH`, because a detached partition is unprotected)**, with these rules:
  - It runs **only from the break-glass purge job**, through one function, under **two-person approval** with a ticket (T-27).
  - **Ownership.** Dropping a partition needs ownership of it, so a function owned by a role that "owns nothing" would fail on every call. **`pm_migrator` owns `audit_event`, every partition, and the retire function.** The tenant-creation function, also owned by `pm_migrator`, creates the partitions. `EXECUTE` on the retire function goes to **`pm_retire` only**, and `pm_retire` has **no table privileges**. `pm_app` has no DDL and never will. A mutation test proves `pm_app` cannot drop or detach a partition, and another proves `pm_retire` cannot read or write `audit_event` directly.
  - **One `DROP`, no `DETACH`.** The function drops the partition directly, in one transaction, with a short `lock_timeout` and a bounded retry. **There is no detach step**, so a detached, unprotected partition never exists. (`DETACH PARTITION ... CONCURRENTLY` cannot run inside a function anyway.) The drop **briefly takes an `ACCESS EXCLUSIVE` lock on the parent table**, which blocks audit writes for every tenant for that moment. The short `lock_timeout` makes a busy system refuse and retry later, rather than stall audit writes.
  - **Enforceable approvals.** The function verifies **two approval rows** in a platform table, **`break_glass_approval`**. Each row is bound to a **ticket id, a tenant id, an action and an expiry**. The two approvers are **distinct identities and neither is the caller**. The caller's identity reaches the function as an **argument: the purge job passes the invoking identity id, which is the authenticated job principal and never a value the approver supplies**, and the function checks it against the approval rows that `pm_ops` wrote (it is neither approver, and the two approvers differ). That makes the distinct-approver rule testable, and the mutation tests below pass the same id as caller and approver to prove a refusal. Rows are written **only by a separate `pm_ops` role**, through the platform admin API with step-up authentication, **never by `pm_app`**. The table holds ids and times only, no tenant content. It is a **registered platform table, accepted as the fifth global table**. The five are: the **tenant registry, `identity`, `identity_tenant`, the project host index, and `break_glass_approval`**. **Follow-up:** the ADR-0005 Amendment 1 follow-up (the spec 01 and ADR-0005 table-class registry update) lists all five and records `break_glass_approval` with its reason: it holds ids and times only, and is written only by `pm_ops`.
  - **How the function reads the tenant's projects and holds (fail closed).** It takes the tenant as an argument, so it cannot rely on the transaction's tenant setting, and under `FORCE ROW LEVEL SECURITY` it would see zero rows of projects and holds. It therefore reads them through a **registered RLS policy `TO` its owner role (`pm_migrator`), keyed to the function's tenant argument** (for example through a transaction-local setting that the function sets from the argument itself, never from the caller). That policy is **part of the named exception** below and is listed in the fitness registry. **A tenant with no project rows, a `NULL` floor (`max(retention_floor_until)` over zero rows is `NULL`) or an unreadable projects or holds table is a refusal**, never a pass. A mutation test removes the policy and expects every call to refuse, and another gives a tenant with no projects and expects a refusal.
  - **Checks before the drop.** The function refuses unless all hold: both approvals are valid and unexpired; **the tenant's `retention_floor_until` has passed, taken as the maximum across all of the tenant's projects**; no legal hold is open; and **the `scope = tenant` erasure-ledger record exists**. A SQL function cannot read the bucket, so the purge job writes the signed ledger record first, then `pm_ops` records the object key and SHA-256 of that record on the approval row after confirming the object exists, and the function checks that reference. It also writes an **audit event, `tenant.retired`, in the platform audit chain** before the drop. That chain is the one under the **platform tenant id** (the reserved tenant that holds platform-level events), in **its own partition of `audit_event`**, and it is **never the tenant partition being dropped**. The function refuses a drop whose target is the platform partition. A failure of any step stops the drop.
  - **Named exception.** The function **takes the target tenant as an argument**. That is an **explicit, named exception to the no-tenant-argument rule**, registered in the fitness registry with this reason, and the function does nothing for a tenant the approvals do not name.
  - **Mutation tests** each must be refused: a **single approver**, the **same person twice**, an **expired approval**, a **missing erasure-ledger record**, a missing ticket, an open hold, and a drop before the floor.
  - **Routine subject-scope purges are not break-glass.** The purge of an expired staff document past its floor, or any other routine retention purge of one subject's records, runs as a **separate registered job role, `pm_retention_job`**. It is distinct from `pm_retire` and from the dual-control tenant retirement above. It has **a single control and is policy-driven**: the retention policy, not a person's approval, selects the rows. Each run is **audited** (ids and counts, never content). It purges only rows whose `retention_floor_until` has passed and that sit under **no legal hold**, and refuses anything else. It cannot drop a partition or touch the audit log. It is listed in the fitness registry with its tables and a mutation test: a row before its floor, a row under a hold, and a call aimed at `audit_event` are each refused.
  - **Partitions made outside the creation function.** A partition created any other way is caught by the `pg_inherits` fitness test. A **DDL event trigger** that refuses `CREATE TABLE ... PARTITION OF audit_event` outside the tenant-creation function is an optional second barrier, decided in slice 7.
  - **Partition count.** One partition per tenant is cheap for the pilot (tens of tenants per deployment, and one tenant per dedicated deployment, ADR-0012). A very large number of partitions slows planning and the parent lock. **The ceiling is a slice 7 decision**, to be set from a measurement. A hash sub-partitioning scheme is the fallback if a deployment holds thousands of tenants.
  - **No production data exists before slice 7 lands.** Until the partitioning migration is merged, deployments are demo or synthetic only, so the conversion never meets real audit rows.
  - The trigger on the parent keeps blocking `TRUNCATE` and row `DELETE` for every role. For a dedicated single-tenant deployment, **retiring the whole database** after export is the alternative.
- **The erasure ledger.** Before any purge or erasure, the job writes a **signed erasure record** to the locked bucket: tenant id, scope (tenant, project or subject), an opaque subject id, execution time, request reference. It holds **no personal values**. After any restore, the ledger is re-applied (D7 step 5), so an old backup cannot resurrect erased data. The ledger lives in the bucket, not in a database table, for two reasons: **a restore rewinds a database table, and the ledger must survive the restore** (it exists to be re-applied after one), and ADR-0005 Amendment 1 bans global tables beyond the five registered ones and cross-tenant reads. Whether an opaque identifier whose mapping was destroyed still counts as personal data is a counsel question.

#### D10.5 PDPL erasure versus the 10-year audit log

This is threat-model decision D-14, now with its mechanism.

- The audit log stores **ids and hashes only**, never personal values (spec 01 R-12). An erasure request therefore **never edits the audit log**.
- A data-subject request is met by **anonymising the user row** (ADR-0005 Amendment 1, PR #42) so a former member's messages and records show "former member". Personal fields go, and project records stay.
- Records that are project records under the retention floor or a hold **are not deleted** to satisfy an erasure request. The lawful middle is pseudonymisation of the author (the approach in ADR-0020 D8). **Which route PDPL requires is a counsel question.** The PDPL articles, deadlines and any government exemption are **UNVERIFIED** (GOV-15, GOV-16). **Counsel must confirm** before the first government pilot, and this ADR does not claim compliance.

### D11. Valkey: what is lost, and why that is acceptable

- **Lost on failure or restart without persistence:** queued and delayed jobs, BullMQ state, rate-limit counters and the browser sessions held in Valkey (ADR-0011). Client production runs Valkey with `noeviction` and persistence (ADR-0012), which shrinks the loss on a restart but is not a backup.
- **Why this is acceptable:**
  - Events are written to the PostgreSQL outbox in the same transaction as the business change (ADR-0013). Unpublished rows are never lost. Published rows within the 14-day outbox retention are replayed by `republish --since`, and the 35-day inbox makes the replay idempotent.
  - Browser sessions are destroyed and users sign in again. Their keys are wrapped in PostgreSQL, so a restart never orphans a session record (ADR-0011).
  - Rate-limit counters reset. For a few minutes the limits are as if no one had tried yet. This is a small, accepted weakening, and the proxy's own limits still apply.
- **Never restore Valkey from a backup after a PostgreSQL restore.** The queue would hold work that belongs to a database state that no longer exists. Start empty and replay from the outbox.
- **Requirement on every background job type:** it must have a database-resident source of truth and a reconcile command that re-enqueues it (for example, documents in `pending_scan`). A job that exists only in Valkey is a defect.

### D12. Who does what under owner question g

Behaviour is identical in code. Only the owner of each duty differs. The **deployment sheet** (a file in the runbook, filled in for each client) names a responsible party per line, and `backup.operator: client | vendor` in the Helm values decides only who receives alerts and evidence.

| Duty | g1. Client runs it | g2. We run it | g3. Per client |
| --- | --- | --- | --- |
| Provide images, Helm chart, runbooks, restore tool, conformance run, drill templates | **We do** | **We do** | We do |
| Run PostgreSQL, object store, key manager, networks | Client | We do (separate account per client, no standing staff access) | Sheet |
| Run backups and monitor alarms (D2, D4) | Client | We do | Sheet |
| Hold escrow shares (D5.2) | Client custodians (at least 3 of 5) | Client custodians hold at least 3. At most 1 is ours | Same rule |
| Run the monthly verification (D8) | Client IT, with our tool | We do | Sheet |
| Lead the quarterly drill and sign the report | Client, with our remote help on request | We do, the client attends and gets the report | Sheet |
| Run an incident restore (D7) | Client, with break-glass help from us if approved | We do, and the client approves the restore point | Sheet |
| Break-glass support access | Time-limited, approved and logged by the client (ADR-0012) | Time-limited, approved by two of our people, notified to the client | Sheet |
| Produce the exports (D9) | The host's administrators, through the product | Same. We never export for a tenant | Same |
| Evidence to us (supplier pack) | JSON summary of each drill | We keep it | Sheet |
| What we promise in the contract | The platform meets the D6 numbers **when the client runs to the runbook**. The client's own drill report is the evidence | The D6 numbers, backed by our drill reports | Sheet |
| Exit | Client already holds everything | We hand over a D9 export, the logical export and the object store, plus the escrow shares remain with the client | Sheet |

### D13. Failure modes

| Failure | Effect | Control |
| --- | --- | --- |
| WAL archive stalls (credentials rotated, bucket full, network) | RPO grows and WAL piles up on the primary, which can fill its disk | Lag and failure alarms, disk alarm, runbook, archive failure counted in the monthly check |
| Backup repository key lost | Every backup unreadable | Held in the key port, in escrow, first item of the bootstrap set (D5, D7), recovery tested yearly |
| Master key disabled or its schedule-deletion started | Encrypted data unreadable | Dual control, deletion alarm, deny policy, escrowed DEK set, retired versions kept while backups need them (D5.3) |
| Backups deleted by an attacker with database-host access | No recovery | Write-only credentials, separate account, retention lock, replica |
| Retention lock too long for an erasure duty | Data cannot be removed on request | Compliance mode only on hash-only buckets. Documents use legal-hold flags. Escrow entries use governance mode. Backups use short windows. Crypto-shredding completes when the last backup holding the wrapped keys expires |
| A partition created or restored without the audit triggers, or a `TRUNCATE` aimed at a partition | Audit evidence can be destroyed while the parent looks protected | Per-partition triggers and privileges, `pg_inherits` fitness test and mutation tests (D10.4) |
| Two histories at the same audit or chat position during an import | A restore silently chooses one | Seq collision rule: skip identical hashes, stop and alarm on different ones (D7b) |
| Restore of the whole instance to fix one tenant | Every other tenant loses recent work | Single-tenant restore and import (D7b), check C11 |
| Side effects already sent for rolled-back state | Users act on notices about records that no longer exist | Reconciliation step in the restore (D7 step 8) |
| Backup chain silently corrupt | A restore fails when needed | Monthly restore verification, quarterly full drill, weekly logical export restored in the drill |
| Restore reuses an old schema or runs the wrong image | Start-up failure or data damage | Restore uses an image at or above the backup's migration level. Forward-only migrations |
| Restore resurrects an erased person or tenant | Privacy breach | Signed erasure ledger re-applied at every restore (C10) |
| Audit gap after restore looks like tampering, or hides it | Loss of trust in the audit log | Signed restore record written first. Gap explained only by it (D7) |
| Valkey restored from an old copy | Stale jobs run against a newer or older database | Rule: never restore it. Start empty, replay from the outbox |
| Object missing in one copy | Silent data loss | Weekly manifest audit, hashed sample, repair from the other copy |
| Replica lag grows | Object RPO exceeds target | Lag alarm at 15 minutes |
| Export misses a new table | A host leaves with an incomplete archive | Fitness test: every registry table has an exporter or a reasoned exclusion |
| Escrow custodian leaves or loses a share | Fewer than 3 shares available | Yearly dry run re-confirms holders. Re-split the key at any change of custodian |
| Failover creates two primaries | Data divergence | Fencing is the HA tool's job. A restore never runs next to a live primary. Out of scope here |

## Threat model (STRIDE, short)

This decision touches multi-tenancy, encryption and records of evidence, so Standards section 7 asks for a short threat model.

| Threat | Asset | Mitigation |
| --- | --- | --- |
| **S**poofing: someone claims to be a custodian or approver | Escrow shares, restore approval | Named custodians, two-person approval for restore, purge and cross-organisation export, all audited |
| **T**ampering: backups or anchors altered to hide a change | Backups, audit anchors, export packages | Separate account, retention lock, client-side encryption, signed restore records and manifests, public key history in the locked bucket |
| **R**epudiation: who restored or exported | Restore, export, purge | Signed restore and erasure records, audit events with approver ids |
| **I**nformation disclosure: a backup or export leaks tenant data | Repository, packages, escrow | Client-side encryption, write-only credentials, escrow private key offline and split, packages encrypted at rest, export under the requester's policy view, no operator export path |
| **D**enial of service: ransomware or a deleted key | Availability, keys | Write protection, deletion-protected keys, escrow, tested recovery, RTO budget |
| **E**levation of privilege: an operator reads tenant data through backups | Tenant isolation | No standing access, break-glass only, a restored copy is a new instance under the same role rules (`pm_app` no `BYPASSRLS`, C3) |

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| Provider backups only (RDS or Neon snapshots, nothing of ours) | Least work. Managed | Differs per target, ends with the account, cannot move providers, nothing proves a restore on the client's real target | Fails portability and the "restore proves it" rule |
| Nightly `pg_dump` only | Simple, portable | RPO of up to 24 hours, long restores, not PITR | Misses the 15-minute RPO |
| WAL archiving only, no logical export | One mechanism | Same-version restore only, a silent corruption travels with the chain, no provider change path | D3 is cheap and covers it |
| Compliance-mode lock on everything (documents and backups) | Strongest tamper protection | Cannot delete before expiry, so offboarding and lawful erasure fail | Compliance mode only on hash-only buckets |
| Integrity hold by legal-hold flag on documents (chosen) | No fixed retention date, removable only by a purge role | Needs a flag per object version. Not every target has an equivalent (**UNVERIFIED**) | Chosen, with the DB hold and a replica as fallback |
| Single key custodian (the vendor, or a cloud account) | Simple | One person or account can lose or read everything. The client cannot leave | Shamir escrow with client-held majority |
| Back up Valkey too | Fewer lost jobs | Restores stale work against a different database state, and adds a stateful artefact per client | Rebuild from the outbox |
| A global erasure table in the database | Simple to query | A restore rewinds a database table, so the ledger would not survive the restore it exists for, and ADR-0005 Amendment 1 bans global tables beyond the five registered ones | Signed ledger in the locked bucket |
| Keep old backups as the long-term archive | No export needed | Grows without bound, cannot honour erasure, ties the archive to our formats | The live database and the D9 export are the archive |
| Cross-region copy for recovery | Real regional DR on AWS | Leaves the UAE (L-020), forbidden | In-country pair or Tier S |

## Consequences

- **Positive:** every deployment has numbers it can be held to. Recovery is scripted and proven on its real target. A lost key, a deleted tenant and a rewound audit log all have a defined outcome. A host gets a signed, complete, offline-verifiable archive, which is also our exit plan under any answer to question g.
- **Negative:**
  - We carry a restore tool, a verifier and drill reporting, and each target needs a conformance run for backup, WORM and key rotation.
  - Escrow adds a yearly ceremony and custodians for every client. Clients may find it heavy.
  - Object-store features (legal hold, retention lock) vary by provider and may be missing in the UAE. A target that fails is not offered, which can cost a sale.
  - Tier G needs two UAE sites, which AWS cannot give, and a cross-provider pair is slower to recover.
  - The retention floor of 13 years raises storage cost, and early deletion inside it needs a host acknowledgement.
  - Crypto-shredding is delayed, not instant: a tenant's encrypted fields stay decryptable from old backups until the last backup holding their wrapped keys expires (D10.4).
  - The audit log's append-only rule needs the per-tenant partition-drop path (D10.4). Slice 7 may refine the method, not the default.
- **Follow-ups:** the slices below. Also:
  - spec 01: the tenant retention fields, `retention_floor_until`, the project lifecycle states, the new permission names, and the per-type hold scope;
  - the supplier security pack (GOV-07, GOV-13): the drill summary and the deployment sheet;
  - counsel questions in the open list.
- **Revisit when:** a drill misses RPO or RTO, the provision-and-restore step passes 2 hours, a signed client names a provider that fails the WORM or rotation check, counsel sets different retention or erasure rules, the owner answers business question 1 "no" or sets a Tier G requirement for a pilot, or a provider offers a UAE second site we can use for AWS.

## Implementation plan

Each slice is one PR, under about 400 changed lines of non-generated code (Standards section 12). Slices 1, 2 and 3 can run in parallel. Slice 5 follows slice 2, and the rest follow the order in the last column. These land after the current wave (tenancy core, audit log, project structure).

| # | Slice | Owner after merge | Depends on |
| --- | --- | --- | --- |
| 1 | **Backup contract and CI round-trip test.** A `infra/backup/` directory with the pgBackRest reference configuration, a Compose fixture with MinIO, the restore script following D7, and the nightly CI job. Synthetic data only | Leader | ADR-0019 accepted |
| 2 | **Key-management port: rotation, canary, escrow-wrapped DEK set.** Adds `rotate`, the canary row and the escrow wrap to the crypto module, with a conformance test (wrap, rotate, unwrap) | Worker | ADR-0012 key port |
| 3 | **Object-store port: versioning, legal-hold flag, manifest audit.** Includes the weekly manifest audit job and the hold-apply job | Worker | ADR-0007 slice 1 |
| 4 | **Restore verifier (checks C1 to C11)**, the single-tenant export and import procedure (D7b) with the `pm_restore_import` role, its fitness-registry entry and mutation tests, and the `drill-result.json` schema, in `packages/contracts`. **Registers the audit events `restore.imported`, `restore.completed` and `tenant.exported` in the audit event catalogue** (spec 01 R-12 and the audit module's action list; main's audit module validates only the action's format today) | Worker | 1, 2, 3 and the audit log |
| 5 | **Erasure ledger and restore record writers** to the locked bucket, signed through the key port | Worker | 2 |
| 6 | **Tenant export package v1:** manifest, signing, exporters per registry table, fitness test, offline verifier | Worker | Table-class registry (PR #42), ADR-0017 |
| 7 | **Retention floor and project lifecycle.** `retention_floor_until`, the purge job's refusals, early-release flow, hold scope for chat, markups, stamps, hint records and blockers. **Starts with the audit-table partitioning migration (D10.4): primary key `(tenant_id, id)`, a refusal to run on a non-empty table, per-partition row and `TRUNCATE` triggers (`ENABLE ALWAYS`) and privileges, the `pg_inherits` fitness test and its mutation tests. Then the retirement path: the `pm_migrator`-owned retire function (one `DROP`, no `DETACH`, `EXECUTE` to `pm_retire` only), the `break_glass_approval` table written by `pm_ops`, and mutation tests: `pm_app` cannot drop or detach, and the function refuses a single approver, the same person twice, an expired approval, a missing ledger record, an open hold or a drop before the floor. Also sets the partition-count ceiling and decides the optional DDL event trigger. **`pm_migrator` owns the retire function by the partition-ownership ruling above, which is the one named exception to the R10 dedicated-owner rule.** Written with the audit-log owners** | Worker | Audit log, spec 01 follow-up |
| 8 | **Helm chart backup hooks.** A CronJob for the monthly verification and the weekly logical export, a `pre-upgrade` hook that takes a logical export and refuses to upgrade without a verified backup newer than 24 hours, an archive-lag alarm rule, `NetworkPolicy` and security-context settings (OpenShift restricted profile), and the `backup.operator` value | Leader | 1, Helm chart (ADR-0012 follow-up 4) |
| 9 | **Demo environment backup stance.** A seed-rebuild command and the post-restore `rolbypassrls` check on Neon. The demo banner already states "synthetic data only" | Worker | Demo environment |
| 10 | **Conformance run additions:** WORM check, rotation check, repository-lock check, restore on the real target. Added to the ADR-0012 conformance run | Leader | 1 to 5 |
| 11 | **Runbooks and the deployment sheet template**, drill report template, custodian ceremony script | Worker | 1 to 8 |

Slices 4 and 7 each need the audit log on `main`. If it is late, slice 7 splits in two and the retirement decision goes first.

## Sources

Accessed 2026-12-07.

- PostgreSQL 16, continuous archiving and point-in-time recovery: <https://www.postgresql.org/docs/16/continuous-archiving.html>. Used for `wal_level`, `archive_mode`, the archive command or library, `pg_basebackup` and recovery to a point in time.
- PostgreSQL 16, `CREATE TRIGGER` (row-level triggers are cloned to partitions, statement-level triggers fire only for the named table): <https://www.postgresql.org/docs/16/sql-createtrigger.html>. Table partitioning (unique constraints must include the partition key, `DETACH PARTITION`): <https://www.postgresql.org/docs/16/ddl-partitioning.html>.
- PostgreSQL 16, `pg_dump` (custom format `-F c`): <https://www.postgresql.org/docs/16/app-pgdump.html>. `pg_amcheck`: <https://www.postgresql.org/docs/16/app-pgamcheck.html>.
- Neon, instant restore: <https://neon.com/docs/introduction/branch-restore>. History window and plan limits: <https://neon.com/docs/postgres/backup-restore/history-window>. Backup strategies: <https://neon.com/docs/manage/backups>. Branching: <https://neon.com/docs/introduction/branching>.
- Amazon S3 Object Lock (retention modes, legal hold, versioning required): <https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html>.
- AWS KMS, deleting keys (mandatory waiting period, deletion only when scheduled): <https://docs.aws.amazon.com/kms/latest/developerguide/deleting-keys.html>. Rotation: <https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html>.
- pgBackRest configuration and user guide (S3-compatible repositories, several repositories, repository encryption): <https://pgbackrest.org/configuration.html>, <https://pgbackrest.org/user-guide.html>.
- Render Key Value (Valkey 8, persistence on paid instances only): <https://render.com/docs/key-value>.
- RFC 9180, Hybrid Public Key Encryption: <https://www.rfc-editor.org/rfc/rfc9180.html>.
- Repository documents: spec 01 NFR table and sections 7 and 8, ADR-0005, ADR-0007, ADR-0009, ADR-0011, `docs/security/threat-model.md` (D-07, D-08, D-09, D-14), `docs/security/government-compliance.md` (GOV-08, GOV-12, GOV-15, GOV-16, GOV-21, GOV-25), `docs/research/hosting-provider-matrix.md`, `docs/product/research/regulatory-verifications.md` item 1. Documents still in open PRs when this was written, so cited by name only: ADR-0012 and ADR-0013 (PR #52), ADR-0008 Amendment 1 (PR #64), ADR-0020 (PR #66), `docs/security/data-classification.md` (PR #53), ADR-0005 amendments (PR #42).

## Unverified claims and open questions

**UNVERIFIED (not confirmed on an official source):**

1. Whether S3 Object Lock, or any equivalent with legal-hold semantics, exists in the UAE regions of each provider (ADR-0009 step 4 and the matrix). Per-provider status of Azure immutable blob, OCI retention rules and local providers.
2. Whether pgBackRest (or the chosen tool) works against a retention-locked repository, since its expiry step deletes files.
3. Whether a ciphertext wrapped before a key rotation still unwraps after it on each target. The conformance run proves it.
4. Whether managed multi-zone PostgreSQL services replicate synchronously (RPO 0 on zone loss) on each provider.
5. The restore speed and database size behind the RTO budget (D6.1). The 500 GB figure is an ADR-0009 planning assumption.
6. Whether Neon's restore preserves roles created by SQL, and which Neon plan the demo uses.
7. Whether a local UAE provider has two separate sites, and how far apart.
8. The pre-June-2026 reading of the guarantee articles (old Arts 880 to 883). The retention floor of 13 years is a product default built on research item 1.
9. PDPL articles, the erasure and breach deadlines, and any government exemption (GOV-15, GOV-16, D-14).
10. Whether S3 replication also carries legal-hold flags (Amazon documents that it carries Object Lock retention). The design sets the flag on the replica itself.

**Business questions for the owner:**

1. **Is no recovery from the loss of a whole site acceptable for the R1 pilot, for private clients only?** This is the same question as ADR-0009 question 3. A "no", or any government pilot, makes Tier G mandatory and needs two UAE sites.
2. **Who holds the key escrow shares?** The proposal is at least 3 of 5 with the client, at most 1 with us. The owner decides whether we ever hold one.
3. **Who runs each deployment (question g)?** This ADR works under every answer, but the contract promise in D12 differs.
4. **Is a 13-year default for the handover record set acceptable as the product floor?** It costs storage and needs counsel. The alternative is 10 years, which risks losing records for a late claim.

**Counsel questions:**

1. Retention floor for the handover record set, and which contracts fall under the old or the new Civil Transactions Law.
2. PDPL erasure versus project records under a floor or a hold, and whether pseudonymisation is enough.
3. Whether an opaque identifier in the erasure ledger is personal data.
4. Whether a backup that ages out within 35 days (13 weeks for a logical export) satisfies erasure.
5. Whether erasure that is complete only when the escrow entry is deleted **and** the last backup holding the tenant's wrapped keys has expired (D10.4) meets PDPL, and whether a delayed crypto-shredding of that kind needs a stated end date in the purge record.
