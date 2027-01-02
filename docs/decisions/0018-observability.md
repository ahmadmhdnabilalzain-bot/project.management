# 0018. Observe the platform with OpenTelemetry and redact by allow-list inside each process

- **Status:** Proposed
- **Date:** 2026-12-07
- **Deciders:** leader session. No business question is needed: nothing here changes scope, price or the owner's data promises. Points that need the leader's ruling are listed under "Open questions".

## Context

Standards section 5 (L-012) requires that any failure can be diagnosed from logs, ids and a test. ADR-0004 named OpenTelemetry for traces and metrics. ADR-0009 sketched a collector sidecar that writes to CloudWatch and X-Ray, but ADR-0012 now makes hosting portable: demos run on Render and Neon, and each client's production runs on the hosting that client picks (L-031). So observability cannot assume one vendor, one cloud or one backend.

### What exists today

- **Logs.** Structured pino JSON with `requestId` and `tenantId` on every line, an allow-listed request serializer, scrubbing of S3 and S4 field names and presigned-URL parameters, and a sanitised error serializer (`apps/api/src/platform/logging/`). Threat T-29 and test ST-16 cover this.
- **Request id.** `x-request-id` is accepted when it matches `^[A-Za-z0-9._-]{1,128}$`, otherwise generated, and returned in Problem Details (`platform/http/request-id.ts`).
- **Health.** `GET /health` (liveness, no checks) and `GET /ready` (readiness, database only, `READINESS_TIMEOUT_MS`). Both are excluded from request logs.
- **Nothing else.** No traces, no metrics, no SLOs, no alerts, no runbooks, no Valkey or outbox checks.

### Forces

| Force | Source | Consequence |
| --- | --- | --- |
| Telemetry is data. Logs, traces and metrics are copied widely, kept long and read by operators | T-29, T-27, ASVS V16 | Nothing in S2, S3 or S4 may reach telemetry, by construction rather than by caller discipline |
| Residency | L-020, ADR-0005, T-32 | Production telemetry stays in the client's chosen region. Any telemetry backend is a vendor-register entry |
| No vendor lock-in; clients may run their own stack, and who operates it is open (owner question g) | L-031, ADR-0012 | A vendor-neutral wire format (OTLP). The application never talks to a vendor SDK |
| Government clients may want logs in their SIEM | L-030, GOV-25 | Plain structured stdout logs that any shipper can collect |
| Small team, few moving parts | ADR-0004 | One SDK, a short instrumentation list, no agents with elevated rights |
| OpenShift restricted profile for client production | ADR-0012 | No privileged or host-level agents, no eBPF DaemonSet |
| Multi-tenant, parties not mutually trusted | L-023, ADR-0005 | Telemetry must not become a side channel that shows one tenant's activity to another, or tenant business content to support staff |
| R1 pilot scale: 200 tenants, 1,000 projects, 5,000 concurrent users | spec 01 NFRs | Metric and trace volume must be sized, bounded and cheap |
| Demo on Render: logs are the only log store, kept 30 days or less | leader ruling, ADR-0012 | The demo profile must work with logs alone and must not require a metrics or trace backend |

### Terms

- **S2, S3, S4** are the field-sensitivity classes of spec 01 section 3.5 (S2 commercial, S3 personal, S4 wages and bank details). The leader's ruling on client IP calls it "personal data (S2)", while spec 01 puts personal data at S3. Either way the class is S2 or above, so the "never in telemetry" rule applies. The label mismatch is listed under "Open questions".
- **Telemetry** means logs, traces and metrics. **The audit log** is a business record that stores identifiers and hashes only (spec 01 R-37); it is not observability and is never fed from telemetry.
- **Process roles:** `api`, `relay` (publishes outbox rows to BullMQ) and `worker` (runs jobs), per ADR-0013. All three ship in one image with different entry points.

## Decision

**Instrument the API, relay and worker with OpenTelemetry for traces and metrics, export over OTLP to whatever the deployment provides, and keep logs as structured JSON on stdout correlated to traces by id. Every exported attribute passes through one allow-list inside the process, so a field the code does not name never leaves it. Telemetry is off by default for `local`, log-only on the Render demo, and explicit and required in production.**

The decisions below are numbered O1 to O10 so reviews and later ADRs can cite them.

### O1. Signals and what is stable

| Signal | Mechanism | Stability of the JavaScript SDK (opentelemetry.io, accessed 2026-12-07) [V1] | Decision |
| --- | --- | --- | --- |
| Traces | OpenTelemetry SDK, OTLP export | Stable | Use |
| Metrics | OpenTelemetry SDK, OTLP export | Stable | Use |
| Logs | pino JSON on stdout. Trace ids added by the pino instrumentation | Logs SDK is **Development** | **Do not use the OpenTelemetry Logs SDK.** Keep stdout JSON, which every platform collects (Render, Kubernetes, ECS) and which the existing redaction already covers. Set `disableLogSending: true` on the pino instrumentation so no second log path appears |

Semantic-convention status matters for dashboards and alerts that outlive a library upgrade [V2]. The HTTP and database pages are marked **Mixed** and the messaging page **Development**. We therefore use the stable HTTP and database names (`http.server.request.duration`, `http.request.method`, `http.route`, `http.response.status_code`, `db.client.*`) in alerts. Everything messaging-related and everything product-specific uses our own `pm.*` names, which we version ourselves. A contract test (slice 9) fails if a dashboard or alert references a metric name that the code no longer emits.

### O2. Instrumentations, versions and maturity

Versions are the latest on the npm registry on 2026-12-07 [V3]. Packages numbered `0.x` are not covered by the SDK's stable guarantee, so we pin exact versions, update them through the dependency bot, and gate every update on the redaction suite (O6).

| Package | Version | Used for | Status and notes |
| --- | --- | --- | --- |
| `@opentelemetry/api` | 1.10.0 | Tracer and meter API in application code | Stable. Without an SDK it is a no-op, which is how `local` stays silent [V1] |
| `@opentelemetry/sdk-node` | 0.302.0 | SDK wiring (resource, propagator, sampler, readers) | Experimental numbering. Wrapped by our own `platform/telemetry` module so a change stays in one place |
| `@opentelemetry/sdk-trace` | current 3.x line | Span processors and sampler | `sdk-trace-base` is deprecated in favour of `sdk-trace` per its npm notice [V4]. Use the new package |
| `@opentelemetry/sdk-metrics` | 3.1.2 | Meter provider, views, cardinality limits | Stable |
| `@opentelemetry/exporter-trace-otlp-http`, `exporter-metrics-otlp-http` | 0.302.0 | OTLP over HTTP | gRPC is not used in R1: fewer native dependencies and proxy-friendly |
| `@opentelemetry/instrumentation-http` | 0.302.0 | Inbound and outbound HTTP, `http.server.request.duration` | Beta. Query-string redaction options exist but are experimental, so we do not rely on them (O6) [V6] |
| `@fastify/otel` | 1.0.2 | Fastify route spans and `http.route` | Maintained by the Fastify authors. The contrib `instrumentation-fastify` is deprecated in favour of it [V4]. Needs Node 22.15 or later (we run 26.14), API 1.10 and SDK 3.x, and must be registered before routes [V5] |
| `@opentelemetry/instrumentation-undici` | 0.36.1 | Outbound `fetch` (for example Keycloak) | Beta |
| `@opentelemetry/instrumentation-pg` | 0.79.1 | Database spans and pool metrics for `pg` 8 | Beta. `enhancedDatabaseReporting` stays false, `ignoreConnectSpans` true, `requireParentSpan` true [V8] |
| `@opentelemetry/instrumentation-ioredis` | 0.74.1 | Valkey and BullMQ commands (when those dependencies land) | Beta. A custom `dbStatementSerializer` records only the command name, never arguments, because BullMQ arguments contain job data [V9] |
| `@opentelemetry/instrumentation-pino` | 0.72.1 | `trace_id`, `span_id` and `trace_flags` on log lines | Beta. Supports pino 5.14 up to 10 (we run 10.4) [V10] |
| `@opentelemetry/instrumentation-runtime-node` | 0.39.1 | Event-loop utilisation and delay (USE saturation of Node itself) | Beta. Emits `nodejs.eventloop.*` metrics [V18] |

**Deliberately not used:**

- `@opentelemetry/auto-instrumentations-node` (the meta package). It switches on dozens of instrumentations, including ones that record statements and file and DNS activity. We name each instrumentation instead (least privilege).
- `@opentelemetry/instrumentation-nestjs-core`. `@fastify/otel` already gives a handler span, and our own use-case spans (`traced()` helper) are named for the domain operation. Revisit if controller-level naming is missed.
- `bullmq-otel` 2.0.1 [V15]. We carry trace context in our own outbox and job envelope (O9). We do not yet know which attributes `bullmq-otel` records, and job data must never reach a span. Evaluate in slice 6 (UNVERIFIED).
- W3C `baggage` propagation. Baggage is arbitrary key-value data forwarded to every downstream call. The only propagator is W3C Trace Context.

**Loading.** The code base is ESM, so instrumentation must load before the application modules. Each entry point starts with `node --import ./dist/platform/telemetry/register.js`. The register module reads its settings through the single config module (Standards section 3), starts the SDK, and registers the Fastify plugin from the bootstrap before routes (whether `@fastify/otel` can attach to the Nest Fastify adapter before routes is UNVERIFIED and is the first spike in slice 2).

**Startup self-check.** If `TELEMETRY_MODE` is not `off` and the global tracer provider is still the no-op one when the application starts, the process refuses to start with the message "telemetry enabled but SDK not registered (is `--import` missing?)". Forgetting the loader is the most common cause of missing spans, and this makes it loud (Standards section 1: no silent failures).

### O3. Export, profiles and configuration

Export is OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT`. A sidecar or a node-local collector is the normal target. A client may point it at its own collector, or at a vendor's OTLP endpoint if the client chooses that vendor. Nothing in the code names a vendor [V11].

| Profile | Traces and metrics | Logs | Notes |
| --- | --- | --- | --- |
| `local` | **Off** (`TELEMETRY_MODE=off`). The SDK is not started and every API call is a no-op | Pretty or JSON to the terminal at `LOG_LEVEL` | An optional Compose profile (`make dev-up-observability`) adds a collector and a local viewer. The viewer is chosen in slice 7 and is not a dependency |
| `demo` (Render and Neon, synthetic data only) | **Off by default**; on only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set | Render's log store. Retention is set by plan (Hobby 7, Pro 14, Scale and Enterprise 30 days), so 30 days or less holds on every plan. Render processes at most 6,000 application log lines per rolling 60 seconds per instance [V14] | See "What the demo can do" below |
| `production` (per client) | **Required and explicit.** `TELEMETRY_MODE` has no default. Either `otlp` with an endpoint, or `off` set on purpose, otherwise startup fails naming the key | stdout JSON collected by the client's platform | The Helm chart ships a collector configuration (O6 layer 5) |

**What the demo can do on Render** (facts from Render's documentation [V14]):

- Logs: stdout JSON appears in the Render log explorer with the platform's own labels. SLO checks in the demo are log queries over the request log line (`responseTime`, `res.statusCode`, `requestId`).
- Platform metrics (CPU, memory and so on): Render can push them to an OpenTelemetry-compatible provider, but only for workspaces on a Pro plan or higher. Whether the demo workspace has one is an owner decision. Without it the demo has no resource metrics.
- Traces: Render's documentation lists log streaming and metrics streaming only. We found no trace ingestion. If the owner wants demo traces, we run a collector as a Render private service and forward to a backend of the owner's choice. The data is synthetic, so egress is acceptable for the demo only. UNVERIFIED: any first-party Render trace feature.
- Processes: in the demo the relay may run inside the worker (`worker --with-relay`, accepted only when `DEPLOYMENT_PROFILE=demo`, ADR-0013 D11). That single process reports as `worker`, exports the relay metrics as well, and its `/readyz` includes the relay checks.
- Health checks: Render treats a health check as a routing and restart signal. A failing check stops routing after 15 seconds and restarts the instance after 60 seconds [V14]. So the demo's `healthCheckPath` must be `/startupz` (O7), which latches to 200 once startup succeeded. Pointing it at the readiness endpoint would restart every instance in a loop during a database outage and fix nothing.
- Client IP is not written to demo logs (`SECURITY_LOG_CLIENT_IP=false`): the demo's real users are prospects, and the data policy there is "synthetic data only".

**Configuration** (all validated by the config module, fail fast with the key name, no other module reads `process.env`):

| Variable | Values | Default | Purpose |
| --- | --- | --- | --- |
| `TELEMETRY_MODE` | `off`, `otlp`, `console` | `off` in `local` and `demo`; required in `production` | `console` prints spans and metrics for debugging |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | URL | none | Required when mode is `otlp`. `https://` required in `production` unless the host is `localhost` (sidecar) |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, `http/json` | `http/protobuf` | gRPC is not supported in R1 [V11] |
| `OTEL_EXPORTER_OTLP_HEADERS` | key=value list | none | Authentication to a remote collector. Treated as a secret: loaded from the environment or a secret manager, never logged |
| `TELEMETRY_TRACE_SAMPLE_RATIO` | 0 to 1 | `1` in `demo`, `0.1` in `production` | Head sampling ratio (O4) |
| `TELEMETRY_METRIC_INTERVAL_MS` | 5,000 to 300,000 | 30,000 | Export interval. 30 seconds is half the OpenTelemetry default so relay-lag alerts react faster |
| `SECURITY_LOG_CLIENT_IP` | boolean | `true` in `production`; `false` in `local` and `demo` | Whether security events carry the client address (O6) |

`OTEL_SERVICE_NAME` is not read. The service name comes from the process role (`api`, `relay`, `worker`, the same values the log field `service` carries, ADR-0013 D9) so it cannot drift. We pass every option to the SDK explicitly, so stray `OTEL_*` variables set by a platform cannot change behaviour (a test sets conflicting ones and asserts ours win). Resource attributes: `service.name`, `service.version` (`APP_VERSION`), `service.instance.id`, and `deployment.environment.name` set to the deployment profile [V19].

### O4. Sampling

- **Metrics are never sampled.** They are the SLO source of truth.
- **Logs are never sampled at `info` and above.** Every error log carries `requestId` and `trace_id`, so a failure is diagnosable from logs even when its trace was dropped. This is the main reason head sampling is acceptable.
- **Head sampling** uses a parent-based sampler built in code, because environment variables alone cannot express it [V11]:
  - root spans use a trace-id-ratio sampler at `TELEMETRY_TRACE_SAMPLE_RATIO`;
  - a remote parent that is flagged sampled is **not** trusted: it is re-decided by the same ratio sampler. This stops an outside client from forcing 100% sampling by sending `traceparent` with the sampled flag, which would turn telemetry cost into a denial-of-service lever (OB-4);
  - a remote parent that is not sampled is dropped;
  - spans of a consumer whose origin link is sampled are sampled (O9), so both halves of a causal chain exist together.
- **Tail sampling** is done where we run a collector: keep every trace with an error status and every trace slower than the route class's SLO threshold (1 second as the default), and ratio-sample the rest. The collector's `tail_sampling` processor is beta for traces and stateful, so replicas must be sharded by trace id [V13]. Where a client runs no collector, head sampling alone applies and the logs cover errors.
- **Probes and noise are not traced:** `/healthz`, `/readyz` and `/startupz` are excluded through `ignoreIncomingRequestHook` and `config: { otel: false }` on those routes [V5], [V6]. The pg connection spans are off (`ignoreConnectSpans`), and spans without a parent are not created for database or Valkey calls (`requireParentSpan`), which removes migration and background-loop noise.
- **Defaults:** 10% in production is a starting point sized for the R1 design point (5,000 concurrent users). It is a pilot calibration item, not a measured value (Standards section 1).

### O5. Cardinality, and the tenant question

**Rule: the tenant id is a log field and a span attribute. It is never a metric label.**

| Signal | Carries the tenant id? | Reason |
| --- | --- | --- |
| Logs | Yes, `tenantId` (already done by the mixin) | The first debugging key. Logs have no cardinality cost, and the id is an opaque UUID |
| Spans | **No tenant id.** Only `pm.tenant.bucket` (below) | A span has no need for the raw id: an operator who has a tenant's id finds its traces through the logs, which carry `tenantId` and `trace_id`. Spans carry no user id, project name or business value |
| Metrics | **No** | Cardinality: 200 tenants multiplied by about 400 routes and 6 status codes is 480,000 series per histogram before buckets, far beyond the SDK's default limit of 2,000. Data protection: per-tenant series reveal which companies are customers, and when they are active, to everyone who can read a dashboard |
| Metrics and spans, bounded | `pm.tenant.bucket`, 16 values (first hex digit of an HMAC of the tenant id under a per-deployment key). On metrics it is allowed on two counters only: `pm.tenant.requests` and `pm.tenant.rate_limited`. On spans it is a plain attribute | Detects a noisy neighbour (one bucket far above the rest) and lets a trace search be narrowed, without naming anyone. Resolving a bucket to tenants needs the key and is a ticketed support action (O10) |

Per-tenant usage figures for capacity or billing come from the database (usage tables), not from telemetry.

**Cardinality limits.**

- Every metric attribute is declared in code from a closed set (a TypeScript union per attribute). Free strings cannot be passed as a label.
- `http.route` is the route template from the route registry, and an unmatched request is `unmatched`. Unknown HTTP methods become `_OTHER`, as the semantic convention requires [V20]. Request paths, query strings, user agents, user ids and error messages are never labels.
- The meter provider has an explicit limit per instrument type, set on the reader through `cardinalityLimits` (the default of 2,000 is too low for the HTTP histogram, which can reach about 2,400 attribute sets at R1 route counts) [V12]. The HTTP duration histogram gets 5,000 and counters 2,000. The route count is unknown until R1 is built, so this budget is recalculated in slice 4.
- When a limit is hit the SDK folds the excess into a point with `otel.metric.overflow=true` [V12]. Alert A-13 fires on that attribute.
- Budget: at most 20,000 active series per process. A CI test (slice 9) drives the running app with 10,000 requests of random paths, methods and headers and asserts the series count stays under budget and no label value falls outside its declared set.

### O6. Never in telemetry, and the redaction layers

**Never in logs, spans or metrics:**

1. Any S2, S3 or S4 value (spec 01 section 3.5), whatever the field is called. Anything derived from a contract-scoped (CON) record, such as amounts, contract ids, subcontract names or price-bearing text, is S2 and never enters telemetry (R7). `db.collection.name` and `pm.event.type` reveal only table and event names, never CON values.
2. Credentials and tokens: `Authorization`, cookies and session ids, access and refresh tokens, API keys, OTLP headers.
3. Presigned URLs and their parameters (`X-Amz-*` and the other signing parameters). They are bearer credentials.
4. Request and response bodies, and SQL parameter values. Job and event payloads travel in outbox and queue rows. Telemetry sees ids only. **AI prompts and completions, clause text and record content are never in spans, logs or metrics** (ADR-0008); only the `pm.ai.*` keys below may describe an AI call. **Bodies are never logged or captured: the allow-listed request serializer (id, method, path without query) is the control, not a scrubber.** Scrubbing by field name exists only as defence in depth. Today the name lists cover S3 and S4 only, so **S2 values are not scrubbed by name**. Slice 1 adds an explicit S2 key list to the shared classifier (amounts, rates, unit prices, contract values and the other S2 field names from specs 05 and 07).
5. Free text a user typed (titles, comments, minutes), and exception messages from the database driver (T-29: unique-violation messages echo the value).
6. The client IP address, except as set out next.

**The one exception (leader ruling).** The client IP is personal data. It is written only on **security events** (failed sign-in, rate-limit rejection, policy denial, signature or QR verification failure), only when `SECURITY_LOG_CLIENT_IP` is true, never to a span or a metric, and never to the audit log. Security events go to a distinct log stream (`stream: "security"` field, and a separate stream where the log platform can route it) with at most 30 days' retention and narrower access (O10). The ordinary request log line does not carry the IP.

**Layers.** Each layer assumes the one before it failed.

| Layer | Where | What it does | Status today |
| --- | --- | --- | --- |
| 0. Do not collect | Instrumentation options | No header capture (`headersToSpanAttributes` unset). `enhancedDatabaseReporting` off. ioredis records the command name only. No body capture exists. Baggage off | New |
| 1. One shared classifier | `platform/redaction/` (moved out of `platform/logging/sensitive-data.ts`, which re-exports it) | `isSensitiveKey`, `scrubString` for presigned-URL parameters, and the database-error sanitiser, used by the logger **and** by telemetry, so the two cannot diverge | Exists for logs (S3 and S4 names only); slice 1 extracts it and adds the S2 key list |
| 2. Span allow-list | A wrapping `SpanExporter` in front of the OTLP exporter | Deny by default. Only the attribute keys in the **allow-list table below** are exported, each with its data class, and no wildcard (an unknown `pm.*` key is dropped like any other). Dropped on purpose: `url.full`, `url.path`, `url.query`, `db.query.text`, `db.statement`, every `http.*.header.*`, `user_agent.original`, `enduser.*`. Remaining string values go through `scrubString`, and values are cut at 256 characters (the SDK also has attribute value length limits). Applies to span attributes, span events, links and the status message. `exception` events keep `exception.type` only: the message and stack trace are dropped (they stay in the scrubbed log, found by `requestId`), and the status message is dropped. **Span names** come only from the route registry template: `{METHOD} {template}`, and any unmatched route is `{METHOD} unmatched`. A raw request path never becomes a name. The exporter wrapper also validates every name as defence in depth: after the method, each path segment must be a literal (lowercase letter first, then letters, digits, `_` or `-`), a `:param` or `{param}`, or `*`. A segment is rejected, and the whole name becomes `{METHOD} unmatched`, if it is all digits, is a run of hex digits and dashes of 8 or more characters (a UUID or other id), contains `@`, `?` or `=`, or has a dot (a file name). Checked in a script against the cases in T13 | New. **Proven in a spike (V21)**: an exporter that hands the OTLP exporter a sanitised copy of each finished span kept the route and exception type and sent no canary value on the wire |
| 3. Metric allow-list | Views on the meter provider, and typed instrument factories | Every instrument has a declared attribute list. A view with an `attributesProcessors` entry drops any other attribute. Our own instruments are created only through a factory whose label types are closed sets | New. **Proven in a spike (V21)** on `sdk-metrics` 3.1.2: a view dropped an undeclared attribute from the exported data point |
| 4. Log layers | Existing pino formatters, hooks and serializers | Field-name scrubbing, presigned-URL stripping, error sanitiser, request serializer without query string. The pino instrumentation adds only the three trace fields | Exists |
| 5. Collector | Reference collector configuration in the Helm chart and Compose | The `redaction` processor with `allowed_keys` and a blocked-value list (beta for traces, alpha for logs and metrics), plus an `attributes` deletion for the dropped keys [V13] | New. Where a client runs its own collector, this is a recommendation we cannot enforce, which is why layers 2 and 3 live in our process |
| 6. Canary test | CI | See "Tests" | Planned (ST-16) |

**The span attribute allow-list.** Every key has a data class, and the list type only accepts `S0` (public within the project, spec 01 section 3.5), so an attribute of class S1 or above cannot be added without changing the type, which a reviewer sees. A test (T3) fails if an entry lacks a class or is not `S0`.

| Key | Data class | What it holds, and why it is safe |
| --- | --- | --- |
| `http.request.method` | S0 | Known method or `_OTHER` [V20] |
| `http.route` | S0 | Route template such as `/v1/projects/{projectId}`, never the concrete path |
| `http.response.status_code` | S0 | Integer |
| `url.scheme` | S0 | `http` or `https` |
| `server.address` | S0 | Infrastructure host of an outbound call. Rule for ADR-0007 and ADR-0012: bucket and host names never embed tenant or project data |
| `network.protocol.version` | S0 | `1.1` or `2` |
| `error.type`, `exception.type` | S0 | Exception class name or a catalogue code, never a message |
| `db.system.name`, `db.operation.name`, `db.collection.name` | S0 | `postgresql`, `SELECT`, table name. Schema names, not data |
| `messaging.system`, `messaging.operation.type` | S0 | `bullmq`, `publish` or `process` |
| `messaging.message.id` | S0 | The outbox event id, a random UUID |
| `pm.route.class` | S0 | `read`, `write`, `search` or `file` |
| `pm.tenant.bucket` | S0 | One of 16 values from an HMAC of the tenant id. Not reversible without the key |
| `pm.telemetry.signal` | S0 | `trace`, `metric` or `log` |
| `pm.attempt` | S0 | Delivery attempt, an integer |
| `pm.consumer` | S0 | Consumer name from the subscription registry (ADR-0013 D4), a closed set in code |
| `pm.event.type` | S0 | Event type from the catalogue, pattern `x.y.v1` (ADR-0013 D1), a closed set |
| `pm.error.code` | S0 | Stable error code from the catalogue (Standards section 4) |
| `pm.email.outcome` | S0 | `accepted`, `transient_failure`, `permanent_failure` or `recipient_rejected` |
| `pm.db.error.class` | S0 | Two-character SQLSTATE class |
| `pm.ai.feature` | S0 | AI feature name from a closed set in code (ADR-0008) |
| `pm.ai.model.id` | S0 | Model identifier from the configured model list, a closed set |
| `pm.ai.outcome` | S0 | `ok`, `refused`, `error`, `timeout` or `blocked_by_gate` |
| `pm.ai.input.tokens`, `pm.ai.output.tokens` | S0 | Token counts, integers. A count reveals no content |
| `pm.ai.check.class` | S0 | Class of AI check from a closed set in code, for example the review-hint class (ADR-0008) |

Two keys were considered and are not on the list. `pm.tenant.id` is replaced by the bucket, because the raw id is not needed on a span (O5). `pm.request.id` is not exported: the request id is client-supplied and matches `^[A-Za-z0-9._-]{1,128}$`, so a client can put a value of its choosing in it. Support goes from the request id to the trace through the logs, which carry both `requestId` and `trace_id`. Metric attributes follow the same rule (S0 only, closed value sets) but have their own declared list in O8. Every metric label comes from the declared table, and every project-specific label carries the `pm.` prefix. ADR-0013 D9 fixed the metric names and the meaning of its labels but wrote them unprefixed (`consumer`, `event_type`, `outcome`, `reason`, `queue`, `state`); here they are `pm.consumer`, `pm.event.type`, `pm.outcome`, `pm.reason`, `pm.queue` and `pm.state`, and the Prometheus form is the same name with dots turned into underscores.

The semantic conventions say instrumentations "SHOULD" redact the signing query parameters and replace values with `REDACTED` [V7]. `instrumentation-http` implements this with a default list and experimental options [V6]. We do not depend on a SHOULD or an experimental option. Layer 0 removes the query string from the spans entirely, and layer 2 would drop it even if a future version added it back.

### O7. Health checks

Three endpoints on every process role: `/healthz`, `/readyz` and `/startupz`. The first two are the names in Standards section 5, in the ADR-0012 conformance smoke test and in ADR-0013 D11 (relay and worker). `/startupz` is new. The API serves `/health` and `/ready` today, so slice 5 renames those two routes in `packages/contracts` and the API, with no alias (one obvious path, Standards section 1), and updates `PROBE_PATHS`, the Compose health checks and the docs. None of the endpoints needs authentication, none is routed through the public edge (the ALB or ingress sends only `/api/*` to the API, ADR-0009), and none is traced or access-logged.

| Endpoint | Meaning | Returns 200 when | Returns 503 when | Never does |
| --- | --- | --- | --- | --- |
| `GET /healthz` (liveness) | The process can answer. A failure means a restart will help | The event loop answers and the process is not in a fatal state (for example the relay's polling loop has stopped and could not restart) | A fatal state was recorded | Touch the database, Valkey or any other dependency. A dependency outage must never restart healthy processes |
| `GET /startupz` | Startup has finished. Latched | Config is valid, the database accepts a connection and the schema version equals the expected migration head, Valkey answers and its policy check passed (when Valkey is configured; relay and worker refuse to start otherwise, ADR-0013 D12), and (relay) the polling loop has run once. Once 200, it stays 200 until the process exits | Any of those has not yet succeeded | Flip back to 503 after it has succeeded |
| `GET /readyz` (readiness) | This instance can usefully take the work routed to it | Every check below passes | Any check below fails, or the process is draining after SIGTERM | Expose error text, versions or numbers. The body is statuses only |

**Readiness checks per role:**

| Check | Role | Passes when | Fails when |
| --- | --- | --- | --- |
| `database` | api, relay, worker | `SELECT 1` as the runtime role returns within `READINESS_TIMEOUT_MS` (2 seconds, existing) | Timeout or error |
| `valkey` | api (its session store, ADR-0011), relay and worker (the queue instance, ADR-0013). Client production keeps these on separate instances; the demo may share one | `PING` answers within the timeout **and** `INFO memory` reports `maxmemory_policy:noeviction` and a non-zero `maxmemory` [V15], [V16] | No answer, any other eviction policy, or no memory limit. BullMQ cannot work correctly if Valkey evicts keys, and an evicted session or job is silent data loss. The policy is re-read every 5 minutes, the interval ADR-0013 D12 sets |
| `outbox` | relay only (and a worker running `--with-relay`) | The oldest unpublished, not quarantined `outbox_event` row is younger than 300 seconds, and the polling loop beat within the last 30 seconds | Either condition fails. ADR-0013 D11 has the relay's readiness check only the database and Valkey, so this adds a lag condition to it |
| `outbox` | api | **Reported, never failing**: `ok` below 30 seconds of lag, `degraded` at 30 seconds or more (ADR-0013 D9's warn threshold) | Never |

**Why relay lag fails the relay's readiness but not the API's.** Readiness answers "should the load balancer send traffic here". Taking API replicas out of rotation does not repair a stuck relay. Every API replica would report the same lag, so all of them would go unready together, and a background-delivery problem would become a full outage with users locked out, while the API can still commit its business writes and outbox rows safely. The API therefore reports `outbox: degraded` in its body and pages through alert A-07, and the relay and worker, whose job is the pipeline, fail their own readiness. This deliberately narrows the idea that readiness fails on relay lag. It is flagged in "Open questions" with the one-line change if the leader wants the API to fail too.

**Behaviour:**

- Results are cached for 5 seconds (30 for the Valkey policy) and computed under a single in-flight lock, so a probe stampede or a public probe cannot become a database load source. This matters on Render, where the service is reachable from the internet.
- On SIGTERM the process flips `/readyz` to 503 at once (draining) while `/healthz` stays 200, finishes in-flight requests, flushes telemetry for at most 5 seconds, then exits. A failed flush never blocks exit.
- The response body extends the existing contract additively: `checks` gains `valkey` and `outbox`, and the status enum gains `degraded`.
- **Kubernetes and OpenShift defaults** (tuned in the Helm chart): `startupProbe` on `/startupz` every 2 seconds, up to 60 failures; `livenessProbe` on `/healthz` every 10 seconds, timeout 2 seconds, 3 failures; `readinessProbe` on `/readyz` every 5 seconds, timeout 2 seconds, 2 failures.
- **Render:** `healthCheckPath: /startupz`, for the reasons in O3 [V14].
- **Synthetic availability check** (for the 99.9% SLO) is made from outside the cluster against a path that crosses the real edge (TLS, ingress, BFF). A dedicated unauthenticated `GET /api/v1/status` that does a cheap database round trip is proposed; it needs a contract entry and is listed under follow-ups.

### O8. Metrics, SLOs and alerts

#### RED metrics (every request and every job)

| Metric | Type, unit | Attributes (closed sets) | Source |
| --- | --- | --- | --- |
| `http.server.request.duration` | histogram, `s`. Buckets 0.005, 0.01, 0.025, 0.05, 0.1, 0.2, **0.3**, 0.4, **0.6**, **0.8**, 1, 1.5, 2.5, 5, 10 | `http.request.method`, `http.route`, `http.response.status_code`, `pm.route.class` (`read`, `write`, `search`, `file`) | instrumentation-http plus a Fastify hook that sets the route and class. Buckets sit on the spec thresholds (300, 600 and 800 ms) so the SLI "share of requests at or under the threshold" is exact, not interpolated |
| `db.client.operation.duration` | histogram, `s` | `db.system.name`, `db.operation.name`, `db.collection.name` | instrumentation-pg |
| `events_consumer_duration_seconds` | histogram | `pm.consumer` | ADR-0013 D9 (consumer wrapper) |
| `events_publish_latency_seconds` | histogram | none | ADR-0013 D9: `occurred_at` to handler start |
| `pm.email.send.duration` and `pm.email.send.count` | histogram `s`, counter | `pm.email.outcome` (`accepted`, `transient_failure`, `permanent_failure`, `recipient_rejected`) | email adapter |
| `pm.notification.delivery.duration` | histogram, `s`. Event time to in-app notification written | none | notifications module |

Event-pipeline metrics (relay lag, queue depth, dead letters, quarantine, Valkey memory, consumer failures and outcomes) are **defined by ADR-0013 D9 and used here unchanged**, under the names it gives. This ADR adds the attribute allow-list and the SLOs on top of them. The `pm.*` metrics below cover everything outside the event pipeline.

#### USE metrics (every resource)

| Resource | Utilisation | Saturation | Errors |
| --- | --- | --- | --- |
| Node process | `nodejs.eventloop.utilization` | `nodejs.eventloop.delay.*` | unhandled rejections, `pm.process.fatal` |
| CPU and memory of the container | Platform metrics (Render metrics stream on a Pro plan, Kubernetes `kubelet` metrics, the client's cloud) | CPU throttling, OOM kills | restarts |
| Database connection pool | `pg` pool in-use over max (instrumentation-pg pool metrics; exact names confirmed in slice 4) | waiting clients | connect errors and timeouts |
| PostgreSQL | Provider metrics: connections, CPU, storage | replication lag, lock waits | `pm.db.errors{pm.db.error.class}` |
| Valkey | `events_valkey_memory_ratio` (ADR-0013 D9) | blocked clients | `evicted_keys` must stay 0 (`pm.valkey.evicted_keys`) |
| Queues | `bullmq_job_count{pm.queue,pm.state}` | `events_queue_oldest_waiting_age_seconds` | failed and dead-letter count per queue |
| Outbox | `events_outbox_unpublished_total` | `events_relay_oldest_unpublished_age_seconds` | `events_outbox_quarantined_total`, `events_relay_last_success_timestamp_seconds` |
| Telemetry pipeline | n/a | `pm.telemetry.queue_full` | `pm.telemetry.export_failures`, `pm.telemetry.attributes_dropped` |

#### Declared attribute list of every metric

An instrument is created only through the typed factory with the attributes below. The view drops anything else, and slice 4 ships this table as code, with the closed value set of each attribute. A metric not in this table does not exist.

| Metric | Declared attributes | Series bound |
| --- | --- | --- |
| `http.server.request.duration` | `http.request.method`, `http.route`, `http.response.status_code`, `pm.route.class` | 5,000 (limit set explicitly, O5) |
| `db.client.operation.duration` | `db.system.name`, `db.operation.name`, `db.collection.name` | about 500 |
| `db.client.connection.count` | `db.client.connection.state` (`idle`, `used`), `pm.db.pool.role` (`app`, `relay`, `worker`, `timer`, `audit`) | 10 |
| `db.client.connection.max`, `db.client.connection.pending_requests` | `pm.db.pool.role` | 5 each |
| `events_consumer_duration_seconds`, `events_queue_oldest_waiting_age_seconds` | `pm.consumer` | number of consumers |
| `events_publish_latency_seconds`, `events_outbox_unpublished_total`, `events_outbox_quarantined_total`, `events_relay_oldest_unpublished_age_seconds`, `events_relay_last_success_timestamp_seconds` | none | 1 each |
| `events_relay_paused` | `pm.reason` (`memory`, `queue_depth`) | 2 |
| `bullmq_job_count` | `pm.queue`, `pm.state` | consumers times 4 |
| `workflow_timers_blocked_total` | none | 1 |
| `workflow_timers_parked_total` | none | 1 |
| `pm.workflow.timers.oldest_due_seconds` (added 2026-12-23): seconds the first due workflow timer has waited, read at each export and not by the job; a parked, backing-off or switched-off one is not waiting | none | 1 |
| `events_consumer_outcomes_total` | `pm.consumer`, `pm.outcome` | consumers times 4 |
| `events_consumer_failures_total` | `pm.consumer`, `pm.event.type`, `pm.reason` | bounded: each value comes from a closed set (consumer registry, event catalogue, the reason codes in ADR-0013 D9), and a consumer handles only the event types it subscribes to. Slice 4's budget test checks the count, and the limit is set to 5,000 for this instrument |
| `pm.email.send.duration`, `pm.email.send.count` | `pm.email.outcome` | 4 |
| `pm.notification.delivery.duration` | none | 1 |
| `pm.tenant.requests`, `pm.tenant.rate_limited` | `pm.tenant.bucket` | 16 |
| `pm.rate_limit.rejections` | `pm.route.class` | 4 |
| `pm.auth.failures` | none | 1 |
| `pm.auth.invitation.refused` (added 2026-12-23 for invitation acceptance) | `pm.invitation.refusal` (the closed list of refusal reasons in the code) | 15 |
| `pm.jobs.run.duration` (recurring jobs of the worker, ADR-0013 Amendment 3) | `pm.job`, `pm.job.outcome` | jobs times 4 |
| `pm.audit.chain.checks` (added 2026-12-23 for the daily audit verification, ADR-0019 Amendment 3): any outcome but an intact chain pages, and a first run without an anchor is expected | `pm.audit.outcome` (`intact`, `no_anchor`, `broken`, `shorter_than_anchor`, `differs_from_anchor`, `anchor_fault`) | 6 |
| `pm.chat.chain.verify.failures` (added 2027-01-02 for the nightly verification of chat, ADR-0020 D2, which calls it chat_chain_verify_failures_total): any increase pages | `pm.chat.fault` (`gap`, `body`, `chain`, `head`, `order`, `state`, `message`, `key`) | 8 |
| `pm.audit.anchor.ready` (added 2026-12-23): 1 while the anchor bucket is set and has object lock, 0 otherwise | none | 1 |
| `pm.auth.refresh` (added 2026-12-22 for ADR-0011 D5) | `pm.refresh.result` (`ok`, `invalid_grant`, `unavailable`) | 3 |
| `pm.attachments.orphan_sweep.objects` | `pm.sweep.outcome` | 3 |
| `pm.attendance.events.ungranted` (added 2026-12-23: attendance events stored that no company may read) | none | 1 |
| `pm.attendance.rejected_scans.not_kept` (added 2026-12-23: rejected attendance scans not kept because the device is at its bound) | none | 1 |
| `events_valkey_memory_ratio`, `pm.valkey.evicted_keys` | none | 1 each |
| `pm.db.errors` | `pm.db.error.class` | SQLSTATE classes in use, about 20 |
| `pm.process.fatal` | none | 1 |
| `pm.telemetry.attributes_dropped`, `pm.telemetry.export_failures`, `pm.telemetry.queue_full` | `pm.telemetry.signal` | 3 |
| `nodejs.eventloop.utilization`, `nodejs.eventloop.delay.p50`, `nodejs.eventloop.delay.p99`, `nodejs.eventloop.delay.max` | none | 1 each |
| `v8js.memory.heap.used` | `v8js.heap.space.name` | about 13 |

#### SLOs for the R1 pilot

The latency and availability targets are the spec 01 non-functional requirements. All numbers are **proposals for the pilot, measured over a rolling 30 days**, to be recalibrated from pilot data (Standards section 1: measure, do not guess). Error budget policy (leader to confirm): when a budget is exhausted, only reliability fixes merge until it recovers.

| ID | SLI | Target | Error budget over 30 days |
| --- | --- | --- | --- |
| SLO-1 | Error rate: requests answered with a 5xx status, excluding announced maintenance, as a share of all requests | 99.9% not 5xx, which is at most 0.1% | about 43 minutes of full outage, or 1 in 1,000 requests |
| SLO-2 | Availability: success ratio of the external synthetic probe (one request per minute, from outside the cluster) | at least 99.9% | same |
| SLO-3 | Read latency: share of `read` requests (excluding file transfer) completed in 300 ms or less | at least 95% (p95 at or under 300 ms) | 5% |
| SLO-4 | Write latency: `write` requests in 600 ms or less | at least 95% | 5% |
| SLO-5 | Search latency: `search` requests in 800 ms or less | at least 95% | 5% |
| SLO-6 | Event latency: events reaching their consumer's handler within 5 seconds of occurring (`events_publish_latency_seconds`) | at least 99% (p95 at or under 1 second as a working target) | 1% |
| SLO-7 | Notification delivery: event to in-app notification | p95 under 5 seconds (spec 01) | 5% |
| SLO-8 | Email delivery: emails accepted by the SMTP provider within 60 seconds of being queued, excluding recipient-rejected addresses | at least 99% | 1% |
| SLO-9 | Email failure: permanent failures not caused by the recipient address | at most 1% | 1% |
| SLO-10 | File pipeline: upload to Ready for a 10 MB PDF | p95 under 60 seconds (spec 01), measured once the attachments pipeline lands | 5% |

Email "delivery" in SLO-8 means acceptance by the provider, which is all the application can observe. Inbox delivery and bounces need the provider's event feed and are a follow-up (UNVERIFIED for each client's SMTP provider).

#### Alert rules

Alerts use multiple-window burn rates [V17]: a page at a burn rate of 14.4 over 1 hour (2% of the monthly budget), confirmed by a 5-minute window; a page at 6 over 6 hours (5% of the budget), confirmed by 30 minutes; a ticket at 1 over 3 days (10% of the budget). For SLO-1 the budget is 0.001. Latency budgets of 5% make burn-rate alerts fire only in extreme cases (14.4 times 5% is 72% of requests), so latency uses direct threshold rules instead. Rules are written as vendor-neutral conditions here, and as Prometheus-format rule files in slice 8 (the common format; whether each client's stack accepts it is UNVERIFIED). Runbooks are planned paths created with the slice that adds the alert, and every alert must link its runbook (a CI check fails an alert without one).

| ID | Condition | Severity | Runbook (planned) |
| --- | --- | --- | --- |
| A-01 | SLO-1 burn rate over 14.4 for 1 hour and 5 minutes | Page | `docs/runbooks/api-error-budget-burn.md` |
| A-02 | SLO-1 burn rate over 6 for 6 hours and 30 minutes | Page | same |
| A-03 | SLO-1 burn rate over 1 for 3 days and 6 hours | Ticket | same |
| A-04 | Share of requests slower than the class threshold: over 15% for 15 minutes (page), over 5% for 1 hour (ticket), per class | Page, ticket | `docs/runbooks/api-latency.md` |
| A-05 | Readiness failing on any instance for 2 minutes, or on all instances at once | Page | `docs/runbooks/readiness-failing.md` |
| A-06 | Valkey policy not `noeviction`, `maxmemory` zero (also fails readiness, ADR-0013 D12), or `evicted_keys` rate above 0 | Page | `docs/runbooks/valkey-eviction.md` |
| A-07 | Relay lag: `events_relay_oldest_unpublished_age_seconds` over 30 seconds for 5 minutes (ticket), over 120 seconds for 5 minutes (page). Thresholds from ADR-0013 D9 | Ticket, page | `docs/runbooks/outbox-lag.md` |
| A-08 | Dead letters, quarantine, consumer failure rate (over 5% for 10 minutes) and queue wait (oldest waiting over 5 minutes, page at 30 minutes). Defined and owned by ADR-0013 D9, listed here so one table shows every alert | Ticket, page | `docs/runbooks/jobs-failing.md` |
| A-09 | Valkey memory ratio over 70% (ticket) or 85% (page), ADR-0013 D9. The session store alerts at 70% (ADR-0011) | Ticket, page | `docs/runbooks/valkey-memory.md` |
| A-10 | Email permanent-failure ratio over 1% for 1 hour (at least 20 sends); or no accepted email for 10 minutes while sends were attempted | Ticket; page | `docs/runbooks/email-delivery.md` |
| A-11 | DB pool waiting clients above 0 for 5 minutes, or in-use over 90% for 10 minutes | Ticket | `docs/runbooks/db-pool-saturation.md` |
| A-12 | Event-loop utilisation over 0.9 for 10 minutes | Ticket | `docs/runbooks/event-loop-saturation.md` |
| A-13 | Any metric with `otel.metric.overflow`; export failures above 0 for 15 minutes; **no telemetry received from a process for 10 minutes** (dead-man) | Ticket; page for the dead-man | `docs/runbooks/telemetry-pipeline.md` |
| A-14 | Rate-limit rejections or failed sign-ins above 5 times their 7-day baseline for 10 minutes | Ticket to security | `docs/runbooks/auth-abuse.md` |
| A-15 | Audit-chain verification job has not succeeded for 26 hours (spec 01: verified daily) | Page | `docs/runbooks/audit-chain-verification.md` |
| A-16 | A recurring job of the worker with no `succeeded` run in `pm.jobs.run.duration` for three times its period (`attachments.orphan-sweep`: 3 hours) | Ticket | `docs/runbooks/background-processes.md` |

### O9. Correlation

One request is followed by three ids that a person can hold: the **request id** (the only id a user or support agent quotes), the **trace id** and the **outbox event id**.

- **Request to logs.** `requestId` on every line (done). The PinoInstrumentation adds `trace_id`, `span_id` and `trace_flags`, the OpenTelemetry names for log and trace correlation [V10]. These three keep the specification's snake_case names so any log backend correlates without configuration, while our business fields stay camelCase. The field catalogue records this on purpose.
- **Request to trace.** Support starts from the request id a user quotes, finds the log line (which carries `requestId` and `trace_id`), and opens the trace by `trace_id`. The request id is not a span attribute (O6 allow-list note). Problem Details keep `requestId` only; trace ids are not given to clients.
- **Inbound trace context.** Only W3C Trace Context is propagated. An outside caller's `traceparent` is accepted for parentage but never for the sampling decision (O4).
- **Into the outbox.** ADR-0013 D1 already stores `traceparent` and `tracestate` on `outbox_event`, next to `correlation_id` (the request id), so no envelope change is needed. The producer helper writes the active span's `traceparent`. We never set `tracestate` (it carries vendor state, and we add none), and `traceparent` is parsed with the strict pattern `^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$` at the producer and again where the envelope is parsed (ADR-0013 D3). A malformed value fails parsing like any other bad field.
- **Relay and worker.** ADR-0013 D9 has the consumer span take the stored context as its remote parent, plus a link to the relay's publish span, so one trace shows the request, the insert, the publish and the handling. This ADR keeps that for the normal case and **narrows it**: the stored context is the parent only when the attempt is 1 and the handler starts within 300 seconds of `occurred_at`. Otherwise the consumer starts a new trace with a **link** to the stored context and to the publish span. Without this rule a retry hours later, or an SLA timer days later, would stretch one trace over days and be unreadable. Backends that support links show the chain. A custom sampler samples any span with a sampled link or sampled parent (the sampler receives the links, per the SDK specification). This changes the wording of ADR-0013 D9 and is flagged in "Open questions".
- **Unprefixed log field names.** The log fields in this section (`requestId`, `tenantId`, `service`, `consumer`, `eventId`, `eventType`, `correlationId`, `attempt`, `durationMs`, `code`) are not prefixed on purpose: they are the structured-log schema fixed by Standards section 5 and ADR-0013 D9, they are free-form JSON fields rather than span or metric attributes, and the allow-list and the `pm.` prefix rule apply to span and metric attributes only. A log field is still never an S2, S3 or S4 value (O6).
- **Logs in consumers.** Log fields follow ADR-0013 D9: `service` (`relay` or `worker`), `consumer`, `eventId`, `eventType`, `tenantId`, `correlationId`, `attempt`, `durationMs` and `code`, and the wrapper sets `requestId` to the envelope's `correlationId`. One search on the user's request id therefore finds the request lines and every job line it caused. The messaging semantic conventions are still in Development [V2], so these spans use `messaging.*` keys only for system, operation and message id, and everything else is `pm.*`.
- **Responses.** `X-Request-Id` on every response (done) and `requestId` in Problem Details (done).

### O10. Support access, retention and residency

**Principle.** Support reads **operational signals, not tenant data**. Layers 0 to 6 of O6 are what make that true: telemetry holds route templates, status codes, timings, opaque ids and error codes, and no business content. The remaining risk is inference: which tenants are active, and which addresses called us. The rules below address that.

| Rule | Detail |
| --- | --- |
| Separate identity and role | Operators use their operator identity with MFA and just-in-time access (T-27). A `telemetry-read` role is read-only and is **not** database, KMS or "view as" access. "View as" remains a separate, consented, audited capability (T-27) |
| Scoped per deployment | A support engineer sees the telemetry of the client deployments assigned to them. Each client's stack is its own, so there is no shared cross-client store |
| Tenant identity is opaque | Metrics never name a tenant. Logs and spans carry the opaque tenant UUID. Mapping a UUID or a metric bucket to a company name is done in the admin console, not in the telemetry tools |
| Security stream is narrower | The security stream (client IPs) is readable only by the security role and is kept 30 days or less |
| Access is itself logged | Reads of the log and trace stores go to the platform audit log that is shipped outside operator control (T-27 control 4) |
| No exports to other tools | Telemetry is not copied into chat, tickets or error trackers. An error tracker, if one is added, applies layers 1 and 2 and is chosen in-region (T-32) |
| Debug level is time-boxed | Raising the log level for one deployment needs a ticket and expires automatically. It never relaxes redaction |

**Retention (proposed defaults, configurable upward only where a client requires it; the legal retention rule is UNVERIFIED, see GOV items).** Application logs: demo per Render plan, at most 30 days; production 30 days hot, then the client's archive policy. Security stream: 30 days. Traces: 14 days. Metrics: 13 months at 5-minute resolution, so a year-over-year view exists. The audit log keeps its own 10-year rule and is unrelated.

**Residency.** Production telemetry stays in the deployment's region. A telemetry backend outside the UAE is allowed only if the tenant opted in, and it enters the vendor register (T-32, ST-20). The infrastructure check that fails a deployment outside its approved region also covers the collector's export endpoint.

## Amendments

### Amendment 1: the S2 key list (2026-12-07)

This amendment completes item 4 of "What never enters telemetry". That item said a later slice adds an explicit S2 key list to the shared classifier. Slice 2 (#136) adds it. This table is the source of truth, and the test `s2-keys.test.ts` compares the classifier against it.

S2 is the commercial class of spec 01 §3.5 ("rates, BOQ prices, contract values, IPC amounts"). Spec 05 §3.3 lists its members: contract rates, IPC lines and amounts, VO values, subcontract rates and values, back-charge amounts, supplier quotes, bond numbers and escrow account details. L-039 adds certified amounts and payment applications on subcontracts.

Matching ignores case and separators, so `unit_rate`, `unitRate` and `UNIT-RATE` all match.

| Keys | Source |
| --- | --- |
| `amount`, `amounts` | 01 §3.5 (IPC amounts), 05 §3.3 |
| `rate`, `rates`, `unitRate` | 01 §3.5, 05 §3.3 (contract rates) |
| `price`, `unitPrice`, `boqPrice`, `lineAmount` | 01 §3.5 (BOQ prices), 05 §3.3 (IPC lines) |
| `contractRate`, `contractValue`, `contractSum`, `contractAmount` | 01 §3.5 (contract values), 05 §3.3 |
| `subcontractRate`, `subcontractValue`, `subcontractSum` | 05 §3.3, L-039 |
| `ipcAmount`, `certifiedAmount`, `paymentAmount` | 01 §3.5, 05 §3.3, L-039 |
| `variationValue`, `voValue` | 05 §3.3 (VO values) |
| `backchargeAmount` | 05 §3.3 (back-charge amounts) |
| `supplierQuote`, `quoteAmount` | 05 §3.3 (supplier quotes) |
| `bondNumber` | 05 §3.3 (bond numbers) |
| `escrowAccount`, `escrowAccountNumber` | 05 §3.3 (escrow account details) |

Rules:

- **The bare words stay on the list.** `amount`, `rate` and `price` are blanked wherever they appear, including in fields that are not commercial. A false blank costs a debugging minute, but a missed amount leaks subcontract money (L-039). Non-commercial fields use a more specific name, such as `rateLimit`, `itemCount` or `retryAfterMs`.
- **The list is defence in depth.** The control is still that bodies, payloads and record content never reach telemetry (item 4). A new commercial field whose name is not on the list is not thereby allowed into telemetry.
- **Adding a name.** A module that adds a CON field with a new money-bearing name adds it to this table and to the classifier in the same PR. The drift test fails if the two differ.
- **Values are a later slice.** Slice 3 adds a value canary for declared keys, and a value-pattern blocklist in the exporter wrapper. Slice 4 adds the metric-label allow-list.
- **Numbers and booleans skip the value blocklist.** The blocklist matches string patterns only. A declared numeric or boolean attribute must be an S0 count, duration or code, never an identifier or an amount. The allow-list review enforces that when the key is declared, and `telemetry-attributes.ts` pins it with a test (#143).

### Amendment 2: parked workflow timers (2026-12-21)

Adds one counter to the declared list, `workflow_timers_parked_total`, with no attributes. It counts
timers the workflow tick has parked (ADR-0014 Amendment 2): an SLA action that has not happened, so
any increase should page.

### Amendment 3: slice 4 (2026-12-22)

- **Database pools.** Three metrics are added to the declared list, read from each pool at every
  export under a fixed role (`app`, `relay`, `worker`). The pg instrumentation's own counters are
  discarded: they move only on pool events, so an exhausted pool with hung queries never shows.
- **Node runtime.** `nodejs.eventloop.*` is narrowed to the four names in the table, and
  `v8js.memory.heap.used` is added. Each process has 4 series for the event loop and about 13 for
  the heap. The relay and worker do not start telemetry yet, so only the API exports them.
- **Route class.** The HTTP instrumentation takes no attribute of ours, so `pm.route.class` is
  worked out in the metric view from the method and route. No route serves files, so `file` is
  not produced yet.
- **Log correlation.** `trace_id`, `span_id` and `trace_flags` come from our own logger mixin. The
  pino instrumentation named in O1, O2 and O9 is not used.
- **Resource.** `pm.client` and `vcs.ref.head.revision` join the resource attributes of O3, with
  the values the log lines carry.

### Amendment 4: library span names and the last flush (2026-12-23)

- **Library span names.** Two instrumentations do not name a span `{METHOD} {template}`, so every
  one of their spans left as `_OTHER unmatched`. Each now has a closed list, by instrumentation
  scope. A database span is `pg.query:<operation>` with `db.operation.name`, for the operations of
  the metric label (`DB_OPERATIONS`). A `@fastify/otel` span is `request`, `handler`,
  `notFoundHandler` or a Fastify hook name; the function name after it is cut. Everything else is
  still `_OTHER unmatched`.
- **No table name.** `db.collection.name` is not set on spans. pg instrumentation reports no table,
  so it could only be parsed out of the statement text, which this decision keeps out of telemetry.
- **Stop.** Each provider is flushed and shut down on its own, within 5 seconds together. A failure
  is counted, raises one process warning that names the signal and the error class only, and never
  rejects, so a collector outage does not fail a stop.

## Threat model for this decision

STRIDE-style rows for what this ADR adds. They extend T-29 and T-27 and are numbered OB-n here until the threat model adopts them (follow-up).

| ID | Threat | Likelihood | Impact | Control in this ADR | Test |
| --- | --- | --- | --- | --- | --- |
| OB-1 | **Information disclosure** through a span attribute, event or status: a presigned URL in `url.full`, SQL text, an exception message echoing a value, a header | High | High | O6 layers 0 to 3, 5; allow-list is deny by default | Canary (T1), property test (T2), allow-list mutation test (T3) |
| OB-2 | **Denial of service** by label explosion: a client varies paths, methods or headers to inflate series | Medium | Medium | Closed attribute sets, route templates, `_OTHER`, per-instrument limits, overflow alert | Cardinality test (T4) |
| OB-3 | **Spoofing** of telemetry: an unauthenticated collector endpoint accepts forged metrics or traces, hiding a real incident or raising false pages | Medium | Medium | TLS and header authentication when the endpoint crosses a trust boundary (`https://` required in production unless `localhost`). Dead-man alert A-13 | Config test (T10) |
| OB-4 | **Denial of service** by forced sampling: `traceparent` with the sampled flag sets 100% sampling | Medium | Medium | Remote sampled flag is re-decided by ratio; baggage off | Sampler test (T5) |
| OB-5 | **Elevation of privilege** by operators: telemetry access used to learn about tenants | Low | High | O10: role, scope, opaque ids, access audited, bucketed tenant on metrics and spans | Access review (T-27, ST-21) |
| OB-6 | **Tampering** by log injection through request id or user input | Low | Medium | Request id pattern (done), JSON encoding, ASVS 16.4.1 | Existing request-id tests |
| OB-7 | **Availability** loss caused by observability itself: unbounded queues, slow exporter blocking requests, probe stampede | Medium | High | Bounded batch processors, asynchronous export, 5-second shutdown flush, cached probes | Shutdown test (T9), health test (T6) |
| OB-8 | **Information disclosure** of client IPs kept too long or read widely | Medium | Medium | Security stream only, off in demo, 30 days, role-limited, never in spans or metrics | Log test (T11) |

## Failure modes

| Failure | Effect | Behaviour |
| --- | --- | --- |
| Collector or backend down | Telemetry is lost for the outage | Export is asynchronous with bounded queues and timeouts. Requests are unaffected. `pm.telemetry.export_failures` rises and, once the backend is back, A-13 clears. Logs still reach the platform |
| Telemetry enabled but SDK not loaded (`--import` missing) | No spans, no metrics | Startup self-check refuses to start (O2) |
| Invalid telemetry configuration | Wrong or missing data | Startup fails naming the key. In production an unset `TELEMETRY_MODE` fails |
| Allow-list too tight (a needed attribute is dropped) | A span lacks a field | `pm.telemetry.attributes_dropped` and the debug log name the key. Extending the list is a reviewed code change with a test |
| Allow-list too loose or an instrumentation update adds a field | Data could leak | Canary and property tests fail the build before release. Dependency bot updates are gated on them |
| Cardinality explosion | Cost or an overloaded backend | SDK limit folds into the overflow point. A-13 ticket |
| Valkey `INFO` unavailable on a managed service | The policy cannot be verified | Treated as failing (fail closed) in `demo` and `production`; reported as a startup error naming the cause. UNVERIFIED per provider. If a client's service withholds it, the leader decides whether to accept a signed-off exception |
| Clock skew between processes | Odd span ordering, wrong lag | Lag is computed with the database clock (`now()`), not the process clock |
| Probe endpoint abused from the internet (Render) | Load on the database | Cached results and a single in-flight lock (O7) |
| Exporter blocks shutdown | Slow deploys | Flush capped at 5 seconds, then exit |
| Sampler drops the trace of an incident | No trace to read | Error logs carry `requestId` and `trace_id`; tail sampling keeps errors where a collector exists |

## Alternatives considered

| Option | Pros | Cons | Why not chosen |
| --- | --- | --- | --- |
| A. OpenTelemetry SDK with OTLP, stdout logs (chosen) | Vendor-neutral, one API for traces and metrics, runs on Render, Kubernetes and OpenShift, matches ADR-0004 | Instrumentation packages are 0.x; redaction is our job | Chosen |
| B. A vendor APM agent (Datadog, New Relic and similar) | Fast to start, rich UI | Lock-in, per-client cost, residency risk for data sent abroad, an agent with broad access to the process | Conflicts with L-031 and T-32. A client may still choose a vendor by pointing OTLP at it |
| C. `prom-client` and a `/metrics` endpoint, no tracing | Familiar to Kubernetes teams, simple, pull-based | No traces, a second API next to any tracing, needs a scrape path, which Render does not provide for custom metrics (UNVERIFIED) | OpenTelemetry metrics cover it. A collector can expose Prometheus format for clients that only run Prometheus (assumed; confirm in slice 7) |
| D. Logs only, with log-based metrics | Cheapest, no new dependencies | No latency histograms at bounded cost, no distributed trace across API, relay and worker, heavy queries for SLOs | It is the demo baseline, not the production end state |
| E. The OpenTelemetry Logs SDK instead of stdout logs | One pipeline for all three signals | Development status in JavaScript [V1], a second log path next to the audited pino path, and a second place secrets could leak | Revisit when the JavaScript logs SDK is stable |
| F. `auto-instrumentations-node` meta package | One line to install | Enables many instrumentations we do not want, with attributes we did not review | Violates least privilege and the allow-list design |
| G. eBPF auto-instrumentation | No code change, language-agnostic | Needs host-level privileges (to be confirmed per product), cannot redact inside the process, does not fit OpenShift's restricted profile (ADR-0012) | Wrong trust model for sensitive data |
| H. Tenant id as a metric label | Direct per-tenant dashboards | 480,000 series per histogram, shows customer activity to every reader | Rejected (O5). A 16-value bucket gives noisy-neighbour detection |
| I. API readiness fails on relay lag | Matches the task brief literally | A relay fault would take every API replica out of rotation | Rejected (O7). The relay's own readiness fails instead, and the API reports `degraded` and pages |
| J. Honour the caller's sampling flag | Whole traces from browser to database | A caller can force 100% sampling | Rejected (O4) |
| K. Consumer spans as children of the producing request | One tree for the whole chain | Traces last hours or days for retries and timers | Links used instead (O9) |

## Consequences

- **Positive:**
  - Any failure can be located from the request id the user quotes: logs, then trace, then the job lines it caused.
  - SLOs and alerts exist before the pilot, with numbers tied to the spec.
  - One in-process allow-list is the redaction guarantee, independent of which backend a client runs.
  - Local development stays silent and fast; the demo works with logs alone.
  - Health semantics are explicit and cannot cause restart loops or full outages from background faults.
- **Negative:**
  - A custom span exporter wrapper and metric views are code we own and must keep in step with SDK changes.
  - Pinning many `0.x` packages means regular, gated upgrades.
  - The allow-list means engineers must register new attributes before they appear. That friction is deliberate.
  - Head sampling can drop a trace of a rare fault where no collector does tail sampling.
  - Demo has no traces and no resource metrics unless the owner pays for a Render Pro plan and a backend.
- **Follow-ups:**
  - Implementation slices and tests below.
  - ADR-0013 implementation: the relay and worker emit the D9 metrics through the attribute allow-list (O8), and the consumer span follows the parent-or-link rule (O9).
  - Contracts: add `startupRoute`, extend `ReadinessResponse`, add `GET /api/v1/status`.
  - Threat model: adopt OB-1 to OB-8 and add the telemetry canary row to ST-16.
  - Standards section 5: align the probe names (see open questions).
  - A tenant-visible access view of support telemetry reads, if a client asks.
  - SMTP bounce and complaint feed for true inbox-delivery SLOs.
  - A runbook per alert (slice 8).
  - Real-user monitoring for Core Web Vitals is a separate decision (spec 01 names it).
- **Revisit when:**
  - the JavaScript Logs SDK is stable;
  - HTTP and database conventions are marked fully stable, so the allow-list can shrink;
  - pilot data shows the 10% sample ratio or the 20,000-series budget is wrong;
  - a client runs no collector and loses error traces;
  - owner question g is answered and we operate client stacks.

## Implementation plan

Slices are small, independent PRs (Standards section 12: aim for under 400 changed lines each), in this order. Each ships its tests and documentation.

| Slice | Content | Depends on |
| --- | --- | --- |
| 1 | `platform/redaction/` extracted from `platform/logging/sensitive-data.ts` (logging re-exports it), plus the telemetry attribute allow-list as pure data and functions. No behaviour change | none |
| 2 | Config schema for `TELEMETRY_*` and `OTEL_*` (production requires `TELEMETRY_MODE`), `platform/telemetry/register.ts` loaded with `--import`, resource, sampler, bounded processors, graceful flush, no-op `local`, startup self-check, `@fastify/otel` attach spike. Uses the 3.x API shapes found in the spike (V21) | 1 |
| 3 | Span scrubbing exporter, metric views and typed instrument factories, instrumentation list with safe options, canary and property tests (the security core) | 1, 2 |
| 4 | RED metrics: HTTP histogram with SLO buckets and `pm.route.class`, route registry hook, pg pool metrics, runtime metrics, cardinality limits and budget test, the declared-attribute table as code, the `pm.reason` set test (T14), pino correlation fields | 3 |
| 5 | Health: rename the two existing routes to `/healthz` and `/readyz` (contracts, API, `PROBE_PATHS`, Compose health checks, docs), add `/startupz`, cached readiness with draining and shutdown flush, contract additions, probe exclusion from logs, traces and metrics. Valkey check and outbox check follow as 5b and 5c when those dependencies exist | 2 |
| 6 | Relay and worker spans with the parent-or-link rule, link-aware sampler, consumer log context. Evaluate `bullmq-otel` | ADR-0013 implementation |
| 7 | Deployment assets: reference collector configuration (redaction, tail sampling, OTLP out), Compose observability profile, Helm values and probes, Render demo settings and log queries | 2, ADR-0012 deployment |
| 8 | SLO and alert rule files, one runbook per alert, CI check that every alert has a runbook | 4, 5, 6 |
| 9 | CI gates: canary end-to-end job, cardinality budget, metric-name contract test (dashboards and alerts against emitted names) | 3, 4, 8 |

### Tests

Every test below is a test of behaviour, and the security tests fail when the control is removed (mutation check in each PR).

| ID | Test | Layer |
| --- | --- | --- |
| T1 | **Canary.** Seed distinct recognisable values for every S3 and S4 field name, a presigned URL, a bearer token, a session cookie, a request body and a unique-violation database error. Send them in the body, query string, headers and path through the running app with in-memory span, metric and log exporters. Serialise everything exported and assert that no canary substring appears anywhere, including span events, links, status messages and resource attributes (ST-16, v5.0.0-16.2.5) | e2e |
| T2 | **A span never carries a redacted field.** Property test (fast-check): for arbitrary attribute maps, the scrubbing exporter's output keys are a subset of the allow-list, no key passes `isSensitiveKey`, and no value matches a presigned-URL parameter | unit |
| T3 | **Allow-list is deny by default and S0 only.** A span with an unknown key (including an unlisted `pm.*` key) exports without it and increments `pm.telemetry.attributes_dropped`. Every allow-list entry has a data class and it is `S0`. Removing the filter makes the test fail | unit |
| T13 | **Span names.** Pass unchanged: `GET /v1/projects/{projectId}`, `GET /v1/projects/:projectId`, `GET /v1/projects/{projectId}/files/*`, `PATCH /v1/projects/{projectId}/wbs/{nodeId}/tasks/{taskId}`, `GET /healthz`. **Negative cases, all become `{METHOD} unmatched`:** `GET /v1/projects/0b6f1c2e-8d4a-4f3b-9c1e-2a7d5e6f7a81/workflow/steps/3f2504e0-4f89-11d3-9a0c-0305e82c3301/decisions`, `GET /v1/projects/42/files/report.pdf`, a path with `@`, `?` or `=`, and a hex id that starts with a letter. A request whose route is not in the registry never produces a name from its path | unit |
| T14 | **`pm.reason` is a closed set.** The values the metrics accept are exactly the eleven reason codes of ADR-0013 D9 (`HANDLER_RETRYABLE`, `HANDLER_NON_RETRYABLE`, `EVENT_CONTRACT_INVALID`, `INVALID_ENVELOPE_SIGNATURE`, `ENVELOPE_CONSUMER_MISMATCH`, `ENVELOPE_TOO_OLD`, `UNKNOWN_EVENT_VERSION`, `ORDER_GAP`, `DB_UNAVAILABLE`, `VALKEY_UNAVAILABLE`, `TENANT_GONE`) plus the two relay pause reasons `memory` and `queue_depth`. Any other value is rejected at compile time and, at run time, counted as dropped. The test lists the set, so adding a code is a reviewed change | unit |
| T4 | **Cardinality.** 10,000 requests with random paths, methods and user agents keep each instrument under its limit and every label value inside its declared set. Unknown methods become `_OTHER`, unknown routes `unmatched` | integration |
| T5 | **Sampler.** A remote parent flagged sampled is not honoured when the ratio is 0; a sampled link makes the consumer span sampled; baggage is not propagated | unit |
| T6 | **Health.** Database down: `/readyz` 503 with `database: down`, `/healthz` 200. Valkey policy `allkeys-lru`, or `maxmemory` 0: 503 with `valkey: down` after the 5-minute re-read (fake clock). Relay lag 301 seconds: relay `/readyz` 503, API `/readyz` 200 with `outbox: degraded`. `/startupz` latches 200. The body never contains error text. Probes are not logged or traced. Results are cached for 5 seconds. Draining flips `/readyz` first | integration (Testcontainers) |
| T7 | **Correlation.** A request with `x-request-id` produces log lines with the same `requestId`, `trace_id` and `span_id`, and no exported span carries the request id. The outbox row stores `traceparent`. A first-attempt consumer span starting within 300 seconds is a child of the stored context, with a link to the publish span; a second attempt, or a start after 300 seconds, is a new trace with a link. Consumer log lines carry the origin `requestId`. A malformed `traceparent` fails envelope parsing and goes to the dead-letter path | integration |
| T8 | **No-op local.** With `TELEMETRY_MODE=off` the tracer returns non-recording spans, no connection to the OTLP port is attempted, and the app boots | unit |
| T9 | **Shutdown.** On SIGTERM the process exits within 5 seconds of flushing even when the collector is unreachable | integration |
| T10 | **Config.** Production without `TELEMETRY_MODE` fails naming the key. An `http://` non-local endpoint fails in production. Conflicting `OTEL_*` variables are ignored | unit |
| T11 | **Client IP.** `clientIp` appears only on security-event log lines, only when `SECURITY_LOG_CLIENT_IP` is true, never in spans, metrics or the audit log | unit and integration |
| T12 | **Contract.** Every metric name used in alert and dashboard files exists in the code's instrument registry | unit |

## Open questions for the leader

1. **Relay lag and API readiness (deviation from the brief).** O7 makes relay lag fail the relay's and worker's readiness and only report `degraded` on the API. To make the API fail too, change the API's `outbox` check to fail at 300 seconds. The cost is a possible full outage from a background fault.
2. **Probe path names (please confirm).** Standards section 5, ADR-0012 and ADR-0013 all name `/healthz` and `/readyz`, while the API serves `/health` and `/ready`. This ADR adopts the former and renames the two routes in slice 5, with no alias. Renaming now is cheap; after clients depend on the paths it is not.
3. **S2 label.** The ruling calls client IP "personal data (S2)"; spec 01 section 3.5 gives personal data class S3 and S2 to commercial data. No rule here depends on the difference, but the glossary and threat model should use one label.
4. **Client IP scope.** O6 limits the IP to security events. If the leader wants it on every request log line (for example for abuse analysis), the cost is wider exposure for 30 days or more; say so and the slice changes one field.
5. **Demo observability budget.** Render metrics streaming needs a Pro plan or higher [V14], and demo traces need a backend. Owner decision on cost, or accept logs only for the demo.
6. **SLO numbers and error budget policy.** SLO-6 to SLO-10 are new proposals, and the budget policy (freeze on exhaustion) needs the leader's agreement.
7. **Valkey policy on managed services.** A provider that hides `INFO memory` would fail readiness. Decide whether a client may sign off an exception.
8. **Rulings on ADR-0013 (resolved by the leader, 2026-12-07).** (a) A consumer span is the producer's child only on the first attempt within 300 seconds of `occurred_at`; later attempts use span links (O9). (b) Outbox lag over 300 seconds raises an alert and marks the relay worker unhealthy, and never fails the API's readiness (O7). (c) Every metric label comes from the closed attribute table, there are no unbounded labels, and project-specific labels carry the `pm.` prefix (O8). ADR-0013 D9 and D11 need matching wording changes.
9. **Who operates client telemetry stacks** depends on owner question g. This ADR works either way, but alert routing and on-call differ.

## Verification log

External facts checked on 2026-12-07 against official sources. Anything not confirmed is marked UNVERIFIED in the text and listed after the table.

| Ref | Fact | Source |
| --- | --- | --- |
| V1 | OpenTelemetry JavaScript status: traces Stable, metrics Stable, logs Development. The API without an SDK is a no-op | <https://opentelemetry.io/docs/languages/js/> |
| V2 | Semantic-convention status: HTTP "Mixed", database "Mixed", messaging "Development" | <https://opentelemetry.io/docs/specs/semconv/http/>, <https://opentelemetry.io/docs/specs/semconv/database/>, <https://opentelemetry.io/docs/specs/semconv/messaging/> |
| V3 | Latest versions on the npm registry: `@opentelemetry/api` 1.10.0, `sdk-node` 0.302.0, `sdk-metrics` 3.1.2, `exporter-trace-otlp-http` and `exporter-metrics-otlp-http` 0.302.0, `instrumentation-http` 0.302.0, `instrumentation-undici` 0.36.1, `instrumentation-pg` 0.79.1, `instrumentation-ioredis` 0.74.1, `instrumentation-pino` 0.72.1, `instrumentation-runtime-node` 0.39.1, `instrumentation-nestjs-core` 0.73.1, `@fastify/otel` 1.0.2, `bullmq-otel` 2.0.1 | `https://registry.npmjs.org/<package>` |
| V4 | `sdk-trace-base` is deprecated in favour of `@opentelemetry/sdk-trace`; `instrumentation-fastify` 0.57.0 is deprecated in favour of `@fastify/otel` | npm deprecation messages from the registry |
| V5 | `@fastify/otel` needs Node 22.15 or later, OpenTelemetry API 1.10.x and SDK 3.x, and the 0.300.x experimental packages. It must be registered before routes, needs `instrumentation-http` for propagation, and supports `config: { otel: false }` per route | <https://github.com/fastify/otel> README |
| V6 | `instrumentation-http` options: `ignoreIncomingRequestHook`, `headersToSpanAttributes`, and experimental `redactedQueryParams` and `redactedQueryParamsServer` with a default list of signing parameters | `opentelemetry-js` repository, `instrumentation-http` README |
| V7 | Semantic conventions: query values for `X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token`, `AWSAccessKeyId`, `Signature`, `sig` and `X-Goog-Signature` SHOULD be redacted by default in `url.full` and `url.query` | <https://opentelemetry.io/docs/specs/semconv/registry/attributes/url/> |
| V8 | `instrumentation-pg` options `enhancedDatabaseReporting`, `requestHook`, `requireParentSpan`, `ignoreConnectSpans`; pool metrics are still recorded when connect spans are off | `opentelemetry-js-contrib` repository, `instrumentation-pg` README |
| V9 | `instrumentation-ioredis` supports a custom `dbStatementSerializer`, for example command name only; versions from 0.68.0 emit stable database conventions | `opentelemetry-js-contrib`, `instrumentation-ioredis` README |
| V10 | `instrumentation-pino` supports pino 5.14 to below 11, injects `trace_id`, `span_id`, `trace_flags`, has `disableLogSending` and `logKeys` | `opentelemetry-js-contrib`, `instrumentation-pino` README |
| V11 | `OTEL_TRACES_SAMPLER` values (default `parentbased_always_on`), `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_PROTOCOL` values (`grpc`, `http/protobuf`, `http/json`) | <https://opentelemetry.io/docs/languages/sdk-configuration/general/>, <https://opentelemetry.io/docs/languages/sdk-configuration/otlp-exporter/> |
| V12 | Metrics SDK cardinality limit is Stable, defaults to 2,000, and folds excess into a point with `otel.metric.overflow=true`. The JavaScript reader accepts `cardinalityLimits` per instrument type | <https://opentelemetry.io/docs/specs/otel/metrics/sdk/>, `opentelemetry-js` `sdk-metrics` README |
| V13 | Collector `tail_sampling` processor: beta for traces, stateful. `redaction` processor: beta for traces, alpha for logs and metrics, allow-list of attribute keys plus blocked values | `opentelemetry-collector-contrib` processor READMEs |
| V14 | Render: log retention 7 days (Hobby), 14 (Pro), 30 (Scale and Enterprise); 6,000 application log lines per 60 seconds per instance; log streaming over syslog or HTTPS; metrics streaming to an OpenTelemetry-compatible provider for Pro and above; health checks succeed on a 2xx or 3xx within 5 seconds, traffic stops after 15 seconds of failures and the instance restarts after 60 seconds | <https://render.com/docs/logging>, <https://render.com/docs/log-streams>, <https://render.com/docs/metrics-streams>, <https://render.com/docs/health-checks> |
| V15 | BullMQ production guide: `maxmemory-policy` must be `noeviction`; the telemetry guide describes the OpenTelemetry integration | <https://docs.bullmq.io/guide/going-to-production>, <https://docs.bullmq.io/guide/telemetry> |
| V16 | Valkey `INFO memory` includes the field `maxmemory_policy` | <https://valkey.io/commands/info/> |
| V17 | Multiple-window burn-rate alerting: 2% of budget in 1 hour (14.4), 5% in 6 hours (6) page; 10% in 3 days (1) ticket; short confirming windows | <https://sre.google/workbook/alerting-on-slos/> |
| V18 | `instrumentation-runtime-node` emits `nodejs.eventloop.utilization` and `nodejs.eventloop.delay.*` | `opentelemetry-js-contrib`, `instrumentation-runtime-node` README |
| V19 | `deployment.environment.name` is a registered resource attribute | <https://opentelemetry.io/docs/specs/semconv/registry/attributes/deployment/> |
| V20 | Unknown HTTP methods MUST be recorded as `_OTHER`; the server span name is `{method} {http.route}` | <https://opentelemetry.io/docs/specs/semconv/http/http-metrics/>, <https://opentelemetry.io/docs/specs/semconv/http/http-spans/> |
| V21 | **Spike, run in this container on 2026-12-07** with the exact packages `@opentelemetry/api` 1.10.0, `sdk-trace` 3.1.2, `sdk-metrics` 3.1.2, `core` 3.1.2, `resources` 3.1.2 and `exporter-trace-otlp-http` 0.302.0 (Node 22.23 here; the project pins 26.14, so slice 3 reruns it there). Spike code is kept out of the repo and becomes tests T2 and T3. Results are in the next section | spike |

**Spike result (V21).**

- **Spans.** An exporter wrapper that gives the inner exporter `Object.create(span, { attributes, events, status })` copies works: `spanContext()` and the other prototype methods still resolve. With attributes `http.route`, `url.full` (with a signature parameter), `db.query.text` (with a passport value), an exception whose message echoed a passport value, and a status message, the copy kept only `http.route`, kept `exception.type`, and dropped the message, the stack and the status message. The real OTLP exporter sent that copy to a local HTTP server: **no canary string on the wire**. The same run without the wrapper (control) put the canaries on the wire, so the test is not vacuous.
- **Alternative checked.** A `SpanProcessor.onEnd` that deleted attributes also worked in this version, but the specification calls the span read-only at that point and processor order would matter, so it is not adopted.
- **Metrics.** A view with `attributesProcessors: [{ process: (attributes) => ... }]` on `sdk-metrics` 3.1.2 dropped an undeclared attribute from the exported data point.
- **API changes met on the way, now reflected in slice 2:** the 3.x trace provider class is `TracerProvider` (not `BasicTracerProvider`), the provider takes `spanProcessors`, and processors take an options object (`new SimpleSpanProcessor({ exporter })`).
- **Not covered by the spike:** metric export over OTLP, and a Fastify or NestJS application. Because both mechanisms worked, the fallback the leader asked for (spans only through a `traced()` helper plus a lint ban) is not needed as the decision. `traced()` stays the sanctioned way to create spans in application code.

**UNVERIFIED (to confirm in the slice named):**

- `@fastify/otel` attaching to the NestJS Fastify adapter before route registration (slice 2).
- Per-instrument cardinality limits through views in `sdk-metrics` 3.x (slice 3). Dropping attributes through views is proven (V21).
- Whether `instrumentation-http` 0.302.0 emits the stable metric names by default, and the exact names of the `pg` pool metrics (slice 4). Its README lists the stable names; a test will pin them.
- What `bullmq-otel` records as attributes, and whether any carries job data (slice 6).
- Render trace ingestion, Render Key Value eviction-policy default and whether it can be set to `noeviction` (demo runbook, slice 7).
- `INFO memory` availability on each client's managed Valkey service.
- Collector Prometheus-format export for clients that only run Prometheus (slice 7).
- Legal retention periods for logs under UAE government rules (`docs/security/government-compliance.md` lists none we could verify).
- Each client SMTP provider's bounce and complaint feed.
- ADR-0012 and ADR-0013 (both Proposed on `main`) were read and this ADR was aligned to them: profiles, process roles and `--with-relay`, the `outbox_event` columns, the D9 metric names and alert thresholds, `/healthz` and `/readyz`, and the D12 Valkey policy check. Re-check if either changes.
