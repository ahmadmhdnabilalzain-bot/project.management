/**
 * The reminder of a decision still awaited. It reaches the people of the company asked who may
 * decide it. The title names no record and no company.
 */
import { clientDecisionReminderDueV1 } from '@pm/contracts';
import { decide, type Principal } from '@pm/policy';
import { and, eq, isNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { participants, projectMembers } from '../../platform/database/schema/index.js';
import type { ConsumedEvent } from '../../platform/events/consumers/handler.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { DecisionRepository } from './decision.repository.js';

const mayDecide = (principal: Principal, projectId: string): boolean =>
  decide({
    principal,
    permission: 'client_decision:approve',
    resource: { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId },
  }).effect === 'allow';

function decidersOf(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): RecipientResolver {
  const seatOf = seatReader(logger);

  return async ({ tx, event }) => {
    const { tenantId, projectId } = event.envelope;
    if (projectId === null) throw new Error('A decision event names no project.');
    const { decision_id: id, owner_org_id: partyOrgId } = clientDecisionReminderDueV1.payload.parse(
      event.payload,
    );
    const organisationId = await database.withScope(
      { tenantId, projectId, partyOrgId },
      async (scoped) => {
        const decision = await new DecisionRepository().findById(scoped, id);
        // Decided or sent back since: nobody is waited for any more.
        return decision?.status === 'open' ? decision.addressedOrgId : undefined;
      },
    );
    if (organisationId === undefined) return [];
    const seated = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, organisationId),
          isNull(projectMembers.deletedAt),
        ),
      );
    const told: { userId: string; organisationId: string }[] = [];
    // In turn: the delivery holds one connection.
    for (const userId of new Set(seated.map((row) => row.userId))) {
      const seat = await seatOf(tx, { tenantId, userId, projectId });
      if (seat?.principal.orgId !== organisationId) continue;
      if (mayDecide(seat.principal, projectId)) told.push({ userId, organisationId });
    }
    return told;
  };
}

export function decisionNotifications(database: ScopedDatabase, logger: Pick<EventLogger, 'warn'>) {
  return [
    defineNotificationType({
      typeKey: 'decisions.decision_due_soon',
      class: 'outcome',
      urgency: 'normal',
      eventName: clientDecisionReminderDueV1.type,
      params: {},
      messages: {
        en: { title: 'A decision of your company falls due soon' },
        ar: { title: 'قرار مطلوب من شركتكم يقترب موعده' },
      },
      reason: 'assignee',
      recipients: decidersOf(database, logger),
      content: (event: ConsumedEvent) => ({
        record: {
          type: 'client_decision',
          id: clientDecisionReminderDueV1.payload.parse(event.payload).decision_id,
        },
        params: {},
      }),
    }),
  ];
}
