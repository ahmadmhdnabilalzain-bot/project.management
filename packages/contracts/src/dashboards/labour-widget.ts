import { z } from 'zod';
import { annotate } from './sensitivity.js';

/**
 * The result of W19, labour on site by company and trade (L61-WIDGET). Counts only: the shape has
 * no field that can hold a person. Small cells are folded, and small presence numbers left out, by
 * the database before they reach this shape.
 */
const id = () => annotate(z.uuid(), { sensitivity: 'S0' });
const flag = () => annotate(z.boolean(), { sensitivity: 'S0' });
const words = () => annotate(z.string(), { sensitivity: 'S1' });
const optionalWords = () => annotate(z.string().nullable(), { sensitivity: 'S1' });
const count = () => annotate(z.number().int().nonnegative(), { sensitivity: 'S1' });
/** Null: the number may not be shown. It is never zero instead. */
const published = () => annotate(z.number().int().positive().nullable(), { sensitivity: 'S1' });

/** How many companies the card lists. The total covers those left out. */
export const LABOUR_WIDGET_COMPANIES = 20;

const counts = () => ({ deployed: count(), onSiteNow: published(), presentToday: published() });

export const labourWidgetSchema = z.strictObject({
  /** The project day counted (UAE calendar). */
  day: annotate(z.iso.date(), { sensitivity: 'S1' }),
  /** The instant of the presence numbers: the last full quarter hour. */
  asOf: annotate(z.iso.datetime(), { sensitivity: 'S1' }),
  total: z.strictObject(counts()),
  /** Largest first. */
  companies: z
    .array(
      z.strictObject({
        organisationId: id(),
        nameEn: words(),
        nameAr: optionalWords(),
        ...counts(),
        /** Both names null: "other trades". */
        trades: z.array(
          z.strictObject({ nameEn: optionalWords(), nameAr: optionalWords(), deployed: count() }),
        ),
      }),
    )
    .max(LABOUR_WIDGET_COMPANIES),
  hasMore: flag(),
  /** The companies without a line of their own, together. */
  others: z.strictObject(counts()).nullable(),
  /** People are left out of the total. */
  incomplete: flag(),
  /** Some presence numbers are left out of the totals. */
  presenceIncomplete: flag(),
});
export type LabourWidget = z.infer<typeof labourWidgetSchema>;
