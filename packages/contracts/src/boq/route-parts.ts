/** What the route groups of the bill of quantities share. */
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';

// Not annotated as `ResponseContract`: that would widen every route's answer to `unknown` for a client.
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const read = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the record does not exist for the caller.'),
};

const write = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...read,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code` and `errors`.'),
};

export const boqProblems = { read, write };
export const boqTags = ['boq'];
export const BOQ_BILLS_PATH = '/v1/projects/{projectId}/boq-bills';
export const BOQ_BILL_PATH = `${BOQ_BILLS_PATH}/{billId}`;
export const BOQ_ITEM_PATH = `${BOQ_BILL_PATH}/items/{itemId}`;
