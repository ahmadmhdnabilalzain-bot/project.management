/**
 * The metric registry (ADR-0018 O8, "Declared attribute list of every metric"), as code.
 *
 * A metric not listed here does not exist: instruments are created only through the typed
 * factory in `instruments.ts`, the views drop every undeclared attribute, and the exporter
 * drops any metric whose name is not in this table. Attribute values are validated by
 * `label-sets.ts`. A drift test compares this table with the ADR.
 */

import type { Attributes } from '@opentelemetry/api';
import type { MetricAttributeKey, MetricAttributeValue } from './label-sets.js';
import { withRouteClass } from './route-class.js';

export * from './label-sets.js';

export type MetricKind = 'histogram' | 'counter' | 'gauge';

export interface MetricDefinition {
  readonly kind: MetricKind;
  readonly unit: string;
  readonly description: string;
  readonly attributes: readonly MetricAttributeKey[];
  /** Series bound per instrument (O5, O8). Omitted means the SDK default of 2,000. */
  readonly seriesLimit?: number;
  /** Explicit histogram buckets. Omitted means the SDK default. */
  readonly boundaries?: readonly number[];
  /** Only this meter may record it; the same name from a library is discarded. */
  readonly meter?: string;
  /** Works out declared attributes from what a library records. */
  readonly derive?: (attributes: Attributes) => Attributes;
  /** Attributes a library adds by design: removed without counting them as dropped. */
  readonly discards?: readonly string[];
}

const NO_ATTRIBUTES = [] as const;

/** The meter of `db-pool-metrics.ts`. */
export const DB_POOL_METER = 'pm.db.pool';

export const HTTP_DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8, 1, 1.5, 2.5, 5, 10,
] as const;

export const METRIC_REGISTRY = {
  'http.server.request.duration': {
    kind: 'histogram',
    unit: 's',
    description: 'Duration of inbound HTTP requests',
    attributes: [
      'http.request.method',
      'http.route',
      'http.response.status_code',
      'pm.route.class',
    ],
    seriesLimit: 5_000,
    boundaries: HTTP_DURATION_BUCKETS,
    derive: withRouteClass,
    discards: ['url.scheme', 'network.protocol.version', 'error.type'],
  },
  'pm.audit.chain.checks': {
    kind: 'counter',
    unit: '{check}',
    description: 'Verifications of the audit chain, by what they found',
    attributes: ['pm.audit.outcome'],
  },
  'pm.chat.chain.verify.failures': {
    kind: 'counter',
    unit: '{chain}',
    description: 'Chat chains that failed their nightly verification, by what was found',
    attributes: ['pm.chat.fault'],
  },
  'pm.audit.anchor.ready': {
    kind: 'gauge',
    unit: '1',
    description: '1 while the audit anchor bucket is set and has object lock',
    attributes: NO_ATTRIBUTES,
  },
  'db.client.operation.duration': {
    kind: 'histogram',
    unit: 's',
    description: 'Duration of database operations',
    attributes: ['db.system.name', 'db.operation.name', 'db.collection.name'],
  },
  'db.client.connection.count': {
    kind: 'gauge',
    unit: '{connection}',
    description: 'Open database connections, idle or in use',
    attributes: ['db.client.connection.state', 'pm.db.pool.role'],
    meter: DB_POOL_METER,
  },
  'db.client.connection.max': {
    kind: 'gauge',
    unit: '{connection}',
    description: 'Most connections the pool may open',
    attributes: ['pm.db.pool.role'],
    meter: DB_POOL_METER,
  },
  'db.client.connection.pending_requests': {
    kind: 'gauge',
    unit: '{request}',
    description: 'Requests waiting for a free connection',
    attributes: ['pm.db.pool.role'],
    meter: DB_POOL_METER,
  },
  'nodejs.eventloop.utilization': {
    kind: 'gauge',
    unit: '1',
    description: 'Share of time the event loop is busy',
    attributes: NO_ATTRIBUTES,
  },
  'nodejs.eventloop.delay.p50': {
    kind: 'gauge',
    unit: 's',
    description: 'Median event loop delay',
    attributes: NO_ATTRIBUTES,
  },
  'nodejs.eventloop.delay.p99': {
    kind: 'gauge',
    unit: 's',
    description: '99th percentile event loop delay',
    attributes: NO_ATTRIBUTES,
  },
  'nodejs.eventloop.delay.max': {
    kind: 'gauge',
    unit: 's',
    description: 'Longest event loop delay',
    attributes: NO_ATTRIBUTES,
  },
  'v8js.memory.heap.used': {
    kind: 'gauge',
    unit: 'By',
    description: 'Heap memory in use, per V8 space',
    attributes: ['v8js.heap.space.name'],
  },
  events_consumer_duration_seconds: {
    kind: 'histogram',
    unit: 's',
    description: 'Handling time of an event by a consumer',
    attributes: ['pm.consumer'],
    boundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 150],
  },
  events_queue_oldest_waiting_age_seconds: {
    kind: 'gauge',
    unit: 's',
    description: 'Age of the oldest waiting job per consumer queue',
    attributes: ['pm.consumer'],
  },
  events_publish_latency_seconds: {
    kind: 'histogram',
    unit: 's',
    description: 'Time from occurred_at to handler start',
    attributes: NO_ATTRIBUTES,
    boundaries: [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300, 1_800],
  },
  events_outbox_unpublished_total: {
    kind: 'gauge',
    unit: '{row}',
    description: 'Unpublished outbox rows',
    attributes: NO_ATTRIBUTES,
  },
  events_outbox_quarantined_total: {
    kind: 'gauge',
    unit: '{row}',
    description: 'Quarantined outbox rows',
    attributes: NO_ATTRIBUTES,
  },
  events_relay_oldest_unpublished_age_seconds: {
    kind: 'gauge',
    unit: 's',
    description: 'Age of the oldest unpublished outbox row',
    attributes: NO_ATTRIBUTES,
  },
  events_relay_last_success_timestamp_seconds: {
    kind: 'gauge',
    unit: 's',
    description: 'Unix time of the last successful relay publish',
    attributes: NO_ATTRIBUTES,
  },
  events_relay_paused: {
    kind: 'gauge',
    unit: '1',
    description: 'Relay paused (1) or running (0), by reason',
    attributes: ['pm.reason'],
  },
  bullmq_job_count: {
    kind: 'gauge',
    unit: '{job}',
    description: 'Jobs per queue and state',
    attributes: ['pm.queue', 'pm.state'],
  },
  events_consumer_outcomes_total: {
    kind: 'counter',
    unit: '{event}',
    description: 'Consumer outcomes',
    attributes: ['pm.consumer', 'pm.outcome'],
  },
  workflow_timers_blocked_total: {
    kind: 'counter',
    unit: '{timer}',
    description: 'Workflow timers whose scope lost sight of the record',
    attributes: NO_ATTRIBUTES,
  },
  workflow_timers_parked_total: {
    kind: 'counter',
    unit: '{timer}',
    description: 'Workflow timers parked after repeated failures',
    attributes: NO_ATTRIBUTES,
  },
  'pm.workflow.timers.oldest_due_seconds': {
    kind: 'gauge',
    unit: 's',
    description: 'How long the first due workflow timer has waited for the job',
    attributes: NO_ATTRIBUTES,
  },
  events_consumer_failures_total: {
    kind: 'counter',
    unit: '{event}',
    description: 'Consumer failures',
    attributes: ['pm.consumer', 'pm.event.type', 'pm.reason'],
    seriesLimit: 5_000,
  },
  'pm.email.send.duration': {
    kind: 'histogram',
    unit: 's',
    description: 'Duration of an email send',
    attributes: ['pm.email.outcome'],
  },
  'pm.email.send.count': {
    kind: 'counter',
    unit: '{email}',
    description: 'Emails sent, by outcome',
    attributes: ['pm.email.outcome'],
  },
  'pm.notification.delivery.duration': {
    kind: 'histogram',
    unit: 's',
    description: 'Event time to in-app notification written',
    attributes: NO_ATTRIBUTES,
  },
  'pm.tenant.requests': {
    kind: 'counter',
    unit: '{request}',
    description: 'Requests by tenant bucket',
    attributes: ['pm.tenant.bucket'],
  },
  'pm.tenant.rate_limited': {
    kind: 'counter',
    unit: '{request}',
    description: 'Rate-limited requests by tenant bucket',
    attributes: ['pm.tenant.bucket'],
  },
  'pm.rate_limit.rejections': {
    kind: 'counter',
    unit: '{request}',
    description: 'Rate-limit rejections by route class',
    attributes: ['pm.route.class'],
  },
  'pm.attachments.orphan_sweep.objects': {
    kind: 'counter',
    unit: '{object}',
    description: 'Orphaned upload objects, by what the sweep did with them',
    attributes: ['pm.sweep.outcome'],
  },
  'pm.attendance.events.ungranted': {
    kind: 'counter',
    unit: '{event}',
    description: 'Attendance events stored with no grant, so that no company may read them',
    attributes: NO_ATTRIBUTES,
  },
  'pm.attendance.rejected_scans.not_kept': {
    kind: 'counter',
    unit: '{scan}',
    description: 'Rejected attendance scans not kept because their device is at its bound',
    attributes: NO_ATTRIBUTES,
  },
  'pm.jobs.run.duration': {
    kind: 'histogram',
    unit: 's',
    description: 'Duration of a run of a recurring job, by how it ended',
    attributes: ['pm.job', 'pm.job.outcome'],
    boundaries: [0.1, 0.5, 1, 5, 10, 30, 60, 120, 300, 600, 900],
  },
  'pm.auth.refresh': {
    kind: 'counter',
    unit: '{refresh}',
    description: 'Session refreshes against the identity provider, by result',
    attributes: ['pm.refresh.result'],
  },
  'pm.auth.invitation.refused': {
    kind: 'counter',
    unit: '{refusal}',
    description: 'Refused invitations, by reason',
    attributes: ['pm.invitation.refusal'],
  },
  'pm.auth.failures': {
    kind: 'counter',
    unit: '{attempt}',
    description: 'Failed sign-ins',
    attributes: NO_ATTRIBUTES,
  },
  events_valkey_memory_ratio: {
    kind: 'gauge',
    unit: '1',
    description: 'Valkey used memory over maxmemory',
    attributes: NO_ATTRIBUTES,
  },
  'pm.valkey.evicted_keys': {
    kind: 'gauge',
    unit: '{key}',
    description: 'Valkey evicted keys (must stay 0)',
    attributes: NO_ATTRIBUTES,
  },
  'pm.db.errors': {
    kind: 'counter',
    unit: '{error}',
    description: 'Database errors by SQLSTATE class',
    attributes: ['pm.db.error.class'],
  },
  'pm.process.fatal': {
    kind: 'counter',
    unit: '{event}',
    description: 'Fatal process events',
    attributes: NO_ATTRIBUTES,
  },
  'pm.telemetry.attributes_dropped': {
    kind: 'counter',
    unit: '{attribute}',
    description: 'Attributes removed by the allow-list or the value blocklist',
    attributes: ['pm.telemetry.signal'],
  },
  'pm.telemetry.export_failures': {
    kind: 'counter',
    unit: '{export}',
    description: 'Failed telemetry exports',
    attributes: ['pm.telemetry.signal'],
  },
  'pm.telemetry.queue_full': {
    kind: 'counter',
    unit: '{item}',
    description: 'Telemetry items dropped because the queue was full',
    attributes: ['pm.telemetry.signal'],
  },
} as const satisfies Record<string, MetricDefinition>;

export type MetricName = keyof typeof METRIC_REGISTRY;

type AttributesOf<N extends MetricName> = (typeof METRIC_REGISTRY)[N]['attributes'][number];

/** The attribute object a call site may pass for metric `N`: declared keys, closed values. */
export type MetricAttributes<N extends MetricName> = {
  readonly [K in AttributesOf<N>]: MetricAttributeValue<K>;
};

export type MetricNameOfKind<K extends MetricKind> = {
  [N in MetricName]: (typeof METRIC_REGISTRY)[N]['kind'] extends K ? N : never;
}[MetricName];

export function isMetricName(name: string): name is MetricName {
  return Object.hasOwn(METRIC_REGISTRY, name);
}
