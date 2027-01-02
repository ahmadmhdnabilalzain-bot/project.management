/**
 * The other companies of a record are told that a signature on it was revoked. A company is told
 * only if it reads the step that was signed: for the rest, the notice would give away a result that
 * has not reached them (RULINGS §26). No reason is in the notice.
 */
import { signatureRevokedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { NotificationRecipient } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { WorkItemGateway } from '../platform/workflow/index.js';
import { readsStatedStep } from './domain/stated-step.js';
import type { SignatureReadingPort } from './ports.js';
import { loadStoredSignature } from './signature-verify.repository.js';

/** How each signable record type says who reads it. One without an entry tells nobody: tested. */
export type SignatureReadings = ReadonlyMap<string, SignatureReadingPort>;

const workItems = new WorkItemGateway();

export function signatureRevokedNotification(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  readings: SignatureReadings,
) {
  const seatOf = seatReader(logger);
  return defineNotificationType({
    typeKey: 'signature.revoked',
    class: 'outcome',
    urgency: 'normal',
    eventName: signatureRevokedV1.type,
    params: {},
    messages: {
      en: { title: 'A signature on a record you take part in was revoked' },
      ar: { title: 'أُلغي توقيع على سجل أنتم طرف فيه' },
    },
    reason: 'participant',
    recipients: async ({ tx, event }) => {
      const payload = signatureRevokedV1.payload.parse(event.payload);
      const { record_type: type, record_id: recordId, signature_id: signatureId } = payload;
      const { tenantId, projectId } = event.envelope;
      const reading = readings.get(type);
      if (reading === undefined || projectId === null) return [];
      const told: NotificationRecipient[] = [];
      // In turn: each reading takes a connection of its own while the delivery holds one.
      for (const person of await workItems.recordParticipants(tx, { type, id: recordId })) {
        const seat = await seatOf(tx, { tenantId, userId: person.userId, projectId });
        if (seat?.principal.orgId !== person.organisationId) continue;
        const reads = await database.withScope(seat.scope, async (own) => {
          const stored = await loadStoredSignature(own, signatureId);
          if (stored === undefined) return false;
          // The signer's own company did it; the others are to hear of it.
          if (stored.event.signerOrganisationId === person.organisationId) return false;
          const held = await reading.read(own, {
            principal: seat.principal,
            projectId,
            recordId,
          });
          return held !== undefined && readsStatedStep(held.steps, stored.event.statement);
        });
        if (reads) told.push(person);
      }
      return told;
    },
    content: (event) => {
      const payload = signatureRevokedV1.payload.parse(event.payload);
      return { record: { type: payload.record_type, id: payload.record_id }, params: {} };
    },
  });
}
