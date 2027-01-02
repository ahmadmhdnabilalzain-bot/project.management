import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import { BASE, common, problem, tags } from '../tendering.contract.js';

export const releaseSchema = z.strictObject({
  /** True keeps the bid's technical content from the evaluators. */
  priceFound: z.boolean(),
});
export type ReleaseRequest = z.infer<typeof releaseSchema>;

export const releaseResultSchema = z.object({ bidId: z.uuid(), priceFound: z.boolean() });
export type ReleaseResult = z.infer<typeof releaseResultSchema>;

export const technicalResponseSchema = z.object({
  tenderId: z.uuid(),
  /** In the order of receipt. */
  bids: z.array(
    z.object({
      bidId: z.uuid(),
      serialNo: z.number().int(),
      bidder: z.object({
        orgId: z.uuid(),
        nameEn: z.string().nullable(),
        nameAr: z.string().nullable(),
      }),
      /** Null until the price side has checked the content. */
      release: z.object({ priceFound: z.boolean(), releasedAt: z.iso.datetime() }).nullable(),
      /** Null where the caller may not read it (yet). */
      answers: z
        .object({
          methodStatement: z.string().nullable(),
          keyPeople: z.string().nullable(),
          durationDays: z.number().int().nullable(),
          passFail: z.array(z.object({ criterionId: z.uuid(), meets: z.boolean() })),
        })
        .nullable(),
    }),
  ),
});
export type TechnicalResponse = z.infer<typeof technicalResponseSchema>;

export const getTechnicalRoute = defineRoute({
  operationId: 'getTenderTechnicalContent',
  method: 'get',
  path: `${BASE}/{tenderId}/technical`,
  summary: 'The technical content of the opened bids; no price',
  tags,
  responses: {
    200: { description: 'The bids and what the caller may read.', schema: technicalResponseSchema },
    422: problem('BID_SEALED.'),
    ...common,
  },
});

export const releaseTechnicalRoute = defineRoute({
  operationId: 'releaseTenderBidTechnical',
  method: 'post',
  path: `${BASE}/{tenderId}/bids/{bidId}/technical-release`,
  summary: 'Record the price check of a bid, and so release it to the evaluators or keep it back',
  tags,
  idempotency: 'required',
  request: { body: releaseSchema },
  responses: {
    201: { description: 'The decision was recorded.', schema: releaseResultSchema },
    400: problem('VALIDATION_FAILED, IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('IDEMPOTENCY_IN_PROGRESS or TECHNICAL_RELEASE_DECIDED.'),
    422: problem('BID_SEALED or STAGE_GATE_CLOSED.'),
    ...common,
  },
});
