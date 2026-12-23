/**
 * The hourly retention purge of the relay (ADR-0013 D7). It deletes one batch of each table per
 * call, so a large backlog of old rows never holds up publishing, and it never rejects.
 */
import { metrics } from '@opentelemetry/api';
import { recordJobName } from '../../jobs/job-names.js';
import { createHistogram, type TypedHistogram } from '../../telemetry/metrics/instruments.js';
import type { Clock } from '../clock.js';
import type { EventLogger } from '../observability/ports.js';
import type { RetentionStore } from './retention-store.js';

export const PURGE_INTERVAL_MS = 3_600_000;
export const PURGE_RETRY_MS = 300_000;
export const PURGE_BATCH_SIZE = 5_000;

/** The label of the purge's runs in `pm.jobs.run.duration`. The relay runs it, not the scheduler. */
const PURGE_JOB = 'events.retention-purge';
recordJobName(PURGE_JOB);

export interface RetentionPurgeDependencies {
  readonly store: RetentionStore;
  readonly outboxRetentionDays: number;
  readonly clock: Clock;
  readonly logger: EventLogger;
  readonly batchSize?: number;
  readonly duration?: TypedHistogram<'pm.jobs.run.duration'>;
}

export class RetentionPurge {
  private nextRunAt = 0;
  private run: { startedAt: number; outbox: number; inbox: number } | undefined;
  private readonly duration: TypedHistogram<'pm.jobs.run.duration'>;

  constructor(private readonly deps: RetentionPurgeDependencies) {
    this.duration =
      deps.duration ?? createHistogram(metrics.getMeter('pm.jobs'), 'pm.jobs.run.duration');
  }

  async runIfDue(): Promise<void> {
    const now = this.deps.clock.now().getTime();
    if (this.run === undefined && now < this.nextRunAt) {
      return;
    }
    this.run ??= { startedAt: now, outbox: 0, inbox: 0 };
    const { store, outboxRetentionDays, logger, batchSize = PURGE_BATCH_SIZE } = this.deps;
    try {
      const outbox = await store.purgeOutbox(outboxRetentionDays, batchSize);
      this.run.outbox += outbox;
      const inbox = await store.purgeInbox(batchSize);
      this.run.inbox += inbox;
      // A full batch means more may be left: the next call goes on.
      if (outbox < batchSize && inbox < batchSize) {
        logger.info(this.finish('succeeded', PURGE_INTERVAL_MS), 'retention purge finished');
      }
    } catch (error) {
      logger.error(
        {
          ...this.finish('failed', PURGE_RETRY_MS),
          code: 'RETENTION_PURGE_FAILED',
          cause: error instanceof Error ? error.name : 'unknown',
        },
        'retention purge failed; publishing goes on',
      );
    }
  }

  /** Ends the run, counts it, and returns what was deleted for the log line. */
  private finish(outcome: 'succeeded' | 'failed', nextInMs: number): Record<string, unknown> {
    const now = this.deps.clock.now().getTime();
    const { startedAt = now, outbox = 0, inbox = 0 } = this.run ?? {};
    this.run = undefined;
    this.nextRunAt = now + nextInMs;
    this.duration.record((now - startedAt) / 1_000, {
      'pm.job': PURGE_JOB,
      'pm.job.outcome': outcome,
    });
    return { job: PURGE_JOB, outbox, inbox };
  }
}
