/**
 * Who hears of a missing daily report: the project managers of the company that owes it, or the
 * resident engineers when the consultant is told.
 * The record of the notification is the project's missing reports, so its id is the project's.
 */
import { dsrGapRaisedV1 } from '@pm/contracts';
import type { RoleId } from '@pm/policy';
import { and, eq, isNull } from 'drizzle-orm';
import {
  participants,
  projectMemberRoles,
  projectMembers,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { NotificationRecipient } from '../../platform/notifications/ports.js';

export const GAP_RECORD_TYPE = 'daily_report_gap';

const TOLD: Readonly<Record<'contractor' | 'consultant', RoleId>> = {
  contractor: 'project_manager',
  consultant: 'resident_engineer',
};

/** The people seated on the project with this role, of one company when it is named. */
async function seatedWith(
  tx: TenantTransaction,
  projectId: string,
  role: RoleId,
  organisationId: string | undefined,
): Promise<NotificationRecipient[]> {
  return tx
    .selectDistinct({
      userId: projectMembers.userId,
      organisationId: participants.organisationId,
    })
    .from(projectMembers)
    .innerJoin(participants, eq(participants.id, projectMembers.participantId))
    .innerJoin(projectMemberRoles, eq(projectMemberRoles.projectMemberId, projectMembers.id))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMemberRoles.roleKey, role),
        organisationId === undefined ? undefined : eq(participants.organisationId, organisationId),
        isNull(projectMembers.deletedAt),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    );
}

export function dailyReportGapNotification() {
  return defineNotificationType({
    typeKey: 'site.daily_report_missing',
    class: 'deadline',
    urgency: 'normal',
    eventName: dsrGapRaisedV1.type,
    params: {},
    messages: {
      en: { title: 'A daily site report has not been sent' },
      ar: { title: 'لم يُرسل التقرير اليومي للموقع' },
    },
    reason: 'project_team',
    // Who of them may not read the report is dropped by the planner, which asks the describer.
    recipients: async ({ tx, event }) => {
      const { projectId } = event.envelope;
      if (projectId === null) throw new Error('A missing report event names no project.');
      const { organisation_id: owing, audience } = dsrGapRaisedV1.payload.parse(event.payload);
      return seatedWith(
        tx,
        projectId,
        TOLD[audience],
        audience === 'contractor' ? owing : undefined,
      );
    },
    content: (event) => {
      const { projectId } = event.envelope;
      if (projectId === null) throw new Error('A missing report event names no project.');
      return { record: { type: GAP_RECORD_TYPE, id: projectId }, params: {} };
    },
  });
}
