/**
 * A main consultant that joins or comes back reads the photos and files of inspections already
 * sent, as one active at the send does; the inspecting one gets its reviewer grant back. Only the
 * contractor that raised a request may pass its sets on, so each is granted in that scope.
 */
import { participantActivatedV1 } from '@pm/contracts';
import { and, asc, eq, gt, isNotNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  inspectionAttempts,
  inspectionRequests,
  participants,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { recordTypeOf, type InspectionKind } from './inspection.access.js';
import { mainConsultants } from './inspection.files.js';

export const SHARE_INSPECTION_FILES_CONSUMER = 'quality.share-inspection-files-on-activation';

/** Attempts read at a time. */
const BATCH_SIZE = 100;
/** A run that takes longer is retried, and passes over what it has already given. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface ShareInspectionFilesDependencies {
  /** For a transaction of its own per set, scoped to the company that raised the request. */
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
async function activeCompanies(tx: TenantTransaction, projectId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
      ),
    );
  return rows.map((row) => row.orgId);
}

/** The attempts one company has sent, with the consultant asked to inspect. */
const sentBy = (tx: TenantTransaction, run: Run, owner: string, after: string | undefined) =>
  tx
    .select({
      id: inspectionAttempts.id,
      kind: inspectionRequests.kind,
      inspectorOrgId: inspectionRequests.counterpartOrgId,
    })
    .from(inspectionAttempts)
    .innerJoin(inspectionRequests, eq(inspectionRequests.id, inspectionAttempts.requestId))
    .where(
      and(
        eq(inspectionRequests.projectId, run.projectId),
        eq(inspectionRequests.ownerOrgId, owner),
        isNotNull(inspectionAttempts.submittedAt),
        after === undefined ? undefined : gt(inspectionAttempts.id, after),
      ),
    )
    .orderBy(asc(inspectionAttempts.id))
    .limit(BATCH_SIZE);

async function shareSet(
  deps: ShareInspectionFilesDependencies,
  tx: TenantTransaction,
  run: Run,
  owner: string,
  set: {
    readonly id: string;
    readonly kind: InspectionKind;
    readonly inspectorOrgId: string | null;
  },
): Promise<void> {
  const recordType = recordTypeOf(set.kind);
  // Read now, not from the event: either company may have been suspended or removed since.
  const active = await activeCompanies(tx, run.projectId);
  if (!active.includes(owner)) return;
  const consultants = await mainConsultants(tx, run.projectId);
  const inspector = active.filter((id) => id === set.inspectorOrgId);
  const readers = new Set([...consultants, ...inspector].filter((id) => id !== owner));
  const wanted = [...readers].filter(
    (id) => owner === run.activatedOrgId || id === run.activatedOrgId,
  );
  const held = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(and(eq(recordPartyGrant.recordType, recordType), eq(recordPartyGrant.recordId, set.id)));
  const holders = new Set(held.map((row) => row.orgId));
  for (const orgId of wanted.filter((id) => !holders.has(id))) {
    await deps.grants.grant(tx, 'system', {
      recordType,
      recordId: set.id,
      orgId,
      grantRole: orgId === set.inspectorOrgId ? 'reviewer' : 'copy',
    });
  }
}

async function shareEverything(
  deps: ShareInspectionFilesDependencies,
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
      const sets = await deps.database.withScope(scope, (tx) => sentBy(tx, run, owner, after));
      for (const set of sets) {
        signal.throwIfAborted();
        await deps.database.withScope(scope, (tx) => shareSet(deps, tx, run, owner, set));
      }
      after = sets.length === BATCH_SIZE ? sets.at(-1)?.id : undefined;
    } while (after !== undefined);
  }
  deps.logger.info({ ...run }, 'Inspection files shared with the companies that read them');
}

export function inspectionReadersOnActivationConsumer(
  deps: ShareInspectionFilesDependencies,
): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: SHARE_INSPECTION_FILES_CONSUMER,
    module: 'quality',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: SHARE_INSPECTION_FILES_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(SHARE_INSPECTION_FILES_CONSUMER),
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
    record: ({ tx, event }) => markHandled(tx, SHARE_INSPECTION_FILES_CONSUMER, event.envelope),
  });
}
