import { z } from 'zod';
import { PAYMENT_CLAIM_STAGES } from '../payment-claims/index.js';
import { annotate } from './sensitivity.js';

/**
 * The results of W22 (meetings and actions), W35 (blocking issues) and W14 (payment claim status).
 * Each is a short list of what the caller's own seat can read, and none carries a total. W14
 * carries no amount: its strict shape has no place for one (L-062).
 */
const id = () => annotate(z.uuid(), { sensitivity: 'S0' });
const day = () => annotate(z.iso.date(), { sensitivity: 'S1' });
const flag = () => annotate(z.boolean(), { sensitivity: 'S0' });
const link = () => annotate(z.string(), { sensitivity: 'S0' });
const words = () => annotate(z.string(), { sensitivity: 'S1' });
const optionalWords = () => annotate(z.string().nullable(), { sensitivity: 'S1' });

/** How many rows of each list a card holds. */
export const OVERSIGHT_WIDGET_ROWS = 5;

const rows = <T extends z.ZodType>(row: T) => z.array(row).max(OVERSIGHT_WIDGET_ROWS);

export const meetingsWidgetSchema = z.strictObject({
  meetings: rows(
    z.strictObject({
      meetingId: id(),
      titleEn: optionalWords(),
      titleAr: optionalWords(),
      scheduledAt: annotate(z.iso.datetime(), { sensitivity: 'S1' }),
      venue: optionalWords(),
      link: link(),
    }),
  ),
  actions: rows(
    z.strictObject({
      actionId: id(),
      reference: words(),
      textEn: optionalWords(),
      textAr: optionalWords(),
      companyName: words(),
      companyNameAr: optionalWords(),
      dueOn: day(),
      overdue: flag(),
      link: link(),
    }),
  ),
  hasMoreMeetings: flag(),
  hasMoreActions: flag(),
});
export type MeetingsWidget = z.infer<typeof meetingsWidgetSchema>;

export const blockersWidgetSchema = z.strictObject({
  items: rows(
    z.strictObject({
      blockerId: id(),
      reference: words(),
      titleEn: optionalWords(),
      titleAr: optionalWords(),
      blockedName: words(),
      blockedNameAr: optionalWords(),
      blockingName: words(),
      blockingNameAr: optionalWords(),
      since: annotate(z.iso.datetime(), { sensitivity: 'S1' }),
      neededBy: day(),
      late: flag(),
      link: link(),
    }),
  ),
  hasMore: flag(),
});
export type BlockersWidget = z.infer<typeof blockersWidgetSchema>;

export const claimStatusWidgetSchema = z.strictObject({
  items: rows(
    z.strictObject({
      claimId: id(),
      claimNo: annotate(z.number().int().positive(), { sensitivity: 'S1' }),
      contractReference: words(),
      contractorName: words(),
      contractorNameAr: optionalWords(),
      periodTo: day(),
      stage: annotate(z.enum(PAYMENT_CLAIM_STAGES), { sensitivity: 'S1' }),
      holderName: optionalWords(),
      holderNameAr: optionalWords(),
      dueOn: annotate(z.iso.date().nullable(), { sensitivity: 'S1' }),
      daysLate: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
      link: link(),
    }),
  ),
  hasMore: flag(),
});
export type ClaimStatusWidget = z.infer<typeof claimStatusWidgetSchema>;
