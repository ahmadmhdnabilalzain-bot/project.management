import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  castingWindowCastSchema,
  castingWindowListSchema,
  castingWindowSchema,
  listCastingWindowsQuerySchema,
} from './casting-windows.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const ROWS = '/v1/projects/{projectId}/casting-windows';
const tags = ['authority-approvals'];

export const listCastingWindowsRoute = defineRoute({
  operationId: 'listCastingWindows',
  method: 'get',
  path: ROWS,
  summary: 'Until when each passed element may be cast, newest first',
  tags,
  request: { query: listCastingWindowsQuerySchema },
  responses: {
    200: { description: 'A page of windows', schema: castingWindowListSchema },
    400: problem('Invalid request'),
    403: problem('Not allowed'),
  },
});

export const recordCastingRoute = defineRoute({
  operationId: 'recordCasting',
  method: 'post',
  path: `${ROWS}/{windowId}/record-cast`,
  summary: 'Record the day an element was cast',
  tags,
  request: { body: castingWindowCastSchema },
  responses: {
    200: { description: 'The window', schema: castingWindowSchema },
    400: problem('Invalid request'),
    403: problem('Not allowed'),
    404: problem('No such window'),
    409: problem('Changed since it was read'),
    422: problem('The window no longer takes a pour'),
    428: problem('`If-Match` is missing'),
  },
});
