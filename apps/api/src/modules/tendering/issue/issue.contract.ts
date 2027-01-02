import { defineRoute } from '@pm/contracts';
import { BASE, common, problem, tags, tenderSchema } from '../tendering.contract.js';

export const issueTenderRoute = defineRoute({
  operationId: 'issueTender',
  method: 'post',
  path: `${BASE}/{tenderId}/issue`,
  summary: 'Issue a draft tender: its package is frozen (If-Match)',
  tags,
  idempotency: 'required',
  responses: {
    200: { description: 'The issued tender.', schema: tenderSchema },
    400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('STALE_VERSION or IDEMPOTENCY_IN_PROGRESS.'),
    422: problem(
      'STAGE_GATE_CLOSED, TENDER_NOT_DRAFT, TENDER_PACKAGE_EMPTY, ITEM_NOT_ISSUED_FOR_TENDER or REFERENCE_INVALID.',
    ),
    428: problem('PRECONDITION_REQUIRED.'),
    ...common,
  },
});
