/**
 * Gives a consultant or client-side company, when it becomes active, the inspection and safety
 * forms already submitted on the project: one that joins later and one back from a suspension.
 * A filling company that becomes active again shares its own with those that joined meanwhile.
 * Only the company that filled a form in may pass it on, so each is granted in its own scope.
 */
import { participantActivatedV1 } from '@pm/contracts';
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  formDefinition,
  formSubmissions,
  participants,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import {
  awaitSubmissionsInFlight,
  grantCopies,
  SHARED_FORM_KINDS,
  viewerCompanies,
} from './submission.sharing.js';

export const SHARE_FORMS_ON_ACTIVATION_CONSUMER = 'forms.share-on-activation';

/** Forms granted in one transaction. */
const BATCH_SIZE = 100;
/** A run that takes longer is retried; granting again changes nothing. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface ShareFormsDependencies {
  readonly database: ScopedDatabase;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly logger: Pick<EventLogger, 'info'>;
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

/** The forms of one company that the others read once submitted. */
const submittedBy = (tx: TenantTransaction, run: Run, owner: string, after: string | undefined) =>
  tx
    .select({ id: formSubmissions.id })
    .from(formSubmissions)
    .innerJoin(formDefinition, eq(formDefinition.id, formSubmissions.definitionId))
    .where(
      and(
        eq(formSubmissions.projectId, run.projectId),
        eq(formSubmissions.ownerOrgId, owner),
        // A form under correction keeps what it submitted before.
        gt(formSubmissions.revisionNo, 0),
        inArray(formDefinition.kind, [...SHARED_FORM_KINDS]),
        after === undefined ? undefined : gt(formSubmissions.id, after),
      ),
    )
    .orderBy(asc(formSubmissions.id))
    .limit(BATCH_SIZE);

/** One batch of one company's forms; the id to go on from, if there may be more. */
async function shareBatch(
  deps: ShareFormsDependencies,
  tx: TenantTransaction,
  run: Run,
  owner: string,
  after: string | undefined,
): Promise<string | undefined> {
  // Read now, not from the event: the company may have been suspended or removed since.
  const viewers = await viewerCompanies(tx, run.projectId);
  const wanted =
    owner === run.activatedOrgId ? viewers : viewers.filter((id) => id === run.activatedOrgId);
  if (wanted.length === 0) return undefined;
  const forms = await submittedBy(tx, run, owner, after);
  for (const { id } of forms) {
    await grantCopies(tx, deps.grants, 'system', { id, ownerOrgId: owner }, wanted);
  }
  return forms.length === BATCH_SIZE ? forms.at(-1)?.id : undefined;
}

async function shareEverything(
  deps: ShareFormsDependencies,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const scopeOf = (partyOrgId: string) => ({
    tenantId: run.tenantId,
    projectId: run.projectId,
    partyOrgId,
  });
  // Alone in its transaction, so that submissions are held up for no longer than this.
  await deps.database.withScope(scopeOf(run.activatedOrgId), (tx) =>
    awaitSubmissionsInFlight(tx, run.projectId),
  );
  const owners = await deps.database.withScope(scopeOf(run.activatedOrgId), (tx) =>
    activeCompanies(tx, run.projectId),
  );
  for (const owner of owners) {
    let after: string | undefined;
    do {
      signal.throwIfAborted();
      after = await deps.database.withScope(scopeOf(owner), (tx) =>
        shareBatch(deps, tx, run, owner, after),
      );
    } while (after !== undefined);
  }
  deps.logger.info({ ...run }, 'Submitted forms shared with the companies that read them');
}

export function formReadersOnActivationConsumer(deps: ShareFormsDependencies): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: SHARE_FORMS_ON_ACTIVATION_CONSUMER,
    module: 'forms',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: SHARE_FORMS_ON_ACTIVATION_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(SHARE_FORMS_ON_ACTIVATION_CONSUMER),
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
    record: ({ tx, event }) => markHandled(tx, SHARE_FORMS_ON_ACTIVATION_CONSUMER, event.envelope),
  });
}
