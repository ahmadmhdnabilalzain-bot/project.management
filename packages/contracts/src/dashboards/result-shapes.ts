import { z } from 'zod';
import { annotate } from './sensitivity.js';
import type { WidgetClass, WidgetScopeClass } from './widget-definition.js';

/**
 * Result shapes by widget class (design §2.2). Every leaf is annotated and every object
 * is strict. Shapes carry no unscoped total: a count is a count of what the viewer may see.
 *
 * Money exists only on the CON shapes, as integer minor units with a currency code
 * (ENGINEERING_STANDARDS §8). WSH and USER shapes carry no amount, no rate and no CON id
 * (RULINGS R7). Module slices refine a widget's shape and bump its `version`.
 */

const MAX_ROWS = 50;
const MAX_POINTS = 400;

const s0 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S0' });
const s1 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S1' });
const s2 = <T extends z.ZodType>(schema: T): T => annotate(schema, { sensitivity: 'S2' });

const recordId = () => s0(z.uuid());
const text = () => s0(z.string().max(200));
const code = () => s0(z.string().regex(/^[a-z][a-z0-9_.]*$/));
const calendarDate = () => s0(z.iso.date());
const figure = () => s1(z.number().int());

const STATUSES = ['ok', 'attention', 'critical'] as const;
const UNITS = ['count', 'bps', 'days', 'hours'] as const;

/** The CON-only money block. It is the only place an S2 field can appear. */
const moneyBlock = () =>
  z.strictObject({
    amountMinor: s2(z.number().int()),
    currency: s0(z.string().regex(/^[A-Z]{3}$/)),
  });

const tileFields = () => ({
  value: figure(),
  unit: s0(z.enum(UNITS)),
  delta: figure().optional(),
  status: s0(z.enum(STATUSES)).optional(),
  /** A labelled second figure, for example claimed progress next to certified (W03). */
  secondary: z.strictObject({ labelKey: code(), value: figure() }).optional(),
});

const point = () => z.strictObject({ date: calendarDate(), value: figure() });

const row = (scope: WidgetScopeClass) =>
  z.strictObject({
    recordId: recordId(),
    kind: code(),
    title: text(),
    status: code(),
    dueDate: calendarDate().optional(),
    ...(scope === 'CON' ? { money: moneyBlock() } : {}),
  });

export function resultSchemaFor(widgetClass: WidgetClass, scope: WidgetScopeClass): z.ZodType {
  switch (widgetClass) {
    case 'tile':
      return z.strictObject({
        ...tileFields(),
        ...(scope === 'CON' ? { money: moneyBlock().optional() } : {}),
      });
    case 'trend':
      return z.strictObject({
        ...tileFields(),
        series: z.array(point()).max(MAX_POINTS),
      });
    case 'chart':
      return z.strictObject({
        series: z
          .array(z.strictObject({ key: code(), points: z.array(point()).max(MAX_POINTS) }))
          .max(8),
        milestones: z
          .array(z.strictObject({ key: code(), date: calendarDate() }))
          .max(20)
          .optional(),
      });
    case 'table':
      return z.strictObject({ rows: z.array(row(scope)).max(MAX_ROWS), hasMore: s0(z.boolean()) });
    case 'list':
      return z.strictObject({ items: z.array(row(scope)).max(MAX_ROWS), hasMore: s0(z.boolean()) });
  }
}
