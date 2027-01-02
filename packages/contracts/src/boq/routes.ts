import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import {
  BOQ_BILL_PATH as BILL,
  BOQ_BILLS_PATH as BILLS,
  BOQ_ITEM_PATH as ITEM,
  boqProblems,
  boqTags as tags,
} from './route-parts.js';
import { boqCommentListSchema, boqCommentSchema } from './comments.js';
import {
  boqBillDetailSchema,
  boqComparisonSchema,
  boqBillListSchema,
  boqImportResultSchema,
  boqItemListSchema,
  boqItemPriceSchema,
  boqItemSchema,
  boqPriceImportResultSchema,
  boqPriceListSchema,
} from './schemas.js';

const readProblems = boqProblems.read;
const writeProblems = boqProblems.write;
const COMMENT = `${BILL}/comments/{commentId}`;

export const listBoqBillsRoute = defineRoute({
  operationId: 'listBoqBills',
  method: 'get',
  path: BILLS,
  summary: 'The bills of quantities of the caller’s company',
  tags,
  responses: { 200: { description: 'The bills.', schema: boqBillListSchema }, ...readProblems },
});

export const createBoqBillRoute = defineRoute({
  operationId: 'createBoqBill',
  method: 'post',
  path: BILLS,
  summary: 'Start a bill of quantities with an empty first revision',
  tags,
  responses: { 201: { description: 'The bill.', schema: boqBillDetailSchema }, ...writeProblems },
});

export const getBoqBillRoute = defineRoute({
  operationId: 'getBoqBill',
  method: 'get',
  path: BILL,
  summary: 'One bill with its sections',
  tags,
  responses: { 200: { description: 'The bill.', schema: boqBillDetailSchema }, ...readProblems },
});

export const listBoqItemsRoute = defineRoute({
  operationId: 'listBoqItems',
  method: 'get',
  path: `${BILL}/items`,
  summary: 'The items of a bill, a page at a time, without prices',
  tags,
  responses: { 200: { description: 'The items.', schema: boqItemListSchema }, ...readProblems },
});

export const submitBoqBillRoute = defineRoute({
  operationId: 'submitBoqBill',
  method: 'post',
  path: `${BILL}/submissions`,
  summary: 'Send the draft revision for review; its prices are frozen',
  tags,
  responses: {
    201: { description: 'The bill, sent.', schema: boqBillDetailSchema },
    ...writeProblems,
  },
});

export const createBoqRevisionRoute = defineRoute({
  operationId: 'createBoqRevision',
  method: 'post',
  path: `${BILL}/revisions`,
  summary: 'Open the next revision of a returned one, as a copy',
  tags,
  responses: { 201: { description: 'The bill.', schema: boqBillDetailSchema }, ...writeProblems },
});

export const getBoqComparisonRoute = defineRoute({
  operationId: 'getBoqComparison',
  method: 'get',
  path: `${BILL}/comparison`,
  summary: 'What changed in the items between the last two revisions the caller reads',
  tags,
  responses: { 200: { description: 'The changes.', schema: boqComparisonSchema }, ...readProblems },
});

export const listBoqCommentsRoute = defineRoute({
  operationId: 'listBoqComments',
  method: 'get',
  path: `${BILL}/comments`,
  summary: 'The comments of the bill’s review that the caller may read',
  tags,
  responses: {
    200: { description: 'The comments.', schema: boqCommentListSchema },
    ...readProblems,
  },
});

export const createBoqCommentRoute = defineRoute({
  operationId: 'createBoqComment',
  method: 'post',
  path: `${BILL}/comments`,
  summary: 'Raise a comment on the revision under review',
  tags,
  responses: { 201: { description: 'The comment.', schema: boqCommentSchema }, ...writeProblems },
});

export const putBoqCommentAnswerRoute = defineRoute({
  operationId: 'putBoqCommentAnswer',
  method: 'put',
  path: `${COMMENT}/answer`,
  summary: 'Answer a comment, by the company that owns the bill',
  tags,
  responses: { 200: { description: 'The comment.', schema: boqCommentSchema }, ...writeProblems },
});

export const putBoqCommentDecisionRoute = defineRoute({
  operationId: 'putBoqCommentDecision',
  method: 'put',
  path: `${COMMENT}/decision`,
  summary: 'Accept an answer or send it back, by the company that raised the comment',
  tags,
  responses: { 200: { description: 'The comment.', schema: boqCommentSchema }, ...writeProblems },
});

export const createBoqItemRoute = defineRoute({
  operationId: 'createBoqItem',
  method: 'post',
  path: `${BILL}/items`,
  summary: 'Add an item at the end of the bill',
  tags,
  responses: { 201: { description: 'The item.', schema: boqItemSchema }, ...writeProblems },
});

export const updateBoqItemRoute = defineRoute({
  operationId: 'updateBoqItem',
  method: 'put',
  path: ITEM,
  summary: 'Change an item (`If-Match`). A change of kind removes its price',
  tags,
  responses: { 200: { description: 'The item.', schema: boqItemSchema }, ...writeProblems },
});

export const deleteBoqItemRoute = defineRoute({
  operationId: 'deleteBoqItem',
  method: 'delete',
  path: ITEM,
  summary: 'Remove an item and its price (`If-Match`)',
  tags,
  responses: { 204: { description: 'Removed.', schema: z.never() }, ...writeProblems },
});

export const importBoqItemsRoute = defineRoute({
  operationId: 'importBoqItems',
  method: 'post',
  path: `${BILL}/import`,
  summary: 'Replace the sections and items from a file, all or nothing; prices are not read',
  tags,
  responses: {
    200: { description: 'What was loaded.', schema: boqImportResultSchema },
    ...writeProblems,
  },
});

export const listBoqPricesRoute = defineRoute({
  operationId: 'listBoqPrices',
  method: 'get',
  path: `${BILL}/prices`,
  summary: 'The prices of a bill and its total (`boq:view_price`)',
  tags,
  responses: { 200: { description: 'The prices.', schema: boqPriceListSchema }, ...readProblems },
});

export const putBoqItemPriceRoute = defineRoute({
  operationId: 'putBoqItemPrice',
  method: 'put',
  path: `${ITEM}/price`,
  summary: 'Price one item (`boq:edit_price`; `If-Match` once it has a price)',
  tags,
  responses: { 200: { description: 'The price.', schema: boqItemPriceSchema }, ...writeProblems },
});

export const importBoqPricesRoute = defineRoute({
  operationId: 'importBoqPrices',
  method: 'post',
  path: `${BILL}/prices/import`,
  summary: 'Price items from a file by item number; the file is not kept',
  tags,
  responses: {
    200: { description: 'What was priced.', schema: boqPriceImportResultSchema },
    ...writeProblems,
  },
});
