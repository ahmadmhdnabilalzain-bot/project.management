import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import {
  OPENING_KINDS,
  OPENING_STATUSES,
} from '../../../platform/database/schema/tendering/openings.js';
import { BASE, common, problem, tags } from '../tendering.contract.js';

export const openingSchema = z.object({
  id: z.uuid(),
  envelopeKind: z.enum(OPENING_KINDS),
  status: z.enum(OPENING_STATUSES),
  quorumRequired: z.number().int(),
  confirmations: z.array(
    z.object({ userId: z.uuid(), role: z.string(), confirmedAt: z.iso.datetime() }),
  ),
});
export type OpeningResponse = z.infer<typeof openingSchema>;

export const startOpeningSchema = z.strictObject({ envelopeKind: z.enum(OPENING_KINDS) });
export type StartOpeningRequest = z.infer<typeof startOpeningSchema>;

const ok = { description: 'The opening and who has confirmed it.', schema: openingSchema };
const PATH = `${BASE}/{tenderId}/openings`;

export const startOpeningRoute = defineRoute({
  operationId: 'startTenderOpening',
  method: 'post',
  path: PATH,
  summary: 'Start the opening of a closed tender, or return the one already started',
  tags,
  idempotency: 'required',
  request: { body: startOpeningSchema },
  responses: {
    200: ok,
    400: problem('VALIDATION_FAILED, IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('IDEMPOTENCY_IN_PROGRESS.'),
    422: problem('OPENING_TOO_EARLY.'),
    ...common,
  },
});

export const getOpeningRoute = defineRoute({
  operationId: 'getTenderOpening',
  method: 'get',
  path: `${PATH}/{openingId}`,
  summary: 'One opening and who has confirmed it',
  tags,
  responses: { 200: ok, ...common },
});

export const confirmOpeningRoute = defineRoute({
  operationId: 'confirmTenderOpening',
  method: 'post',
  path: `${PATH}/{openingId}/confirmations`,
  summary: 'Confirm an opening with a fresh sign-in; one person counts once',
  tags,
  idempotency: 'required',
  responses: {
    200: ok,
    400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('IDEMPOTENCY_IN_PROGRESS.'),
    ...common,
    401: problem('Not signed in, or STEP_UP_REQUIRED.'),
  },
});
