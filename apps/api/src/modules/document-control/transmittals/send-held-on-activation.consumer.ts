/**
 * Sends a company the transmittals that were held back while it was suspended, when it becomes
 * active. A held copy is a recipient with no `sent_at` and no grant. Only the sending company may
 * pass its record on, and only the recipient may write its own receipt, so each takes its own
 * transaction; a run that stops between the two is completed by the retry.
 */
import { participantActivatedV1 } from '@pm/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  participants,
  transmittalRecipients,
  transmittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { systemClock, type Clock } from '../../../platform/events/clock.js';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { TRANSMITTAL_RECORD_TYPE } from './transmittal.schema.js';

export const SEND_HELD_TRANSMITTALS_CONSUMER = 'document-control.send-held-transmittals';

/** A run that takes longer is retried, and passes over what it has already sent. */
const TIMEOUT_MS = 10 * 60_000;
/** Room for the two short transactions around the run. */
const LEASE_MARGIN_MS = 60_000;

export interface HeldTransmittalsDependencies {
  readonly database: ScopedDatabase;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly logger: Pick<EventLogger, 'info' | 'warn'>;
  readonly clock?: Pick<Clock, 'now'>;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
  /** The company the event names. */
  readonly activatedOrgId: string;
  readonly eventId: string;
}

interface Held {
  readonly transmittalId: string;
  readonly orgId: string;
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

/** What one company sent and still holds back; of another than the activated one, only for it. */
const heldBy = (tx: TenantTransaction, run: Run, sender: string): Promise<Held[]> =>
  tx
    .select({
      transmittalId: transmittalRecipients.transmittalId,
      orgId: transmittalRecipients.orgId,
    })
    .from(transmittalRecipients)
    .innerJoin(transmittals, eq(transmittals.id, transmittalRecipients.transmittalId))
    .where(
      and(
        eq(transmittals.projectId, run.projectId),
        eq(transmittals.ownerOrgId, sender),
        isNull(transmittalRecipients.sentAt),
        sender === run.activatedOrgId
          ? undefined
          : eq(transmittalRecipients.orgId, run.activatedOrgId),
      ),
    );

async function sendHeld(
  deps: HeldTransmittalsDependencies,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const { database, grants, clock = systemClock } = deps;
  const scopeOf = (partyOrgId: string) => ({
    tenantId: run.tenantId,
    projectId: run.projectId,
    partyOrgId,
  });
  // Read now, not from the event: a company may have been suspended or removed since.
  const active = await database.withScope(scopeOf(run.activatedOrgId), (tx) =>
    activeCompanies(tx, run.projectId),
  );
  let sent = 0;
  for (const sender of active) {
    const held = await database.withScope(scopeOf(sender), (tx) => heldBy(tx, run, sender));
    for (const { transmittalId, orgId } of held.filter((row) => active.includes(row.orgId))) {
      signal.throwIfAborted();
      await database.withScope(scopeOf(sender), (tx) =>
        grants.grant(tx, 'system', {
          recordType: TRANSMITTAL_RECORD_TYPE,
          recordId: transmittalId,
          orgId,
          grantRole: 'addressee',
        }),
      );
      const now = clock.now();
      await database.withScope(scopeOf(orgId), (tx) =>
        tx
          .update(transmittalRecipients)
          .set({ sentAt: now, deliveredAt: now })
          .where(
            and(
              eq(transmittalRecipients.transmittalId, transmittalId),
              eq(transmittalRecipients.orgId, orgId),
              isNull(transmittalRecipients.sentAt),
            ),
          ),
      );
      sent += 1;
    }
  }
  deps.logger.info({ ...run, sent }, 'Held transmittals sent');
}

export function heldTransmittalsConsumer(deps: HeldTransmittalsDependencies): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: SEND_HELD_TRANSMITTALS_CONSUMER,
    module: 'document-control',
    subscribes: [participantActivatedV1.type],
    projectBound: [participantActivatedV1.type],
    ordering: 'none',
    runAs: { systemCapability: SEND_HELD_TRANSMITTALS_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(SEND_HELD_TRANSMITTALS_CONSUMER),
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
      await sendHeld(deps, input, signal);
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, SEND_HELD_TRANSMITTALS_CONSUMER, event.envelope),
  });
}
