import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { deliveryChoicesSchema, deliveryListSchema, deliverySchema } from './schemas.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const BASE = '/v1/projects/{projectId}/deliveries';
const ONE = `${BASE}/{deliveryId}`;
const tags = ['deliveries'];
const one = { description: 'The delivery', schema: deliverySchema };
const written = {
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: problem('No such delivery or project for this caller'),
  409: problem('`STALE_VERSION`, or the same request is in progress'),
  422: problem(
    'DELIVERY_NOT_EXPECTED, DELIVERY_NOTE_REQUIRED, DELIVERY_LINES_MISMATCH, REFERENCE_INVALID, MONEY_IN_TEXT or IDEMPOTENCY_KEY_REUSED.',
  ),
};
const changed = { ...written, 428: problem('`If-Match` is missing.') };

export const listDeliveriesRoute = defineRoute({
  operationId: 'listDeliveries',
  method: 'get',
  path: BASE,
  summary: 'Delivery log of a project',
  tags,
  responses: {
    200: { description: 'A page, newest first', schema: deliveryListSchema },
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getDeliveryChoicesRoute = defineRoute({
  operationId: 'getDeliveryChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/delivery-choices',
  summary: 'What the delivery form offers the caller',
  tags,
  responses: {
    200: { description: 'The choices', schema: deliveryChoicesSchema },
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getDeliveryRoute = defineRoute({
  operationId: 'getDelivery',
  method: 'get',
  path: ONE,
  summary: 'One delivery with its lines',
  tags,
  responses: {
    200: one,
    403: problem('Not allowed'),
    404: problem('No such delivery for this caller'),
  },
});

export const createDeliveryRoute = defineRoute({
  operationId: 'createDelivery',
  method: 'post',
  path: BASE,
  summary: 'Record an expected delivery',
  tags,
  responses: { 201: one, ...written },
});

export const putDeliveryRoute = defineRoute({
  operationId: 'putDelivery',
  method: 'put',
  path: ONE,
  summary: 'Change a delivery that is still expected',
  tags,
  responses: { 200: one, ...changed },
});

export const receiveDeliveryRoute = defineRoute({
  operationId: 'receiveDelivery',
  method: 'post',
  path: `${ONE}/receive`,
  summary: 'Record what arrived',
  tags,
  responses: { 200: one, ...changed },
});

export const cancelDeliveryRoute = defineRoute({
  operationId: 'cancelDelivery',
  method: 'post',
  path: `${ONE}/cancel`,
  summary: 'Cancel an expected delivery',
  tags,
  responses: { 200: one, ...changed },
});

export const DELIVERY_ROUTES = [
  listDeliveriesRoute,
  getDeliveryChoicesRoute,
  getDeliveryRoute,
  createDeliveryRoute,
  putDeliveryRoute,
  receiveDeliveryRoute,
  cancelDeliveryRoute,
] as const;
