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

| Check | Look at | Do |
| --- | --- | --- |
| `database` | Is PostgreSQL reachable? Did the role of this process change? | The relay accepts only `pm_relay`; neither process may hold a superuser, `BYPASSRLS`, table-owner or engine role. |
| `valkey` | Reachability, `maxmemory-policy`, `maxmemory` | Restore `noeviction` with a memory limit. Nothing is lost while it is down. |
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
exits 0. `SHUTDOWN_TIMEOUT` in the log means the deadline passed; unfinished work
is redelivered.

## Signing keys

`EVENTS_SIGNING_PRIVATE_KEY is not a readable base64 DER key` stops the relay at
start-up. `INVALID_ENVELOPE_SIGNATURE` in the worker means its
`EVENTS_VERIFY_PUBLIC_KEYS` lacks the relay's key, or an envelope was altered:
treat the second as a security event.
