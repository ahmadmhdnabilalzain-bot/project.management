/** The actions of meetings as a dashboard card lists them. Row security decides which exist. */
import { eq } from 'drizzle-orm';
import { meetingActions, organisations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** Each action with the company that is to do it; the caller adds which, in what order. */
export const actionRows = (tx: TenantTransaction) =>
  tx
    .select({
      actionId: meetingActions.id,
      meetingId: meetingActions.meetingId,
      reference: meetingActions.ref,
      textEn: meetingActions.textEn,
      textAr: meetingActions.textAr,
      companyName: organisations.legalNameEn,
      companyNameAr: organisations.legalNameAr,
      dueOn: meetingActions.dueOn,
      status: meetingActions.status,
    })
    .from(meetingActions)
    .innerJoin(organisations, eq(organisations.id, meetingActions.assigneeOrgId))
    .$dynamic();

type ActionRow = Awaited<ReturnType<typeof actionRows>>[number];

export function actionOf(
  { meetingId: _meetingId, status, ...row }: ActionRow,
  today: string,
  link: string | null,
) {
  // Reported done is the checking company's turn, not a late action.
  return { ...row, overdue: status !== 'reported_done' && row.dueOn < today, link };
}
