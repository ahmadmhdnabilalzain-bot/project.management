import { z } from 'zod';
import { WORK_KINDS } from '../notifications/work-items.js';
import { annotate } from './sensitivity.js';

/**
 * The results of W01 (My Work) and W02 (ball in court): the first items in working order, each
 * described as the caller may see its record now. No amount and no person's name.
 */
export const WORK_LIST_WIDGET_LIMIT = 10;

/** The longest of each text; a producer shortens a longer one. */
export const WORK_LIST_TEXT_LIMITS = {
  typeLabel: 100,
  reference: 200,
  title: 1000,
  status: 200,
  holder: 300,
} as const;

const s0 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S0' });
const words = (max: number) => s0(z.string().max(max));

const workRow = z.strictObject({
  recordId: s0(z.uuid()),
  recordType: s0(z.string().regex(/^[a-z][a-z0-9_]*$/)),
  kind: s0(z.enum(WORK_KINDS)),
  typeLabel: words(WORK_LIST_TEXT_LIMITS.typeLabel),
  reference: words(WORK_LIST_TEXT_LIMITS.reference),
  title: words(WORK_LIST_TEXT_LIMITS.title),
  status: words(WORK_LIST_TEXT_LIMITS.status),
  dueAt: s0(z.iso.datetime({ precision: 6 }).nullable()),
  overdue: s0(z.boolean()),
  link: words(500),
});

const listOf = <T extends z.ZodType>(row: T) =>
  z.strictObject({
    items: z.array(row).max(WORK_LIST_WIDGET_LIMIT),
    /** More of what the caller may see waits than is listed. */
    hasMore: s0(z.boolean()),
  });

export const workListWidgetSchema = listOf(workRow);
export type WorkListWidget = z.infer<typeof workListWidgetSchema>;

export const ballInCourtWidgetSchema = listOf(
  workRow.extend({
    /** The companies the record waits for; none while nobody is assigned. */
    holders: z.array(words(WORK_LIST_TEXT_LIMITS.holder)).max(50),
    /** Who holds it in the reader's own company; another company's people are never named. */
    people: z.array(words(WORK_LIST_TEXT_LIMITS.holder)).max(50),
    /** When it began to wait. */
    since: s0(z.iso.datetime()),
  }),
);
export type BallInCourtWidget = z.infer<typeof ballInCourtWidgetSchema>;
