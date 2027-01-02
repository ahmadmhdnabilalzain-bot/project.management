/**
 * A submittal that came back after its company handed it over. The engine's own notice goes to
 * whoever sent it, who has left the project, so the company that holds it now is told here: all of
 * its people, of whom the planner keeps those who may see the record. Not only who may resubmit:
 * no role of a developer or consultant may, and such a host can hold the record.
 */
import { workflowReturnedV1 } from '@pm/contracts';
import { and, eq, isNull, inArray } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import { instanceSubmitters } from '../../platform/notifications/persistence/planner.repository.js';
import type { RecipientResolver } from '../../platform/notifications/ports.js';
import { peopleOfCompany } from '../rfis/rfi.people.js';
import { isHeldBy } from './submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

/** The companies with a sign-in on the project: one of them holds the record. */
async function companiesOnProject(tx: TenantTransaction, projectId: string): Promise<string[]> {
  const rows = await tx
    .select({ organisationId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.status, ['active', 'suspended']),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(participants.createdAt, participants.id);
  return [...new Set(rows.map((row) => row.organisationId))];
}

function holdersOf(database: ScopedDatabase): RecipientResolver {
  return async ({ tx, event }) => {
    const { tenantId, projectId } = event.envelope;
    const payload = workflowReturnedV1.payload.parse(event.payload);
    if (payload.record_ref.type !== SUBMITTAL_RECORD_TYPE) return [];
    if (projectId === null) throw new Error('A returned submittal names no project.');
    const senders = await instanceSubmitters(tx, payload.workflow_instance_id);
    const companies = await companiesOnProject(tx, projectId);
    // While the sender is on the project it still holds the record: nothing to add.
    if (senders.some((sender) => companies.includes(sender.organisationId))) return [];
    for (const organisationId of companies) {
      // The record is reached by grants, so each company is asked in its own scope.
      const scope = { tenantId, projectId, partyOrgId: organisationId };
      const holds = await database.withScope(scope, (scoped) =>
        isHeldBy(scoped, payload.record_ref.id, organisationId),
      );
      if (!holds) continue;
      const people = await peopleOfCompany(tx, { tenantId, projectId, organisationId });
      return people.map(({ userId }) => ({ userId, organisationId }));
    }
    return [];
  };
}

export const submittalNotifications = (database: ScopedDatabase) => [
  defineNotificationType({
    typeKey: 'submittal.returned_to_holder',
    class: 'outcome',
    urgency: 'normal',
    eventName: workflowReturnedV1.type,
    params: {},
    messages: {
      en: { title: 'A submittal handed over to you was returned' },
      ar: { title: 'أُعيد مستند مقدَّم انتقل إليكم' },
    },
    reason: 'submitter',
    recipients: holdersOf(database),
    content: (event) => ({
      record: workflowReturnedV1.payload.parse(event.payload).record_ref,
      params: {},
    }),
  }),
];
