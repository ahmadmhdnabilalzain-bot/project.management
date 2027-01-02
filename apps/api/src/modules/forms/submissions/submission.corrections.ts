/** Reopening a submitted form, and giving that up. What was submitted stays in both cases. */
import type { FormSubmissionDetail } from '@pm/contracts';
import type { FormDefinition } from '@pm/forms';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { mayAt } from './submission.access.js';
import { answerLocations } from './submission.answers.js';
import type { SubmissionContent } from './submission.content.js';
import { notAllowed, notCorrecting, notSubmitted } from './submission.errors.js';
import type { SubmissionRepository } from './submission.repository.js';
import type { SubmissionContext, SubmissionService } from './submission.service.js';
import { assertTakesAnswers } from './submission.version.js';

export interface CorrectionDependencies {
  readonly submissions: Pick<
    SubmissionService,
    'visible' | 'locked' | 'write' | 'record' | 'detail'
  >;
  readonly repository: Pick<SubmissionRepository, 'revisions' | 'locationPaths'>;
  readonly content: Pick<SubmissionContent, 'checkReason'>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

export class SubmissionCorrections {
  constructor(private readonly dependencies: CorrectionDependencies) {}

  /** A submitted form opens again as a draft of its next revision; what was submitted stays. */
  async correctIn(
    tx: TenantTransaction,
    context: SubmissionContext,
    id: string,
    expectedRowVersion: number,
    reason: string,
  ): Promise<FormSubmissionDetail> {
    const { submissions, repository, content, clock, logger } = this.dependencies;
    const { principal, projectId } = context;
    const before = await submissions.locked(
      tx,
      context,
      id,
      'form_submission:edit',
      expectedRowVersion,
    );
    if (before.status !== 'submitted') throw notSubmitted();
    assertTakesAnswers(before, clock.now());
    content.checkReason(reason);
    const latest = (await repository.revisions(tx, id)).at(-1);
    if (latest === undefined) throw new Error(`Submitted form ${id} has no revision.`);
    await submissions.write(tx, principal, id, {
      status: 'draft',
      draftValues: latest.values,
      correctionReason: reason,
    });
    const after = await submissions.visible(tx, context, id);
    await submissions.record(tx, principal, 'form_submission.correct', before, after);
    logger.info({ projectId, submissionId: id }, 'Submitted form opened for correction');
    return submissions.detail(tx, principal, after);
  }

  /** Gives up an opened correction: the form stands as it was last submitted. */
  async dropCorrectionIn(
    tx: TenantTransaction,
    context: SubmissionContext,
    id: string,
    expectedRowVersion: number,
  ): Promise<FormSubmissionDetail> {
    const { submissions, repository, logger } = this.dependencies;
    const { principal, projectId } = context;
    const before = await submissions.locked(
      tx,
      context,
      id,
      'form_submission:edit',
      expectedRowVersion,
    );
    if (before.status !== 'draft' || before.revisionNo === 0) throw notCorrecting();
    const latest = (await repository.revisions(tx, id)).at(-1);
    if (latest === undefined) throw new Error(`Form ${id} under correction has no revision.`);
    const definition = before.document as FormDefinition;
    const chosen = answerLocations(definition, latest.values);
    const paths = await repository.locationPaths(
      tx,
      projectId,
      chosen.map((one) => one.lbsNodeId),
    );
    const restored = chosen.find((one) => one.primary)?.lbsNodeId ?? null;
    // The place it goes back to is judged like a place that is saved.
    const back = {
      ...before,
      locationPath: restored === null ? null : (paths.get(restored) ?? null),
    };
    if (!mayAt(principal, 'form_submission:edit', projectId, back, [...paths.values()])) {
      throw notAllowed();
    }
    await submissions.write(tx, principal, id, {
      status: 'submitted',
      draftValues: null,
      correctionReason: null,
      locationNodeId: restored,
    });
    const after = await submissions.visible(tx, context, id);
    await submissions.record(tx, principal, 'form_submission.drop_correction', before, after);
    logger.info({ projectId, submissionId: id }, 'Correction dropped');
    return submissions.detail(tx, principal, after);
  }
}
