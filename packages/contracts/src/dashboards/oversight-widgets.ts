import { z } from 'zod';
import { PAYMENT_CLAIM_STAGES } from '../payment-claims/index.js';
import { MINUTES_STATUSES } from '../site/minutes-values.js';
import { VARIATION_STATUSES } from '../variations/values.js';
import { annotate } from './sensitivity.js';

/**
 * The results of W22 (meetings and actions), W35 (blocking issues), W14
 * (payment claim status), W43 (latest minutes), W15 (variations)
 * W12 (NOCs and permits)
 * W34 (handover prerequisites)
 * and W40 (project organisation).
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

/** One action of a meeting, and the company that is to do it. */
const actionRow = z.strictObject({
  actionId: id(),
  reference: words(),
  textEn: optionalWords(),
  textAr: optionalWords(),
  companyName: words(),
  companyNameAr: optionalWords(),
  dueOn: day(),
  overdue: flag(),
  /** Null where the reader cannot open the meeting. */
  link: annotate(z.string().nullable(), { sensitivity: 'S0' }),
});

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
  actions: rows(actionRow),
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

export const latestMinutesWidgetSchema = z.strictObject({
  /** The issued version of the meeting held last, if the reader's company was given any. */
  minutes: z
    .strictObject({
      meetingId: id(),
      reference: words(),
      titleEn: optionalWords(),
      titleAr: optionalWords(),
      heldOn: day(),
      versionNo: annotate(z.number().int().positive(), { sensitivity: 'S1' }),
      status: annotate(z.enum(MINUTES_STATUSES), { sensitivity: 'S1' }),
      /** The decisions the reader's company can read, which may be fewer than were taken. */
      decisions: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
      link: annotate(z.string().nullable(), { sensitivity: 'S0' }),
    })
    .nullable(),
  actions: rows(actionRow),
  hasMoreActions: flag(),
});
export type LatestMinutesWidget = z.infer<typeof latestMinutesWidgetSchema>;

export const variationsWidgetSchema = z.strictObject({
  items: rows(
    z.strictObject({
      variationId: id(),
      reference: optionalWords(),
      titleEn: optionalWords(),
      titleAr: optionalWords(),
      status: annotate(z.enum(VARIATION_STATUSES), { sensitivity: 'S1' }),
      daysClaimed: annotate(z.number().int().nonnegative().nullable(), { sensitivity: 'S1' }),
      affectsCompletion: flag(),
      /** That there is a price. Never how much (L-062). */
      hasCost: flag(),
      link: link(),
    }),
  ),
  hasMore: flag(),
});
export type VariationsWidget = z.infer<typeof variationsWidgetSchema>;

/** The states of an authority item that still wait for somebody. */
export const NOC_WAITING_STATES = [
  'failed',
  'expired',
  'reapproval_needed',
  'open_actions',
  'missing',
  'awaiting_acceptance',
  'in_progress',
  'unanswered',
] as const;

export const nocWidgetSchema = z.strictObject({
  outstanding: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
  met: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
  items: rows(
    z.strictObject({
      requirementId: id(),
      reference: words(),
      titleEn: words(),
      titleAr: optionalWords(),
      state: annotate(z.enum(NOC_WAITING_STATES), { sensitivity: 'S1' }),
      link: link(),
    }),
  ),
  hasMore: flag(),
});
export type NocWidget = z.infer<typeof nocWidgetSchema>;

export const handoverPrerequisitesWidgetSchema = z.strictObject({
  /** `none` says nothing about what the law asks: no item is recorded for handover. */
  coverage: annotate(z.enum(['verified', 'partial', 'none']), { sensitivity: 'S1' }),
  outstanding: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
  met: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
  items: rows(
    z.strictObject({
      requirementId: id(),
      titleEn: words(),
      titleAr: optionalWords(),
      state: annotate(z.enum(NOC_WAITING_STATES), { sensitivity: 'S1' }),
      link: link(),
    }),
  ),
  hasMore: flag(),
});
export type HandoverPrerequisitesWidget = z.infer<typeof handoverPrerequisitesWidgetSchema>;

export const organisationWidgetSchema = z.strictObject({
  companies: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
  items: rows(
    z.strictObject({
      participantId: id(),
      nameEn: words(),
      nameAr: optionalWords(),
      /** Names and roles only: no phone, no email (L-046). */
      leadName: optionalWords(),
      leadRoleEn: optionalWords(),
      leadRoleAr: optionalWords(),
      positionsHeld: annotate(z.number().int().nonnegative(), { sensitivity: 'S1' }),
    }),
  ),
  hasMore: flag(),
  link: link(),
});
export type OrganisationWidget = z.infer<typeof organisationWidgetSchema>;
