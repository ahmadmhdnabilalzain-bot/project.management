import type { EventEnvelope } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { LeasedJobStore } from './leased-job-store.js';
import { inboxEvent } from '../inbox.schema.js';

/**
 * The job store of a run whose job is the event itself: it is finished once the inbox holds it.
 * There is no lease to take, so two deliveries of one event may run side by side: what such a
 * consumer does has to hold when it is done twice.
 */
export function inboxJobStore(consumer: string): LeasedJobStore {
  return {
    async claim(tx, { jobId }) {
      const handled = await tx
        .select({ eventId: inboxEvent.eventId })
        .from(inboxEvent)
        .where(and(eq(inboxEvent.consumer, consumer), eq(inboxEvent.eventId, jobId)));
      if (handled.length > 0) return { status: 'finished' };
      // A deleted tenant needs no check: its inbox row cannot be written, and the event is dropped.
      return { status: 'claimed', expiredLeases: 0 };
    },
    // A run that did not finish leaves no row, so the next delivery runs again.
    finish: () => Promise.resolve(true),
  };
}

/** Marks the event handled, in the transaction that ends the run. */
export async function markHandled(
  tx: TenantTransaction,
  consumer: string,
  envelope: EventEnvelope,
): Promise<void> {
  await tx
    .insert(inboxEvent)
    .values({
      consumer,
      eventId: envelope.eventId,
      tenantId: envelope.tenantId,
      aggregateType: envelope.aggregateType,
      aggregateId: envelope.aggregateId,
      aggregateVersion: envelope.aggregateVersion,
      outcome: 'applied',
    })
    .onConflictDoNothing();
}
