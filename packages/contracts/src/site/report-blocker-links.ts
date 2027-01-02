import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { MAX_DSR_TEXT_LENGTH } from './report-values.js';

/**
 * A blocker of the register met that day (design 03 sections 2.9 and 3.1, `dsr_blocker_links`). The
 * blocker stays the register's; the report keeps what the day cost, as evidence.
 */
export const DSR_BLOCKER_ROLES = ['encountered', 'raised', 'still_blocked', 'cleared'] as const;

export const DSR_BLOCKER_LINK_LIMITS = { perReport: 200, idle: 10_000 } as const;

/** The values of a link an amendment may correct: everything but the blocker and what was done. */
export const blockerLinkValues = {
  hoursLost: z.number().min(0).max(24).multipleOf(0.1).nullable(),
  crewIdleCount: z.number().int().min(0).max(DSR_BLOCKER_LINK_LIMITS.idle).nullable(),
  note: moneyFreeText(z.string().trim().min(1).max(MAX_DSR_TEXT_LENGTH)).nullable(),
};

const requestFields = {
  hoursLost: blockerLinkValues.hoursLost.default(null),
  crewIdleCount: blockerLinkValues.crewIdleCount.default(null),
  note: blockerLinkValues.note.default(null),
  lang: z.enum(['en', 'ar']).default('en'),
};

export const addDsrBlockerLinkRequestSchema = z.strictObject({
  clientId: z.uuid().optional(),
  blockerId: z.uuid(),
  role: z.enum(DSR_BLOCKER_ROLES),
  ...requestFields,
});
export type AddDsrBlockerLinkRequest = z.infer<typeof addDsrBlockerLinkRequestSchema>;

export const updateDsrBlockerLinkRequestSchema = z.strictObject(requestFields);
export type UpdateDsrBlockerLinkRequest = z.infer<typeof updateDsrBlockerLinkRequestSchema>;

export const dsrBlockerLinkSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid().nullable(),
  /** `null`: a blocker this caller may not see. */
  blockerId: z.uuid().nullable(),
  role: z.enum(DSR_BLOCKER_ROLES),
  hoursLost: z.number().nullable(),
  crewIdleCount: z.number().int().nullable(),
  note: z.string().nullable(),
  lang: z.enum(['en', 'ar']),
  rowVersion: z.number().int(),
});
export type DsrBlockerLink = z.infer<typeof dsrBlockerLinkSchema>;
