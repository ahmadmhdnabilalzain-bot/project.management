import { EVENT_CONTRACTS } from '@pm/contracts';
import { INVITATION_REFUSALS } from '../../auth/invitation.js';
import { isRouteTemplate } from '../span-name.js';
import { isRegisteredConsumerName } from '../../events/consumers/consumer-names.js';
import { isDeclaredJobName } from '../../jobs/job-names.js';
import { CHAIN_CHECK_OUTCOMES } from '../../audit/chain-check.js';

/**
 * Closed value sets and patterns for metric attribute values (ADR-0018 O8). Every attribute value
 * is a member of a closed set, is checked against a registry elsewhere in the code base, or
 * matches a strict pattern, so a label can never carry free text.
 */

/** What the verification of a chat chain can find. */
export const CHAT_CHAIN_FAULTS = [
  'gap',
  'body',
  'chain',
  'head',
  /** Messages are no longer numbered in the order they were sealed. */
  'order',
  /** A removal or an edit mark that the seal of the state does not carry. */
  'state',
  /** A message row that disagrees with, or stands beside, its chain. */
  'message',
  /** Sealed with a key the tenant does not hold. */
  'key',
] as const;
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
/** What the orphan sweep did, or in a dry run would do, with an object it did not keep. */
export const SWEEP_OUTCOMES = ['deleted', 'would_delete', 'failed'] as const;
/** How a run of a recurring job ended. */
export const JOB_OUTCOMES = ['succeeded', 'failed', 'timed_out', 'skipped'] as const;
export type JobOutcome = (typeof JOB_OUTCOMES)[number];
/** What the identity provider answered to a session refresh. */
export const REFRESH_RESULTS = ['ok', 'invalid_grant', 'unavailable'] as const;
export const QUEUE_STATES = ['wait', 'active', 'delayed', 'failed'] as const;
/** Which pool of the process: `--with-relay` runs two of them. */
export const DB_POOL_ROLES = ['app', 'audit', 'relay', 'timer', 'worker'] as const;
export type DbPoolRole = (typeof DB_POOL_ROLES)[number];
export const DB_CONNECTION_STATES = ['idle', 'used'] as const;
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

/**
 * SQL operations the database spans and metrics may carry (the first word of the statement, as
 * the pg instrumentation reports it). Anything else is dropped. Add a word here when the API
 * starts to emit it.
 */
export const DB_OPERATIONS = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'WITH',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
  'SET',
  'COPY',
  'TRUNCATE',
  'LOCK',
] as const;

/** Registered event contract types, fixed when the module loads (ADR-0013 D1). */
const EVENT_TYPES: ReadonlySet<string> = new Set(EVENT_CONTRACTS.map((contract) => contract.type));

/** Attributes whose values come from a closed set in code. */
export const CLOSED_VALUES = {
  'http.request.method': HTTP_METHODS,
  'pm.route.class': ROUTE_CLASSES,
  'pm.email.outcome': EMAIL_OUTCOMES,
  'pm.telemetry.signal': TELEMETRY_SIGNALS,
  'pm.reason': PM_REASONS,
  'pm.outcome': CONSUMER_OUTCOMES,
  'pm.state': QUEUE_STATES,
  'pm.sweep.outcome': SWEEP_OUTCOMES,
  'pm.job.outcome': JOB_OUTCOMES,
  'pm.audit.outcome': CHAIN_CHECK_OUTCOMES,
  'pm.chat.fault': CHAT_CHAIN_FAULTS,
  'pm.refresh.result': REFRESH_RESULTS,
  'pm.invitation.refusal': INVITATION_REFUSALS,
  'db.system.name': ['postgresql'],
  'db.operation.name': DB_OPERATIONS,
  'db.client.connection.state': DB_CONNECTION_STATES,
  'pm.db.pool.role': DB_POOL_ROLES,
} as const satisfies Record<string, readonly string[]>;

/**
 * Attributes closed by a format. The pattern is strict, so no free text, id or path can match.
 */
export const VALUE_PATTERNS = {
  // TODO(ADR-0013 queue registry): close this list once queue names are registered in code (the
  // slice that adds the BullMQ queue registry). Until then a strict pattern keeps free text out.
  'pm.queue': /^[a-z][a-z0-9_.-]{0,63}$/,
  /** First hex digit of the tenant HMAC (O5): 16 values. */
  'pm.tenant.bucket': /^[0-9a-f]$/,
  /** Two-character SQLSTATE class. */
  'pm.db.error.class': /^[0-9A-Z]{2}$/,
  'db.collection.name': /^[a-z_][a-z0-9_]{0,62}$/,
  /** V8's heap spaces; the set differs between Node versions. */
  'v8js.heap.space.name': /^[a-z_]{1,40}_space$/,
} as const satisfies Record<string, RegExp>;

/**
 * Attributes closed by a registry elsewhere in the code base: the set is read when a value is
 * checked, so a consumer declared later is accepted.
 */
export const REGISTRY_CHECKS = {
  /** A route template or `unmatched`: literal, `{param}` and `:param` segments only (no raw ids). */
  'http.route': isRouteTemplate,
  'pm.consumer': isRegisteredConsumerName,
  'pm.job': isDeclaredJobName,
  'pm.event.type': (value: string) => EVENT_TYPES.has(value),
} as const satisfies Record<string, (value: string) => boolean>;

type RegistryKey = keyof typeof REGISTRY_CHECKS;
type ClosedKey = keyof typeof CLOSED_VALUES;
type PatternKey = keyof typeof VALUE_PATTERNS;
export type MetricAttributeKey = ClosedKey | PatternKey | RegistryKey | 'http.response.status_code';

/** Value type of each attribute, so a call site cannot pass an unlisted label value. */
export type MetricAttributeValue<K extends MetricAttributeKey> = K extends ClosedKey
  ? (typeof CLOSED_VALUES)[K][number]
  : K extends 'http.response.status_code'
    ? number
    : string;

function isClosedKey(key: string): key is ClosedKey {
  return Object.hasOwn(CLOSED_VALUES, key);
}

function isRegistryKey(key: string): key is RegistryKey {
  return Object.hasOwn(REGISTRY_CHECKS, key);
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
  if (isRegistryKey(key)) {
    return REGISTRY_CHECKS[key](value);
  }
  return isPatternKey(key) && VALUE_PATTERNS[key].test(value);
}
