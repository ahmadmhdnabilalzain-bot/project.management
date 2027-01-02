/**
 * The day a reply is due: the served date plus the period the contract states on that day, moved to
 * a working day. No period has a default (R-46), and the date is a fact, not a finding (R-47).
 */
import type { PeriodTermKey } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import {
  addDays,
  civilDate,
  type WorkingCalendar,
  workingDayFrom,
} from '../../platform/calendar/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { noticeTermMissing } from './commercial-terms.errors.js';
import { contractTerm } from './persistence/schema.js';
import { termsInForce } from './term-in-force.js';

export const dueAfter = (servedOn: string, days: number, calendar: WorkingCalendar): string =>
  workingDayFrom(calendar, addDays(civilDate(servedOn), days));

export async function replyDueOn(
  tx: TenantTransaction,
  notice: { contractId: string; servedOn: string; replyPeriod: PeriodTermKey },
  calendar: WorkingCalendar,
): Promise<string> {
  const rows = await tx
    .select()
    .from(contractTerm)
    .where(
      and(eq(contractTerm.contractId, notice.contractId), eq(contractTerm.key, notice.replyPeriod)),
    );
  const days = termsInForce(rows, notice.servedOn).get(notice.replyPeriod)?.days;
  if (days === null || days === undefined) throw noticeTermMissing();
  return dueAfter(notice.servedOn, days, calendar);
}
