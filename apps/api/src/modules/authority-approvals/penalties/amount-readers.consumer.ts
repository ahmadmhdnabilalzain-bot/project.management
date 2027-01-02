/**
 * A company that comes to answer for a fine after its amount was typed is granted it: one that
 * becomes active, or the main contractor that takes over the visit. Only those the amount answers
 * are (L-061, `amountParties`) and nobody else. Only the company that typed
 * the amount may pass it on, so each amount is granted in a transaction of that company's scope:
 * the one that typed it, or the project's host that received it when that company left.
 * While that company is not active nothing is passed on; its own activation does it then.
 */
import { authorityInspectionTakenOverV1, participantActivatedV1 } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { amountParties } from '../domain/penalty-parties.js';
import { PENALTY_AMOUNT_RECORD_TYPE } from './penalties.schema.js';
import { AuthorityPenaltyRepository, type RecordedAmount } from './penalty.repository.js';

export const PENALTY_AMOUNT_READERS_CONSUMER = 'authority-approvals.amount-readers-on-activation';

const TIMEOUT_MS = 10 * 60_000;
const LEASE_MARGIN_MS = 60_000;

export interface PenaltyAmountReadersDependencies {
  readonly database: ScopedDatabase;
  readonly grants: Pick<RecordGrantService, 'grant'>;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
}

/** Grants one amount to whoever should hold it and does not, if the scope's company typed it. */
async function passOn(
  grants: PenaltyAmountReadersDependencies['grants'],
  tx: TenantTransaction,
  projectId: string,
  typist: string,
  amount: RecordedAmount,
): Promise<void> {
  const penalties = new AuthorityPenaltyRepository();
  // Read now, not from the event: any company may have been suspended or removed since.
  const parties = await penalties.parties(tx, projectId);
  if (!parties.some((party) => party.organisationId === typist)) return;
  const row = await penalties.amountOf(tx, projectId, amount.penaltyId);
  if (row === null) return;
  const held = await tx
    .select({ orgId: recordPartyGrant.orgId, role: recordPartyGrant.grantRole })
    .from(recordPartyGrant)
    .where(
      and(
        eq(recordPartyGrant.recordType, PENALTY_AMOUNT_RECORD_TYPE),
        eq(recordPartyGrant.recordId, row.id),
      ),
    );
  if (!held.some((grant) => grant.orgId === typist && grant.role === 'originator')) return;
  const holders = new Set(held.map((grant) => grant.orgId));
  const wanted = amountParties(parties, amount.hostOrgId, [amount.issuedToOrgId]);
  for (const orgId of wanted.filter((id) => !holders.has(id))) {
    await grants.grant(tx, 'system', {
      recordType: PENALTY_AMOUNT_RECORD_TYPE,
      recordId: row.id,
      orgId,
      grantRole: 'copy',
    });
  }
}

export function penaltyAmountReadersConsumer(
  deps: PenaltyAmountReadersDependencies,
): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: PENALTY_AMOUNT_READERS_CONSUMER,
    module: 'authority-approvals',
    subscribes: [participantActivatedV1.type, authorityInspectionTakenOverV1.type],
    projectBound: [participantActivatedV1.type, authorityInspectionTakenOverV1.type],
    ordering: 'none',
    runAs: { systemCapability: PENALTY_AMOUNT_READERS_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(PENALTY_AMOUNT_READERS_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs: TIMEOUT_MS,
    leaseMs: TIMEOUT_MS + LEASE_MARGIN_MS,
    prepare: ({ event }) => {
      const { tenantId, projectId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      return Promise.resolve({ tenantId, projectId });
    },
    effect: async ({ input, signal }) => {
      const { tenantId, projectId } = input;
      const { amounts, host } = await deps.database.withScope(
        { tenantId, projectId },
        async (tx) => {
          const penalties = new AuthorityPenaltyRepository();
          return {
            amounts: await penalties.recordedAmounts(tx, projectId),
            host: await penalties.projectHost(tx, projectId),
          };
        },
      );
      for (const amount of amounts) {
        // Whoever holds it is the visit's host, the penalised company or, after a hand-over, the
        // project's host. The others hold no originator grant and pass nothing on.
        const holders = [amount.hostOrgId, amount.issuedToOrgId, ...(host === null ? [] : [host])];
        for (const typist of new Set(holders)) {
          signal.throwIfAborted();
          await deps.database.withScope({ tenantId, projectId, partyOrgId: typist }, (tx) =>
            passOn(deps.grants, tx, projectId, typist, amount),
          );
        }
      }
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, PENALTY_AMOUNT_READERS_CONSUMER, event.envelope),
  });
}
