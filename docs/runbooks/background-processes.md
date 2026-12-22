# Runbook: relay and worker

The relay moves committed outbox rows to Valkey. The worker runs the consumers.
While either is down, the API keeps working and events wait in PostgreSQL.

## Is it alive?

Each process serves two routes on its health port (relay `3001`, worker `3002`).

| Request | 200 means | 503 means |
| --- | --- | --- |
| `GET /healthz` | A restart would not help | The relay loop stopped. The platform restarts the process. |
| `GET /readyz` | Database, Valkey and (relay) the publishing loop are fine | The body names the check that is `down`. |

Logs are one JSON object per line with `service` `relay` or `worker`. A healthy
start logs `relay started` or `worker started`.

## `/readyz` is 503

The relay is not ready until its first cycle got through, and again after three failed cycles
in a row or 30 seconds without progress. The chart stops the old relay before it starts the new
one, so a release that cannot publish leaves events waiting in PostgreSQL: roll back or fix it.

| Check | Look at | Do |
| --- | --- | --- |
| `database` | Is PostgreSQL reachable? Did the role of this process change? | The relay accepts only `pm_relay`; neither process may hold a superuser, `BYPASSRLS`, table-owner or engine role. |
| `valkey` | Reachability, `maxmemory-policy`, `maxmemory` | Restore `noeviction` with a memory limit. Nothing is lost while it is down. |
| `relayDatabase` | With `--with-relay` only: the relay's own login, next to the worker's `database` | As for `database`, for `EVENTS_RELAY_DATABASE_URL`. |
| `relay` | `relay tick failed`, `lease too short` or `VALKEY_POLICY_INVALID` in the log | No cycle that made progress for 30 seconds: fix the database or Valkey error the log names, then restart if it stays. |

## The relay is stuck

Signals: `events_relay_oldest_unpublished_age_seconds` above 30 for 5 minutes
(ticket) or 120 (page); `events_relay_last_success_timestamp_seconds` stops moving.

1. `GET /readyz` on the relay and read its errors.
2. `events_relay_paused` 1: a consumer queue is over `EVENTS_QUEUE_WAITING_LIMIT`
   or Valkey memory is high. Find the slow consumer in the worker first.
3. `OUTBOX_ROW_QUARANTINED`: one row cannot publish. See "Events troubleshooting"
   in `docs/development.md`.
4. A restart is safe at any time: leases expire and the inbox drops repeats.

## The worker is stuck

Signals: waiting jobs grow, `events_consumer_failures_total` rises, or
`event dead-lettered` in the log. `JOB_STALLED` means a handler blocked or the
process died. A restart is safe: BullMQ redelivers and the inbox drops repeats.

## Stopping

`SIGTERM` turns `/readyz` to 503, finishes the current batch and active jobs, then
exits 0. `SHUTDOWN_TIMEOUT` in the log means the deadline passed
(`SHUTDOWN_TIMEOUT_MS`, 25 s) and the process exited 1; unfinished work is
redelivered. A worker stopped while Valkey is down always ends this way, because it
cannot close its queues. The relay still exits 0. Give the platform more time than
the deadline before it kills the process.

## Upgrade a release that adds a consumer

A relay of the previous release marks an event published without the new consumer, and nothing
sends it again by itself (ADR-0013 Amendment 1).

1. Check the release notes for a new consumer or subscription.
2. The chart stops the old relay before the new one starts (`Recreate`); events wait in
   PostgreSQL. Anywhere else, stop it yourself first: in the demo, the worker service that runs
   `--with-relay`.
3. Upgrade.
4. Check that the relay is ready. A consumer that needs events from before the upgrade needs a
   catch-up; see the amendment.

## Signing keys

`EVENTS_SIGNING_PRIVATE_KEY is not a readable base64 DER key` stops the relay at
start-up. `INVALID_ENVELOPE_SIGNATURE` in the worker means its
`EVENTS_VERIFY_PUBLIC_KEYS` lacks the relay's key, or an envelope was altered:
treat the second as a security event.

## Rotate the signing key

The order matters: a worker must know a public key before the relay signs with it.
No event is lost, because the worker accepts several public keys at once.

1. Make a new pair and a new key id (command in `docs/development.md`, "Run the
   relay and the worker"). Put the private half straight into the secret store.
2. Add `newId:publicKey` to `EVENTS_VERIFY_PUBLIC_KEYS`, keeping the old entry,
   and restart every worker (Helm: `events.verifyPublicKeys`, then upgrade).
3. Give the relay the new `EVENTS_SIGNING_KEY_ID` and private key and restart it.
4. Wait 35 days, so that no queued or dead-lettered event still carries the old id.
5. Remove the old entry from `EVENTS_VERIFY_PUBLIC_KEYS` and restart the workers.

If a private key may have been exposed, do steps 1 to 3 at once, then step 5
without waiting. Events signed with the old key then fail with
`INVALID_ENVELOPE_SIGNATURE` and need a security review before any requeue.

## Requests wait for a database connection

Alert when `db.client.connection.pending_requests` stays above 0 for some minutes. Either the pool
is too small for the load or a query hangs. Look at `db.client.connection.count` for the same
`pm.db.pool.role`: all connections `used` while `db.client.operation.duration` records few
completions means queries are stuck, so look for locks and long statements in PostgreSQL. Many
completions mean load: raise the pool size. Only the API exports these metrics today.
