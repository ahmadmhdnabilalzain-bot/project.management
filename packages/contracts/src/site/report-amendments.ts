import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { hindranceValues } from './report-hindrances.js';
import { noteValues } from './report-notes.js';
import { visitorValues } from './report-visitors.js';
import { blockerLinkValues } from './report-blocker-links.js';
import {
  DSR_EQUIPMENT_STATUSES,
  DSR_SITE_STATUSES,
  MAX_DSR_EQUIPMENT_QUANTITY,
  MAX_DSR_TEXT_LENGTH,
} from './report-values.js';

const words = moneyFreeText(z.string().trim().min(1).max(MAX_DSR_TEXT_LENGTH));
const some = (fields: object): boolean => Object.values(fields).some((one) => one !== undefined);

/**
 * A correction of a locked report. The locked rows never change: the amendment records, for each
 * value it corrects, what stood before and what stands now. The header is the compiler's; a company
 * amends its own section and the lines of it.
 */
export const amendDsrRequestSchema = z
  .strictObject({
    sectionId: z.uuid(),
    reason: words,
    lang: z.enum(['en', 'ar']).default('en'),
    header: z
      .strictObject({
        siteStatus: z.enum(DSR_SITE_STATUSES),
        stopReason: words.nullable(),
        summaryText: words.nullable(),
      })
      .partial()
      .optional(),
    section: z.strictObject({ summaryText: words.nullable() }).optional(),
    workLines: z
      .array(
        z
          .strictObject({
            lineId: z.uuid(),
            description: words.optional(),
            workTypeText: moneyFreeText(z.string().trim().min(1).max(200)).optional(),
            /** `null` takes a wrong quantity and its unit away; both go together. */
            quantityDone: z.number().min(0).max(99_999_999_999).nullable().optional(),
            uom: moneyFreeText(z.string().trim().min(1).max(20)).nullable().optional(),
          })
          .refine(({ lineId: _line, ...fields }) => some(fields), { error: 'Correct something.' }),
      )
      .max(200)
      .refine((lines) => new Set(lines.map((line) => line.lineId)).size === lines.length, {
        error: 'Name each line once.',
      })
      .optional(),
    equipmentLines: z
      .array(
        z
          .strictObject({
            lineId: z.uuid(),
            quantity: z.number().int().min(1).max(MAX_DSR_EQUIPMENT_QUANTITY).optional(),
            status: z.enum(DSR_EQUIPMENT_STATUSES).optional(),
            hoursWorking: z.number().min(0).max(24_000).multipleOf(0.1).optional(),
            hoursIdle: z.number().min(0).max(24_000).multipleOf(0.1).optional(),
            hoursBreakdown: z.number().min(0).max(24_000).multipleOf(0.1).optional(),
          })
          .refine(({ lineId: _line, ...fields }) => some(fields), { error: 'Correct something.' }),
      )
      .max(200)
      .refine((lines) => new Set(lines.map((line) => line.lineId)).size === lines.length, {
        error: 'Name each line once.',
      })
      .optional(),
    hindrances: z
      .array(
        z
          .strictObject({
            hindranceId: z.uuid(),
            ...z.strictObject(hindranceValues).partial().shape,
          })
          .refine(({ hindranceId: _one, ...fields }) => some(fields), {
            error: 'Correct something.',
          }),
      )
      .max(200)
      .refine((given) => new Set(given.map((one) => one.hindranceId)).size === given.length, {
        error: 'Name each hindrance once.',
      })
      .optional(),
    notes: z
      .array(
        z
          .strictObject({
            noteId: z.uuid(),
            ...z.strictObject(noteValues).partial().shape,
          })
          .refine(({ noteId: _one, ...fields }) => some(fields), {
            error: 'Correct something.',
          }),
      )
      .max(200)
      .refine((given) => new Set(given.map((one) => one.noteId)).size === given.length, {
        error: 'Name each note once.',
      })
      .optional(),
    visitors: z
      .array(
        z
          .strictObject({
            visitorId: z.uuid(),
            ...z.strictObject(visitorValues).partial().shape,
          })
          .refine(({ visitorId: _one, ...fields }) => some(fields), {
            error: 'Correct something.',
          }),
      )
      .max(200)
      .refine((given) => new Set(given.map((one) => one.visitorId)).size === given.length, {
        error: 'Name each visit once.',
      })
      .optional(),
    blockerLinks: z
      .array(
        z
          .strictObject({
            linkId: z.uuid(),
            ...z.strictObject(blockerLinkValues).partial().shape,
          })
          .refine(({ linkId: _one, ...fields }) => some(fields), {
            error: 'Correct something.',
          }),
      )
      .max(200)
      .refine((given) => new Set(given.map((one) => one.linkId)).size === given.length, {
        error: 'Name each link once.',
      })
      .optional(),
  })
  .refine(
    ({ header, section, workLines, equipmentLines, hindrances, notes, visitors, blockerLinks }) =>
      some(header ?? {}) ||
      section !== undefined ||
      (workLines?.length ?? 0) > 0 ||
      (equipmentLines?.length ?? 0) > 0 ||
      (hindrances?.length ?? 0) > 0 ||
      (notes?.length ?? 0) > 0 ||
      (visitors?.length ?? 0) > 0 ||
      (blockerLinks?.length ?? 0) > 0,
    { error: 'Correct something.' },
  );
export type AmendDsrRequest = z.infer<typeof amendDsrRequestSchema>;

const amendedValue = z.union([z.string(), z.number(), z.null()]);

export const dsrAmendmentChangeSchema = z.object({
  target: z.enum([
    'report',
    'section',
    'work_line',
    'equipment_line',
    'hindrance',
    'note',
    'visitor',
    'blocker_link',
  ]),
  id: z.uuid(),
  field: z.string(),
  before: amendedValue,
  after: amendedValue,
});
export type DsrAmendmentChange = z.infer<typeof dsrAmendmentChangeSchema>;

export const dsrAmendmentSchema = z.object({
  id: z.uuid(),
  number: z.number().int(),
  sectionId: z.uuid(),
  reason: z.string(),
  lang: z.enum(['en', 'ar']),
  changes: z.array(dsrAmendmentChangeSchema),
  amendedAt: z.iso.datetime(),
});
