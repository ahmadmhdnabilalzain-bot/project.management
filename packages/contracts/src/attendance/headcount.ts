import { z } from 'zod';
import { defineRoute } from '../route-contract.js';

/**
 * How many people are on a project, by company and trade, for any party that may see counts. The
 * shape has no field that can hold a person: no name, no worker id, no assignment id.
 */

const count = z.number().int().positive();
/** Null: the number may not be shown. It is never zero instead. */
const published = count.nullable();
const presence = { onSiteNow: published, presentToday: published };
const own = z.number().int().nonnegative();

export const headcountSchema = z.strictObject({
  /** The project day counted (UAE calendar). */
  day: z.iso.date(),
  companies: z.array(
    z.strictObject({
      organisationId: z.uuid(),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
      deployed: count,
      ...presence,
      /** `tradeCode` null is "other trades". */
      trades: z.array(
        z.strictObject({
          tradeCode: z.string().nullable(),
          nameEn: z.string().nullable(),
          nameAr: z.string().nullable(),
          deployed: count,
        }),
      ),
    }),
  ),
  /** The companies without a line of their own, together, when that may be published. */
  others: z.strictObject({ deployed: count, ...presence }).nullable(),
  /** Presence totals are the sums of the published lines, so they hide nothing back. */
  total: z.strictObject({ deployed: z.number().int().nonnegative(), ...presence }),
  /** People are left out of the total; their number is never given. */
  incomplete: z.boolean(),
  /** The instant of every presence number of other companies: the last full quarter hour. */
  asOf: z.iso.datetime(),
  /** Some presence numbers are left out of the totals. */
  presenceIncomplete: z.boolean(),
  /** The caller's own workers: live and exact, and not to be added to the published numbers. */
  own: z.strictObject({ onSiteNow: own, presentToday: own }),
});
export type Headcount = z.infer<typeof headcountSchema>;

export const headcountRoute = defineRoute({
  operationId: 'getProjectHeadcount',
  method: 'get',
  path: '/v1/projects/{projectId}/attendance/headcount',
  summary: 'People deployed, on site and present today by company. Small counts are hidden',
  tags: ['attendance'],
  responses: { 200: { description: 'The counts.', schema: headcountSchema } },
});
