import { randomUUID } from 'node:crypto';
import { documentRenderAgainRequestedV1, documentRenderRequestedV1 } from '@pm/contracts';
import { and, eq, lt, lte, or, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../events/consumers/outside-effect.js';
import type { Outbox } from '../../events/outbox.js';
import { grtDocumentRenderJobs } from './document-render.schema.js';

export const RENDER_AGAIN_CONSUMER = 'documents.render-again';

/** A document that is still being made after this long is late, and may be asked for again. */
export const RENDER_LATE_AFTER_MS = 5 * 60_000;
/** The first request and five more. A document that needs more will not be made by another. */
export const MAX_RENDER_REQUESTS = 6;

/** A failed job, or one that nobody has finished in time. */
export function mayBeAskedAgain(
  job: { readonly status: string; readonly requestedAt: Date },
  now: Date = new Date(),
): boolean {
  if (job.status === 'failed') return true;
  if (job.status !== 'queued' && job.status !== 'running') return false;
  return now.getTime() - job.requestedAt.getTime() > RENDER_LATE_AFTER_MS;
}

/**
 * Records that somebody asks for a document again, in their transaction. Only the company the job
 * acts as may write it, so the job is put back by a consumer that acts as that company. The
 * caller has checked that this person may read the document.
 */
export async function askForRenderAgain(
  tx: TenantTransaction,
  outbox: Outbox,
  ask: {
    readonly projectId: string;
    readonly jobId: string;
    readonly requestedOrgId: string;
    readonly askingOrgId: string;
  },
): Promise<void> {
  await outbox.emit(tx, documentRenderAgainRequestedV1, {
    // One event per asking, so that two people asking at once do not collide.
    aggregateId: randomUUID(),
    aggregateVersion: 1,
    projectId: ask.projectId,
    actor: { type: 'organisation', id: ask.askingOrgId },
    payload: { job_id: ask.jobId, org_id: ask.requestedOrgId },
  });
}

/** Puts a job back in the queue and asks for it again; a job that needs neither is left alone. */
async function restart(tx: TenantTransaction, outbox: Outbox, jobId: string): Promise<void> {
  const { id, status, leaseUntil, requests, requestedAt } = grtDocumentRenderJobs;
  const late = sql`now() - ${sql.raw(`interval '${String(RENDER_LATE_AFTER_MS)} milliseconds'`)}`;
  const [job] = await tx
    .update(grtDocumentRenderJobs)
    .set({
      status: 'queued',
      failureCode: null,
      failureDetail: null,
      leaseToken: null,
      leaseUntil: null,
      expiredLeases: 0,
      requests: sql`${requests} + 1`,
      requestedAt: sql`now()`,
    })
    .where(
      and(
        eq(id, jobId),
        lt(requests, MAX_RENDER_REQUESTS),
        or(
          eq(status, 'failed'),
          and(eq(status, 'queued'), lte(requestedAt, late)),
          and(eq(status, 'running'), lte(leaseUntil, sql`now()`), lte(requestedAt, late)),
        ),
      ),
    )
    .returning({
      requests,
      projectId: grtDocumentRenderJobs.projectId,
      orgId: grtDocumentRenderJobs.requestedOrgId,
    });
  if (job === undefined) return;
  await outbox.emit(tx, documentRenderRequestedV1, {
    aggregateId: jobId,
    aggregateVersion: job.requests,
    projectId: job.projectId,
    actor: { type: 'organisation', id: job.orgId },
    payload: { job_id: jobId, org_id: job.orgId },
  });
}

export function renderAgainConsumer(outbox: Outbox): ConsumerDefinition {
  const payloadOf = (payload: Record<string, unknown>) =>
    documentRenderAgainRequestedV1.payload.parse(payload);
  return defineOutsideEffectConsumer<{ readonly jobId: string }, undefined>({
    name: RENDER_AGAIN_CONSUMER,
    module: 'document-control',
    subscribes: [documentRenderAgainRequestedV1.type],
    projectBound: [documentRenderAgainRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'documents.render' },
    actingAs: (event) => ({ partyOrgId: payloadOf(event.payload).org_id }),
    jobs: inboxJobStore(RENDER_AGAIN_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs: 30_000,
    leaseMs: 60_000,
    prepare: ({ event }) => Promise.resolve({ jobId: payloadOf(event.payload).job_id }),
    effect: () => Promise.resolve(undefined),
    record: async ({ tx, event }) => {
      await restart(tx, outbox, payloadOf(event.payload).job_id);
      await markHandled(tx, RENDER_AGAIN_CONSUMER, event.envelope);
    },
  });
}
