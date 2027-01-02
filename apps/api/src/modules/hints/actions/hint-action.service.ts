/**
 * What a person does with a hint: set it aside, mark it dealt with, say whether it was useful, or
 * start their own draft comment from it. Nothing here is seen by another company.
 */
import { randomUUID } from 'node:crypto';
import {
  adoptHintRoute,
  type AdoptHintRequest,
  type Hint,
  type HintFeedbackRequest,
  type HintStatus,
} from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import type { MarkupService } from '../../document-control/markup/markup.service.js';
import type { SubmittalAccess } from '../../document-control/submittals/submittal.model.js';
import { HintNotActionableError } from '../hints.errors.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { tallyVerdict } from '../monitoring/check-states.js';
import { aiHintFeedback, aiHints, HINT_RECORD_TYPE } from '../hints.schema.js';
import { type HintCaller, type HintReader, scopeOf } from '../runs/hint-reading.js';

export interface HintActionDependencies {
  readonly reader: HintReader;
  readonly comments: Pick<MarkupService, 'createDraftFromHint'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
}

/** A hint is set aside or dealt with only while it is still waiting. */
type Settled = Exclude<HintStatus, 'shown'>;

export class HintActionService {
  constructor(private readonly deps: HintActionDependencies) {}

  async dismiss(
    caller: HintCaller,
    projectId: string,
    hintId: string,
    version: number,
  ): Promise<Hint> {
    return this.deps.reader.scoped(caller, projectId, async (tx) => {
      const { view } = await this.deps.reader.open(tx, caller, projectId, hintId, 'ai_hint:view');
      await this.settle(tx, view, version, 'dismissed');
      await this.keepVerdict(tx, caller, projectId, view, { verdict: 'dismissed' });
      await this.record(tx, caller, 'ai_review_hints.hint_dismissed', view);
      return this.read(tx, caller, projectId, hintId);
    });
  }

  async address(
    caller: HintCaller,
    projectId: string,
    hintId: string,
    version: number,
  ): Promise<Hint> {
    return this.deps.reader.scoped(caller, projectId, async (tx) => {
      const { view } = await this.deps.reader.open(tx, caller, projectId, hintId, 'ai_hint:view');
      // A reviewer answers a hint with a comment or sets it aside; only a sender deals with one.
      if (view.audience !== 'uploader') throw new HintNotActionableError();
      await this.settle(tx, view, version, 'addressed');
      await this.record(tx, caller, 'ai_review_hints.hint_addressed', view);
      return this.read(tx, caller, projectId, hintId);
    });
  }

  async feedback(
    caller: HintCaller,
    projectId: string,
    hintId: string,
    answer: HintFeedbackRequest,
  ): Promise<Hint> {
    return this.deps.reader.scoped(caller, projectId, async (tx) => {
      const { view } = await this.deps.reader.open(
        tx,
        caller,
        projectId,
        hintId,
        'ai_hint:feedback',
      );
      await this.keepVerdict(tx, caller, projectId, view, answer);
      return this.read(tx, caller, projectId, hintId);
    });
  }

  /** The draft comment, the hint's new state and the idempotency key commit together. */
  async adopt(
    caller: HintCaller & { readonly submittals: SubmittalAccess },
    projectId: string,
    hintId: string,
    version: number,
    key: string,
    input: AdoptHintRequest,
  ) {
    const scope = scopeOf(caller, projectId);
    return this.deps.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: adoptHintRoute.path,
          pathParams: { projectId, hintId },
          body: input,
        }),
      },
      async (tx) => {
        const { view, subject } = await this.deps.reader.open(
          tx,
          caller,
          projectId,
          hintId,
          'ai_hint:adopt',
        );
        if (view.audience !== 'reviewer') throw new HintNotActionableError();
        await this.settle(tx, view, version, 'adopted');
        const comment = await this.deps.comments.createDraftFromHint(
          tx,
          {
            caller,
            access: caller.submittals,
            scope,
            projectId,
            submittalId: subject.submittalId,
            revisionNo: subject.revisionNo,
          },
          { ...input, hintId },
        );
        await this.record(tx, caller, 'ai_review_hints.hint_adopted', view, comment.commentId);
        return {
          status: 201,
          headers: { 'content-type': 'application/json' },
          body: {
            hint: await this.read(tx, caller, projectId, hintId),
            commentId: comment.commentId,
          },
        };
      },
      // A key outlives no permission: a replay is answered only to who may still read the hint.
      async (tx) => {
        await this.deps.reader.open(tx, caller, projectId, hintId, 'ai_hint:adopt');
      },
    );
  }

  private async read(
    tx: TenantTransaction,
    caller: HintCaller,
    projectId: string,
    hintId: string,
  ): Promise<Hint> {
    const { view } = await this.deps.reader.open(tx, caller, projectId, hintId, 'ai_hint:view');
    return view;
  }

  /** Two people at once: the first wins and the second is told the hint changed. */
  private async settle(
    tx: TenantTransaction,
    hint: Hint,
    expectedRowVersion: number,
    status: Settled,
  ): Promise<void> {
    if (hint.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, hint.rowVersion);
    }
    if (hint.status !== 'shown') throw new HintNotActionableError();
    const changed = await tx
      .update(aiHints)
      .set({ status, rowVersion: expectedRowVersion + 1 })
      .where(and(eq(aiHints.id, hint.id), eq(aiHints.rowVersion, expectedRowVersion)))
      .returning({ id: aiHints.id });
    if (changed.length === 0) {
      throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
    }
  }

  private async keepVerdict(
    tx: TenantTransaction,
    caller: HintCaller,
    projectId: string,
    hint: Hint,
    answer: Pick<typeof aiHintFeedback.$inferInsert, 'verdict' | 'reasonCode'>,
  ): Promise<void> {
    const kept = { verdict: answer.verdict, reasonCode: answer.reasonCode ?? null };
    await tx
      .insert(aiHintFeedback)
      .values({
        id: randomUUID(),
        tenantId: caller.tenantId,
        projectId,
        hintId: hint.id,
        userId: caller.userId,
        organisationId: caller.orgId,
        ...kept,
      })
      .onConflictDoUpdate({
        target: [aiHintFeedback.tenantId, aiHintFeedback.hintId, aiHintFeedback.userId],
        set: { ...kept, createdAt: new Date() },
      });
    await tallyVerdict(tx, this.deps, {
      tenantId: caller.tenantId,
      userId: caller.userId,
      hintId: hint.id,
      checkId: hint.checkId,
      verdict: kept.verdict,
    });
  }

  /** Ids and the check only: never the words of the hint or of the comment. */
  private async record(
    tx: TenantTransaction,
    caller: HintCaller,
    action: string,
    hint: Hint,
    commentId?: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: HINT_RECORD_TYPE,
      recordId: hint.id,
      after: { checkId: hint.checkId, ...(commentId === undefined ? {} : { commentId }) },
    });
  }
}
