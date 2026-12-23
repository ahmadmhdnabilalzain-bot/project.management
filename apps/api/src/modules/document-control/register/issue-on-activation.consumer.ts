import { participantActivatedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { findRecordFiles } from '../../attachments/record-files.js';
import * as repository from './drawing.repository.js';
import { DRAWING_REVISION_RECORD_TYPE } from './drawings.schema.js';
import { type CopyWriters, grantCopies } from './grant-copies.js';

export const ISSUE_ON_ACTIVATION_CONSUMER = 'document-control.issue-on-activation';

/** Drawing ids read at a time. */
const BATCH_SIZE = 100;
/** A run that takes longer is retried, and passes over what it has already given. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface IssueOnActivationDependencies extends CopyWriters {
  /** For a transaction of its own per drawing, scoped to the originating company. */
  readonly database: ScopedDatabase;
  readonly logger: Pick<EventLogger, 'info' | 'warn'>;
  readonly batchSize?: number;
  readonly timeoutMs?: number;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
  /** The company the event names. */
  readonly activatedOrgId: string;
  readonly eventId: string;
}

interface RunInput extends Run {
  readonly originators: readonly string[];
}

type Step = 'next' | 'originator-inactive' | 'recipient-inactive';

/**
 * Gives a company that became active the published drawings of the project (RULINGS 29), and
 * gives its own published drawings to every active company with a login: one that joined while the
 * originator was suspended was passed over then. Only an originating company may pass its record
 * on, so each drawing is granted in a transaction scoped to it. One drawing per transaction: it is locked before the audit chain, the order of every
 * user action, and each commits on its own.
 *
 * It is an outside-effect consumer because that kind holds no transaction open while it works:
 * a transaction around the whole run would sit idle and be ended by the database.
 */
export function issueOnActivationConsumer(deps: IssueOnActivationDependencies): ConsumerDefinition {
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  return defineOutsideEffectConsumer<RunInput, undefined>({
    name: ISSUE_ON_ACTIVATION_CONSUMER,
    module: 'document-control',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: ISSUE_ON_ACTIVATION_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(ISSUE_ON_ACTIVATION_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs,
    leaseMs: timeoutMs + LEASE_MARGIN_MS,
    prepare: async ({ tx, event }) => {
      const { tenantId, projectId, eventId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      const { organisation_id: activatedOrgId } = participantActivatedV1.payload.parse(
        event.payload,
      );
      const originators = await repository.drawingOriginators(tx);
      return { tenantId, projectId, activatedOrgId, eventId, originators };
    },
    effect: async ({ input, signal }) => {
      await issueEverything(deps, input, signal);
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, ISSUE_ON_ACTIVATION_CONSUMER, event.envelope),
  });
}

/** Whose published drawings are given, and to whom. */
interface Pass {
  readonly originator: string;
  /** Absent: every active company with a login. */
  readonly recipient?: string;
}

async function issueEverything(
  deps: IssueOnActivationDependencies,
  { originators, ...run }: RunInput,
  signal: AbortSignal,
): Promise<void> {
  const { activatedOrgId } = run;
  const others = originators.filter((id) => id !== activatedOrgId);
  for (const originator of others) {
    const step = await issueFrom(deps, run, { originator, recipient: activatedOrgId }, signal);
    if (step === 'recipient-inactive') {
      deps.logger.info({ ...run }, 'Nothing more issued: the company is not active with a login');
      return;
    }
    if (step === 'originator-inactive') {
      deps.logger.warn(
        { ...run, originatorOrgId: originator },
        'Drawings not issued: the originating company is not active',
      );
    }
  }
  if (!originators.includes(activatedOrgId)) return;
  if ((await issueFrom(deps, run, { originator: activatedOrgId }, signal)) !== 'next') {
    deps.logger.info({ ...run }, 'Own drawings not issued: the company is not active with a login');
  }
}

/** Every drawing of one originator, until either company is found to have lost its place. */
async function issueFrom(
  deps: IssueOnActivationDependencies,
  run: Run,
  pass: Pass,
  signal: AbortSignal,
): Promise<Step> {
  const { originator } = pass;
  const scope = { tenantId: run.tenantId, projectId: run.projectId, partyOrgId: originator };
  const batchSize = deps.batchSize ?? BATCH_SIZE;
  let after: string | undefined;
  do {
    const ids = await deps.database.withScope(scope, (tx) =>
      repository.drawingsToIssueOf(tx, originator, after, batchSize),
    );
    for (const drawingId of ids) {
      signal.throwIfAborted();
      const step = await deps.database.withScope(scope, (tx) =>
        issueOne(deps, tx, run, pass, drawingId),
      );
      if (step !== 'next') return step;
    }
    after = ids.length === batchSize ? ids.at(-1) : undefined;
  } while (after !== undefined);
  return 'next';
}

async function issueOne(
  deps: IssueOnActivationDependencies,
  tx: TenantTransaction,
  run: Run,
  { originator, recipient }: Pass,
  drawingId: string,
): Promise<Step> {
  // Locked first: a publish or a withdrawal under way is waited for, and none starts meanwhile.
  const drawing = await repository.lockDrawing(tx, drawingId);
  // Read now, not from the event: either company may have been suspended or removed since.
  const active = await repository.companiesWithLogin(tx, run.projectId, ['active']);
  if (recipient !== undefined && !active.includes(recipient)) return 'recipient-inactive';
  if (!active.includes(originator)) return 'originator-inactive';
  const revisions = await repository.listRevisions(tx, drawingId);
  const revision = revisions.find((row) => row.id === drawing?.currentPublishedRevisionId);
  if (revision === undefined) return 'next';
  const files = await findRecordFiles(tx, DRAWING_REVISION_RECORD_TYPE, revision.id);
  if (files.find((file) => file.id === revision.attachmentId)?.status !== 'clean') {
    deps.logger.warn(
      { ...run, drawingId, revisionId: revision.id },
      'Drawing not issued: its file is not clean',
    );
    return 'next';
  }
  const recipients =
    recipient === undefined ? active.filter((id) => id !== originator) : [recipient];
  await grantCopies(tx, deps, 'system', revision, recipients);
  return 'next';
}
