import { participantActivatedV1 } from '@pm/contracts';
import { and, asc, eq, exists, gt, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  participants,
  submittalReviewSteps,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { SHARED_KINDS } from './domain/reader-rule.js';
import { INTERNAL_STEP_KEYS } from './domain/review-chain.js';
import { readerCompanies, type ReaderGrants, shareWithReaders } from './submittal-readers.js';

export const SHARE_ON_ACTIVATION_CONSUMER = 'document-control.share-submittals-on-activation';

/** Submittal ids read at a time. */
const BATCH_SIZE = 100;
/** A run that takes longer is retried, and passes over what it has already given. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface ShareOnActivationDependencies {
  /** For a transaction of its own per submittal, scoped to the originating company. */
  readonly database: ScopedDatabase;
  readonly grants: ReaderGrants;
  readonly logger: Pick<EventLogger, 'info' | 'warn'>;
  readonly batchSize?: number;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
  /** The company the event names. */
  readonly activatedOrgId: string;
  readonly eventId: string;
}

/** Every company of the project with a login that is active now. */
async function activeCompanies(tx: TenantTransaction, projectId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    );
  return rows.map((row) => row.orgId);
}

/** The revisions of one originator's submittal that reached the consultant's side. */
const reached = (tx: TenantTransaction) =>
  exists(
    tx
      .select({ one: sql`1` })
      .from(submittalReviewSteps)
      .where(
        and(
          eq(submittalReviewSteps.submittalRevisionId, submittalRevisions.id),
          notInArray(submittalReviewSteps.stepKey, [...INTERNAL_STEP_KEYS]),
        ),
      ),
  );

function toShare(
  tx: TenantTransaction,
  originator: string,
  after: string | undefined,
  limit: number,
) {
  return tx
    .selectDistinct({ id: submittals.id })
    .from(submittals)
    .innerJoin(submittalRevisions, eq(submittalRevisions.submittalId, submittals.id))
    .where(
      and(
        isNull(submittals.deletedAt),
        inArray(submittals.kind, SHARED_KINDS),
        eq(submittalRevisions.ownerOrgId, originator),
        notInArray(submittalRevisions.state, ['draft', 'discarded']),
        reached(tx),
        after === undefined ? undefined : gt(submittals.id, after),
      ),
    )
    .orderBy(asc(submittals.id))
    .limit(limit);
}

async function shareOne(
  deps: ShareOnActivationDependencies,
  tx: TenantTransaction,
  run: Run,
  originator: string,
  submittalId: string,
): Promise<void> {
  // The first lock of every path of a submittal: a decision under way is waited for.
  await tx
    .select({ id: submittals.id })
    .from(submittals)
    .where(eq(submittals.id, submittalId))
    .for('update');
  // Read now, not from the event: either company may have been suspended or removed since.
  const active = await activeCompanies(tx, run.projectId);
  if (!active.includes(originator)) return;
  const revisions = await tx
    .select({ id: submittalRevisions.id, disciplineCode: submittalRevisions.disciplineCode })
    .from(submittalRevisions)
    .where(
      and(
        eq(submittalRevisions.submittalId, submittalId),
        eq(submittalRevisions.ownerOrgId, originator),
        notInArray(submittalRevisions.state, ['draft', 'discarded']),
        reached(tx),
      ),
    )
    .orderBy(asc(submittalRevisions.revisionNo));
  for (const revision of revisions) {
    const readers = await readerCompanies(tx, run.projectId, revision.disciplineCode);
    const recipients =
      originator === run.activatedOrgId
        ? readers
        : readers.filter((id) => id === run.activatedOrgId);
    if (recipients.length === 0) continue;
    await shareWithReaders(
      tx,
      deps.grants,
      'system',
      { submittalId, revisionId: revision.id },
      recipients,
    );
  }
}

async function shareEverything(
  deps: ShareOnActivationDependencies,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const batchSize = deps.batchSize ?? BATCH_SIZE;
  const scopeOf = (partyOrgId: string) => ({
    tenantId: run.tenantId,
    projectId: run.projectId,
    partyOrgId,
  });
  // Any company may have sent a submittal; each is read and passed on in its own scope.
  const originators = await deps.database.withScope(scopeOf(run.activatedOrgId), (tx) =>
    activeCompanies(tx, run.projectId),
  );
  for (const originator of originators) {
    const scope = scopeOf(originator);
    let after: string | undefined;
    do {
      const rows = await deps.database.withScope(scope, (tx) =>
        toShare(tx, originator, after, batchSize),
      );
      for (const { id } of rows) {
        signal.throwIfAborted();
        await deps.database.withScope(scope, (tx) => shareOne(deps, tx, run, originator, id));
      }
      after = rows.length === batchSize ? rows.at(-1)?.id : undefined;
    } while (after !== undefined);
  }
  deps.logger.info({ ...run }, 'Submittals shared with the companies that read them');
}

/**
 * Gives a company that reads without a step, when it becomes active, the submittals that have
 * reached the consultant (ledger L-083). A company that sends submittals and
 * becomes active again shares its own with those that joined meanwhile. Only the originator may
 * pass a record on, so each is granted in a transaction scoped to it.
 */
export function submittalReadersOnActivationConsumer(
  deps: ShareOnActivationDependencies,
): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: SHARE_ON_ACTIVATION_CONSUMER,
    module: 'document-control',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: SHARE_ON_ACTIVATION_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(SHARE_ON_ACTIVATION_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs: TIMEOUT_MS,
    leaseMs: TIMEOUT_MS + LEASE_MARGIN_MS,
    prepare: ({ event }) => {
      const { tenantId, projectId, eventId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      const { organisation_id: activatedOrgId } = participantActivatedV1.payload.parse(
        event.payload,
      );
      return Promise.resolve({ tenantId, projectId, activatedOrgId, eventId });
    },
    effect: async ({ input, signal }) => {
      await shareEverything(deps, input, signal);
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, SHARE_ON_ACTIVATION_CONSUMER, event.envelope),
  });
}
