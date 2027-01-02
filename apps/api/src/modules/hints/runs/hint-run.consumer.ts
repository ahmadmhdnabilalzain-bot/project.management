/**
 * Runs one queued run, as the company that asked for it. The switches, the file and the company's
 * reason to see it are read again first; the file is read and reviewed with no transaction open.
 */
import { randomUUID } from 'node:crypto';
import { aiHintRunRequestedV1, type HintUnavailableReason } from '@pm/contracts';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { readSource } from '../../../platform/documents/jobs/job-source.js';
import type { DeferredDocumentJobs } from '../../../platform/documents/jobs/deferred-document-jobs.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { AiBudgetService } from '../../assistant/budget/budget.service.js';
import { costOf } from '../../assistant/model/model.port.js';
import { hintSubject } from '../../document-control/submittals/hint-subject.js';
import { type Catalogue, runnableChecks } from '../catalogue/catalogue.js';
import { checksOff } from '../monitoring/check-states.js';
import {
  aiHintClauseRefs,
  aiHintRuns,
  aiHints,
  HINT_RECORD_TYPE,
  HINT_RUN_RECORD_TYPE,
} from '../hints.schema.js';
import type { HintCheck, HintReviewPort } from '../review/hint-review.port.js';
import { type HintGateDependencies, hintsAreOn } from './hint-gates.js';
import { RUNNING_RESERVATION_SECONDS } from './hint-reservation.js';
import { validateHints, type Validation } from './hint-validator.js';

export const RUN_HINTS_CONSUMER = 'hints.run';

const TIMEOUT_MS = 10 * 60_000;
const LEASE_MARGIN_MS = 60_000;
const HINT_DAYS = 7;

export interface HintConsumerDependencies extends HintGateDependencies {
  readonly documents: Pick<DeferredDocumentJobs, 'storage' | 'maxSourceBytes'>;
  readonly catalogue: Catalogue;
  readonly model: HintReviewPort;
  readonly budget: Pick<AiBudgetService, 'settle' | 'release' | 'renew'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly guard: Pick<MoneyGuard, 'check'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<EventLogger, 'warn'>;
}

type Input =
  | { readonly kind: 'skip' }
  | {
      readonly kind: 'stop';
      readonly tenantId: string;
      readonly runId: string;
      readonly reason: HintUnavailableReason;
    }
  | {
      readonly kind: 'review';
      readonly tenantId: string;
      readonly runId: string;
      readonly file: { readonly storageKey: string; readonly sha256: string };
      readonly checks: readonly HintCheck[];
      /** An earlier attempt got as far as this one. */
      readonly retried: boolean;
    };

type Result =
  | { readonly kind: 'skip' }
  | { readonly kind: 'stop'; readonly reason: HintUnavailableReason }
  | {
      readonly kind: 'done';
      readonly validation: Validation;
      readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
    };

const faultOf = (error: unknown): { errorClass: string; errorCode: string | null } => {
  const code = (error as { code?: unknown } | null)?.code;
  return {
    errorClass: error instanceof Error ? error.constructor.name : typeof error,
    errorCode: typeof code === 'string' ? code : null,
  };
};

const payloadOf = (event: ConsumedEvent) => aiHintRunRequestedV1.payload.parse(event.payload);

async function prepare(
  deps: HintConsumerDependencies,
  tx: TenantTransaction,
  event: ConsumedEvent,
): Promise<Input> {
  const { run_id: runId, org_id: orgId } = payloadOf(event);
  const [run] = await tx.select().from(aiHintRuns).where(eq(aiHintRuns.id, runId)).for('update');
  if (run === undefined || (run.status !== 'queued' && run.status !== 'running')) {
    return { kind: 'skip' };
  }
  const { tenantId } = run;
  if (!(await hintsAreOn(tx, deps, run.projectId))) {
    return { kind: 'stop', tenantId, runId, reason: 'disabled' };
  }
  const subject = await hintSubject(tx, run.submittalRevisionId, orgId);
  const stillAsks =
    run.mode === 'pre_submission' ? subject?.isDraft === true : subject?.awaitsCompany === true;
  const file = subject?.files.find((candidate) => candidate.attachmentId === run.attachmentId);
  if (!stillAsks || file?.sha256 == null)
    return { kind: 'stop', tenantId, runId, reason: 'policy' };
  const checks = runnableChecks(deps.catalogue, deps.corpus, await checksOff(tx))
    .filter((check) => run.checkIds.includes(check.checkId))
    .map((check) => ({
      id: check.checkId,
      title: check.title,
      clauses: check.clauseIds.flatMap((id) => deps.corpus.find(id) ?? []),
    }));
  // Every check of this run was switched off while it waited: nothing is sent to the model.
  if (checks.length === 0) return { kind: 'stop', tenantId, runId, reason: 'disabled' };
  await tx.update(aiHintRuns).set({ status: 'running' }).where(eq(aiHintRuns.id, runId));
  return {
    kind: 'review',
    tenantId,
    runId,
    file: { storageKey: file.storageKey, sha256: file.sha256 },
    checks,
    retried: run.status === 'running',
  };
}

async function review(
  deps: HintConsumerDependencies,
  input: Input,
  signal: AbortSignal,
): Promise<Result> {
  if (input.kind === 'skip') return { kind: 'skip' };
  if (input.kind === 'stop') return { kind: 'stop', reason: input.reason };
  const { storage, maxSourceBytes } = deps.documents;
  const document = await readSource({ storage, maxSourceBytes }, input.file, signal);
  // No model is called for money that was already given back: it may be another run's by now.
  const turn = { tenantId: input.tenantId, turnId: input.runId, userId: null };
  if (!(await deps.budget.renew(turn, RUNNING_RESERVATION_SECONDS))) {
    // A retry finds the money given back by the attempt that failed, not a budget used up.
    return { kind: 'stop', reason: input.retried ? 'provider_error' : 'budget' };
  }
  let reply;
  try {
    reply = await deps.model.reviewHints({ document, checks: input.checks, signal });
  } catch (error) {
    // The class and code alone: what a provider says may quote the document.
    deps.logger.warn(
      { runId: input.runId, tenantId: input.tenantId, ...faultOf(error) },
      'Hint review call failed',
    );
    return { kind: 'stop', reason: 'provider_error' };
  }
  return {
    kind: 'done',
    validation: validateHints(reply.candidates, input.checks, deps.guard),
    usage: reply.usage,
  };
}

/** Books what the run cost, or gives the reservation back. Safe to repeat. */
async function book(
  deps: HintConsumerDependencies,
  input: Exclude<Input, { kind: 'skip' }>,
  result: Result,
): Promise<void> {
  const turn = { tenantId: input.tenantId, turnId: input.runId, userId: null };
  if (result.kind === 'done') {
    await deps.budget.settle(turn, costOf(deps.model.pricing, result.usage));
  } else {
    await deps.budget.release(turn);
  }
}

async function store(
  deps: HintConsumerDependencies,
  tx: TenantTransaction,
  event: ConsumedEvent,
  result: Result,
): Promise<void> {
  if (result.kind === 'skip') return;
  const { run_id: runId, org_id: orgId } = payloadOf(event);
  const [run] = await tx.select().from(aiHintRuns).where(eq(aiHintRuns.id, runId)).for('update');
  // A second delivery of the same event finds the run finished and writes nothing.
  if (run === undefined || (run.status !== 'queued' && run.status !== 'running')) return;
  const done = result.kind === 'done' ? result : undefined;
  const hints = done?.validation.hints ?? [];
  const expiresAt = new Date(Date.now() + HINT_DAYS * 86_400_000);
  for (const hint of hints) {
    const id = randomUUID();
    await tx.insert(aiHints).values({
      id,
      tenantId: run.tenantId,
      projectId: run.projectId,
      ownerOrgId: orgId,
      runId,
      submittalRevisionId: run.submittalRevisionId,
      attachmentId: run.attachmentId,
      audience: run.mode === 'pre_submission' ? 'uploader' : 'reviewer',
      checkId: hint.checkId,
      category: hint.category,
      message: hint.message,
      sheetRef: hint.sheetRef,
      confidence: hint.confidence,
      expiresAt,
    });
    await deps.grants.grant(tx, 'system', {
      recordType: HINT_RECORD_TYPE,
      recordId: id,
      orgId,
      grantRole: 'originator',
    });
    await tx.insert(aiHintClauseRefs).values(
      hint.clauses.map((clause) => ({
        id: randomUUID(),
        tenantId: run.tenantId,
        projectId: run.projectId,
        hintId: id,
        clauseId: clause.clauseId,
        codeId: clause.codeId,
        edition: clause.edition,
        clauseNumber: clause.number,
        corpusVersion: deps.corpus.version,
      })),
    );
  }
  await end(deps, tx, runId, result);
}

/** The run's last state and its audit record. */
async function end(
  deps: HintConsumerDependencies,
  tx: TenantTransaction,
  runId: string,
  result: Exclude<Result, { kind: 'skip' }>,
): Promise<void> {
  const done = result.kind === 'done' ? result : undefined;
  const hints = done?.validation.hints.length ?? 0;
  const reason = result.kind === 'stop' ? result.reason : null;
  await tx
    .update(aiHintRuns)
    .set({
      status: done === undefined ? 'unavailable' : 'completed',
      unavailableReason: reason,
      hintCount: hints,
      droppedCount: done?.validation.dropped ?? 0,
      inputTokens: done?.usage.inputTokens ?? null,
      outputTokens: done?.usage.outputTokens ?? null,
      finishedAt: new Date(),
    })
    .where(eq(aiHintRuns.id, runId));
  await deps.audit.record(tx, {
    actorType: 'system',
    action: done === undefined ? 'ai_review_hints.unavailable' : 'ai_review_hints.completed',
    recordType: HINT_RUN_RECORD_TYPE,
    recordId: runId,
    after: { reason, hints, dropped: done?.validation.dropped ?? 0 },
  });
}

/** No delivery is left: the run says so, its money goes back and it can be asked for again. */
async function abandon(
  deps: HintConsumerDependencies,
  tx: TenantTransaction,
  event: ConsumedEvent,
): Promise<void> {
  const { run_id: runId } = payloadOf(event);
  const [run] = await tx.select().from(aiHintRuns).where(eq(aiHintRuns.id, runId)).for('update');
  if (run === undefined || (run.status !== 'queued' && run.status !== 'running')) return;
  await deps.budget.release({ tenantId: run.tenantId, turnId: runId, userId: null });
  await end(deps, tx, runId, { kind: 'stop', reason: 'provider_error' });
}

export function hintRunConsumer(deps: HintConsumerDependencies): ConsumerDefinition {
  return defineOutsideEffectConsumer<Input, Result>({
    name: RUN_HINTS_CONSUMER,
    module: 'hints',
    subscribes: [aiHintRunRequestedV1.type],
    projectBound: [aiHintRunRequestedV1.type],
    ordering: 'none',
    runAs: { systemCapability: 'hints.run' },
    concurrency: 3,
    actingAs: (event) => ({ partyOrgId: payloadOf(event).org_id }),
    jobs: inboxJobStore(RUN_HINTS_CONSUMER),
    timeoutMs: TIMEOUT_MS,
    leaseMs: TIMEOUT_MS + LEASE_MARGIN_MS,
    jobId: (event) => event.envelope.eventId,
    prepare: ({ tx, event }) => prepare(deps, tx, event),
    effect: async ({ input, signal }) => {
      const result = await review(deps, input, signal);
      if (input.kind !== 'skip') await book(deps, input, result);
      return result;
    },
    record: async ({ tx, event, result }) => {
      await store(deps, tx, event, result);
      await markHandled(tx, RUN_HINTS_CONSUMER, event.envelope);
    },
    abandon: ({ tx, event }) => abandon(deps, tx, event),
  });
}
