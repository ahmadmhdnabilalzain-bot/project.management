# 0013. Event transport: transactional outbox relayed to BullMQ consumers

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session (records the leader's event-transport decision; the integration map assumes it)

## Context

The modules of the modular monolith (ADR-0004) talk to each other through domain events. `docs/product/INTEGRATION_MAP.md` lists 71 events (E-01 to E-71) and 12 synchronous ports (P-01 to P-12). Its section 0 sets the conventions this ADR must satisfy: at-least-once delivery, ordered per aggregate, consumers idempotent on `event_id`, retry with backoff, then a dead-letter queue with an alert, and "no consumer failure may roll back the producer's transaction". It also says payloads carry identifiers and facts, and that money fields are `<name>_minor` plus `currency` (glossary C-33). ADR-0004 already names "the transactional outbox pattern" and BullMQ on Valkey. It does not say how. Without a decision, every module would invent its own publish path, and some would publish after commit and lose events when the process dies between the two steps.

Fixed inputs:

- **Providers are neutral** (ledger L-031, ADR-0012 in progress). Demos run on Render with Neon (PgBouncer in transaction pooling mode). Production runs per client in the UAE on any provider, including government data centres. The design may need only **PostgreSQL and a Redis-protocol store** (Valkey). Nothing provider-specific.
- **Tenancy is enforced in the database** (ADR-0005). `withTenant` (`apps/api/src/platform/database/tenant-transaction.ts`) binds `app.tenant_id` with `set_config(..., true)`, so the binding lives for one transaction and is safe behind a pooler. Two database roles exist today: `pm_migrator` (owner) and `pm_app` (runtime, `NOBYPASSRLS`) (`infra/docker/postgres/init/01-roles.sql`).
- **The threat model constrains jobs.** T-16 (confused deputy in background jobs) requires a single parsed envelope schema, `withTenant(envelope.tenantId)`, re-loading records under RLS, a named system capability or a re-checked actor, HMAC-signed envelopes, Valkey ACLs, and dead-letter payloads without personal data. D-14 requires that personal values stay out of the audit log. Standards section 5 bans S3 and S4 data from logs. Standards section 8 bans network calls inside transactions. Section 11 requires bounded queues, idempotent background work and a dead-letter path.
- **Valkey must run with `noeviction`.** BullMQ documents this as "the only setting that guarantees the correct behavior of the queues" and recommends AOF persistence (see Sources S5). So Valkey is a transport, not a system of record. Anything that must not be lost lives in PostgreSQL first.
- **Ids are UUIDs.** The repo uses `uuid` primary keys (`defaultRandom()`).

If nothing is decided, publishing happens after commit (events lost on a crash) or inside the transaction (a Valkey outage blocks business writes). Both are unacceptable.

## Decision

Producers write an event row into an **outbox table in the same transaction** as the business change. A separate **relay** process reads unpublished rows and publishes each one to a **BullMQ queue per consumer**. **Consumers** are BullMQ workers in the same codebase. Delivery is at-least-once, so every consumer is idempotent through an **inbox table** written in the consumer's own transaction. Global ordering is rejected.

Notation: sections D1 to D12 are the decisions. Section "Failure modes" walks the failure cases. Section "Implementation plan" is the brief for the implementing worker.

### D1. The outbox table

One table, `outbox_event`, in the `public` schema, created by a forward-only migration. It is the only place an event is born.

```sql
CREATE TABLE outbox_event (
  seq                bigint GENERATED ALWAYS AS IDENTITY,
  id                 uuid        NOT NULL DEFAULT gen_random_uuid(),
  tenant_id          uuid        NOT NULL REFERENCES tenants (id) ON DELETE RESTRICT,
  project_id         uuid        REFERENCES projects (id) ON DELETE RESTRICT,
  event_type         text        NOT NULL,
  aggregate_type     text        NOT NULL,
  aggregate_id       uuid        NOT NULL,
  aggregate_version  bigint      NOT NULL,
  payload            jsonb       NOT NULL,
  actor_type         text        NOT NULL,
  actor_id           uuid,
  occurred_at        timestamptz NOT NULL,
  correlation_id     text        NOT NULL,
  causation_id       text,
  traceparent        text,
  tracestate         text,
  rule_pack_version  text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  published_at       timestamptz,
  claimed_by         text,
  claim_expires_at   timestamptz,
  claim_count        integer     NOT NULL DEFAULT 0,
  CONSTRAINT outbox_event_pk PRIMARY KEY (id),
  CONSTRAINT outbox_event_seq_uq UNIQUE (seq),
  CONSTRAINT outbox_event_type_format CHECK (event_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+\.v[1-9][0-9]*$'),
  CONSTRAINT outbox_event_aggregate_type_format CHECK (aggregate_type ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT outbox_event_version_positive CHECK (aggregate_version > 0),
  CONSTRAINT outbox_event_payload_is_object CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT outbox_event_payload_size CHECK (pg_column_size(payload) <= 65536),
  CONSTRAINT outbox_event_actor_type CHECK (actor_type IN ('user', 'organisation', 'device', 'system')),
  CONSTRAINT outbox_event_correlation_len CHECK (length(correlation_id) BETWEEN 1 AND 128),
  CONSTRAINT outbox_event_one_per_change
    UNIQUE (aggregate_type, aggregate_id, aggregate_version, event_type)
);

CREATE INDEX outbox_event_unpublished_idx ON outbox_event (seq) WHERE published_at IS NULL;
CREATE INDEX outbox_event_published_at_idx ON outbox_event (published_at) WHERE published_at IS NOT NULL;
CREATE INDEX outbox_event_tenant_id_idx ON outbox_event (tenant_id);
CREATE INDEX outbox_event_project_id_idx ON outbox_event (project_id) WHERE project_id IS NOT NULL;
```

Notes on the columns:

- `id` is the **event id**. Consumers dedupe on it. UUID v4 is fine because order comes from `seq`, not from the id.
- `seq` is the relay's cursor. It is **not** exposed outside the platform and not part of any contract.
- `event_type` carries its version: `ipc.certified.v1`. The integration map's names (`ipc.certified`) become the first two parts. The check constraint enforces the shape.
- `aggregate_type` is a lowercase snake name such as `ipc` or `workflow_instance`. `aggregate_id` is the aggregate's UUID (never a display number such as `IPC-12-0003`).
- `aggregate_version` is the aggregate's own version counter after the change. The producer increments it under the aggregate row lock (D3). Several events produced by one change share one version, which is why the uniqueness key includes `event_type`.
- `payload` is validated by a zod contract before insert (D6) and is capped at 64 KiB. It never repeats the envelope fields (`tenantId`, `projectId`, ids above).
- `actor_type` and `actor_id` follow the envelope in the integration map ("actor (user, organisation, device)"), plus `system` for background work. `actor_id` is null for `system`.
- `correlation_id` is the request id (Standards section 5). `causation_id` is the id of the event or request that caused this one (an event id for events produced by a consumer, a request id otherwise).
- `traceparent` and `tracestate` hold the W3C Trace Context of the producing span, so the consumer's span can continue the same trace (D9).
- `rule_pack_version` is set when a rule pack was used (integration map envelope).
- `published_at` null means "not yet confirmed in Valkey". `claimed_by`, `claim_expires_at` and `claim_count` are the relay's lease (D2). They are the only columns the relay updates.

The implementing worker writes the migration with Drizzle (`pgTable`, `pgPolicy`, `.enableRLS()`) in the style of `apps/api/src/platform/database/schema/projects.ts`, and the SQL above is the target shape.

**Row-level security.** The table has `ENABLE` and `FORCE ROW LEVEL SECURITY`. Policies:

```sql
-- Producers (runtime role): insert rows for the bound tenant only.
CREATE POLICY tenant_insert ON outbox_event FOR INSERT TO pm_app
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Relay role: reads and leases every tenant's rows (D2), deletes only published rows (D7).
CREATE POLICY relay_select ON outbox_event FOR SELECT TO pm_relay USING (true);
CREATE POLICY relay_update ON outbox_event FOR UPDATE TO pm_relay USING (true) WITH CHECK (true);
CREATE POLICY relay_purge  ON outbox_event FOR DELETE TO pm_relay USING (published_at IS NOT NULL);
```

**Grants.**

```sql
REVOKE ALL ON outbox_event FROM PUBLIC;
GRANT INSERT ON outbox_event TO pm_app;                       -- no SELECT, UPDATE or DELETE
GRANT SELECT, DELETE ON outbox_event TO pm_relay;
GRANT UPDATE (published_at, claimed_by, claim_expires_at, claim_count) ON outbox_event TO pm_relay;
```

`pm_app` can only insert. A producer cannot read, edit or delete an event, and a compromised request handler cannot rewrite history. The producer generates the event id in application code, so no `RETURNING` (which would need `SELECT`) is used.

### D2. The relay

A **relay** is a long-running process that moves rows from `outbox_event` to BullMQ. It runs as a separate process of the same image: `node dist/relay.js` (D11). Several relays may run at once. They never double-claim, because claiming uses `FOR UPDATE SKIP LOCKED`.

**Role and cross-tenant reads.** Two options were considered.

| Option | How it reads across tenants | Why |
| --- | --- | --- |
| A. Per-tenant iteration | List tenants, then `withTenant` for each, one claim per tenant per tick | Needs read access to `tenants` and a loop whose cost grows with tenant count. An idle tenant costs a query on every tick. A busy tenant can starve the others unless the loop is fair. Latency is proportional to the number of tenants. |
| B. Dedicated role with an explicit RLS policy on this table only | `pm_relay` has policies `relay_select`, `relay_update` and `relay_purge` on `outbox_event` and **no grant on any other table** | One query serves all tenants. Latency does not depend on the tenant count. The reach of the role is one table, visible in one migration and testable. |

**Chosen: B.** The role is not `BYPASSRLS`. PostgreSQL says superusers and `BYPASSRLS` roles "always bypass the row security system when accessing a table" (S3). That attribute is global and cannot be limited to one table. A role-targeted policy (`TO pm_relay`) is limited to the table it is written on, and RLS stays on for every other table, where `pm_relay` has no privilege anyway. The bypass is therefore explicit, narrow and auditable:

- It is created in the same migration that creates the table, and `infra/docker/postgres/init/01-roles.sql` gains `CREATE ROLE pm_relay LOGIN ... NOSUPERUSER NOBYPASSRLS` (development password only, like the other two roles).
- A privilege test (D10) asserts that `pm_relay` has no privilege on any table except `outbox_event` and `inbox_event`, cannot `INSERT`, and can `DELETE` only rows with `published_at` set. The test fails the build if a later migration grants more.
- The relay logs counts (batch size, tenants in batch, oldest age), never payloads (Standards section 5).
- The relay process holds its own connection pool and credentials, separate from the API's (T-35: separate roles per process). Whether the database server also records the role's reads (for example the `pgaudit` extension) is a hosting choice for each client, and is UNVERIFIED here.

**Claim, publish, mark.** Standards section 8 says no network calls inside transactions, and a pooler hands the connection to someone else after each transaction. So the relay does not hold a row lock while it talks to Valkey. It uses a **lease**:

1. **Claim (one short transaction).**

   ```sql
   UPDATE outbox_event
      SET claimed_by = $relay_id,
          claim_expires_at = now() + make_interval(secs => $lease_seconds),
          claim_count = claim_count + 1
    WHERE id IN (
      SELECT id FROM outbox_event
       WHERE published_at IS NULL
         AND (claim_expires_at IS NULL OR claim_expires_at < now())
       ORDER BY seq
       LIMIT $batch_size
       FOR UPDATE SKIP LOCKED)
   RETURNING id, seq, tenant_id, project_id, event_type, aggregate_type, aggregate_id,
             aggregate_version, payload, actor_type, actor_id, occurred_at,
             correlation_id, causation_id, traceparent, tracestate, rule_pack_version;
   ```

   `SKIP LOCKED` skips rows another transaction holds locked. PostgreSQL warns that this "provides an inconsistent view of the data" and is meant for "queue-like" tables (S1). A queue-like table is exactly what this is. The relay does not rely on the view being complete, because the next tick picks up whatever it skipped. The transaction commits at once.

2. **Publish (no database transaction open).** For each claimed row the relay builds the signed envelope (D3) and adds one job to the queue of **each subscribed consumer** (D4) with `jobId = event id`. BullMQ ignores a job added with an id that already exists in the queue (S4), so a repeated publish does not create a second job while the first is still known.
3. **Mark (one short transaction).**

   ```sql
   UPDATE outbox_event SET published_at = now(), claim_expires_at = NULL
    WHERE id = ANY($ids) AND claimed_by = $relay_id AND published_at IS NULL;
   ```

   Only rows whose publish was confirmed are marked. A row with no subscriber is also marked (it is counted in `events_unsubscribed_total`). A new consumer does not receive past events. A consumer that needs history reads it through the owner's public read interface in a backfill job.

Defaults (all in the config module, validated at start-up): batch size 200, lease 30 seconds, poll interval 500 ms when the last claim was empty (no sleep when it was full), publish timeout 5 seconds per batch, and on Valkey or database errors exponential backoff with jitter from 1 second to a 30-second cap. The relay emits a heartbeat metric after every successful tick (D9).

**Transaction pooler.** Every statement above is an ordinary short transaction. The relay sets no session state, takes no session-level advisory lock, and uses no `LISTEN`. PgBouncer in transaction mode does not support `SET/RESET`, `LISTEN`, `WITH HOLD` cursors or session-level advisory locks (S6), and Neon's pooled connection lists the same limits (S7). The relay uses none of them. If prepared statements are used, the pooler's `max_prepared_statements` setting must be non-zero (S6); the node driver is configured not to use named prepared statements on pooled connections (to be confirmed by the integration test in D10).

**Wake-up hint (optional).** After commit, a producer may call `pg_notify('outbox', '')` from the same transaction, and the relay may `LISTEN` on a **direct** (non-pooled) connection to start a tick early. A notification inside a transaction "is not delivered until and unless the transaction is committed" and is sent only to sessions already listening (S8), so it is never durable. Correctness never depends on it: with the hint absent, broken or unreachable, the 500 ms poll still publishes everything. The hint is off by default. The first implementation does not include it.

### D3. The envelope and ordering key

The relay turns a row into one **envelope**, the only thing a queue carries:

```ts
interface EventEnvelope {
  eventId: string;            // outbox_event.id
  eventType: string;          // 'ipc.certified.v1'
  tenantId: string;
  projectId: string | null;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  occurredAt: string;         // ISO 8601 UTC
  correlationId: string;
  causationId: string | null;
  traceparent: string | null;
  tracestate: string | null;
  actor: { type: 'user' | 'organisation' | 'device' | 'system'; id: string | null };
  rulePackVersion: string | null;
  payload: Record<string, unknown>;
  kid: string;                // id of the signing key
  sig: string;                // base64url HMAC-SHA256 over the canonical JSON of all other fields
}
```

The envelope is a zod schema in `packages/contracts` and is parsed at consume time (T-16 (1), Standards section 3). The **signature** follows T-16 (3): the relay signs, the consumer verifies, so write access to Valkey alone cannot forge a job. The key comes from the single config module (a secret manager value, never in the repo), with two active key ids so a key can rotate without downtime. A failed signature is not retried (D5). The envelope **carries the payload** so that consumers, retries and replays do not depend on the outbox row still existing (D7 purges it).

**Ordering key.** The aggregate, `(aggregate_type, aggregate_id)`, with `aggregate_version`. The producer helper (D11) requires the version, which the producing code reads from the aggregate row **after** updating it in the same transaction. Two transactions that change the same aggregate serialise on that row lock, so their outbox inserts happen in commit order and their versions rise by one. The identity `seq` alone cannot give this guarantee: a transaction that took a lower `seq` can commit after one with a higher `seq`, so `seq` order and commit order can differ. For that reason `seq` is a scan cursor, and `aggregate_version` is the ordering contract.

### D4. Consumers and fan-out by subscription

Each consumer is declared once in code:

```ts
defineConsumer({
  name: 'document-control.submittal-outcome',   // unique, stable, lowercase kebab
  subscribes: ['workflow.closed.v1'],           // exact event types, no wildcards
  ordering: 'none',                             // or 'per-aggregate' (D5)
  runAs: { systemCapability: 'submittal.apply_workflow_outcome' },
  concurrency: 8,
  maxAttempts: 8,
  handler: async ({ tx, event }) => { /* ... */ },
});
```

- The **subscription registry** is built from these declarations at start-up (relay and worker both load it). The relay adds one job per subscribed consumer, to the queue named `events.<consumer name>`. Fan-out is therefore by subscription and each consumer has its own retries, backoff, DLQ and metrics. One slow consumer never delays another.
- The **consumer wrapper** (`platform/events`) parses the envelope, verifies the signature, checks the schema version, binds the tenant, opens the transaction, writes the inbox row, calls the handler, and commits. Handlers contain only business logic.
- The wrapper **binds the tenant from the verified envelope**: `withTenant(db, envelope.tenantId, tx => ...)`. The payload schema forbids a `tenantId` field, so the body can never name a different tenant, and the handler gets no way to choose one. Inside the transaction the handler **re-loads** the records it needs under RLS and does not trust the payload for authorisation (T-16 (2)). It runs under the consumer's declared **system capability** on an allow-list, or under the original actor's permission re-evaluated at run time where the work is on behalf of a user.
- **No network call inside the handler's transaction** (Standards section 8). A handler that must send an email, call a webhook or call another service writes a follow-up event (or a notification row) in the same transaction, and a second consumer does the call.
- A handler may emit events. They go to the outbox in the same transaction, with `causation_id` set to the consumed event id.

**Idempotency, the inbox.** At-least-once delivery means a handler can run twice for one event (a stalled job is returned to the waiting list, S9, and a relay crash can publish twice). The consumer's own transaction therefore starts with an inbox insert:

```sql
CREATE TABLE inbox_event (
  consumer           text        NOT NULL,
  event_id           uuid        NOT NULL,
  tenant_id          uuid        NOT NULL REFERENCES tenants (id) ON DELETE RESTRICT,
  aggregate_type     text        NOT NULL,
  aggregate_id       uuid        NOT NULL,
  aggregate_version  bigint      NOT NULL,
  outcome            text        NOT NULL,
  processed_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inbox_event_pk PRIMARY KEY (consumer, event_id),
  CONSTRAINT inbox_event_outcome CHECK (outcome IN ('applied', 'skipped_stale'))
);

CREATE INDEX inbox_event_tenant_id_idx ON inbox_event (tenant_id);
CREATE INDEX inbox_event_processed_at_idx ON inbox_event (processed_at);
CREATE INDEX inbox_event_aggregate_idx
  ON inbox_event (consumer, aggregate_type, aggregate_id, aggregate_version DESC);

ALTER TABLE inbox_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox_event FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON inbox_event FOR ALL TO pm_app
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY relay_retention_select ON inbox_event FOR SELECT TO pm_relay
  USING (processed_at < now() - interval '35 days');
CREATE POLICY relay_retention_delete ON inbox_event FOR DELETE TO pm_relay
  USING (processed_at < now() - interval '35 days');

REVOKE ALL ON inbox_event FROM PUBLIC;
GRANT SELECT, INSERT ON inbox_event TO pm_app;
GRANT SELECT, DELETE ON inbox_event TO pm_relay;
```

The wrapper runs `INSERT ... ON CONFLICT (consumer, event_id) DO NOTHING RETURNING event_id` as the first statement. No row returned means the event was already handled: the wrapper acknowledges the job and does nothing else. A row returned means the wrapper runs the handler in the same transaction. If the handler throws, the transaction rolls back, **including the inbox row**, so a retry starts clean. The business change and the proof that it was done commit together or not at all. The retention policy on `pm_relay` (a delete policy that can only see rows older than 35 days) is the one place the relay role touches `inbox_event`; the implementing worker proves by test that the `DELETE` with this `USING` clause works for `pm_relay` (a `DELETE` with a `WHERE` clause also evaluates `SELECT` policies, which is why `relay_retention_select` exists).

### D5. Retries, dead letters, poison events and ordering

**Retries.** Every consumer queue sets BullMQ `attempts` (default 8) and `backoff: { type: 'exponential', delay: 5000, jitter: 0.5 }`. BullMQ's exponential backoff waits `2 ^ (attempts - 1) * delay` milliseconds between attempts (S2), so with a 5-second base the waits are 5 s, 10 s, 20 s, 40 s, 80 s, 160 s and 320 s, about 10 minutes in total, plus jitter. This covers a short database or dependency outage and is bounded (Standards sections 4 and 11). A handler may throw only typed domain errors with a stable `code` (Standards section 4). Errors are classified:

| Class | Examples | Behaviour |
| --- | --- | --- |
| Retryable | database connection error, serialization failure, lock timeout, dependency timeout | BullMQ retries with backoff, up to `attempts` |
| Non-retryable | `EVENT_CONTRACT_INVALID` (payload fails the contract), `INVALID_ENVELOPE_SIGNATURE`, `UNKNOWN_EVENT_VERSION`, a handler error marked non-retryable | Fails at once with no retry (the BullMQ mechanism for this, `UnrecoverableError`, is UNVERIFIED, see below). Goes to the DLQ. |
| Terminal, not a failure | `TENANT_GONE` (the tenant no longer exists) | Acknowledged, logged at `warn`, counted. Not retried, not dead-lettered. |

**Dead-letter queue.** BullMQ keeps jobs that exhausted their attempts in a **failed set** per queue, and `removeOnFail` controls how long they stay (S10). It has no separate dead-letter queue type (S5 gives no dead-letter guidance). **Decision: the failed set of `events.<consumer>` is the DLQ.** No copy is made, so there is no second write that could itself fail. Each queue sets `removeOnFail: { age: 2592000, count: 10000 }` (30 days, at most 10,000 jobs), and `removeOnComplete: { age: 3600, count: 10000 }`. The one-hour completed window is deliberate: it is what lets BullMQ drop a duplicate publish after a relay crash (D2 step 2), and the relay's lease is 30 seconds, so the window is far longer than any republish.

The envelope in a failed job contains no S3 or S4 data by contract (D6), so the failed set meets T-16 (6) ("dead-letter payloads carry ids only, no PII"). It can contain S2 commercial values. The operator command prints ids, types, attempts and error codes only. It shows a payload only with `--show-payload`, which writes an audit event with the operator's identity.

**Operator commands** (`node dist/events-cli.js`, D11). All need the database and Valkey credentials of the environment and write a structured log line per action:

| Command | Effect |
| --- | --- |
| `dlq list --consumer <name> [--limit 50]` | Lists failed jobs: event id, type, tenant id, attempts, last error code, failed at |
| `dlq replay --consumer <name> [--event <id> \| --all] [--limit N]` | Moves failed jobs back to waiting, oldest first, so per-aggregate order is kept. Resets attempts. Safe to repeat because the inbox dedupes. |
| `dlq discard --consumer <name> --event <id> --reason <text>` | Removes a job after a human decision. Logs the reason. |
| `republish --since <ts> [--until <ts>] [--type <t>] [--consumer <name>]` | Re-publishes outbox rows in the window, whether or not `published_at` is set, to the named consumers. Used after Valkey data loss. Limited to the 14-day outbox retention (D7). The inbox makes it idempotent. |

BullMQ's own method for retrying a failed job (`Job#retry`) is UNVERIFIED in the pages read for this ADR. The implementing worker confirms it against the pinned BullMQ version and, if it differs, uses the documented equivalent.

**Poison event.** A job that always fails is bounded by `attempts` and ends in the DLQ with an `error` log and an alert (D9). It does not block other events of the same queue, because retries wait in BullMQ's delayed state and the worker moves on. The fix is a code or data fix, then `dlq replay`.

**Ordering.** **Global ordering is rejected.** It would force one serial pipeline for all tenants and all consumers. A slow event would stall every tenant, and it cannot be kept anyway: `seq` order is not commit order (D3), and retries reorder events. The rules are:

1. **Default: `ordering: 'none'`.** The consumer must be correct for any arrival order. The integration map already asks for this: "a consumer that needs more reads it through the owner's public read interface" (section 0). A consumer reads the current state and applies it. Latest wins.
2. **Opt-in: `ordering: 'per-aggregate'`** for a consumer that applies a state machine and cannot read the current state. Two mechanisms work together:
   - **Partitioning.** The consumer's queue is split into `P` partition queues (`events.<consumer>.p0` to `p<P-1>`, default `P = 16`). The relay picks the partition from a stable hash of `aggregate_id`. Each partition has one worker with concurrency 1. Different aggregates run in parallel across partitions, and one aggregate is always handled by one partition, one job at a time. BullMQ Groups would do this in one queue, but Groups is a feature of the commercial BullMQ Pro package (S11), so it is not used.
   - **Version guard in the inbox.** The ordered consumer subscribes to **every event type of the aggregate type it orders** (so it sees every version), and the wrapper keeps the highest applied `aggregate_version` per `(consumer, aggregate_id)` (the `inbox_event_aggregate_idx` index). An event whose version is **lower** than the last applied is recorded as `skipped_stale` and not applied. An event whose version is **more than one above** the last applied (a gap) is re-queued with a delay of 5 seconds, at most 24 times (2 minutes), and then fails with `ORDER_GAP` to the DLQ. An event with the same version as the last applied but a different event id (another event from the same change) is applied. Because retries wait in the delayed state, a failed earlier event makes later events of that aggregate wait and finally land in the DLQ too, and `dlq replay` (oldest first) restores the order.

   The first producer and consumer pair (below) does not need ordering, so the ordered mode is built after the unordered mode and only when the first consumer asks for it. This ADR fixes the contract so no consumer invents its own.

### D6. Payload rules and contracts

- **Contracts live in `packages/contracts`.** Each event type has one file `packages/contracts/src/events/<module>/<event-name>.v<N>.ts` exporting a zod schema and a descriptor: `{ type: 'ipc.certified.v1', aggregateType: 'ipc', payload: <schema> }`. TypeScript types are derived from the schema (Standards section 3). A registry in `packages/contracts/src/events/index.ts` lists every contract. The producer helper rejects an event type that is not in the registry.
- **Identifiers and business values only.** Allowed leaf types: UUIDs, enums and codes, integers, booleans, ISO dates and timestamps, and money. **Free text is not allowed** (a free-text field can hold a name, a phone number or an injury description). A short string must be a code with `.max(N)` and a pattern.
- **Sensitivity.** Every payload field carries a `.meta({ sensitivity: 'S0' | 'S1' | 'S2' })` annotation using the classes of spec 01 section 3.5. **S0, S1 and S2 are allowed** (S2 is needed: `ipc.certified` carries certified amounts, E-42). **S3 and S4 are never allowed in any payload.** Personal data is referenced by id (`worker_ref`, `organisation_id`) and read through the owner's interface under the consumer's permissions. A contract test walks every schema and fails the build when a field has no annotation, has S3 or S4, is an unbounded string, or has a name on a deny-list taken from the threat model's redaction list (T-29): `passport`, `emiratesId`, `iban`, `wage`, `dob`, `phone`, `labourCard`, `email`, `name`, `address`, and any `*_enc` or `*Enc` suffix. This is consistent with D-14 (the audit log keeps identifiers and hashes only) and with the redaction rules.
- **Money** follows glossary C-33: `<name>_minor` (integer minor units, `z.int()`, never a float) and a `currency` code (ISO 4217) next to it. No `_fils` suffix. An amount without its currency fails the contract test.
- **No envelope duplicates.** The payload schema does not contain `tenantId`, `projectId`, `eventId`, `occurredAt`, `correlationId` or the actor. A contract test rejects them. Business facts only.
- The integration map's payload summaries (E-01 to E-71) are the starting point for each contract. Where the map says "(no personal data)", this ADR makes it a test.
- **Producer validation is strict, consumer validation is tolerant.** The producer parses with the strict schema (unknown fields rejected). The consumer parses with a loose schema, `z.looseObject`, so that it ignores fields added in a later additive change (D8). A consumer reads only the fields it declares.
- **Webhooks.** Tenant webhooks (spec 01, U-13) get an allow-listed subset of an event filtered by the subscriber's permissions (integration map, section 0). A webhook sender is an ordinary consumer. It builds its own outbound body from the event and does not forward the payload as it is.

### D7. Retention

| Data | Kept | Why |
| --- | --- | --- |
| `outbox_event`, published | **14 days** after `published_at`, then deleted | Long enough to cover a Valkey data loss found late, a weekend and a UAE public holiday block of several days, and an investigation, so `republish --since` can rebuild consumer work. Short enough to keep the table small and to limit how long business values (S2) are held twice. The audit log, not the outbox, is the evidence (below). |
| `outbox_event`, unpublished | Never purged | An unpublished row is undelivered work. It raises an alert (D9). |
| `inbox_event` | **35 days** after `processed_at` | Must be longer than the longest time an event can come back: the DLQ keeps failed jobs 30 days, and `dlq replay` can redeliver them, so the inbox must remember the event for at least 30 days. 5 days of margin. |
| Failed jobs (DLQ) | 30 days, at most 10,000 per queue | Time to find and fix a poison event. |
| Completed jobs in Valkey | 1 hour, at most 10,000 per queue | Duplicate-publish protection (D5). |

**N = 14 days is a proposal** the owner's operations can change in config without a new ADR (`EVENTS_OUTBOX_RETENTION_DAYS`, allowed range 3 to 90, validated at start-up). The 14-day value is not derived from measured volume. A planning assumption is under 50,000 events a day for a pilot, about 1 KB each, which is under 1 GB at 14 days. That volume is an assumption, UNVERIFIED, and the first staging load test replaces it.

**Purge job.** The relay runs it once an hour. It deletes in batches of 5,000 (`DELETE ... WHERE id IN (SELECT id ... WHERE published_at < now() - $interval ORDER BY published_at LIMIT 5000)`) until none are left, and uses the `outbox_event_published_at_idx` index. The same job purges `inbox_event`. A purge never holds a long lock and never touches unpublished rows.

**The audit log is separate.** The outbox is transport. It is not evidence and does not replace `audit_event` (spec 01, T-28, D-09, D-14). A business action that needs an audit record writes `audit_event` in the same transaction, as before. Deleting an outbox row never deletes evidence. Deleting a tenant requires purging that tenant's `outbox_event` and `inbox_event` rows because both foreign keys are `RESTRICT`. This is a step in the tenant-offboarding procedure (follow-up below).

### D8. Schema evolution

- The **event type carries the version** (`.v1`). A version is a contract: its zod schema.
- **Inside a version, only additive changes** are allowed: a new optional field, a new enum value only if consumers already ignore unknown values (so new enum values need a new version unless the contract documents "consumers must tolerate unknown values"), a looser bound. Never remove or rename a field, change a type, tighten a bound, change a unit, or change the meaning of a field.
- **Consumers tolerate unknown fields** (loose parse, D6) and fail with `UNKNOWN_EVENT_VERSION` for a version they do not subscribe to. Subscriptions list exact versions.
- A **breaking change is a new version** (`ipc.certified.v2`). The producer **emits both versions** in the same transaction for the **deprecation window**: **one full release (as the integration map says) and at least 60 days**, whichever is longer. The window and the date it ends are written in the contract file header and in the changelog. After the window the producer stops emitting the old version and the old contract file is deleted in a PR that also removes its last consumer. A lint test fails if a contract marked deprecated has no end date, or if a deprecated version is still emitted after its end date.
- A CI check compares each contract with its version in `main` and fails on a non-additive change inside a version (the implementing worker may build it from a zod-to-JSON-schema diff; the tool choice is theirs).

### D9. Observability

Every metric uses OpenTelemetry instruments (Standards section 5). Labels never contain a tenant id or event id (cardinality, privacy). Tenant and event ids go in logs.

| Signal | Metric or log | Alert |
| --- | --- | --- |
| Relay lag | gauge `events_relay_oldest_unpublished_age_seconds` = `now() - min(created_at)` of unpublished rows, and gauge `events_outbox_unpublished_total` | warn: age above 30 s for 5 min or total above 10,000. page: age above 120 s for 5 min |
| Relay liveness | `events_relay_last_success_timestamp_seconds` | page: no success for 60 s while unpublished rows exist |
| Queue depth | gauge per consumer from `getJobCounts` (`wait`, `active`, `delayed`, `failed`), exported as BullMQ does with `bullmq_job_count` by queue and state (S12), and `events_queue_oldest_waiting_age_seconds` | warn: waiting above 1,000 for 10 min, or oldest waiting above 5 min. page: oldest waiting above 30 min |
| DLQ size | `failed` count of each `events.<consumer>` queue | ticket: above 0 for 15 min. page: above 10, or any `INVALID_ENVELOPE_SIGNATURE` or `ORDER_GAP` |
| Consumer failures | counter `events_consumer_failures_total{consumer,event_type,reason}` | warn: failure rate above 5% of deliveries for 10 min |
| Consumer outcome | counter `events_consumer_outcomes_total{consumer,outcome}` with `applied`, `duplicate`, `skipped_stale`, `tenant_gone` | none, used for dashboards |
| Handling time | histogram `events_consumer_duration_seconds{consumer}` and `events_publish_latency_seconds` (`occurred_at` to handler start) | warn: p95 above 60 s for 10 min |
| Valkey and database | relay and worker readiness (`/readyz` equivalent) report both | page: Valkey unreachable for 1 min |

**Reason codes** (stable, documented in the error catalogue, Standards section 5): `HANDLER_RETRYABLE`, `HANDLER_NON_RETRYABLE`, `EVENT_CONTRACT_INVALID`, `INVALID_ENVELOPE_SIGNATURE`, `UNKNOWN_EVENT_VERSION`, `ORDER_GAP`, `DB_UNAVAILABLE`, `VALKEY_UNAVAILABLE`, `TENANT_GONE`. Each alert has a runbook entry (Standards section 13).

**Logs.** Structured JSON with `service` (`relay`, `worker`), `consumer`, `eventId`, `eventType`, `tenantId`, `correlationId`, `attempt`, `durationMs`, `code`. No payload. The wrapper runs the handler inside `runWithRequestContext({ requestId: envelope.correlationId })` and `withTenant`, so every log line the handler writes carries the producer's correlation id and the tenant.

**Trace context.** The producer helper reads the active span and stores `traceparent` and `tracestate` in the row. The relay carries them in the envelope. The wrapper starts a consumer span with that remote parent (and a span link to the relay's publish span), so one trace shows request, outbox insert, publish and handling. If no trace is active, the fields are null, and the wrapper starts a new trace and sets the correlation id as an attribute.

### D10. Testing contract

Two levels, as in Standards section 6.

**Unit tests with an in-memory harness.** `platform/events/testing` exports `createEventHarness()`. It implements the same `EventEmitter` and consumer-runner ports as production, with no database, Valkey or clock of its own:

```ts
const harness = createEventHarness({ clock, tenantId });
await submitIpc(harness.emitter /* module under test */, input);
harness.expectEmitted('ipc.certified.v1', { ipcId, net_minor: 1_250_000, currency: 'AED' });
await harness.deliver('finance.draft-tax-invoice', harness.emitted('ipc.certified.v1')[0]);
await harness.deliver('finance.draft-tax-invoice', harness.emitted('ipc.certified.v1')[0]); // duplicate
expect(taxInvoices).toHaveLength(1);                                // idempotent
```

The harness **validates every emitted payload against its registered contract** (so a unit test cannot pass with a payload that production would reject), applies the same inbox rule (so duplicates are really dropped), enforces the tenant binding, and offers `harness.advance()` for retry timing with an injected clock (no real timers, Standards section 6). `expectEmitted` fails with the list of emitted events when none match.

**Integration tests with real components** (Testcontainers, as the existing `tenant-isolation.integration.test.ts` does for Postgres): the real relay, real BullMQ and a Valkey container (run through a generic container; the exact image is chosen by the worker) and the real roles from `01-roles.sql`. The required tests are the acceptance criteria in the implementation plan (ET-01 to ET-14). One of them runs the relay and the consumer through **PgBouncer in transaction mode**, so the "no session state" rule is proved, not assumed.

### D11. Process model and module layout

One image, four entrypoints (the image already produces `dist/main.js` through `tsc -p tsconfig.build.json`):

| Entrypoint | Command | Runs |
| --- | --- | --- |
| API | `node dist/main.js` | HTTP only. Producers write the outbox here. It does not run consumers or the relay. |
| Relay | `node dist/relay.js` | The claim, publish, mark loop, the purge job, the metrics and the health endpoints |
| Worker | `node dist/worker.js` | All consumer workers. `--with-relay` also runs the relay loop in the same process, for a single-container demo on Render. Production runs them separately. |
| Operator | `node dist/events-cli.js` | The commands in D5 |

The relay and the worker each expose `/healthz` and `/readyz` (readiness checks the database and Valkey), run as non-root, shut down gracefully on `SIGTERM` (the relay finishes the current batch and releases nothing, because leases expire; the worker closes BullMQ workers so active jobs finish), and read configuration only through the config module.

A Valkey outage never blocks the API: producers touch PostgreSQL only.

### D12. Valkey operations

Valkey runs with `maxmemory-policy noeviction` and AOF enabled (S5), with an ACL user per process class (api: none, relay: producer rights on `bull:events.*`, worker: consumer rights, per T-16 (4)), TLS where the provider supports it, and no public exposure. A Valkey data loss is survivable: events are in PostgreSQL for 14 days and `republish --since` rebuilds the queues. The failed set (DLQ) is held only in Valkey, so a Valkey loss also loses the DLQ. The `error` log line and alert written when a job is dead-lettered mean the failure is known, and the event itself is recoverable with `republish` if it is still inside the 14-day window.

## Failure modes

| # | Failure | What happens | Why it is safe |
| --- | --- | --- | --- |
| F1 | **Relay crashes after claim, before publish** | Rows stay claimed with `published_at` null. The lease (30 s) expires, any relay re-claims them (`claim_count` rises). | Nothing was published, so nothing is duplicated. Delay is at most the lease. An alert fires if `claim_count` exceeds 5 (poison row). |
| F2 | **Relay crashes after publish, before mark** | Jobs exist in Valkey, rows are unmarked. After the lease, another relay publishes the same events again with the same `jobId`. | BullMQ ignores the duplicate while the job is known (S4). If the first job already completed and left the completed set, the inbox drops the duplicate delivery. |
| F3 | **Relay publishes part of a batch, then fails** | The relay marks only what it confirmed. The rest are re-claimed after the lease. | Marking follows confirmation. The partial case is the same as F2 for the confirmed part. The atomicity of BullMQ's bulk add is UNVERIFIED and not relied on. |
| F4 | **Valkey down** | The relay's publish fails, backs off (1 s to 30 s with jitter) and retries. Rows accumulate in `outbox_event`. Workers cannot consume. | Producers are unaffected (PostgreSQL only). Lag and queue alerts fire. On recovery the backlog drains in `seq` order. After data loss use `republish --since`. |
| F5 | **PostgreSQL down** | Producers fail with their business writes (nothing is half done). The relay and workers back off. | The outbox row and the business change are one transaction. |
| F6 | **Poison event** (always fails) | Retries with exponential backoff up to 8 attempts, then the failed set (DLQ), an `error` log and an alert. | Other events keep flowing. Replay or discard after a fix. |
| F7 | **Duplicate delivery** (stalled job returned to waiting, republish, manual replay) | The inbox insert conflicts. The wrapper acknowledges and runs no handler. Outcome `duplicate` is counted. | The inbox row and the handler's changes commit together (D4). |
| F8 | **Handler fails after partial work** | The transaction rolls back, including the inbox row. The retry starts clean. | One transaction per delivery. A handler must not do network calls inside it. |
| F9 | **Tenant deleted with pending events** | Pending outbox rows cannot remain: the foreign key is `RESTRICT`, and offboarding purges the tenant's outbox and inbox rows first. Jobs already in Valkey fail the tenant check (or the `23503` foreign-key error on the inbox insert, classified as the same case) and end as `TENANT_GONE`: acknowledged, logged at `warn`, not dead-lettered. | No retry storm, no DLQ noise, no data written for a tenant that no longer exists. |
| F10 | **Forged or edited job in Valkey** | The signature check fails: `INVALID_ENVELOPE_SIGNATURE`, no retry, DLQ, page. | T-16 (3). The tenant is never taken from an unsigned job. |
| F11 | **Producer rolls back** | The outbox insert rolls back with it. No event exists. | Same transaction. |
| F12 | **Consumer cannot parse a new additive field** | It ignores unknown fields (loose parse). | D8. |
| F13 | **A relay or worker is deployed twice** | `SKIP LOCKED` claims disjoint rows. BullMQ gives each job to one worker. | Multiple relays are a supported setup. |
| F14 | **Clock skew between relay and database** | Leases use the database clock (`now()` inside the claim statement), not the relay's. | One time source. |
| F15 | **Backlog grows without bound** | Alerts on count and age. The table has no producer-side limit because blocking producers would block business writes. | Operations respond to the alert. A table of unpublished rows is smaller than a lost event. |

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| **Transactional outbox, relay, BullMQ (chosen)** | Atomic with the business change. Needs only PostgreSQL and a Redis-protocol store, both already in the stack. Works behind a transaction pooler. Small to run in a client or government data centre. | We write and operate the relay. At-least-once, not exactly-once. | This is the chosen design. |
| Debezium or logical-replication CDC | No polling. Captures changes with no application code. | Needs `wal_level=logical`, a replication slot per consumer and usually Kafka Connect, which many managed Postgres plans and poolers restrict or do not offer. A stuck slot grows the write-ahead log and can fill the disk of a client's database. Neon's pooler does not carry replication connections (UNVERIFIED for each provider). | Too heavy and too provider-specific for per-client and government deployments. |
| Kafka or Redpanda | Replay, partitions, ordering per key, very high throughput. | A cluster to run, secure, upgrade and monitor in every client data centre. Operational skills we cannot assume. Large for a pilot's load. | Weight and portability. Revisit if sustained volume is far above the planning assumption. |
| pg-boss (PostgreSQL job queue) | Single dependency (PostgreSQL). Uses `SKIP LOCKED`. | Jobs live in the same database as the data, so job churn adds write load and table bloat to the primary. Does not give fan-out by subscription as a first-class feature. BullMQ and Valkey are already chosen (ADR-0004) for schedules and SLA timers. Two queue systems would double the operations. | We already run BullMQ. The outbox table keeps PostgreSQL's role small: durable intent only. |
| NATS JetStream | Light single binary. Persistence, replay, per-subject ordering. | A second messaging system beside Valkey. Not available as a managed service on every provider. Another thing to secure and learn. Still needs an outbox to be atomic with the database. | No gain over BullMQ for our needs, extra operations. |
| In-process event emitter | Trivial. No infrastructure. | Events are lost on a crash. No retries, no dead letters, no replay, no cross-process delivery. Consumers run inside the producer's request and can break it. | Breaks the integration map's delivery rules ("no consumer failure may roll back the producer's transaction"). |
| Publish to BullMQ directly after commit (no outbox) | Simple. | A crash between commit and publish loses the event for good. | This is the failure the outbox exists to prevent. |
| Publish to BullMQ inside the transaction | Simple. | A Valkey outage blocks business writes. A rollback leaves a ghost job. A network call inside a transaction breaks Standards section 8. | Couples producer availability to Valkey. |
| `LISTEN/NOTIFY` as the transport | No polling. | Not durable, and not supported by a transaction pooler (S6, S7, S8). | Used at most as an optional wake-up hint (D2). |

## Consequences

- **Positive:**
  - An event exists if and only if its business change committed.
  - Producers never depend on Valkey, so an outage of the queue does not stop site work.
  - Needs only PostgreSQL and a Redis-protocol store, so it fits Render with Neon for demos and any client data centre.
  - Each consumer has its own retries, DLQ and metrics. One slow consumer does not affect another.
  - Replay is possible for 14 days from PostgreSQL and 30 days from the DLQ.
  - The testing harness checks every payload against its contract, so module tests catch contract drift early.
- **Negative:**
  - We own a relay, a lease protocol, two tables, a purge job and an operator tool.
  - At-least-once delivery makes every consumer write idempotent code, and ordering needs the version guard.
  - Event latency is the poll interval plus the queue (about 1 second normally), not instant.
  - Outbox rows hold S2 business values for up to 14 days, and the DLQ for up to 30 days in Valkey. Operators with access to either see them.
  - `pm_relay` can read every tenant's outbox rows. That is the price of one cross-tenant reader. It is limited to one table and tested.
  - BullMQ's DLQ is the failed set in Valkey, so a Valkey loss also loses the dead letters (recoverable by `republish` within 14 days).
- **Follow-ups:**
  - Implement this ADR (plan below).
  - Write the tenant-offboarding procedure so it purges `outbox_event` and `inbox_event` before deleting the tenant (D7, F9). It belongs to the tenant-lifecycle work.
  - Add the `pm_relay` role to the provisioning notes of ADR-0012 and ADR-0009 (generated password, least privilege).
  - Add the error codes of D5 and D9 to the error-code catalogue, and one runbook entry per alert (Standards section 13).
  - Update `docs/product/INTEGRATION_MAP.md` section 5, which says "ADR-0012 (not written here): event transport", to point to ADR-0013 (the number changed because ADR-0012 became the hosting re-scope). This ADR does not edit that file.
  - Add `bullmq` and a Redis client to `apps/api` only when the implementation starts.
  - Re-check D7's retention and the planning volume after the first staging load test.
- **Revisit when:** sustained volume exceeds what one relay with a 500 ms poll can move (the relay lag alert fires without a Valkey or database fault), or a client requires a managed Kafka, or a managed PostgreSQL offers logical replication on every target provider and the polling cost matters, or BullMQ changes its licence or its failure semantics.

## Implementation plan

For the worker that implements this ADR. The work is split into three PRs, each under about 400 changed lines of non-generated code (Standards section 12). Paths are repository-relative.

### PR 1: platform events core and tables

```text
apps/api/src/platform/events/
  index.ts                      public entry point (emitEvent, defineConsumer, types)
  config.ts                     events config schema (zod), read by the single config module
  envelope.ts                   EventEnvelope schema, canonical JSON, HMAC sign and verify (two key ids)
  emit-event.ts                 emitEvent(tx, spec): contract lookup, strict parse, insert into outbox_event
  outbox.schema.ts              Drizzle table outbox_event, RLS policies, grants (D1)
  inbox.schema.ts               Drizzle table inbox_event (D4)
  errors.ts                     typed errors with stable codes (D9 reason codes)
  testing/
    event-harness.ts            createEventHarness (D10)
    event-harness.test.ts
packages/contracts/src/events/
  index.ts                      registry and defineEventContract helper
  contract-rules.test.ts        walks every contract: annotations, S3/S4 ban, deny-list, money rule, no envelope fields
apps/api/drizzle/NNNN_event_transport.sql      generated migration (outbox_event, inbox_event, policies, grants)
infra/docker/postgres/init/01-roles.sql        add pm_relay (NOBYPASSRLS, development password only)
```

### PR 2: relay and worker runtime

```text
apps/api/src/relay.ts                         entrypoint (node dist/relay.js)
apps/api/src/worker.ts                        entrypoint (node dist/worker.js, --with-relay)
apps/api/src/events-cli.ts                    entrypoint (node dist/events-cli.js)
apps/api/src/platform/events/relay/
  claim.ts publish.ts mark.ts purge.ts relay-loop.ts
apps/api/src/platform/events/consumers/
  define-consumer.ts run-consumer.ts inbox.ts partitioning.ts replay.ts
apps/api/src/platform/events/observability/
  metrics.ts tracing.ts
apps/api/test/events/                         integration tests ET-01 to ET-14
```

### PR 3: first real producer and consumer pair

The first pair is **E-01 `workflow.closed.v1`** from the approval engine (spec 01 section 5.1), consumed by the document-control module to set a submittal's state from the outcome (spec 02 section 5.3, template `02.submittal_review`). Both sides are R1 (integration map, E-01). The reasons: it is an R1 seam, it crosses two modules, it needs no ordering (the consumer reads the current workflow instance through the owner's read interface and applies the outcome, latest wins), its payload has no personal data and no money, and every other record type later reuses the same pattern. Until the two modules exist, PR 3 is built in the module layout of the day, using the names in the integration map: producer in the workflow module of `apps/api/src/modules/`, consumer `document-control.submittal-outcome` in the document-control module, contract `packages/contracts/src/events/workflow/workflow-closed.v1.ts`.

The first contract, from E-01: `workflow_instance_id`, `record_ref` (type and id), `template_key`, `template_version`, `outcome` (enum: `approved`, `approved_with_comments`, `rejected`, `noted`, `withdrawn`), `cycle`, `duration_seconds`, `closed_by_user_id`. All S0 or S1, no free text.

The second pair, built after PR 3 and not part of this plan, is E-42 `ipc.certified.v1` to the tax-invoice draft in spec 07 (R2). It exercises the S2 and money rules.

### Acceptance criteria for the implementing worker

Each item is checked by a named test or command. All tests run in CI job `test` unless the PR says why not.

| ID | Criterion | How it is checked |
| --- | --- | --- |
| ET-01 | An event is committed with its business change, and rolled back with it. Rollback leaves no outbox row. | Integration: two transactions, one commits, one throws |
| ET-02 | `pm_app` can `INSERT` into `outbox_event` for the bound tenant and cannot for another tenant, and cannot `SELECT`, `UPDATE` or `DELETE` it. | Integration, real roles |
| ET-03 | `pm_relay` has privileges on `outbox_event` and `inbox_event` and **no other table**. It cannot `INSERT`. It can `DELETE` only published outbox rows and only inbox rows older than 35 days. | Integration: query `information_schema` and attempt each statement |
| ET-04 | Two relays claim disjoint rows and together publish every row exactly once into BullMQ. | Integration, 1,000 events, 2 relays |
| ET-05 | Crash after claim: kill the relay between claim and publish (fault hook), wait for the lease, a second relay publishes. No row lost, none stuck. | Integration with the injected fault hook and a fake clock for the lease |
| ET-06 | Crash after publish before mark: events are published twice, the consumer handler runs once. | Integration |
| ET-07 | Valkey down then up: the relay backs off and recovers. API-side producers keep committing while Valkey is down. Backlog drains in order. | Integration: stop and start the Valkey container |
| ET-08 | Duplicate delivery: the same envelope delivered twice runs the handler once, outcome `duplicate` counted. A handler that throws leaves no inbox row. | Integration |
| ET-09 | Poison event: a handler that always throws non-retryably goes to the failed set with the right reason code, does not block a good event behind it, and `dlq replay` after the fix applies it once. | Integration |
| ET-10 | Tenant binding: a handler that queries another tenant's table sees zero rows. A forged job (bad signature) ends as `INVALID_ENVELOPE_SIGNATURE` and the handler never runs. A job for a deleted tenant ends as `TENANT_GONE` with no retry. | Integration |
| ET-11 | Retention: published rows older than the retention are purged in batches, unpublished rows are never purged, inbox rows older than 35 days are purged. | Integration with a fake clock |
| ET-12 | Behind PgBouncer in transaction mode (small pool, 2 server connections, many clients): relay and consumer work, with no session state, no `LISTEN` and no advisory lock. | Integration: PgBouncer container (image chosen by the worker) |
| ET-13 | Contract rules: every registered contract passes `contract-rules.test.ts`. A contract with an S3 field, an unbounded string, a `wage` field, a money field without `currency` or an envelope field fails the test (mutation check: add one and watch it fail). | Unit, with a mutation check shown in the PR |
| ET-14 | Metrics and trace: after a run, the relay lag gauge, queue depth, DLQ size and failure counters are exported with the documented names. The consumer span has the producer's trace id. | Integration with an in-memory OpenTelemetry exporter |
| ET-15 | First pair (PR 3): `workflow.closed.v1` is emitted by the approval engine transaction and the submittal state changes through the consumer. A unit test with the in-memory harness proves the same without a database. | Unit and integration |
| ET-16 | `make check` passes, the relay and worker images start, and `/healthz` and `/readyz` answer (readiness is red when Valkey is down). | `make check`, container smoke test |

Definition of done also includes: a `README.md` section in `apps/api` that says how to run the relay and worker locally with verbose logging, the alert runbooks of D9, and the changelog entry.

## Sources

Accessed on 2026-12-07.

| Ref | Source | Relied on for |
| --- | --- | --- |
| S1 | <https://www.postgresql.org/docs/current/sql-select.html> (The Locking Clause) | `SKIP LOCKED` skips rows that cannot be locked at once, gives "an inconsistent view of the data", and is suited to "queue-like" tables. |
| S2 | <https://docs.bullmq.io/guide/retrying-failing-jobs> | `attempts`, `backoff` types `fixed` and `exponential`, formula `2 ^ (attempts - 1) * delay`, `jitter`. |
| S3 | <https://www.postgresql.org/docs/current/ddl-rowsecurity.html> | Policies can apply `TO` named roles. Superusers and `BYPASSRLS` roles always bypass. Owners bypass unless `FORCE`. No policy means default deny. |
| S4 | <https://docs.bullmq.io/guide/jobs/job-ids> | A job added with an existing custom id is ignored. Ids cannot contain `:` or be only digits. |
| S5 | <https://docs.bullmq.io/guide/going-to-production> | `maxmemory-policy noeviction` is the only safe setting. AOF recommended. No dead-letter guidance. `maxRetriesPerRequest: null` for workers. |
| S6 | <https://www.pgbouncer.org/features.html> | In transaction mode, `SET/RESET`, `LISTEN`, `WITH HOLD` cursors, `PREPARE/DEALLOCATE` and session-level advisory locks are not supported. Protocol-level prepared plans need `max_prepared_statements` above zero. |
| S7 | <https://neon.com/docs/connect/connection-pooling> | Neon's pooler is PgBouncer in transaction mode. `LISTEN/NOTIFY`, session `SET` and session advisory locks do not work on pooled connections. |
| S8 | <https://www.postgresql.org/docs/current/sql-notify.html> | Notifications in a transaction are delivered only on commit and only to sessions already listening. The queue can fill. Payload under 8000 bytes. Recommends sending a key and keeping data in a table. |
| S9 | <https://docs.bullmq.io/guide/jobs/stalled> | A stalled job is moved back to the waiting list or to failed. `maxStalledCount` default 1. The page does not say whether a stalled job can run twice. That follows from at-least-once handling and is treated as true here. |
| S10 | <https://docs.bullmq.io/guide/queues/auto-removal-of-jobs> | `removeOnComplete` and `removeOnFail` by count and by age. Removal is lazy. Finished jobs are kept unless configured. |
| S11 | <https://docs.bullmq.io/bullmq-pro/groups> | Groups (per-group serial processing) sit in the BullMQ Pro section and use `@taskforcesh/bullmq-pro` (a separate package). The page does not use the word "commercial", which is an inference. |
| S12 | <https://docs.bullmq.io/guide/metrics/prometheus> | `exportPrometheusMetrics()` and the gauge `bullmq_job_count` by `queue` and `state`. |

## UNVERIFIED

These points were not confirmed from an official source in this session. The implementing worker confirms each against the pinned versions before relying on it.

1. **BullMQ `UnrecoverableError`** (fail a job without retries) and **`Job#retry`** (move a failed job back to waiting): the pages fetched do not mention them. The behaviour is described from memory of the BullMQ API.
2. **Atomicity of BullMQ bulk add** (`addBulk`): not stated in the pages read. The design does not rely on it (F3).
3. **BullMQ re-delivers a stalled job to another worker, so a handler can run twice:** inferred from S9, not stated there.
4. **Delayed re-queue from inside a processor** for the ordered mode (`moveToDelayed`, or adding a new delayed job with the same `jobId` rules): the exact BullMQ call is not confirmed. Because job ids must be unique (S4), the worker may need a derived id such as `<event id>-d<n>`.
5. **Which provider plans allow replication slots, and whether Neon's pooler carries them:** stated only as "UNVERIFIED for each provider" in the Alternatives table. The conclusion (do not depend on CDC) does not rely on it.
6. **A `DELETE` with a `WHERE` clause also needs a matching `SELECT` policy:** this is the behaviour of PostgreSQL's row security as I know it, but was not quoted from the page in S3. ET-03 proves it.
7. **`pgaudit`-style recording of `pm_relay` reads** is a hosting option per client, not verified here.
8. **Volume planning figure** (under 50,000 events a day, about 1 KB each) is an assumption. So is the claim that a UAE public-holiday block is "several days".
9. **The Valkey container image and the PgBouncer container image for tests,** and whether the Testcontainers Redis module works with Valkey, are not checked. The worker picks and verifies them.

## Open questions

1. **Retention N.** Is 14 days for published outbox rows acceptable to the owner's operations team, or do any client contracts need longer (for example 30 days)? The value is configurable. The leader can rule without the owner (technical).
2. **Single-container demo mode.** `worker.js --with-relay` is allowed for Render demos. Confirm that a demo may run the relay and the worker in one process (it loses the isolation between them).
3. **Event contracts and the integration map.** The map names events without versions (`ipc.certified`). This ADR appends `.v1`. The spec-edit pass should use the versioned names. Confirm that the map's `schema_version` envelope field is replaced by the version in the type name (this ADR assumes yes).
4. **S2 values in DLQ and outbox.** This ADR accepts S2 commercial values in events (E-42 needs them). Confirm that operators with Valkey or database access are within the trust boundary the threat model assumes for S2.
5. **Numbering.** This ADR is numbered 0013 because the leader's plan puts ADR-0011 (browser sessions) and ADR-0012 (hosting re-scope) first. The integration map still calls the event ADR "ADR-0012". The map needs a one-line update after ADR-0012 and ADR-0013 merge.
