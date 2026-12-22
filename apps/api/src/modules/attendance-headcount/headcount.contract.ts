import { defineRoute } from '@pm/contracts';
import { z } from 'zod';

/**
 * How many people are on a project, by company and trade, for any party that may see counts. The
 * shape has no field that can hold a person: no name, no worker id, no assignment id.
 */

const count = z.number().int().positive();
export const headcountSchema = z.strictObject({
  /** The project day counted (UAE calendar). */
  day: z.iso.date(),
  companies: z.array(
    z.strictObject({
      organisationId: z.uuid(),
      deployed: count,
      /** `tradeCode` null is "other trades". */
      trades: z.array(z.strictObject({ tradeCode: z.string().nullable(), deployed: count })),
    }),
  ),
  /** The companies without a line of their own, together, when that may be published. */
  others: z.strictObject({ deployed: count }).nullable(),
  total: z.strictObject({ deployed: z.number().int().nonnegative() }),
  /** People are left out of the total; their number is never given. */
  incomplete: z.boolean(),
});
export type Headcount = z.infer<typeof headcountSchema>;

export const headcountRoute = defineRoute({
  operationId: 'getProjectHeadcount',
  method: 'get',
  path: '/v1/projects/{projectId}/attendance/headcount',
  summary: 'People deployed today by company and trade. Small counts are pooled; no person',
  tags: ['attendance'],
  responses: { 200: { description: 'The counts.', schema: headcountSchema } },
});
