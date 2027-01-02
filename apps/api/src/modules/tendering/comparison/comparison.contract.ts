import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import { BASE, common, problem, tags } from '../tendering.contract.js';

/** Money in minor units, as text: it passes what a JSON number holds exactly. */
const minor = z.string().regex(/^\d+$/);

export const comparisonSchema = z.object({
  currency: z.string().length(3),
  method: z.enum(['lowest_compliant', 'weighted']),
  /** In the order the bids were received. */
  bids: z.array(
    z.object({
      bidId: z.uuid(),
      serialNo: z.number().int(),
      bidder: z.object({ orgId: z.uuid(), nameEn: z.string(), nameAr: z.string().nullable() }),
      receivedAt: z.iso.datetime(),
      /** As the bid stated it. */
      totalMinor: minor,
      adjustments: z.array(
        z.object({
          id: z.uuid(),
          kind: z.string(),
          /** Signed. */
          amountMinor: z.string().regex(/^-?\d+$/),
          note: z.string(),
          itemId: z.uuid().nullable(),
          createdAt: z.iso.datetime(),
        }),
      ),
      /** The total with the adjustments: what ranks the bids. */
      normalisedTotalMinor: minor,
      aboveLowestMinor: minor,
      /** Null under a weighted method until the technical scores exist. */
      rank: z.number().int().nullable(),
      unpricedItemCount: z.number().int(),
      bondStatus: z.string(),
      qualifications: z.array(z.string()),
    }),
  ),
  lines: z.array(
    z.object({
      itemId: z.uuid(),
      itemNo: z.string(),
      descriptionEn: z.string().nullable(),
      descriptionAr: z.string().nullable(),
      uom: z.string(),
      quantity: z.string(),
      isProvisional: z.boolean(),
      isAlternative: z.boolean(),
      lowestRateMinor: minor.nullable(),
      offers: z.array(
        z.object({
          bidId: z.uuid(),
          unitRateMinor: minor.nullable(),
          amountMinor: minor.nullable(),
          aboveLowestMinor: minor.nullable(),
          unpricedReason: z.string().nullable(),
          flags: z.array(z.enum(['missing', 'unpriced'])),
        }),
      ),
    }),
  ),
});
export type ComparisonResponse = z.infer<typeof comparisonSchema>;

export const getComparisonRoute = defineRoute({
  operationId: 'getTenderBidComparison',
  method: 'get',
  path: `${BASE}/{tenderId}/comparison`,
  summary: 'The prices of the opened bids, line by line',
  tags,
  responses: {
    200: { description: 'The opened bids side by side.', schema: comparisonSchema },
    422: problem('BID_SEALED.'),
    ...common,
  },
});
