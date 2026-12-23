/**
 * A company of the client side or a consultant that joins a project is granted the claims already
 * raised there. Only the contractor that raised a claim may pass it on, so each contractor's claims
 * are granted in a transaction of its own scope.
 */
import { participantActivatedV1 } from '@pm/contracts';
import { and, eq, exists } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../platform/events/consumers/outside-effect.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { contract, contractParty } from '../contracts/persistence/schema.js';
import { grantReaders } from './payment-claim.readers.js';
import { readersOfProject } from './payment-claim.repository.js';
import { paymentClaim, paymentClaimStep } from './persistence/schema.js';

export const CLAIM_READERS_CONSUMER = 'payment-claims.readers-on-activation';

const TIMEOUT_MS = 10 * 60_000;
const LEASE_MARGIN_MS = 60_000;

export interface ReadersOnActivationDependencies {
  readonly database: ScopedDatabase;
  readonly grants: RecordGrantService;
  readonly audit: Pick<AuditWriter, 'record'>;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
  readonly organisationId: string;
  readonly contractors: readonly string[];
}

export function claimReadersOnActivationConsumer(
  deps: ReadersOnActivationDependencies,
): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: CLAIM_READERS_CONSUMER,
    module: 'payment-claims',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: CLAIM_READERS_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(CLAIM_READERS_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs: TIMEOUT_MS,
    leaseMs: TIMEOUT_MS + LEASE_MARGIN_MS,
    prepare: async ({ tx, event }) => {
      const { tenantId, projectId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      const { organisation_id: organisationId } = participantActivatedV1.payload.parse(
        event.payload,
      );
      // Who holds a main contract is site information; the claims themselves are read below.
      const rows = await tx
        .selectDistinct({ organisationId: participants.organisationId })
        .from(contract)
        .innerJoin(contractParty, eq(contractParty.contractId, contract.id))
        .innerJoin(participants, eq(participants.id, contractParty.participantId))
        .where(and(eq(contract.kind, 'main'), eq(contractParty.role, 'contractor')));
      const contractors = rows.map((row) => row.organisationId);
      return { tenantId, projectId, organisationId, contractors };
    },
    effect: async ({ input, signal }) => {
      const { tenantId, projectId, organisationId, contractors } = input;
      for (const contractorOrgId of contractors) {
        signal.throwIfAborted();
        const scope = { tenantId, projectId, partyOrgId: contractorOrgId };
        await deps.database.withScope(scope, async (tx) => {
          const [joined] = await tx
            .select({
              partyClass: participants.partyClass,
              status: participants.status,
              accessMode: participants.accessMode,
            })
            .from(participants)
            .where(
              and(
                eq(participants.projectId, projectId),
                eq(participants.organisationId, organisationId),
              ),
            );
          const [own] = await tx
            .select({ status: participants.status })
            .from(participants)
            .where(
              and(
                eq(participants.projectId, projectId),
                eq(participants.organisationId, contractorOrgId),
              ),
            );
          // Read now, not from the event: either company may have been suspended since.
          if (own?.status !== 'active') return;
          const reads = (party: typeof joined) =>
            (party?.partyClass === 'developer' || party?.partyClass === 'consultant') &&
            party.status === 'active' &&
            party.accessMode === 'user';
          // The contractor itself is back: whoever joined while it was suspended gets its claims.
          // Anybody else who became active gets them if it is a reader.
          const readers =
            organisationId === contractorOrgId
              ? await readersOfProject(tx, projectId)
              : joined !== undefined && reads(joined)
                ? [{ organisationId, partyClass: joined.partyClass }]
                : [];
          if (readers.length === 0) return;
          // Only what has been submitted: a draft stays inside the contractor.
          const claims = await tx
            .select({ id: paymentClaim.id, ownerOrgId: paymentClaim.ownerOrgId })
            .from(paymentClaim)
            .where(
              and(
                eq(paymentClaim.ownerOrgId, contractorOrgId),
                exists(
                  tx
                    .select({ id: paymentClaimStep.id })
                    .from(paymentClaimStep)
                    .where(
                      and(
                        eq(paymentClaimStep.claimId, paymentClaim.id),
                        eq(paymentClaimStep.kind, 'submit'),
                      ),
                    ),
                ),
              ),
            );
          for (const claim of claims) {
            await grantReaders(tx, deps.grants, 'system', claim, readers);
          }
        });
      }
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, CLAIM_READERS_CONSUMER, event.envelope),
  });
}
