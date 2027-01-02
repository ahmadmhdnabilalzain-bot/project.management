import { z } from 'zod';
import { DECISION_CATEGORIES } from '../client-decisions/index.js';
import { annotate } from './sensitivity.js';

/**
 * The result of W48, client decisions: the figures of the log and the undecided decisions that are
 * due first, both counted from what the caller may see. The effect is the declared one, in days.
 * No amount and no person's name.
 */
export const DECISION_WIDGET_LIMIT = 10;

const s0 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S0' });
const s1 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S1' });
const figure = () => s1(z.number().int().min(0));
const title = () => s0(z.string().max(1000).nullable());

const decisionRow = z.strictObject({
  recordId: s0(z.uuid()),
  reference: s0(z.string().max(200).nullable()),
  titleEn: title(),
  titleAr: title(),
  category: s0(z.enum(DECISION_CATEGORIES)),
  dueDate: s0(z.iso.date()),
  /** Working days past the due date; 0 while it is not late. */
  daysLate: figure(),
  declaredSlipDays: figure(),
  criticalToHandover: s0(z.boolean()),
  link: s0(z.string().max(500)),
});

export const decisionWidgetSchema = z.strictObject({
  open: figure(),
  overdue: figure(),
  dueNext7Days: figure(),
  oldestOverdueDays: figure(),
  maxDeclaredSlipDays: figure(),
  /** The earliest due date first, so the late ones lead. */
  items: z.array(decisionRow).max(DECISION_WIDGET_LIMIT),
  /** More open decisions of the caller's wait than are listed. */
  hasMore: s0(z.boolean()),
});
export type DecisionWidget = z.infer<typeof decisionWidgetSchema>;
