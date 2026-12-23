import { participantActivatedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  type ConsumerDefinition,
  defineConsumer,
} from '../../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { findRecordFiles } from '../../attachments/record-files.js';
import * as repository from './drawing.repository.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';
import { type CopyWriters, grantCopies } from './grant-copies.js';

export const ISSUE_ON_ACTIVATION_CONSUMER = 'document-control.issue-on-activation';

/** Drawings per transaction: each writes audit entries, and the audit chain is held until commit. */
const BATCH_SIZE = 25;

export interface IssueOnActivationDependencies extends CopyWriters {
  /** For a transaction of its own per originating company and batch. */
  readonly database: ScopedDatabase;
  readonly logger: Pick<EventLogger, 'info' | 'warn'>;
  readonly batchSize?: number;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
  readonly recipientOrgId: string;
  readonly eventId: string;
}

/**
 * Gives a company that became active the published drawings of the project (RULINGS 29). Only an
 * originating company may pass its record on, so each one's drawings are granted in a transaction
 * scoped to it. A batch commits on its own: a later delivery passes over what is already held.
 */
export function issueOnActivationConsumer(deps: IssueOnActivationDependencies): ConsumerDefinition {
  const definition = defineConsumer({
    name: ISSUE_ON_ACTIVATION_CONSUMER,
    module: 'document-control',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: ISSUE_ON_ACTIVATION_CONSUMER },
    concurrency: 1,
    needsSecondConnection: true,
    handler: async ({ tx, event }) => {
      const { tenantId, projectId, eventId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      const { organisation_id: recipientOrgId } = participantActivatedV1.payload.parse(
        event.payload,
      );
      await issueEverything(deps, tx, { tenantId, projectId, recipientOrgId, eventId });
    },
  });
  return definition;
}

async function issueEverything(
  deps: IssueOnActivationDependencies,
  tx: TenantTransaction,
  run: Run,
): Promise<void> {
  // Read now, not from the event: the company may have been suspended or removed since.
  const active = await repository.companiesWithLogin(tx, run.projectId, ['active']);
  if (!active.includes(run.recipientOrgId)) {
    deps.logger.info({ ...run }, 'Nothing issued: the company is no longer active with a login');
    return;
  }
  const originators = await repository.originatorsOfPublished(tx);
  for (const originator of originators.filter((id) => id !== run.recipientOrgId)) {
    if (!active.includes(originator)) {
      deps.logger.warn(
        { ...run, originatorOrgId: originator },
        'Drawings not issued: the originating company is not active',
      );
      continue;
    }
    await issueFrom(deps, run, originator);
  }
}

async function issueFrom(
  deps: IssueOnActivationDependencies,
  run: Run,
  originator: string,
): Promise<void> {
  const { tenantId, projectId } = run;
  const scope = { tenantId, projectId, partyOrgId: originator };
  const batchSize = deps.batchSize ?? BATCH_SIZE;
  let after: string | undefined;
  do {
    after = await deps.database.withScope(scope, async (tx) => {
      const ids = await repository.publishedDrawingsOf(tx, originator, after, batchSize);
      for (const drawingId of ids) await issueOne(deps, tx, run, drawingId);
      return ids.length === batchSize ? ids.at(-1) : undefined;
    });
  } while (after !== undefined);
}

async function issueOne(
  deps: IssueOnActivationDependencies,
  tx: TenantTransaction,
  run: Run,
  drawingId: string,
): Promise<void> {
  // Locked, so that a publish or a withdrawal cannot change the published revision meanwhile.
  const drawing = await repository.lockDrawing(tx, drawingId);
  const revisions = await repository.listRevisions(tx, drawingId);
  const revision = revisions.find((row) => row.id === drawing?.currentPublishedRevisionId);
  if (revision === undefined) return;
  const files = await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
  if (files.find((file) => file.id === revision.attachmentId)?.status !== 'clean') {
    deps.logger.warn(
      { ...run, drawingId, revisionId: revision.id },
      'Drawing not issued: its file is not clean',
    );
    return;
  }
  await grantCopies(tx, deps, 'system', revision, [run.recipientOrgId]);
}
