import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import { NORMALISATION_KINDS } from '../../../platform/database/schema/index.js';
import { BASE, common, problem, tags } from '../tendering.contract.js';

/** What a person may enter. An arithmetic correction is the system's own, never typed in. */
export const ENTERED_KINDS = NORMALISATION_KINDS.filter((kind) => kind !== 'arithmetic_correction');

export const addNormalisationSchema = z.strictObject({
  kind: z.enum(ENTERED_KINDS),
  /** Minor units, signed, never zero: a negative amount takes away from the total. */
  amountMinor: z.string().regex(/^-?[1-9]\d{0,14}$/),
  /** Why. Read by the price side only, so it may name amounts. */
  note: z.string().trim().min(1).max(1000),
  itemId: z.uuid().optional(),
});
export type AddNormalisationRequest = z.infer<typeof addNormalisationSchema>;

/** No amount and no words: the answer is kept for replay outside the price tables. */
export const normalisationCreatedSchema = z.object({ id: z.uuid() });
export type NormalisationCreated = z.infer<typeof normalisationCreatedSchema>;

export const addNormalisationRoute = defineRoute({
  operationId: 'addTenderBidNormalisation',
  method: 'post',
  path: `${BASE}/{tenderId}/bids/{bidId}/normalisations`,
  summary: 'Adjust an opened bid so that bids compare like with like; the bid itself never changes',
  tags,
  idempotency: 'required',
  request: { body: addNormalisationSchema },
  responses: {
    201: { description: 'The adjustment was recorded.', schema: normalisationCreatedSchema },
    400: problem('VALIDATION_FAILED, IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('IDEMPOTENCY_IN_PROGRESS.'),
    422: problem('BID_SEALED or STAGE_GATE_CLOSED.'),
    ...common,
  },
});
