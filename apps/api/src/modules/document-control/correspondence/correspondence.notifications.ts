/**
 * Who hears that an instruction, letter or memo moved on: the people of the other company who can
 * see it or act on it now, never the one who acted. A reply is a record of its own and is told as
 * one; closing tells nobody, because the writer does it.
 */
import { type CORRESPONDENCE_CHANGES, correspondenceChangedV1 } from '@pm/contracts';
import type { CorrespondenceState } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../../platform/notifications/ports.js';
import { peopleOfCompany } from '../people-of-company.js';
import { correspondenceAccess } from './correspondence.access.js';
import type { CorrespondenceAccess, CorrespondenceAttributes } from './correspondence.model.js';
import { CorrespondenceRepository } from './correspondence.repository.js';

type Change = (typeof CORRESPONDENCE_CHANGES)[number];

interface Audience {
  /** The states the record is still in if the news is not overtaken. */
  readonly stillIn: readonly CorrespondenceState[];
  readonly company: (record: { ownerOrgId: string; addressedOrgId: string }) => string;
  readonly may: (access: CorrespondenceAccess, record: CorrespondenceAttributes) => boolean;
}

interface Notice {
  readonly audience: Audience;
  readonly reason: 'assignee' | 'submitter';
  readonly title: { readonly en: string; readonly ar: string };
}

const writer = (stillIn: readonly CorrespondenceState[]): Audience => ({
  stillIn,
  company: (record) => record.ownerOrgId,
  may: (access, record) => access.mayEdit(record),
});

const recipient = (stillIn: CorrespondenceState): Audience => ({
  stillIn: [stillIn],
  company: (record) => record.addressedOrgId,
  may: (access, record) => access.mayAcknowledge(record),
});

const NOTICES: Readonly<Record<Exclude<Change, 'closed'>, Notice>> = {
  sent: {
    audience: recipient('sent'),
    reason: 'assignee',
    title: {
      en: 'A message waits for you to confirm receipt',
      ar: 'مراسلة بانتظار تأكيد استلامكم',
    },
  },
  acknowledged: {
    audience: writer(['acknowledged']),
    reason: 'submitter',
    title: { en: 'Receipt of your message is confirmed', ar: 'تم تأكيد استلام مراسلتكم' },
  },
  effect_stated: {
    audience: writer(['acknowledged', 'replied']),
    reason: 'submitter',
    title: {
      en: 'The effect of your instruction has been stated',
      ar: 'تم بيان أثر تعليماتكم',
    },
  },
  voided: {
    audience: recipient('voided'),
    reason: 'assignee',
    title: { en: 'A message to your company was withdrawn', ar: 'سُحبت مراسلة موجهة إلى شركتكم' },
  },
};

const repository = new CorrespondenceRepository();

function recipientsOf(
  database: ScopedDatabase,
  change: Change,
  audience: Audience,
): RecipientResolver {
  return async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('A correspondence event names no project.');
    const payload = correspondenceChangedV1.payload.parse(event.payload);
    // One event, one change: the other types of this event tell nobody.
    if (payload.change !== change) return [];
    // The record is reached by grants, so it is read in the scope of the company that acted.
    const scope = { tenantId, projectId, partyOrgId: payload.acting_org_id };
    const record = await database.withScope(scope, (scoped) =>
      repository.find(scoped, projectId, payload.correspondence_id),
    );
    if (record === null || !audience.stillIn.includes(record.state)) return [];
    const organisationId = audience.company(record);
    const people = await peopleOfCompany(tx, { tenantId, projectId, organisationId });
    return people
      .filter((principal) => principal.userId !== actor.id)
      .filter((principal) => audience.may(correspondenceAccess(principal, projectId), record))
      .map(({ userId }) => ({ userId, organisationId }));
  };
}

export const correspondenceNotifications = (database: ScopedDatabase) =>
  (Object.keys(NOTICES) as (keyof typeof NOTICES)[]).map((change) => {
    const { audience, reason, title } = NOTICES[change];
    return defineNotificationType({
      typeKey: `correspondence.${change}`,
      class: reason === 'assignee' ? 'assignment' : 'outcome',
      urgency: 'normal',
      eventName: correspondenceChangedV1.type,
      params: {},
      messages: { en: { title: title.en }, ar: { title: title.ar } },
      reason,
      recipients: recipientsOf(database, change, audience),
      content: (event) => ({
        record: {
          type: 'correspondence',
          id: correspondenceChangedV1.payload.parse(event.payload).correspondence_id,
        },
        params: {},
      }),
    });
  });
