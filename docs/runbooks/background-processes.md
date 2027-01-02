# Runbook: relay and worker

The relay moves committed outbox rows to Valkey. The worker runs the consumers and
the recurring jobs. While either is down, the API keeps working and events wait in
PostgreSQL.

## Is it alive?

Each process serves two routes on its health port (relay `3001`, worker `3002`).

| Request        | 200 means                                                 | 503 means                                                  |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| `GET /healthz` | A restart would not help                                  | The relay loop stopped. The platform restarts the process. |
| `GET /readyz`  | Database, Valkey and (relay) the publishing loop are fine | The body names the check that is `down`.                   |

Logs are one JSON object per line with `service` `relay` or `worker`. A healthy
start logs `relay started` or `worker started`.

## `/readyz` is 503

The relay is not ready until its first cycle got through, and again after three failed cycles
in a row or 30 seconds without progress. The chart stops the old relay before it starts the new
one, so a release that cannot publish leaves events waiting in PostgreSQL: roll back or fix it.

| Check           | Look at                                                                          | Do                                                                                                                    |
| --------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `database`      | Is PostgreSQL reachable? Did the role of this process change?                    | The relay accepts only `pm_relay`; neither process may hold a superuser, `BYPASSRLS`, table-owner or engine role.     |
| `valkey`        | Reachability, `maxmemory-policy`, `maxmemory`                                    | Restore `noeviction` with a memory limit. Nothing is lost while it is down.                                           |
| `timerDatabase` | The worker's `WORKFLOW_TIMER_DATABASE_URL`                                       | It accepts only `pm_timer`, with no other role.                                                                       |
| `relayDatabase` | With `--with-relay` only: the relay's own login, next to the worker's `database` | As for `database`, for `EVENTS_RELAY_DATABASE_URL`.                                                                   |
| `relay`         | `relay tick failed`, `lease too short` or `VALKEY_POLICY_INVALID` in the log     | No cycle that made progress for 30 seconds: fix the database or Valkey error the log names, then restart if it stays. |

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
cannot close its queues. A running job is asked to stop after its current step and
is waited for within the same deadline. The relay still exits 0. Give the platform more time than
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
   catch-up: "Republish past events" with `--reason consumer-added`.

## Recurring jobs

The worker schedules them. However many workers run, a job runs once per interval and never
beside itself. A worker that starts runs no extra one. After Valkey loses its data the schedules
are written again within a minute.

| Job | Every | Time limit | What it does |
| --- | --- | --- | --- |
| `attachments.orphan-sweep` | 1 hour | 10 min | Removes upload objects older than 24 hours that nothing refers to |
| `attachments.rescan` | 2 minutes | 15 min | Scans again the uploads an outage left waiting. Fails while [the virus scanner](virus-scanner.md) is down or has old signatures |
| `workflow.timer-sweep` | 1 minute | 5 min | Fires due reminders, due dates, escalations and deemed outcomes |
| `tenancy.audit-chain-verification` | 1 day | 1 to 12 hours, by the chain's length | Verifies the audit chain and anchors its head: [its own runbook](audit-chain-verification.md) |
| `tenancy.idempotency-purge` | 1 hour | 5 min | Deletes expired idempotency keys and their stored responses |
| `exports.cleanup` | 15 minutes | 5 min | Deletes the files of expired exports and marks failed the jobs never finished: [the module](../../apps/api/src/modules/exports/README.md) |
| `site.meeting-generation` | 1 day | 10 min | Makes the next meeting of a recurring series that has none ahead: [below](#meeting-series) |

Each run logs one line, `job run finished`, with `job`, `outcome`, `durationMs` and the job's
counts, and records `pm.jobs.run.duration`. Alert A-16 (ADR-0018 O8): a scheduled job with no
`succeeded` run for three times its period, so 3 hours for the orphan sweep, 6 minutes for the
rescan and 3 minutes for the workflow timers. The rule files do not
exist yet (ADR-0018 slice 8); until then, set this rule up in the client's alerting. A job that is
switched off records nothing and must be left out.

| `outcome`   | Meaning                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| `succeeded` | Done. `complete: 0` means it stopped part way; the next run goes on from there, and its counts include this one's. |
| `failed`    | `cause` names the error class. It runs again at the next interval; consumers are not affected.                     |
| `timed_out` | Over its time limit and abandoned. Find what hangs: the store or the database.                                     |
| `skipped`   | The abandoned run is still going in this process. Restart the worker if it stays.                                  |

If a worker dies during a run, the job pauses for about a minute, then the interrupted run is
repeated on another worker.

A job missing from `jobs` in the `worker started` line has a `job not scheduled` line with the reason.

### The attachment orphan sweep

`ATTACHMENT_ORPHAN_SWEEP` (Helm: `worker.orphanSweep`) is `dry-run` by default: it counts
(`wouldDelete`) and removes nothing.

- The counts are those of the whole pass so far, over as many runs as it takes. **Before
  `delete`:** read the line with `complete: 1` and `dryRun: 1`. Changing the mode drops the saved
  place, so the first delete pass starts at the first file.
- It judges only files of a tenant in its database. Others are left and counted as
  `unknownTenant`: above 0 means the database or the bucket is not the other's. A database with no
  tenant stops the pass with `OrphanSweepRefusedError`, deleting nothing.
- **After restoring the database from a backup: set `dry-run` or `off` before the worker starts.**
  Files stored after the restore point have no row any more, and `delete` would remove them once
  they are 24 hours old. Turn it back on only after each object under `t/` written after the
  restore point has its row restored, or a written decision to lose it.
- **A copy of a production database must never point at the production bucket in `delete` mode**
  (a rehearsed restore, a debugging or staging copy). The copy stopped learning about files when
  it was taken, so every later production file has no row there and would be deleted from
  production. The `unknownTenant` guard does not catch it: the tenant is the same. Give a copy its
  own bucket, or set `off`.
- Its storage identity (`infra/storage/sweep-policy.json`) may list and delete, never read or write.

Files of shared records (keys with `protected-`) are invisible to the worker, which counts them as
`kept`. The **attachment sweeper** (the CronJob) removes their orphans: a file under `t/` that no
row names, or whose row is `infected`, once 24 hours old. The same setting, warnings and storage
identity apply; give the CronJob the same `ATTACHMENT_ORPHAN_SWEEP`. Each run is one whole pass and
logs `Orphaned objects of shared records swept` with the counts. It saves no place: a run stopped by
`activeDeadlineSeconds` starts over, so raise the limit if that line stops appearing. The sweeper
starts only with the `pm_attachment_sweeper` login and exits 1 with `PRIVILEGED_RUNTIME_ROLE`
otherwise.

### The workflow timers

The worker logs in a second time, as `pm_timer` (`WORKFLOW_TIMER_DATABASE_URL`; Helm:
`database.timer.secretRef`). That login writes nothing and reads two things, across tenants: whole
rows of the three timer tables whose timer is pending and due (the ids of tenant, project, instance,
step, organisation and participant, the record type, the GRT record or CON contract id, kind, level
and time), and every row of `workflow_timer_attempt` (the same ids with the retry counts, times and
error code). It reaches no other table. Each listed timer then fires as `pm_app`, under the access
of the organisation whose step it is. Outside `local` the worker refuses
to start without the login, unless `WORKFLOW_TIMERS=off` (Helm: `worker.workflowTimers: false`).

Whether a timer is due, and how late it is, is judged by the database clock, not the worker's.
The timers of a switched-off module are not listed and count no try; they fire when the module is
on again, a deemed outcome more than 24 hours late being withheld. `moduleOff` counts timers whose
own module is on while a later step needs one that is off: each waits 15 minutes, without a try, and
logs `MODULE_DISABLED`. Switch that module on, or decide the step by hand.

A run fires at most 100 timers, one after the other. Its line counts `fired`, `deemedWithheld`,
`noAccess`, `notDue`, `moduleOff`, `busy` and `failed`. `more: 1` means the batch was full: after an
outage the backlog is worked off at 100 a minute. `more: 1` on every run for an hour means the job does not keep up.

| Log line (`event`)            | Meaning                                                                                         | Do                                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflow.timer_failed`       | A try failed. It is tried again later, up to 8 times.                                           | Nothing, unless it repeats; `errorCode` says what failed.                                                                                    |
| `workflow.timer_parked`       | **The deadline action did not happen** and is not tried again (`workflow_timers_parked_total`). | Fix the cause, then put the timer back: "Timers that fail" in the [workflow README](../../apps/api/src/modules/platform/workflow/README.md). |
| `workflow.timer_blocked`      | The company cannot see the record any more (`workflow_timers_blocked_total`). Tried hourly.     | As above: fix the grant or contract membership.                                                                                              |
| `workflow.deemed_withheld`    | A deemed outcome was not granted: `reason` is `late`, `access_lost` or `restored`.              | A person decides the step.                                                                                                                   |
| `workflow.timer_gauge_failed` | The age of the oldest due timer could not be read.                                              | Check the `pm_timer` login and the database.                                                                                                 |

The lines carry the timer, tenant and project ids only.

The gauge `pm.workflow.timers.oldest_due_seconds` says how long the first due timer has waited. The
worker reads it at each export, apart from the job, so it keeps rising when the job, its schedule or
Valkey stands still. Alert when it is above 600 for 5 minutes, or when a worker with the timers on
exports no value.

**After restoring the database from a backup: set `WORKFLOW_TIMERS=off` before the worker starts**
(Helm: `worker.workflowTimers: false`). The restored database still holds as pending every timer
that fell due after the restore point, also those that had already fired. Then:

1. Reconcile the side effects of the lost range (ADR-0019 D7 step 8).
2. Set `WORKFLOW_DEEMED_WITHHOLD_BEFORE` (Helm: `worker.deemedWithholdBefore`) to the moment the
   restored installation goes live, as ISO 8601 with offset, for example
   `2027-03-01T08:30:00+04:00`. In a Compose set-up it belongs in the worker's environment file. A
   value more than 24 hours ahead is refused.
3. Only then switch the timers on. Every overdue reminder and due date fires. A deemed outcome that
   fell due before that moment is withheld (`reason: restored`) and a person decides: a decision
   taken after the restore point is gone, and silence must not overrule it.

This cannot protect a step whose deemed time lies after go-live: the reviewers must enter their lost
decisions again before then. Keep the value until the next restore replaces it. A copy of a
production database (a rehearsed restore, staging) also needs `off`, unless it may act on its own
deadlines.

### What the worker does not run, and why

The abandoned-upload sweeper logs in as `pm_attachment_sweeper`, which may change pending uploads
of every tenant, so it stays its own CronJob. The worker runs handlers of every module; giving it
that login would give each of them that reach. A job belongs here only when what it adds to the
worker reaches no further than the job needs: the timer job alone is handed the `pm_timer` login,
which writes nothing and reads only what "The workflow timers" lists, and the audit verification
alone the `pm_auditor` login, which reads the audit log and writes nothing.

### Meeting series

A meeting that is closed or cancelled makes the next one at once. This job catches the series
whose meetings nobody closed. It works as the company that runs the series, so a company that is
suspended or removed is not visited.

The log line counts `companies`, `series`, `generated` and `failed`. Each failure also logs
`MEETING_GENERATION_FAILED` with the project, the series and the error class; the other series
are not held up, and the next run tries again. A common cause is a project without a code.

## Documents made for a record (review sheets and stamped drawings)

The worker makes them (consumer `documents.render`) while the `document-control` module is on.

- It needs the render instance: `RENDERER_URL`, `RENDERER_USERNAME` and `RENDERER_PASSWORD`, all
  three or none. The production worker does not start without them while the module is on;
  elsewhere it starts, logs `RENDERER_NOT_CONFIGURED`, and jobs stay `queued`. The Helm chart runs
  one ([renderer](renderer.md)). Locally: `make dev-up`, then `http://localhost:3001` with the
  development login of `infra/renderer/compose.yaml`.
- It files the PDF with the document jobs' storage identity (below). A stamped drawing also needs
  `qpdf` and the memory of the compositor, as a canonical copy does; the two run one at a time.
- A job's state is in `grt_document_render_jobs`: `failure_code`, and for a content error
  `failure_detail` (the field and code point, never the text). A job that stays `queued` after its
  dead letter resumes when the dead letter is replayed. A `failed` job, or one still `queued` after
  five minutes, is put back when somebody who may read the document asks again (consumer
  `documents.render-again`; `requests` counts, six at most). Audit action:
  `submittal.documents_asked_again`.

## Programs that read uploaded files

`qpdf`, the PDF compositor and the DXF converter are started confined: each gets its own files, no
connection and no other process. **The server needs Linux 5.13 or later with Landlock enabled**:
`landlock` in the kernel's `lsm=` list (`cat /sys/kernel/security/lsm`), and a container profile
that allows the Landlock and seccomp system calls (Docker's default does).

**Before an installation or a move to another host**, run in the API image on that host:

```sh
perl confine/confine.pl -- /usr/bin/true && echo confined
```

Where it fails, nothing that reads an upload is run:

- The worker's `/readyz` shows `confinement: down`, so a rollout stops there. Its other jobs run.
- The worker logs `CONFINEMENT_UNAVAILABLE` at start, with the reason and the jobs it holds back:
  canonical copies, DXF conversions, and renderings (review sheets and stamped drawings). They stay
  queued and spend no attempt. Put the server right and restart the worker.
- The API logs the same code at start, and refuses print copies. It stays ready.

## The PDF of a DXF drawing

The worker makes it (consumer `documents.dxf-conversion`). It is **off** unless the installation
asks for it:

- Build the API image with `--build-arg DRAWING_CONVERTER=true`: it adds Python and the pinned
  libraries under `/opt/pm-cad`. The default image has neither.
- Set `DRAWING_CONVERSION_ENABLED=true` on the API **and** the worker. The API then accepts
  `image/vnd.dxf` uploads; the worker converts them after they pass the virus scan.
- **Give the worker 2 GiB of memory** (Helm: `worker.resources.limits.memory: 2Gi`): the converter
  runs beside the compositor and the other jobs.
- One file at a time per worker, in a confined process of its own (above): two minutes, 1 GiB of
  address space, 300,000 drawn entities (every copy of a block counts) and 1,000,000 strokes
  (every dash and hatch line). A larger drawing is refused as `TOO_LARGE`; 120,000 separate lines
  fit. The uploader splits the drawing or uploads a PDF.
- A job's state, failure code and the list of what could not be drawn are in
  `grt_conversion_jobs`. A `failed` file is not tried again: the company uploads a PDF, or a
  corrected DXF. Audit action of the uploader's check: `drawing.conversion_confirmed`.
- Switching it off again keeps the PDFs already made. A job still queued stays queued.

## The 3D model of an IFC file

The worker makes it (consumer `documents.model-conversion`,
[design](../design/model-viewer.md)). It is **off** unless the installation asks for it:

- Set `MODEL_CONVERSION_ENABLED=true` on the API **and** the worker. The API then accepts
  `application/x-step` uploads; the worker converts a drawing revision's model after it passes the
  virus scan. The image always holds the converter.
- Give the worker 3 GiB (Helm: `worker.resources.limits.memory: 3Gi`), 4 GiB where DXF drawings
  are converted too. The converter may use 1,280 MiB, which is the worker's whole default limit,
  and other jobs run beside it.
- Switching it off again: a file uploaded but not yet scanned and converted gets no model and stays
  "being prepared". Upload it as a new revision once the switch is on.
- One file at a time per worker, in a confined process of its own: ten minutes, 120,000 elements,
  1,500,000 triangles, 1,280 MiB of memory. Beyond that the job fails as `TOO_LARGE` or
  `TIME_LIMIT` ([measured figures](../../apps/api/model-converter/README.md)).
- A job's state and failure code are in `grt_model_jobs`. The company that uploaded the file may
  choose "Prepare again" on the model's page, five conversions of one file in all. Otherwise it
  exports the model again and uploads it as a new revision.
- The parts are stored as `t/{tenant}/{project}/stored/protected-model-{job}-...`. The attachment
  sweeper keeps the ones a job names and removes what a failed or repeated conversion left. After a
  restore that lost parts, "Prepare again" makes them anew.
- Switching it off again keeps the models already made.

## The canonical copy of an uploaded PDF

The worker makes it (consumer `documents.canonical-copy`) while the `document-control` module is on.

- It needs its own storage identity, `S3_DOCUMENT_ACCESS_KEY_ID` and
  `S3_DOCUMENT_SECRET_ACCESS_KEY` (Helm: `objectStorage.documentCredentialsSecretRef`), with
  `infra/storage/document-policy.json`: it reads stored files and writes under `stored/`, where it
  can also overwrite a file that is there, and lists and deletes nothing. Outside `local` the worker does not start without it.
- `ATTACHMENT_MAX_SIZE_BYTES` (default 100 MiB) is read by the API and the worker: set it on both
  alike. A worker with the lower limit ends an accepted upload as `SOURCE_TOO_LARGE`.
- One file at a time per worker. Its child process may take 768 MiB, and `/tmp` holds the file and
  its copy.
- A job's state and refusal code are in `grt_document_jobs`. A file that stays `queued` after its
  deliveries ran out is in the dead-letter queue; fix the cause, then replay it ("Failed events").
  If it is no longer there (30 days, or discarded), ask again with
  `copy-restart --attachment <id> --execute`: at most once in five minutes and ten times per file;
  after that the file has to be uploaded again. When the outbox has purged the first request, add
  `--project <id> --company <id>`.
- Switching `document-control` off leaves queued jobs as they are.

## A record hook fails

The code `WORKFLOW_HOOK_FAILED` means a record module refused or broke while the workflow engine told
it about a step. The transition rolled back, so nothing was half done. The log line names the hook,
record type, record, instance and step, with the cause's name and code. `A record hook refused`, at
info level, is a module refusing a request: the caller got the reason and nothing needs doing. `A
record hook failed`, at error level, is a fault.

1. Find the line by instance id and read `causeName` and `causeCode`.
2. A database code means a fault below the module: check the database first.
3. Otherwise fix the module or the record it refuses, then repeat the action. A timer retries by
   itself and is parked after its limit.

## An approval nobody can decide

A step whose people left is reassigned by its company's lead or administrator, or by the host's
administrator when the host also holds the record (`POST
/v1/projects/{projectId}/workflow/steps/{stepId}/reassign`; a host without the record gets 404). To
look for approvals with no open step, run for the host's tenant, with the API's settings:

```bash
pnpm --filter @pm/api workflow:stuck <tenant-uuid>
# in the image: node dist/modules/platform/workflow/cli/find-stuck.js <tenant-uuid>
```

It prints ids only, changes nothing, and exits 1 when it finds any.

- `unassignableSteps` above 0: give somebody the role, then reassign the step.
- `unassignableSteps` 0: nothing in the application reaches it, for example an `n_of_m` group left
  open by a release before this check. There is no automatic repair: report it to the developers
  with the instance id.

## Republish past events

For a consumer added by a release, or after Valkey lost its data. It sends events still in the
outbox to **one** consumer. What the consumer already handled is dropped by its inbox, or, for a
consumer whose effect is outside the database (renders, email), by its job row. So a second run
repeats nothing. Events the consumer never saw are acted on now: a notification consumer sends
notifications about them.

**Consumers with an effect outside the database** act on a job row that the producer writes with
its event. A finished job, succeeded or failed, is only acknowledged; a queued one is run. An
event **without** a job row is dead-lettered (`HANDLER_NON_RETRYABLE`; the worker's log line has
`effectCode: JOB_NOT_FOUND`). So for such a consumer, set
`--since` no earlier than the release that began writing its jobs. A dry run cannot tell which
events have a job.

| Flag                | Meaning                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `--consumer <name>` | Required. An unknown name prints the registered ones.                                          |
| `--since <time>`    | Required. ISO time with offset, by when the event was written.                                 |
| `--until <time>`    | Default: the start of the run.                                                                 |
| `--execute`         | Without it the command only counts and changes nothing.                                        |
| `--reason <code>`   | Required with `--execute`: `consumer-added`, `queue-data-lost`, `rollback` or `handler-fixed`. |

Run it without `--execute` first and read `eligible`. `tooOld` (over 33 days, which no consumer
accepts) and `quarantined` rows are not sent. Each tenant's audit log gets one
`events.republish.<reason>.<consumer>` event before anything is sent for it.

**The time window is not readable in the audit log.** It has no column for such values: the window
and the counts are stored as a hash only. They are readable on the `republish started` log line
(`since`, `until`, `reason`). Keep the command's output with the change record.

**Kubernetes and OpenShift.** A one-off Job, rendered from the values of the running release with
the chart of the same version:

```bash
helm get values <release> -n <namespace> -o yaml > /tmp/values.yaml
helm template <release> infra/helm/pm-platform -n <namespace> -f /tmp/values.yaml \
  --set republish.consumer=notifications.planner \
  --set republish.since=2027-01-31T08:00:00Z \
  --show-only templates/republish-job.yaml | kubectl create -n <namespace> -f -
kubectl logs -n <namespace> -f job/<name printed by kubectl create>
```

To send, add `--set republish.execute=true --set republish.reason=consumer-added`.

**Compose.** The Compose files in this repository run the dependencies only, not the application,
so run the API image of the running release with the relay's environment file. Add the `pm_app`
login (`DATABASE_URL`, exported in your shell from the secret store, never typed on the command
line):

```bash
docker run --rm --env-file <relay environment file> -e DATABASE_URL \
  --network <network of the database and Valkey> <API image of the release> \
  node dist/processes/republish.js --consumer notifications.planner --since 2027-01-31T08:00:00Z
```

To send, add `--execute --reason consumer-added`.

The result is the last log line: `sent`, `alreadyQueued` (the queue still holds the job; finished
jobs are kept for an hour) and `failedInQueue` (the job is dead-lettered and is **not** sent
again; replay it, "Failed events"). Exit code 0 is done,
2 is a command it did not understand, 1 is anything else. After `REPUBLISH_NO_ROOM` or any other
failure part way, let the worker drain and run the same command again.

## Failed events

A delivery whose attempts ran out is **dead-lettered** (the failed set of `events.<consumer>`,
kept 30 days), and an outbox row the relay cannot publish is **quarantined**. Neither comes back by
itself. Find the cause first: the worker's `event dead-lettered` line and the relay's
`OUTBOX_ROW_QUARANTINED` line name it. Watch `bullmq_job_count{pm.state="failed"}` and
`events_outbox_quarantined_total`.

The command is `processes/dead-letters.js`, with the relay's login, the application's login and
Valkey, and no signing key. It reads by default and changes something only with `--execute`. It
shows ids and codes, never a payload. Its log lines are the record of what was done.

| Arguments                                                  | What it does                                                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `list`                                                     | Dead letters per consumer, and the number of quarantined rows                      |
| `list --consumer <name>`                                   | The dead letters of one consumer, oldest first                                     |
| `replay --consumer <name> --all` (or `--event <id>`)       | Moves them back to waiting. The inbox applies each once. `--limit N` (default 50)  |
| `discard --consumer <name> --event <id> --reason "<text>"` | Removes one for good. The reason is logged: no names, amounts or document contents |
| `quarantine-list`                                          | Quarantined rows, oldest first                                                     |
| `quarantine-release --event <id>`                          | The relay claims the row again                                                     |
| `copy-restart --attachment <id>`                           | Asks again for one canonical copy that stays queued                                |

- A replay refuses `INVALID_ENVELOPE_SIGNATURE`, a security signal, unless `--force` is given.
- `UNKNOWN_EVENT_VERSION` in the failed set: no running worker knows the event. Upgrade the
  worker, then replay.
- A replay after more than 33 days fails with `ENVELOPE_TOO_OLD`.

On Kubernetes the command is a one-off Job:

```sh
helm template <release> infra/helm/pm-platform -n <namespace> -f <your values> \
  --set-json 'deadLetters.args=["list"]' \
  --show-only templates/dead-letters-job.yaml | kubectl create -n <namespace> -f -
kubectl logs -n <namespace> -f job/<the name kubectl printed>
```

Where there is no Kubernetes, run it in a one-off shell of the API image with the same variables:
`node dist/processes/dead-letters.js list`. Exit code 0 is done, 2 is a command it did not
understand, 1 is anything else.

## Retention

The relay deletes, once an hour, outbox rows published more than `EVENTS_OUTBOX_RETENTION_DAYS`
ago (default 14, 3 to 90; Helm `relay.outboxRetentionDays`) and inbox rows older than 35 days.
Unpublished and quarantined rows are never deleted. `republish` reaches only what is still there.

It logs `retention purge finished` with the counts, or `RETENTION_PURGE_FAILED`, and records
`pm.jobs.run.duration` with `pm.job` `events.retention-purge`. A failure does not stop publishing;
it is tried again after five minutes. `permission denied` in the cause means the migration that
grants the delete has not run.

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

## Sending documents by email

The worker hands to the mail server what a person sends to a subcontractor
([design](../design/send-to-subcontractor.md)). It is off until these are set.

| Variable | Process | Meaning |
| --- | --- | --- |
| `MAIL_ADDRESS_SEALING_KEY` | API and worker | 32 random bytes, base64, from the secret manager. Without it no contact can be added |
| `MAIL_ADDRESS_SEALING_KEY_ID` | API and worker | Name of the key, `v1` by default |
| `MAIL_ADDRESS_EARLIER_KEYS` | API and worker | `id:base64` pairs, by commas: keys that only read |
| `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT` | worker | The mail server. Without a host a send fails with "not set up" |
| `MAIL_SMTP_SECURE` | worker | `true` for TLS from the start; otherwise the connection is upgraded or refused |
| `MAIL_SMTP_USERNAME`, `MAIL_SMTP_PASSWORD` | worker | Both or neither |
| `MAIL_FROM` | worker | The sender's address of the installation |

- **Losing the key** makes every stored address unreadable: back it up with the other keys. Such a
  contact is listed without its address; retire it and add it again.
- The worker reads the files with its document storage identity, so it needs one.
- A send gets eight tries, over about twenty minutes. After the last one it ends as not sent, "the
  mail server could not be reached", and replaying its dead letter does nothing: the sender sends
  anew. A dead letter of a send that is still waiting (another fault) is not sent either once the
  same files have been sent to that contact again, or after 24 hours.
- "Not sure it arrived": the server may or may not have taken the message. Look for the
  `Message-ID` (`documents.send.<send id>`) in the mail server's log before anyone sends again.
- Half-set mail settings: `/readyz` of the worker is down on `mail` and the log has
  `MAIL_HALF_SET` with the variable. A worker that is not ready holds a rolling update.
- The job `documents.erase-retired-contacts` runs every six hours.

**Rotate the sealing key.**

1. Make 32 new random bytes and give them a new id, for example `v2`.
2. Set `MAIL_ADDRESS_EARLIER_KEYS` to the old `id:base64` (keep those already listed),
   `MAIL_ADDRESS_SEALING_KEY_ID` to the new id and `MAIL_ADDRESS_SEALING_KEY` to the new key, on the
   API and the worker together.
3. Keep the old key in the list as long as a contact it sealed is in use. Nothing re-seals a
   contact: retiring and adding it again moves it to the new key.

**Kubernetes.** `documentMail.enabled: true`, `documentMail.sealingKey.secretRef`, and the server
under `smtp`. Off by default. The API is given the sealing key and no mail server setting. The story
compose file passes the same variables through from the shell, empty by default.
