import { EVENT_METRICS, type EventMetrics } from '../observability/ports.js';
import { queueNameFor } from '../subscriptions.js';

/** What the relay reads of each consumer queue for the queue metrics (ADR-0018 O8). */
export interface QueueStats {
  readonly wait: number;
  readonly active: number;
  readonly delayed: number;
  /** The dead-letter count: the failed set is the dead-letter queue (ADR-0013 D5). */
  readonly failed: number;
  /** When the oldest waiting job was added, in milliseconds; `undefined` when none waits. */
  readonly oldestWaitingAtMs: number | undefined;
}

export interface QueueStatsReader {
  queueStats(consumers: readonly string[]): Promise<Readonly<Record<string, QueueStats>>>;
}

/** `bullmq_job_count` per queue and state, and the age of the oldest waiting job per consumer. */
export function recordQueueGauges(
  metrics: EventMetrics,
  stats: Readonly<Record<string, QueueStats>>,
  now: number,
): void {
  for (const [consumer, { oldestWaitingAtMs, ...counts }] of Object.entries(stats)) {
    const queue = queueNameFor(consumer);
    for (const [state, count] of Object.entries(counts)) {
      metrics.gauge(EVENT_METRICS.queueJobCount, count, { queue, state });
    }
    const age = oldestWaitingAtMs === undefined ? 0 : Math.max(0, now - oldestWaitingAtMs);
    metrics.gauge(EVENT_METRICS.queueOldestWaitingAgeSeconds, age / 1_000, { consumer });
  }
}
