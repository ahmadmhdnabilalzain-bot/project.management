/**
 * Gives a company that reads decisions (design §2.9), when it becomes active, those already sent.
 * A company that asks and becomes active again shares its own with those that joined meanwhile.
 * Only the originator may pass a record on, so each is granted in a transaction scoped to it.
 */
import { participantActivatedV1 } from '@pm/contracts';
import { and, asc, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { clientDecisions, participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { recordPartyGrant } from '../../platform/grants/record-party-grant.schema.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { oversightOf } from './decision.oversight.js';
import { decisionReaders } from './decision.readers.js';
import { DecisionRepository } from './decision.repository.js';
import { DECISION_RECORD_TYPE } from './decision.schema.js';

export const SHARE_DECISIONS_ON_ACTIVATION_CONSUMER =
  'client-decisions.share-decisions-on-activation';

/** Decision ids read at a time. */
const BATCH_SIZE = 100;
/** A run that takes longer is retried, and passes over what it has already given. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface ShareDecisionsDependencies {
  /** For a transaction of its own per decision, scoped to the company that asked. */
  readonly database: ScopedDatabase;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly logger: Pick<EventLogger, 'info' | 'warn'>;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
  /** The company the event names. */
  readonly activatedOrgId: string;
  readonly eventId: string;
}

/** Every company of the project with a login that is active now. */
export async function activeCompanies(tx: TenantTransaction, projectId: string): Promise<string[]> {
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

/** The decisions one company has sent: a number is given at the first send. */
const sentBy = (tx: TenantTransaction, owner: string, after: string | undefined) =>
  tx
    .select({ id: clientDecisions.id })
    .from(clientDecisions)
    .where(
      and(
        eq(clientDecisions.ownerOrgId, owner),
        isNotNull(clientDecisions.ref),
        after === undefined ? undefined : gt(clientDecisions.id, after),
      ),
    )
    .orderBy(asc(clientDecisions.id))
    .limit(BATCH_SIZE);

async function shareOne(
  deps: ShareDecisionsDependencies,
  tx: TenantTransaction,
  run: Run,
  owner: string,
  decisionId: string,
): Promise<void> {
  const repository = new DecisionRepository();
  await repository.lock(tx, decisionId);
  const decision = await repository.findById(tx, decisionId);
  // Read now, not from the event: either company may have been suspended or removed since.
  const active = await activeCompanies(tx, run.projectId);
  if (decision === null || !active.includes(owner)) return;
  const oversight = await oversightOf(tx, repository, run.projectId, decision);
  const held = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(
      and(
        eq(recordPartyGrant.recordType, DECISION_RECORD_TYPE),
        eq(recordPartyGrant.recordId, decisionId),
      ),
    );
  const holders = new Set(held.map((row) => row.orgId));
  for (const [orgId, grantRole] of decisionReaders(decision, oversight)) {
    const concerned = owner === run.activatedOrgId || orgId === run.activatedOrgId;
    if (!concerned || holders.has(orgId)) continue;
    await deps.grants.grant(tx, 'system', {
      recordType: DECISION_RECORD_TYPE,
      recordId: decisionId,
      orgId,
      grantRole,
    });
  }
}

async function shareEverything(
  deps: ShareDecisionsDependencies,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const scopeOf = (partyOrgId: string) => ({
    tenantId: run.tenantId,
    projectId: run.projectId,
    partyOrgId,
  });
  const owners = await deps.database.withScope(scopeOf(run.activatedOrgId), (tx) =>
    activeCompanies(tx, run.projectId),
  );
  for (const owner of owners) {
    const scope = scopeOf(owner);
    let after: string | undefined;
    do {
      const rows = await deps.database.withScope(scope, (tx) => sentBy(tx, owner, after));
      for (const { id } of rows) {
        signal.throwIfAborted();
        await deps.database.withScope(scope, (tx) => shareOne(deps, tx, run, owner, id));
      }
      after = rows.length === BATCH_SIZE ? rows.at(-1)?.id : undefined;
    } while (after !== undefined);
  }
  deps.logger.info({ ...run }, 'Decisions shared with the companies that read them');
}

export function decisionReadersOnActivationConsumer(
  deps: ShareDecisionsDependencies,
): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: SHARE_DECISIONS_ON_ACTIVATION_CONSUMER,
    module: 'client-decisions',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: SHARE_DECISIONS_ON_ACTIVATION_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(SHARE_DECISIONS_ON_ACTIVATION_CONSUMER),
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
    record: ({ tx, event }) =>
      markHandled(tx, SHARE_DECISIONS_ON_ACTIVATION_CONSUMER, event.envelope),
  });
}
