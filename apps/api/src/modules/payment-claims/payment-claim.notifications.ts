/**
 * Who hears of a claim, and in what words. A title names no record and no company, and nothing here
 * has an amount to tell. A step is told to the company that must act next; the notices of a due
 * date to every company granted the claim (L-061).
 */
import { paymentClaimReminderDueV1, paymentClaimSteppedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { ConsumedEvent } from '../../platform/events/consumers/handler.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { HOLDER_OF } from './domain/claim-steps.js';
import { mayView } from './payment-claim.describe-record.js';
import * as repository from './payment-claim.repository.js';

type Audience = 'holder' | 'everybody';

/** The companies are read inside the claim's scope, the people and their seats after it. */
function peopleOf(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  audience: Audience,
): RecipientResolver {
  const seatOf = seatReader(logger);

  return async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('A claim event names no project.');
    const { claim_id: claimId, contractor_org_id: contractorOrgId } = event.payload as {
      readonly claim_id: string;
      readonly contractor_org_id: string;
    };
    const companiesSeenBy = (partyOrgId: string) =>
      database.withScope({ tenantId, projectId, partyOrgId }, async (scoped) => {
        const claim = await repository.findClaim(scoped, claimId);
        if (claim === undefined) return undefined;
        const onContract = (await repository.contractsOf(scoped, [claim.contractId])).get(
          claim.contractId,
        );
        if (audience === 'holder') {
          // A step that the claim has moved past since leaves nobody waiting.
          const { stage } = event.payload as { readonly stage: keyof typeof HOLDER_OF };
          const place = claim.stage === stage ? HOLDER_OF[stage] : null;
          if (place === null) return [];
          if (place === 'contractor') return [claim.ownerOrgId];
          if (place === 'employer') {
            return onContract?.employer ? [onContract.employer.organisationId] : [];
          }
          return (onContract?.engineers ?? []).map((engineer) => engineer.organisationId);
        }
        const readers = await repository.readersOfProject(scoped, projectId);
        // After a hand-over the company that holds the claim is not the one that wrote it.
        const holders = await repository.holdersOfClaim(scoped, claimId);
        return [claim.ownerOrgId, ...holders, ...readers.map((reader) => reader.organisationId)];
      });
    // A company that left the project holds no grant on its own claim any more. The claim is then
    // read as the company that acted (the employer for a reminder, the person's own for a step), and
    // when that one has left too, as a company of the client's side or a consultant.
    const acting = actor.type === 'organisation' ? actor.id : null;
    let companies = await companiesSeenBy(acting ?? contractorOrgId);
    if (companies === undefined && actor.type === 'user' && actor.id !== null) {
      const seat = await seatOf(tx, { tenantId, userId: actor.id, projectId });
      if (seat !== null) {
        companies = await companiesSeenBy(seat.principal.orgId);
      }
    }
    if (companies === undefined) {
      const readers = await database.withScope(
        { tenantId, projectId, partyOrgId: contractorOrgId },
        (scoped) => repository.readersOfProject(scoped, projectId),
      );
      for (const { organisationId } of readers) {
        companies = await companiesSeenBy(organisationId);
        if (companies !== undefined) break;
      }
    }
    const told: { userId: string; organisationId: string }[] = [];
    // In turn: the delivery holds one connection.
    for (const organisationId of new Set(companies ?? [])) {
      for (const userId of await repository.seatedUsers(tx, projectId, organisationId)) {
        if (userId === actor.id) continue;
        const seat = await seatOf(tx, { tenantId, userId, projectId });
        if (seat?.principal.orgId !== organisationId) continue;
        if (mayView(seat.principal, projectId)) told.push({ userId, organisationId });
      }
    }
    return told;
  };
}

const record = (claimId: string) => ({
  record: { type: 'payment_claim', id: claimId },
  params: {},
});

export function paymentClaimNotifications(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
) {
  /** A move that leaves somebody to act: not a new due date, and not the payment. */
  const holders = peopleOf(database, logger, 'holder');
  const waiting: RecipientResolver = (input) => {
    const { kind, stage } = paymentClaimSteppedV1.payload.parse(input.event.payload);
    return kind === 'change_due' || stage === 'paid' ? Promise.resolve([]) : holders(input);
  };
  const everybody = peopleOf(database, logger, 'everybody');

  const paid = defineNotificationType({
    typeKey: 'commercial.claim_paid',
    class: 'outcome',
    urgency: 'normal',
    eventName: paymentClaimSteppedV1.type,
    params: {},
    messages: {
      en: { title: 'A payment claim was recorded as paid' },
      ar: { title: 'سُجّل سداد مطالبة دفع' },
    },
    reason: 'claim_party',
    recipients: (input) => {
      const { kind } = paymentClaimSteppedV1.payload.parse(input.event.payload);
      return kind === 'record_payment' ? everybody(input) : Promise.resolve([]);
    },
    content: (event: ConsumedEvent) =>
      record(paymentClaimSteppedV1.payload.parse(event.payload).claim_id),
  });

  const stepped = defineNotificationType({
    typeKey: 'commercial.claim_moved',
    class: 'assignment',
    urgency: 'normal',
    eventName: paymentClaimSteppedV1.type,
    params: {},
    messages: {
      en: { title: 'A payment claim is waiting for your company' },
      ar: { title: 'مطالبة دفع بانتظار شركتكم' },
    },
    reason: 'assignee',
    recipients: waiting,
    content: (event: ConsumedEvent) =>
      record(paymentClaimSteppedV1.payload.parse(event.payload).claim_id),
  });

  const reminder = (
    kind: 'due_soon' | 'late',
    typeKey: string,
    titles: { readonly en: string; readonly ar: string },
  ) => {
    const people = peopleOf(database, logger, 'everybody');
    return defineNotificationType({
      typeKey,
      class: 'outcome',
      urgency: 'normal',
      eventName: paymentClaimReminderDueV1.type,
      params: {},
      messages: { en: { title: titles.en }, ar: { title: titles.ar } },
      reason: 'claim_party',
      // One event, one kind of notice: the other type of this event tells nobody.
      recipients: (input) =>
        paymentClaimReminderDueV1.payload.parse(input.event.payload).reminder === kind
          ? people(input)
          : Promise.resolve([]),
      content: (event: ConsumedEvent) =>
        record(paymentClaimReminderDueV1.payload.parse(event.payload).claim_id),
    });
  };

  return [
    stepped,
    paid,
    reminder('due_soon', 'commercial.claim_due_soon', {
      en: 'A payment claim falls due soon',
      ar: 'مطالبة دفع يقترب موعد استحقاقها',
    }),
    reminder('late', 'commercial.claim_late', {
      en: 'A payment claim is late',
      ar: 'مطالبة دفع تأخر سدادها',
    }),
  ];
}
