/**
 * Wire shapes of the bill of quantities. A price appears in the price shapes only: no shape of a
 * bill, a section or an item has a field that could carry one.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/index.js';
import { typedLine } from '../typed-line.js';
import {
  BOQ_ACTIONS,
  BOQ_OUTCOMES,
  BOQ_CURRENCY,
  BOQ_DESCRIPTION_MAX,
  BOQ_FILE_MAX_BYTES,
  BOQ_ITEM_KINDS,
  BOQ_ITEM_NO_MAX,
  BOQ_ITEM_PAGE,
  BOQ_LIST_MAX,
  BOQ_MINOR_MAX,
  BOQ_REVISION_STATUSES,
  BOQ_TITLE_MAX,
  BOQ_UNIT_MAX,
} from './values.js';

const itemNo = typedLine(BOQ_ITEM_NO_MAX);
const unit = typedLine(BOQ_UNIT_MAX);
/** Controls other than a tab and a line break: the database holds no NUL, and none is seen. */
// eslint-disable-next-line no-control-regex -- the rule is what this pattern is for.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
/** Several lines, and no amount: a provisional sum written into the text belongs in the price. */
const description = moneyFreeText(
  z
    .string()
    .trim()
    .max(BOQ_DESCRIPTION_MAX)
    .refine((value) => !CONTROL.test(value), 'must not contain control characters'),
);
/** A quantity as typed: at most four decimals, never negative, never a floating number. */
const quantity = z.string().regex(/^\d{1,12}(\.\d{1,4})?$/);

export const boqBillSummarySchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  contractId: z.uuid().nullable(),
  revisionNo: z.int().min(1),
  status: z.enum(BOQ_REVISION_STATUSES),
  itemCount: z.int().min(0),
});
export type BoqBillSummary = z.infer<typeof boqBillSummarySchema>;

export const boqBillListSchema = z.strictObject({
  items: z.array(boqBillSummarySchema).max(BOQ_LIST_MAX),
  truncated: z.boolean(),
  canCreate: z.boolean(),
});
export type BoqBillList = z.infer<typeof boqBillListSchema>;

export const createBoqBillSchema = z.strictObject({
  title: typedLine(BOQ_TITLE_MAX),
  contractId: z.uuid().optional(),
});
export type CreateBoqBill = z.infer<typeof createBoqBillSchema>;

export const boqSectionSchema = z.strictObject({
  id: z.uuid(),
  parentId: z.uuid().nullable(),
  code: z.string(),
  title: z.string(),
});
export type BoqSection = z.infer<typeof boqSectionSchema>;

export const boqBillDetailSchema = boqBillSummarySchema.extend({
  sections: z.array(boqSectionSchema),
  actions: z.array(z.enum(BOQ_ACTIONS)),
  /** Why the last review came back, until the bill is sent again. */
  returned: z
    .strictObject({
      outcome: z.enum(BOQ_OUTCOMES),
      by: z.enum(['consultant', 'employer']),
      /** Null for a reader who may not have it: an employer's reason may speak of prices. */
      reason: z.string().nullable(),
    })
    .nullable(),
  /** The approval step the caller may decide now, with the outcomes it takes. */
  openStep: z
    .strictObject({
      stepId: z.uuid(),
      rowVersion: z.int().min(1),
      outcomes: z.array(z.enum(BOQ_OUTCOMES)),
    })
    .nullable(),
});
export type BoqBillDetail = z.infer<typeof boqBillDetailSchema>;

export const boqItemSchema = z.strictObject({
  id: z.uuid(),
  sectionId: z.uuid().nullable(),
  sortNo: z.int().min(1),
  itemNo: z.string(),
  descriptionEn: z.string(),
  descriptionAr: z.string(),
  unit: z.string(),
  quantity: z.string(),
  kind: z.enum(BOQ_ITEM_KINDS),
  rowVersion: z.int().min(1),
});
export type BoqItem = z.infer<typeof boqItemSchema>;

export const boqItemListSchema = z.strictObject({
  items: z.array(boqItemSchema).max(BOQ_ITEM_PAGE),
  /** The `sortNo` to ask for the next page after; `null` on the last page. */
  nextAfter: z.int().min(1).nullable(),
});
export type BoqItemList = z.infer<typeof boqItemListSchema>;

export const listBoqItemsQuerySchema = z.strictObject({
  after: z.coerce.number().int().min(0).default(0),
});

export const boqItemInputSchema = z
  .strictObject({
    sectionId: z.uuid().nullable(),
    itemNo,
    descriptionEn: description,
    descriptionAr: description,
    unit,
    quantity,
    kind: z.enum(BOQ_ITEM_KINDS),
  })
  .refine((item) => item.descriptionEn !== '' || item.descriptionAr !== '', {
    error: 'a description is needed in one language',
    path: ['descriptionEn'],
  });
export type BoqItemInput = z.infer<typeof boqItemInputSchema>;

const fileContent = z
  .base64()
  .min(1)
  .max(Math.ceil(BOQ_FILE_MAX_BYTES / 3) * 4);

export const importBoqFileSchema = z.strictObject({ contentBase64: fileContent });
export type ImportBoqFile = z.infer<typeof importBoqFileSchema>;

export const boqImportResultSchema = z.strictObject({
  sectionCount: z.int().min(0),
  itemCount: z.int().min(0),
});
export type BoqImportResult = z.infer<typeof boqImportResultSchema>;

const minor = z.int().min(0).max(BOQ_MINOR_MAX);

/** One price column for each kind: a rate for measured work, one sum for the other two. */
export const boqPriceInputSchema = z.union([
  z.strictObject({ currency: z.literal(BOQ_CURRENCY), rateMinor: minor }),
  z.strictObject({ currency: z.literal(BOQ_CURRENCY), lumpSumMinor: minor }),
]);
export type BoqPriceInput = z.infer<typeof boqPriceInputSchema>;

export const boqItemPriceSchema = z.strictObject({
  itemId: z.uuid(),
  currency: z.literal(BOQ_CURRENCY),
  rateMinor: minor.nullable(),
  lumpSumMinor: minor.nullable(),
  /** Quantity times rate, or the sum. Computed, never stored. */
  amountMinor: minor,
  /** The rate came from the item's build-up and was not typed over since. */
  fromBuildUp: z.boolean(),
  /** For `If-Match` on the next change of this price. */
  rowVersion: z.int().min(1),
  /** The price frozen when this revision was sent, beside the company's own working price. */
  agreed: z
    .strictObject({
      rateMinor: minor.nullable(),
      lumpSumMinor: minor.nullable(),
      amountMinor: minor,
    })
    .nullable(),
});
export type BoqItemPrice = z.infer<typeof boqItemPriceSchema>;

export const boqComparisonSchema = z.strictObject({
  /** Null when the caller reads one revision only: there is nothing to compare with. */
  fromRevisionNo: z.int().min(1).nullable(),
  toRevisionNo: z.int().min(1),
  changes: z.array(
    z.strictObject({
      change: z.enum(['added', 'changed', 'removed']),
      before: boqItemSchema.nullable(),
      after: boqItemSchema.nullable(),
    }),
  ),
});
export type BoqComparison = z.infer<typeof boqComparisonSchema>;
export type BoqItemChange = BoqComparison['changes'][number];

export const boqPriceListSchema = z.strictObject({
  prices: z.array(boqItemPriceSchema),
  /** Of the whole revision. A string: a total of many items may pass a safe integer. */
  totalMinor: z.string(),
  currency: z.literal(BOQ_CURRENCY),
  /**
   * What the prices and the total above are: the working prices of the company that owns the bill,
   * or, for another company, the prices as sent.
   */
  basis: z.enum(['working', 'agreed']),
  /** Of the prices as sent, beside the working ones. Null until this revision was sent. */
  agreedTotalMinor: z.string().nullable(),
});
export type BoqPriceList = z.infer<typeof boqPriceListSchema>;

export const boqPriceImportResultSchema = z.strictObject({
  priced: z.int().min(0),
  /** Numbers in the file that no item of the revision has. */
  unmatched: z.int().min(0),
});
export type BoqPriceImportResult = z.infer<typeof boqPriceImportResultSchema>;
