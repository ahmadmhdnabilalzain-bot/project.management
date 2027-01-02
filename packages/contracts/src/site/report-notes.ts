import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { MAX_DSR_TEXT_LENGTH } from './report-values.js';

/** A note of a section (design 03 section 3.1, `dsr_notes`). It raises no incident or observation. */
export const DSR_NOTE_KINDS = ['safety', 'quality', 'access', 'general'] as const;

export const DSR_NOTE_LIMITS = { perReport: 200 } as const;

/** The values of a note an amendment may correct: everything but its place. */
export const noteValues = {
  kind: z.enum(DSR_NOTE_KINDS),
  text: moneyFreeText(z.string().trim().min(1).max(MAX_DSR_TEXT_LENGTH)),
};

const requestFields = {
  ...noteValues,
  lang: z.enum(['en', 'ar']).default('en'),
  locationId: z.uuid().nullable().default(null),
};

export const addDsrNoteRequestSchema = z.strictObject({
  clientId: z.uuid().optional(),
  ...requestFields,
});
export type AddDsrNoteRequest = z.infer<typeof addDsrNoteRequestSchema>;

export const updateDsrNoteRequestSchema = z.strictObject(requestFields);
export type UpdateDsrNoteRequest = z.infer<typeof updateDsrNoteRequestSchema>;

export const dsrNoteSchema = z.object({
  id: z.uuid(),
  clientId: z.uuid().nullable(),
  kind: z.enum(DSR_NOTE_KINDS),
  text: z.string(),
  lang: z.enum(['en', 'ar']),
  locationId: z.uuid().nullable(),
  rowVersion: z.number().int(),
});
export type DsrNote = z.infer<typeof dsrNoteSchema>;
