import { moneyFreeText } from '@pm/contracts';
import { z } from 'zod';
import { DRAWING_TYPES } from './drawings.schema.js';

/** Request bodies of the drawing register. Everything typed by a person passes the money guard. */

const CODE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;

const text = (max: number) =>
  moneyFreeText(
    z
      .string()
      .trim()
      .min(1)
      .max(max)
      .refine((value) => !/\p{Cc}/u.test(value), 'Control characters are not allowed.'),
  );

export const createDrawingRequestSchema = z
  .strictObject({
    titleEn: text(300).optional(),
    titleAr: text(300).optional(),
    /** The same code the discipline conditions of a role use (A3). */
    disciplineCode: moneyFreeText(z.string().max(32).regex(CODE)),
    drawingType: z.enum(DRAWING_TYPES),
    phase: text(100).optional(),
    locationNodeId: z.uuid().optional(),
  })
  .refine((body) => body.titleEn !== undefined || body.titleAr !== undefined, {
    error: 'Give a title in English or Arabic.',
    path: ['titleEn'],
  });
export type CreateDrawingRequest = z.infer<typeof createDrawingRequestSchema>;

export const createRevisionRequestSchema = z.strictObject({
  reasonForIssue: text(1000),
  /** The suitability code, for example `IFC`. */
  statusCode: moneyFreeText(z.string().max(32).regex(CODE)).optional(),
});
export type CreateRevisionRequest = z.infer<typeof createRevisionRequestSchema>;
