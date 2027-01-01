/**
 * Who hears of a date: both companies of the submittal, the one that sent it and the one whose
 * step reviews it. A title names no record and no company.
 */
import { submittalDateChangedV1, submittalResubmitOverdueV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../../../platform/database/deferred-database.js';
import type { ConsumedEvent } from '../../../../platform/events/consumers/handler.js';
import type { EventLogger } from '../../../../platform/events/observability/ports.js';
import { defineNotificationType } from '../../../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../../../platform/notifications/ports.js';
import { seatReader } from '../../../platform/notifications/seat-reader.js';
import { InstanceRepository } from '../../../platform/workflow/index.js';
import { submittalAccess } from '../submittal.access.js';
import { SubmittalRepository } from '../submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from '../submittal.schema.js';
import { SubmittalDateRepository } from './date.repository.js';
import { reviewerCompany } from './reviewer-company.js';

const submittals = new SubmittalRepository();
const dates = new SubmittalDateRepository();
const instances = new InstanceRepository();

interface Told {
  readonly submittal_id: string;
  /** The company in whose scope the record is read: one that holds it. */
  readonly companyId: string;
}

function bothSides(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  toldOf: (payload: unknown) => Told,
): RecipientResolver {
  const seatOf = seatReader(logger);

  return async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('A date event names no project.');
    const { submittal_id: submittalId, companyId } = toldOf(event.payload);
    const scope = { tenantId, projectId, partyOrgId: companyId };
    const found = await database.withScope(scope, async (scoped) => {
      const record = await submittals.find(scoped, projectId, submittalId);
      const sent = await dates.latestSent(scoped, submittalId);
      if (record === null || sent === null) return null;
      const reviewer = await reviewerCompany(scoped, instances, sent);
      return { record, companies: new Set([record.ownerOrgId, reviewer]) };
    });
    if (found === null) return [];
    const told: { userId: string; organisationId: string }[] = [];
    // In turn: the delivery holds one connection.
    for (const organisationId of found.companies) {
      if (organisationId === null) continue;
      for (const userId of await dates.seatedUsers(tx, projectId, organisationId)) {
        if (userId === actor.id) continue;
        const seat = await seatOf(tx, { tenantId, userId, projectId });
        if (seat?.principal.orgId !== organisationId) continue;
        if (submittalAccess(seat.principal, projectId).mayView(found.record)) {
          told.push({ userId, organisationId });
        }
      }
    }
    return told;
  };
}

const record = (submittalId: string) => ({
  record: { type: SUBMITTAL_RECORD_TYPE, id: submittalId },
  params: {},
});

export function submittalDateNotifications(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
) {
  const changed = defineNotificationType({
    typeKey: 'submittal.date_changed',
    class: 'outcome',
    urgency: 'normal',
    eventName: submittalDateChangedV1.type,
    params: {},
    messages: {
      en: { title: 'A date of a submittal was changed or asked to change' },
      ar: { title: 'تغيّر موعد تقديم أو طُلب تغييره' },
    },
    reason: 'submittal_party',
    recipients: bothSides(database, logger, (payload) => {
      const parsed = submittalDateChangedV1.payload.parse(payload);
      return { ...parsed, companyId: parsed.acting_org_id };
    }),
    content: (event: ConsumedEvent) =>
      record(submittalDateChangedV1.payload.parse(event.payload).submittal_id),
  });

  const overdue = defineNotificationType({
    typeKey: 'submittal.resubmit_overdue',
    class: 'outcome',
    urgency: 'normal',
    eventName: submittalResubmitOverdueV1.type,
    params: {},
    messages: {
      en: { title: 'The date to send a submittal again has passed' },
      ar: { title: 'انقضى موعد إعادة إرسال تقديم' },
    },
    reason: 'submittal_party',
    recipients: bothSides(database, logger, (payload) => {
      const parsed = submittalResubmitOverdueV1.payload.parse(payload);
      return { ...parsed, companyId: parsed.owner_org_id };
    }),
    content: (event: ConsumedEvent) =>
      record(submittalResubmitOverdueV1.payload.parse(event.payload).submittal_id),
  });

  return [changed, overdue];
}
