/**
 * A company that leaves a project while a submittal of its own is still in its internal check:
 * no other company was given the revision, and only the leaving company could decide the step. The
 * removal returns it to draft, as a recall does, and it is handed over with the other drafts.
 */
import { and, eq, exists, inArray, isNull, ne, not } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { DepartureTakeBack, TakeBack } from '../../../platform/grants/departure-take-back.js';
import type { InstanceRepository, WorkflowEngineService } from '../../platform/workflow/index.js';
import { latestInstance } from './submittal-instance.js';
import { toAuditSnapshot } from './submittal.mapper.js';
import type { SubmittalRepository } from './submittal.repository.js';
import {
  SUBMITTAL_RECORD_TYPE,
  submittalReviewSteps,
  submittalRevisions,
  submittals,
} from './submittal.schema.js';
import type { SubmittalWorkflow } from './submittal.workflow.js';

/** The step the submitting company decides itself (`domain/review-chain.ts`). */
const INTERNAL_STEP = 'contractorCheck';

export interface DepartureDependencies {
  readonly repository: Pick<SubmittalRepository, 'find'>;
  readonly workflow: Pick<SubmittalWorkflow, 'lockRecord'>;
  readonly engine: Pick<WorkflowEngineService, 'systemWithdraw'>;
  readonly instances: Pick<InstanceRepository, 'listByRecord'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export function submittalDeparture(dependencies: DepartureDependencies): DepartureTakeBack {
  const { repository, workflow, engine, instances, audit } = dependencies;

  const stillInternal = (tx: TenantTransaction, orgId: string, recordId?: string) => {
    const steps = (where: ReturnType<typeof and>) =>
      tx
        .select({ id: submittalReviewSteps.id })
        .from(submittalReviewSteps)
        .where(and(eq(submittalReviewSteps.submittalRevisionId, submittalRevisions.id), where));
    return tx
      .select({ recordId: submittals.id, reference: submittals.ref })
      .from(submittalRevisions)
      .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
      .where(
        and(
          eq(submittalRevisions.ownerOrgId, orgId),
          recordId === undefined ? undefined : eq(submittals.id, recordId),
          inArray(submittalRevisions.state, ['submitted', 'in_review']),
          isNull(submittals.deletedAt),
          exists(steps(eq(submittalReviewSteps.stepKey, INTERNAL_STEP))),
          // Any step of another company means that company was given the revision.
          not(exists(steps(ne(submittalReviewSteps.organisationId, orgId)))),
        ),
      )
      .orderBy(submittals.ref);
  };

  return {
    recordType: SUBMITTAL_RECORD_TYPE,
    list: (tx, orgId) => stillInternal(tx, orgId),
    async reviewers(tx, orgId) {
      const rows = await tx
        .selectDistinct({ organisationId: submittalReviewSteps.organisationId })
        .from(submittalReviewSteps)
        .innerJoin(
          submittalRevisions,
          eq(submittalRevisions.id, submittalReviewSteps.submittalRevisionId),
        )
        .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
        .where(
          and(
            eq(submittalRevisions.ownerOrgId, orgId),
            ne(submittalReviewSteps.organisationId, orgId),
            // The letter is written when a step is decided.
            isNull(submittalReviewSteps.codeLetter),
            inArray(submittalRevisions.state, ['submitted', 'in_review']),
            isNull(submittals.deletedAt),
          ),
        );
      return rows.map((row) => row.organisationId);
    },
    lock: (tx, id) => workflow.lockRecord(tx, { type: SUBMITTAL_RECORD_TYPE, id }),
    async takeBack(tx: TenantTransaction, { projectId, recordId, orgId, actorUserId }: TakeBack) {
      const found = await stillInternal(tx, orgId, recordId);
      if (found.length === 0) return false;
      const before = await repository.find(tx, projectId, recordId);
      const instance = await latestInstance(tx, instances, recordId);
      if (before === null || instance === null) {
        throw new Error(`Submittal ${recordId} is under review and cannot be read.`);
      }
      await engine.systemWithdraw(tx, {
        instanceId: instance.id,
        reasonCode: 'cancelled',
        returnsToAuthor: true,
      });
      const after = await repository.find(tx, projectId, recordId);
      if (after === null) throw new Error(`Submittal ${recordId} cannot be read back.`);
      await audit.record(tx, {
        actorType: 'user',
        actorId: actorUserId,
        action: 'submittal.recall_on_removal',
        recordType: SUBMITTAL_RECORD_TYPE,
        recordId,
        before: toAuditSnapshot(before),
        after: toAuditSnapshot(after),
      });
      return true;
    },
  };
}
