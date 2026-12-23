/** The content port of actions: shown only while the reader's own seat and grants show it. */
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { MeetingRepository } from '../meetings/meeting.repository.js';
import { mayViewActions } from './actions.access.js';
import { ActionsRepository } from './actions.repository.js';

const LABEL = { en: 'Meeting action', ar: 'إجراء من اجتماع' } as const;

const actions = new ActionsRepository();
const meetings = new MeetingRepository();

export function describeMeetingActions(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const shown = new Map<string, RecordPresentation>();
    for (const { id, projectId } of refs) {
      if (!projectId) continue;
      const seat = await database.withTenant(tenantId, (tx) =>
        seatOf(tx, { tenantId, userId, projectId }),
      );
      if (seat?.principal.orgId !== organisationId) continue;
      if (!mayViewActions(seat.principal, projectId)) continue;
      await database.withScope(seat.scope, async (tx) => {
        const action = await actions.find(tx, projectId, id);
        if (action === undefined) return;
        const [first, second] =
          locale === 'ar' ? [action.textAr, action.textEn] : [action.textEn, action.textAr];
        shown.set(id, {
          typeLabel: LABEL[locale],
          reference: action.ref,
          title: first ?? second ?? action.ref,
          status: action.status,
          dueDate: action.dueOn,
          deepLink: `/projects/${projectId}/meeting-actions/${action.id}`,
          projectName: await meetings.projectName(tx, projectId),
        });
      });
    }
    return shown;
  };
}
