import { z } from 'zod';
import { WORK_KINDS } from '../notifications/work-items.js';
import { annotate } from './sensitivity.js';

/**
 * The result of W01 (My Work) and W02 (ball in court): the first items in working order, each
 * described as the caller may see its record now. No amount and no person's name.
 */
export const WORK_LIST_WIDGET_LIMIT = 10;

const s0 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S0' });
const words = (max: number) => s0(z.string().max(max));

export const workListWidgetSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        recordId: s0(z.uuid()),
        recordType: s0(z.string().regex(/^[a-z][a-z0-9_]*$/)),
        kind: s0(z.enum(WORK_KINDS)),
        typeLabel: words(100),
        reference: words(200),
        title: words(1000),
        status: words(200),
        dueAt: s0(z.iso.datetime({ precision: 6 }).nullable()),
        overdue: s0(z.boolean()),
        link: words(500),
      }),
    )
    .max(WORK_LIST_WIDGET_LIMIT),
  /** More of what the caller may see waits than is listed. */
  hasMore: s0(z.boolean()),
});
export type WorkListWidget = z.infer<typeof workListWidgetSchema>;
