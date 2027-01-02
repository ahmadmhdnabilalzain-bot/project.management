/**
 * Who hears that a request for information moved on: the people of the other side who can act on it
 * now, never the one who acted. The planner asks again whether each may still see it.
 */
import { type RFI_CHANGES, rfiChangedV1, type RfiState } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { RecipientResolver } from '../../platform/notifications/ports.js';
import { rfiAccess } from './rfi.access.js';
import type { RfiAccess, RfiAttributes } from './rfi.model.js';
import { peopleOfCompany } from '../people-of-company.js';
import { RfiRepository } from './rfi.repository.js';

type Change = (typeof RFI_CHANGES)[number];

interface Audience {
  /** The state the request is still in if the news is not overtaken. */
  readonly stillIn: RfiState;
  readonly company: (rfi: { ownerOrgId: string; addressedOrgId: string }) => string;
  readonly may: (access: RfiAccess, rfi: RfiAttributes) => boolean;
}

const asked = (rfi: { addressedOrgId: string }) => rfi.addressedOrgId;
const asking = (rfi: { ownerOrgId: string }) => rfi.ownerOrgId;

interface Notice {
  readonly audience: Audience;
  readonly reason: string;
  readonly title: { readonly en: string; readonly ar: string };
}

const toAnswer: Audience = {
  stillIn: 'open',
  company: asked,
  may: (access, rfi) => access.mayRespond(rfi),
};

/** A closed request tells nobody: the company that asked closes it, having been told the answer. */
const NOTICES: Readonly<Record<Exclude<Change, 'closed'>, Notice>> = {
  sent: {
    audience: toAnswer,
    reason: 'assignee',
    title: {
      en: 'A request for information waits for your answer',
      ar: 'طلب معلومات بانتظار ردكم',
    },
  },
  clarification_requested: {
    audience: {
      stillIn: 'clarification_requested',
      company: asking,
      may: (access, rfi) => access.mayEdit(rfi),
    },
    reason: 'assignee',
    title: {
      en: 'A clarification is asked on your request',
      ar: 'طُلب توضيح بشأن طلبكم',
    },
  },
  replied: {
    audience: toAnswer,
    reason: 'assignee',
    title: {
      en: 'The clarification you asked for has arrived',
      ar: 'وصل التوضيح الذي طلبتموه',
    },
  },
  answered: {
    audience: {
      stillIn: 'answered',
      company: asking,
      may: (access, rfi) => access.mayEdit(rfi) || access.mayClose(rfi),
    },
    reason: 'submitter',
    title: {
      en: 'Your request for information has an answer',
      ar: 'ورد الرد على طلب المعلومات',
    },
  },
  reopened: {
    audience: toAnswer,
    reason: 'assignee',
    title: {
      en: 'Your answer was sent back: another is awaited',
      ar: 'أُعيد ردكم، وبانتظار رد جديد',
    },
  },
  voided: {
    audience: {
      stillIn: 'voided',
      company: asked,
      may: (access, rfi) => access.mayRespond(rfi),
    },
    reason: 'assignee',
    title: {
      en: 'A request for information was withdrawn',
      ar: 'سُحب طلب معلومات',
    },
  },
};

const repository = new RfiRepository();

function recipientsOf(
  database: ScopedDatabase,
  change: Change,
  audience: Audience,
): RecipientResolver {
  return async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('A request event names no project.');
    const payload = rfiChangedV1.payload.parse(event.payload);
    // One event, one change: the other types of this event tell nobody.
    if (payload.change !== change) return [];
    // The record is reached by grants, so it is read in the scope of the company that acted.
    const scope = { tenantId, projectId, partyOrgId: payload.acting_org_id };
    const rfi = await database.withScope(scope, (scoped) =>
      repository.find(scoped, projectId, payload.rfi_id),
    );
    if (rfi?.state !== audience.stillIn) return [];
    const organisationId = audience.company(rfi);
    const people = await peopleOfCompany(tx, { tenantId, projectId, organisationId });
    return people
      .filter((principal) => principal.userId !== actor.id)
      .filter((principal) => audience.may(rfiAccess(principal, projectId), rfi))
      .map(({ userId }) => ({ userId, organisationId }));
  };
}

export const rfiNotifications = (database: ScopedDatabase) =>
  (Object.keys(NOTICES) as (keyof typeof NOTICES)[]).map((change) => {
    const { audience, reason, title } = NOTICES[change];
    return defineNotificationType({
      typeKey: `rfi.${change}`,
      class: reason === 'assignee' ? 'assignment' : 'outcome',
      urgency: 'normal',
      eventName: rfiChangedV1.type,
      params: {},
      messages: { en: { title: title.en }, ar: { title: title.ar } },
      reason,
      recipients: recipientsOf(database, change, audience),
      content: (event) => ({
        record: { type: 'rfi', id: rfiChangedV1.payload.parse(event.payload).rfi_id },
        params: {},
      }),
    });
  });
