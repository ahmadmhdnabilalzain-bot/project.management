import { z } from 'zod';
import {
  AUTHORITY_AREAS,
  basisSchema,
  DEADLINE_UNITS,
  deadlineSchema,
  RULE_MARKS,
} from './requirement-entry.js';

/**
 * Version 2 of `authority.clock.<slug>` (a time limit that an event starts) and
 * `authority.recurring_certificate.<slug>` (something renewed on an interval). A value the source
 * leaves in dispute stays `null` and is asked in `openQuestions`, never picked.
 */

const commonShape = {
  schema: z.literal(2),
  title: z.strictObject({ en: z.string().min(1), ar: z.string().min(1) }),
  arDraft: z.boolean(),
  mark: z.enum(RULE_MARKS),
  basis: basisSchema,
  authorityArea: z.enum(AUTHORITY_AREAS).nullable(),
  openQuestions: z.array(z.string().min(1)),
};

export const CLOCK_EVENTS = [
  'death',
  'serious_incident',
  'work_injury',
  'dangerous_occurrence',
  'occupational_disease',
  'accident',
  'application_submitted',
  'permit_issued',
  'work_stopped',
  'antiquity_find',
  'expiry',
  'planned_completion',
  'completion_certificate',
] as const;

export const clockEntrySchema = z
  .strictObject({
    ...commonShape,
    event: z.enum(CLOCK_EVENTS),
    /** The source says "at once", with or without a later written time. */
    immediately: z.boolean(),
    deadlines: z.array(deadlineSchema),
    to: z.array(z.string().min(1)),
  })
  .refine(
    (clock) => clock.immediately || clock.deadlines.length > 0 || clock.openQuestions.length > 0,
    { error: 'a clock needs a time, "immediately" or an open question' },
  );
export type ClockEntry = z.infer<typeof clockEntrySchema>;

export const recurringCertificateEntrySchema = z
  .strictObject({
    ...commonShape,
    every: z
      .strictObject({ amount: z.number().int().positive(), unit: z.enum(DEADLINE_UNITS) })
      .nullable(),
  })
  .refine((entry) => entry.every !== null || entry.openQuestions.length > 0, {
    error: 'a recurring certificate needs an interval or an open question',
  });
export type RecurringCertificateEntry = z.infer<typeof recurringCertificateEntrySchema>;
