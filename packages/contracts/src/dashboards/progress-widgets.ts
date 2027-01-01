import { z } from 'zod';
import { ALERT_RULE_KEYS } from '../progress/milestones.js';
import { annotate } from './sensitivity.js';

/**
 * The results of W36 (handover countdown and timeline adherence) and W37 (delay and progress
 * alerts). Dates, days, ratios and companies only: never an amount (dashboards design, AC-U41-2).
 */
export const ALERT_WIDGET_LIMIT = 10;

const s0 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S0' });
const s1 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S1' });
const day = () => s0(z.iso.date());
const words = () => s0(z.string().max(200).nullable());
const figure = () => s1(z.number().int().nullable());

export const handoverWidgetSchema = z.strictObject({
  today: day(),
  band: s0(z.enum(['on_track', 'at_risk', 'late']).nullable()),
  adherenceBp: figure(),
  /** Null: no handover milestone yet ("date not set"), or the reader may not see milestones. */
  handover: z
    .strictObject({
      plannedDate: day(),
      forecastDate: s0(z.iso.date().nullable()),
      calendarDays: figure(),
      workingDays: figure(),
      certifiedDate: s0(z.iso.date().nullable()),
    })
    .nullable(),
  /** True when a null `handover` is a refusal, so that the screen does not say "not set". */
  handoverHidden: s0(z.boolean()),
});
export type HandoverWidget = z.infer<typeof handoverWidgetSchema>;

export const alertsWidgetSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        id: s0(z.uuid()),
        ruleKey: s0(z.enum(ALERT_RULE_KEYS)),
        severity: s0(z.enum(['watch', 'at_risk', 'missed'])),
        subjectCode: words(),
        subjectName: words(),
        company: words(),
        plannedDate: s0(z.iso.date().optional()),
        forecastDate: s0(z.iso.date().optional()),
        workingDaysLate: s1(z.number().int().optional()),
      }),
    )
    .max(ALERT_WIDGET_LIMIT),
  /** More of what the caller may see is open than is listed. */
  hasMore: s0(z.boolean()),
});
export type AlertsWidget = z.infer<typeof alertsWidgetSchema>;
