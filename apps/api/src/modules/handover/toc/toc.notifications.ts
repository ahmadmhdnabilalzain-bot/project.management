/**
 * A date of completion corrected after the recommendation is told to those who may certify. The
 * title names no date and no company; the certificate shows each reader what they may see.
 */
import { tocCompletionCorrectedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import { TOC_RECORD_TYPE } from '../persistence/toc-schema.js';
import { CloseoutDeciders } from '../review/closeout-deciders.js';
import * as repository from './toc.repository.js';

const deciders = new CloseoutDeciders(new ParticipationRepository());

export function tocCompletionCorrectedNotification(database: ScopedDatabase) {
  return defineNotificationType({
    typeKey: 'handover.completion_corrected',
    class: 'outcome',
    urgency: 'normal',
    eventName: tocCompletionCorrectedV1.type,
    params: {},
    messages: {
      en: { title: 'The date of completion was corrected after the recommendation' },
      ar: { title: 'صُحّح تاريخ الإنجاز بعد التوصية' },
    },
    reason: 'assignee',
    recipients: async ({ event }) => {
      const { tenantId, projectId, actor } = event.envelope;
      if (projectId === null) throw new Error('A certificate event names no project.');
      const payload = tocCompletionCorrectedV1.payload.parse(event.payload);
      const organisationId = payload.issuer_org_id;
      const scope = { tenantId, projectId, partyOrgId: organisationId };
      const users = await database.withScope(scope, async (tx) => {
        const row = await repository.findToc(tx, payload.toc_id);
        if (row === undefined) return [];
        return deciders.of(tx, {
          tenantId,
          projectId,
          organisationId,
          permission: payload.issuer_kind === 'engineer' ? 'toc:certify' : 'toc:approve',
          record: { ownerOrgId: row.requesterOrgId, disciplineCode: null },
        });
      });
      return users.filter((id) => id !== actor.id).map((userId) => ({ userId, organisationId }));
    },
    content: (event) => ({
      record: {
        type: TOC_RECORD_TYPE,
        id: tocCompletionCorrectedV1.payload.parse(event.payload).toc_id,
      },
      params: {},
    }),
  });
}
