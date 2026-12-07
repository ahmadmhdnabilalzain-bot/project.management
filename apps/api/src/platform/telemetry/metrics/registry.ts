/**
 * The metric registry (ADR-0018 O8, "Declared attribute list of every metric"), as code.
 *
 * A metric not listed here does not exist: instruments are created only through the typed
 * factory in `instruments.ts`, the views drop every undeclared attribute, and the exporter
 * drops any metric whose name is not in this table. Every attribute value is either a member of
 * a closed set or matches a strict pattern, so a label can never carry free text. A drift test
 * compares this table with the ADR.
 */

export const ROUTE_CLASSES = ['read', 'write', 'search', 'file'] as const;
export const EMAIL_OUTCOMES = [
  'accepted',
  'transient_failure',
  'permanent_failure',
  'recipient_rejected',
] as const;
export const TELEMETRY_SIGNALS = ['trace', 'metric', 'log'] as const;
export const RELAY_PAUSE_REASONS = ['memory', 'queue_depth'] as const;
/** The eleven consumer failure reasons of ADR-0013 D9. */
export const CONSUMER_FAILURE_REASONS = [
  'HANDLER_RETRYABLE',
  'HANDLER_NON_RETRYABLE',
  'EVENT_CONTRACT_INVALID',
  'INVALID_ENVELOPE_SIGNATURE',
  'ENVELOPE_CONSUMER_MISMATCH',
  'ENVELOPE_TOO_OLD',
  'UNKNOWN_EVENT_VERSION',
  'ORDER_GAP',
  'DB_UNAVAILABLE',
  'VALKEY_UNAVAILABLE',
  'TENANT_GONE',
] as const;
/** `pm.reason` accepts exactly the failure reasons plus the two relay pause reasons (T14). */
export const PM_REASONS = [...CONSUMER_FAILURE_REASONS, ...RELAY_PAUSE_REASONS] as const;
export const CONSUMER_OUTCOMES = ['applied', 'duplicate', 'skipped_stale', 'tenant_gone'] as const;
export const QUEUE_STATES = ['wait', 'active', 'delayed', 'failed'] as const;
export const HTTP_METHODS = [
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'DELETE',
  'CONNECT',
  'OPTIONS',
  'TRACE',
  'PATCH',
  '_OTHER',
] as const;

/** Attributes whose values come from a closed set in code. */
export const CLOSED_VALUES = {
  'http.request.method': HTTP_METHODS,
  'pm.route.class': ROUTE_CLASSES,
  'pm.email.outcome': EMAIL_OUTCOMES,
  'pm.telemetry.signal': TELEMETRY_SIGNALS,
  'pm.reason': PM_REASONS,
  'pm.outcome': CONSUMER_OUTCOMES,
  'pm.state': QUEUE_STATES,
  'db.system.name': ['postgresql'],
} as const satisfies Record<string, readonly string[]>;

/**
 * Attributes whose set is closed by a registry elsewhere (consumers, event catalogue, tables) or
 * by a format. The pattern is strict, so no free text, id or path can match.
 */
export const VALUE_PATTERNS = {
  'pm.consumer': /^[a-z][a-z0-9_.-]{0,63}$/,
  'pm.queue': /^[a-z][a-z0-9_.-]{0,63}$/,
  /** `x.y.v1` (ADR-0013 D1). */
  'pm.event.type': /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+\.v[0-9]{1,3}$/,
  /** First hex digit of the tenant HMAC (O5): 16 values. */
  'pm.tenant.bucket': /^[0-9a-f]$/,
  /** Two-character SQLSTATE class. */
  'pm.db.error.class': /^[0-9A-Z]{2}$/,
  'db.operation.name': /^[A-Z]{3,12}$/,
  'db.collection.name': /^[a-z_][a-z0-9_]{0,62}$/,
  /** A route template or `unmatched`: checked by `isRouteTemplate`, kept here for the table. */
  'http.route': /^(?:unmatched|\/[A-Za-z0-9_{}:*/-]{0,200})$/,
} as const satisfies Record<string, RegExp>;

type ClosedKey = keyof typeof CLOSED_VALUES;
type PatternKey = keyof typeof VALUE_PATTERNS;
export type MetricAttributeKey = ClosedKey | PatternKey | 'http.response.status_code';

/** Value type of each attribute, so a call site cannot pass an unlisted label value. */
export type MetricAttributeValue<K extends MetricAttributeKey> = K extends ClosedKey
  ? (typeof CLOSED_VALUES)[K][number]
  : K extends 'http.response.status_code'
    ? number
    : string;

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
}

const NO_ATTRIBUTES = [] as const;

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
  },
  'db.client.operation.duration': {
    kind: 'histogram',
    unit: 's',
    description: 'Duration of database operations',
    attributes: ['db.system.name', 'db.operation.name', 'db.collection.name'],
  },
  events_consumer_duration_seconds: {
    kind: 'histogram',
    unit: 's',
    description: 'Handling time of an event by a consumer',
    attributes: ['pm.consumer'],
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

function isClosedKey(key: string): key is ClosedKey {
  return Object.hasOwn(CLOSED_VALUES, key);
}

function isPatternKey(key: string): key is PatternKey {
  return Object.hasOwn(VALUE_PATTERNS, key);
}

/** True when `value` is acceptable for attribute `key` (closed member, pattern match or status code). */
export function isValidMetricValue(key: string, value: unknown): boolean {
  if (key === 'http.response.status_code') {
    return Number.isInteger(value) && (value as number) >= 100 && (value as number) <= 599;
  }
  if (typeof value !== 'string') {
    return false;
  }
  if (isClosedKey(key)) {
    return (CLOSED_VALUES[key] as readonly string[]).includes(value);
  }
  return isPatternKey(key) && VALUE_PATTERNS[key].test(value);
}
