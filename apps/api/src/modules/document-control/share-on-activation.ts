import { participantActivatedV1 } from '@pm/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { recordPartyGrant } from '../../platform/grants/record-party-grant.schema.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { readerCompanies } from './submittals/submittal-readers.js';

/** Record ids read at a time. */
export const SHARE_BATCH_SIZE = 100;
/** A run that takes longer is retried, and passes over what it has already given. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface ShareOnActivationDependencies {
  /** For a transaction of its own per record, scoped to the company that sent it. */
  readonly database: ScopedDatabase;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly logger: Pick<EventLogger, 'info' | 'warn'>;
}

/** One kind of record that the reading companies are given. */
export interface SharedRecords {
  readonly recordType: string;
  /** The next records one company has sent, by id. */
  readonly page: (
    tx: TenantTransaction,
    owner: string,
    after: string | undefined,
  ) => Promise<readonly { readonly id: string }[]>;
  /** The record's discipline, read under lock. */
  readonly discipline: (tx: TenantTransaction, id: string) => Promise<string | null | undefined>;
}

export interface ShareOnActivation {
  /** The consumer's name, which is also its system capability. */
  readonly name: string;
  readonly records: readonly SharedRecords[];
  readonly done: string;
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

async function shareOne(
  deps: ShareOnActivationDependencies,
  tx: TenantTransaction,
  run: Run,
  owner: string,
  shared: SharedRecords,
  recordId: string,
): Promise<void> {
  const { recordType } = shared;
  const disciplineCode = await shared.discipline(tx, recordId);
  // Read now, not from the event: either company may have been suspended or removed since.
  const active = await activeCompanies(tx, run.projectId);
  if (disciplineCode === undefined || disciplineCode === null || !active.includes(owner)) return;
  const readers = await readerCompanies(tx, run.projectId, disciplineCode);
  const wanted =
    owner === run.activatedOrgId ? readers : readers.filter((id) => id === run.activatedOrgId);
  const held = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(
      and(eq(recordPartyGrant.recordType, recordType), eq(recordPartyGrant.recordId, recordId)),
    );
  const holders = new Set(held.map((row) => row.orgId));
  for (const orgId of wanted.filter((id) => !holders.has(id))) {
    await deps.grants.grant(tx, 'system', {
      recordType,
      recordId,
      orgId,
      grantRole: 'copy',
    });
  }
}

async function shareEverything(
  deps: ShareOnActivationDependencies,
  sharing: ShareOnActivation,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const scopeOf = (partyOrgId: string) => ({
    tenantId: run.tenantId,
    projectId: run.projectId,
    partyOrgId,
  });
  // Any company may have sent a record; each one is passed on in its originator's scope.
  const owners = await deps.database.withScope(scopeOf(run.activatedOrgId), (tx) =>
    activeCompanies(tx, run.projectId),
  );
  for (const owner of owners) {
    const scope = scopeOf(owner);
    for (const shared of sharing.records) {
      let after: string | undefined;
      do {
        const rows = await deps.database.withScope(scope, (tx) => shared.page(tx, owner, after));
        for (const { id } of rows) {
          signal.throwIfAborted();
          await deps.database.withScope(scope, (tx) => shareOne(deps, tx, run, owner, shared, id));
        }
        after = rows.length === SHARE_BATCH_SIZE ? rows.at(-1)?.id : undefined;
      } while (after !== undefined);
    }
  }
  deps.logger.info({ ...run }, sharing.done);
}

/**
 * Gives a company that reads a record (RULINGS §32), when it becomes active, those already sent. A
 * company that sends and becomes active again shares its own with those that joined meanwhile.
 * Only the originator may pass a record on, so each is granted in a transaction scoped to it.
 */
export function shareOnActivationConsumer(
  deps: ShareOnActivationDependencies,
  sharing: ShareOnActivation,
): ConsumerDefinition {
  const { name } = sharing;
  return defineOutsideEffectConsumer<Run, undefined>({
    name,
    module: 'document-control',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: name },
    concurrency: 1,
    jobs: inboxJobStore(name),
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
      await shareEverything(deps, sharing, input, signal);
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, name, event.envelope),
  });
}
