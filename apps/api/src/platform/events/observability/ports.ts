/**
 * Logging and metrics ports of the event transport (ADR-0013 D9). OpenTelemetry is
 * not a dependency yet, so metrics go through this small port; an OpenTelemetry
 * binding implements it when the observability stack lands. Labels never carry a
 * tenant id or an event id (cardinality and privacy), and no call carries payload content.
 */
export interface EventMetrics {
  /** Adds `value` (default 1) to a counter. */
  increment(name: string, labels?: Readonly<Record<string, string>>, value?: number): void;
  /** Sets a gauge. */
  gauge(name: string, value: number, labels?: Readonly<Record<string, string>>): void;
  /** Records one value of a histogram. */
  histogram(name: string, value: number, labels?: Readonly<Record<string, string>>): void;
}

/** Metric names, exactly as documented in ADR-0013 D9. */
export const EVENT_METRICS = {
  relayOldestUnpublishedAgeSeconds: 'events_relay_oldest_unpublished_age_seconds',
  outboxUnpublishedTotal: 'events_outbox_unpublished_total',
  outboxQuarantinedTotal: 'events_outbox_quarantined_total',
  relayLastSuccessTimestampSeconds: 'events_relay_last_success_timestamp_seconds',
  relayPaused: 'events_relay_paused',
  valkeyMemoryRatio: 'events_valkey_memory_ratio',
  publishedTotal: 'events_published_total',
  unsubscribedTotal: 'events_unsubscribed_total',
  relayBatchFailuresTotal: 'events_relay_batch_failures_total',
  consumerFailuresTotal: 'events_consumer_failures_total',
  consumerOutcomesTotal: 'events_consumer_outcomes_total',
  consumerDurationSeconds: 'events_consumer_duration_seconds',
  publishLatencySeconds: 'events_publish_latency_seconds',
  queueJobCount: 'bullmq_job_count',
  queueOldestWaitingAgeSeconds: 'events_queue_oldest_waiting_age_seconds',
} as const;

/** Structured log sink. A pino logger satisfies it. Fields never include payload content. */
export interface EventLogger {
  info(fields: Readonly<Record<string, unknown>>, message: string): void;
  warn(fields: Readonly<Record<string, unknown>>, message: string): void;
  error(fields: Readonly<Record<string, unknown>>, message: string): void;
}

/** Metrics kept in memory: the default for tests, and a handy probe in integration tests. */
export class InMemoryEventMetrics implements EventMetrics {
  private readonly values = new Map<string, number>();
  private readonly recorded = new Map<string, number[]>();

  histogram(name: string, value: number, labels: Readonly<Record<string, string>> = {}): void {
    const key = keyOf(name, labels);
    this.recorded.set(key, [...(this.recorded.get(key) ?? []), value]);
  }

  /** Every value recorded for a histogram series, oldest first. */
  observations(name: string, labels: Readonly<Record<string, string>> = {}): readonly number[] {
    return this.recorded.get(keyOf(name, labels)) ?? [];
  }

  increment(name: string, labels: Readonly<Record<string, string>> = {}, value = 1): void {
    const key = keyOf(name, labels);
    this.values.set(key, (this.values.get(key) ?? 0) + value);
  }

  gauge(name: string, value: number, labels: Readonly<Record<string, string>> = {}): void {
    this.values.set(keyOf(name, labels), value);
  }

  /** The current value, or `undefined` when the series was never written. */
  read(name: string, labels: Readonly<Record<string, string>> = {}): number | undefined {
    return this.values.get(keyOf(name, labels));
  }
}

function keyOf(name: string, labels: Readonly<Record<string, string>>): string {
  const parts = Object.entries(labels)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`);
  return parts.length === 0 ? name : `${name}{${parts.join(',')}}`;
}
