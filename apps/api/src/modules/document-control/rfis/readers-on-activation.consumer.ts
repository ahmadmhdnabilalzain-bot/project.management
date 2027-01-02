import { participantActivatedV1 } from '@pm/contracts';
import { and, asc, eq, gt, isNull, ne } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  participants,
  rfiAnswers,
  rfiEntries,
  rfis,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { readerCompanies } from '../submittals/submittal-readers.js';
import { RFI_ANSWER_RECORD_TYPE, RFI_RECORD_TYPE } from './rfi.schema.js';

export const SHARE_RFIS_ON_ACTIVATION_CONSUMER = 'document-control.share-rfis-on-activation';

/** Request ids read at a time. */
const BATCH_SIZE = 100;
/** A run that takes longer is retried, and passes over what it has already given. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface ShareRfisDependencies {
  /** For a transaction of its own per request, scoped to the company that asked. */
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
        isNull(participants.deletedAt),
      ),
    );
  return rows.map((row) => row.orgId);
}

/** The requests one company has sent. */
const sentBy = (tx: TenantTransaction, owner: string, after: string | undefined) =>
  tx
    .select({ id: rfis.id })
    .from(rfis)
    .where(
      and(
        eq(rfis.ownerOrgId, owner),
        ne(rfis.state, 'draft'),
        after === undefined ? undefined : gt(rfis.id, after),
      ),
    )
    .orderBy(asc(rfis.id))
    .limit(BATCH_SIZE);

/** The sent answers of one company that hold files, with the discipline of their request. */
const answersOf = (tx: TenantTransaction, owner: string, after: string | undefined) =>
  tx
    .select({ id: rfiAnswers.id })
    .from(rfiAnswers)
    .innerJoin(rfiEntries, eq(rfiEntries.id, rfiAnswers.id))
    .where(
      and(
        eq(rfiAnswers.ownerOrgId, owner),
        after === undefined ? undefined : gt(rfiAnswers.id, after),
      ),
    )
    .orderBy(asc(rfiAnswers.id))
    .limit(BATCH_SIZE);

interface Shared {
  readonly recordType: typeof RFI_RECORD_TYPE | typeof RFI_ANSWER_RECORD_TYPE;
  readonly page: (
    tx: TenantTransaction,
    owner: string,
    after: string | undefined,
  ) => Promise<readonly { readonly id: string }[]>;
  /** The request the record belongs to, read under lock where the record is the request. */
  readonly request: (
    tx: TenantTransaction,
    id: string,
  ) => Promise<{ readonly id: string; readonly code: string | null } | undefined>;
}

const SHARED: readonly Shared[] = [
  {
    recordType: RFI_RECORD_TYPE,
    page: sentBy,
    request: async (tx, id) => {
      const [row] = await tx
        .select({ id: rfis.id, code: rfis.disciplineCode })
        .from(rfis)
        .where(eq(rfis.id, id))
        .for('update');
      return row;
    },
  },
  {
    recordType: RFI_ANSWER_RECORD_TYPE,
    page: answersOf,
    request: async (tx, id) => {
      const [row] = await tx
        .select({ id: rfis.id, code: rfis.disciplineCode })
        .from(rfiAnswers)
        .innerJoin(rfis, eq(rfis.id, rfiAnswers.rfiId))
        .where(eq(rfiAnswers.id, id));
      return row;
    },
  },
];

const grantsOn = (tx: TenantTransaction, recordType: string, recordId: string) =>
  tx
    .select({ orgId: recordPartyGrant.orgId, role: recordPartyGrant.grantRole })
    .from(recordPartyGrant)
    .where(
      and(eq(recordPartyGrant.recordType, recordType), eq(recordPartyGrant.recordId, recordId)),
    );

async function shareOne(
  deps: ShareRfisDependencies,
  tx: TenantTransaction,
  run: Run,
  owner: string,
  shared: Shared,
  recordId: string,
): Promise<void> {
  const { recordType } = shared;
  const request = await shared.request(tx, recordId);
  // Read now, not from the event: either company may have been suspended or removed since.
  const active = await activeCompanies(tx, run.projectId);
  if (request === undefined || !active.includes(owner)) return;
  // Whoever runs the request reads what answers it; it may have missed that while suspended.
  const authors = (await grantsOn(tx, RFI_RECORD_TYPE, request.id))
    .filter((grant) => grant.role === 'originator')
    .map((grant) => grant.orgId);
  const readers = [
    ...(await readerCompanies(tx, run.projectId, request.code)),
    ...authors.filter((orgId) => active.includes(orgId)),
  ];
  const wanted =
    owner === run.activatedOrgId ? readers : readers.filter((id) => id === run.activatedOrgId);
  const holders = new Set((await grantsOn(tx, recordType, recordId)).map((grant) => grant.orgId));
  for (const orgId of new Set(wanted.filter((id) => !holders.has(id)))) {
    await deps.grants.grant(tx, 'system', {
      recordType,
      recordId,
      orgId,
      grantRole: authors.includes(orgId) ? 'addressee' : 'copy',
    });
  }
}

async function shareEverything(
  deps: ShareRfisDependencies,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const scopeOf = (partyOrgId: string) => ({
    tenantId: run.tenantId,
    projectId: run.projectId,
    partyOrgId,
  });
  // Any company may have asked or answered; each record is passed on in its originator's scope.
  const owners = await deps.database.withScope(scopeOf(run.activatedOrgId), (tx) =>
    activeCompanies(tx, run.projectId),
  );
  for (const owner of owners) {
    const scope = scopeOf(owner);
    for (const shared of SHARED) {
      let after: string | undefined;
      do {
        const rows = await deps.database.withScope(scope, (tx) => shared.page(tx, owner, after));
        for (const { id } of rows) {
          signal.throwIfAborted();
          await deps.database.withScope(scope, (tx) => shareOne(deps, tx, run, owner, shared, id));
        }
        after = rows.length === BATCH_SIZE ? rows.at(-1)?.id : undefined;
      } while (after !== undefined);
    }
  }
  deps.logger.info({ ...run }, 'Requests shared with the companies that read them');
}

/**
 * Gives a company that reads requests (RULINGS §32), when it becomes active, those already sent. A
 * company that asks and becomes active again shares its own with those that joined meanwhile.
 * Only the originator may pass a record on, so each is granted in a transaction scoped to it.
 */
export function rfiReadersOnActivationConsumer(deps: ShareRfisDependencies): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: SHARE_RFIS_ON_ACTIVATION_CONSUMER,
    module: 'document-control',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: SHARE_RFIS_ON_ACTIVATION_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(SHARE_RFIS_ON_ACTIVATION_CONSUMER),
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
    record: ({ tx, event }) => markHandled(tx, SHARE_RFIS_ON_ACTIVATION_CONSUMER, event.envelope),
  });
}
