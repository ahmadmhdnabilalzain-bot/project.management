import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { deliverySchema } from './schemas.js';
import {
  inspectionChoiceListSchema,
  stockBalanceListSchema,
  stockBalanceSchema,
  stockLedgerSchema,
} from './stock.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const PROJECT = '/v1/projects/{projectId}';
const LINE = `${PROJECT}/deliveries/{deliveryId}/lines/{lineId}`;
const BALANCE = `${PROJECT}/site-stock/{balanceId}`;
const deliveryTags = ['deliveries'];
const tags = ['site-stock'];
const read = {
  403: problem('Not allowed'),
  404: problem('No such record for this caller'),
};
const lineWrite = {
  200: { description: 'The delivery', schema: deliverySchema },
  400: problem('Invalid request'),
  ...read,
  409: problem('`STALE_VERSION`'),
  422: problem(
    'LINE_NOT_RECEIVED, LINE_NOT_QUARANTINED, LINE_MATERIAL_SET, INSPECTION_DOES_NOT_COVER, ' +
      'REFERENCE_INVALID, STOCK_UNIT_MISMATCH or MONEY_IN_TEXT.',
  ),
  428: problem('`If-Match` is missing.'),
};
const movement = {
  200: { description: 'The balance after the movement', schema: stockBalanceSchema },
  400: problem('Invalid request'),
  ...read,
  409: problem('The same request is in progress'),
  422: problem('STOCK_INSUFFICIENT, REFERENCE_INVALID, MONEY_IN_TEXT or IDEMPOTENCY_KEY_REUSED.'),
};

export const getInspectionChoicesForLineRoute = defineRoute({
  operationId: 'getDeliveryLineInspectionChoices',
  method: 'get',
  path: `${LINE}/inspection-choices`,
  summary: 'The material inspections a received line may be linked to',
  tags: deliveryTags,
  responses: {
    200: { description: 'The choices', schema: inspectionChoiceListSchema },
    ...read,
    422: problem('LINE_NOT_RECEIVED'),
  },
});

export const linkLineInspectionRoute = defineRoute({
  operationId: 'linkDeliveryLineInspection',
  method: 'put',
  path: `${LINE}/inspection`,
  summary: 'Link a received line to its material inspection',
  tags: deliveryTags,
  responses: lineWrite,
});

export const nameLineMaterialRoute = defineRoute({
  operationId: 'nameDeliveryLineMaterial',
  method: 'put',
  path: `${LINE}/material`,
  summary: 'Name the approved material of a received line that has none',
  tags: deliveryTags,
  responses: lineWrite,
});

export const disposeDeliveryLineRoute = defineRoute({
  operationId: 'disposeDeliveryLine',
  method: 'post',
  path: `${LINE}/dispose`,
  summary: 'Record that quarantined goods were returned or scrapped',
  tags: deliveryTags,
  responses: lineWrite,
});

export const listStockRoute = defineRoute({
  operationId: 'listSiteStock',
  method: 'get',
  path: `${PROJECT}/site-stock`,
  summary: 'Stock on site, one row per holder and approved material',
  tags,
  responses: {
    200: { description: 'A page, newest first', schema: stockBalanceListSchema },
    ...read,
  },
});

export const getStockBalanceRoute = defineRoute({
  operationId: 'getSiteStockBalance',
  method: 'get',
  path: BALANCE,
  summary: 'One balance',
  tags,
  responses: { 200: { description: 'The balance', schema: stockBalanceSchema }, ...read },
});

export const getStockLedgerRoute = defineRoute({
  operationId: 'getSiteStockLedger',
  method: 'get',
  path: `${BALANCE}/ledger`,
  summary: 'Every movement of one balance',
  tags,
  responses: { 200: { description: 'A page, newest first', schema: stockLedgerSchema }, ...read },
});

export const issueStockRoute = defineRoute({
  operationId: 'issueSiteStock',
  method: 'post',
  path: `${BALANCE}/issue`,
  summary: 'Take goods out of stock for a work package',
  tags,
  responses: movement,
});

export const adjustStockRoute = defineRoute({
  operationId: 'adjustSiteStock',
  method: 'post',
  path: `${BALANCE}/adjust`,
  summary: 'Correct the stock, with a reason',
  tags,
  responses: movement,
});

export const STOCK_ROUTES = [
  getInspectionChoicesForLineRoute,
  linkLineInspectionRoute,
  nameLineMaterialRoute,
  disposeDeliveryLineRoute,
  listStockRoute,
  getStockBalanceRoute,
  getStockLedgerRoute,
  issueStockRoute,
  adjustStockRoute,
] as const;
