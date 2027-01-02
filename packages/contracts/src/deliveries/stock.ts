/**
 * Site stock, quantities only (design `docs/design/deliveries-and-site-stock.md` §3.3 to §3.6),
 * and the link from a received line to its material inspection. Nothing here holds money (DS-3).
 */
import { z } from 'zod';
import { LIST_CURSOR_MAX } from '../route-contract.js';
import { typedLine } from '../typed-line.js';

const REASON_MIN = 10;
const REASON_MAX = 300;
const QUANTITY_MAX = 999_999_999;
const QUANTITY_STEP = 0.001;
const PAGE_MAX = 100;
const PAGE_DEFAULT = 50;

const quantity = z.number().positive().max(QUANTITY_MAX).multipleOf(QUANTITY_STEP);
/** A balance or a movement, which may be zero or negative. */
const amountOfGoods = z.number();

export const LINE_INSPECTION_RESULTS = ['open', 'approved', 'rejected', 'cancelled'] as const;
export type LineInspectionResult = (typeof LINE_INSPECTION_RESULTS)[number];

export const lineInspectionSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string().nullable(),
  result: z.enum(LINE_INSPECTION_RESULTS),
});
export type LineInspection = z.infer<typeof lineInspectionSchema>;

/** The material inspections a received line may be linked to. */
export const inspectionChoiceListSchema = z.strictObject({
  items: z.array(lineInspectionSchema),
});
export type InspectionChoiceList = z.infer<typeof inspectionChoiceListSchema>;

export const linkInspectionRequestSchema = z.strictObject({ inspectionId: z.uuid() });
export type LinkInspectionRequest = z.infer<typeof linkInspectionRequestSchema>;

/** Names the material of a received line that was recorded without one (DR-6). */
export const lineMaterialRequestSchema = z.strictObject({ materialSubmittalId: z.uuid() });
export type LineMaterialRequest = z.infer<typeof lineMaterialRequestSchema>;

export const DISPOSITIONS = ['returned', 'scrapped'] as const;
export const disposeLineRequestSchema = z.strictObject({
  disposition: z.enum(DISPOSITIONS),
  reason: typedLine(REASON_MAX),
});
export type DisposeLineRequest = z.infer<typeof disposeLineRequestSchema>;

export const MOVEMENT_TYPES = ['receipt', 'issue', 'adjustment'] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const ADJUSTMENT_KINDS = [
  'count_correction',
  'damage_write_off',
  'returned_to_supplier',
  'found_stock',
  'issue_correction',
  'other',
] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

export const stockBalanceSchema = z.strictObject({
  id: z.uuid(),
  holderOrgId: z.uuid(),
  holderName: z.string(),
  /** `null` for a reader who may neither view nor pick the submittal. */
  material: z
    .strictObject({
      ref: z.string().nullable(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
    })
    .nullable(),
  uom: z.string(),
  onHand: amountOfGoods,
  awaitingInspection: amountOfGoods,
  quarantined: amountOfGoods,
  /** The caller's company may issue or correct this stock, and the caller has the right. */
  canIssue: z.boolean(),
  canAdjust: z.boolean(),
});
export type StockBalance = z.infer<typeof stockBalanceSchema>;

export const stockBalanceListSchema = z.strictObject({
  items: z.array(stockBalanceSchema),
  nextCursor: z.string().nullable(),
});
export type StockBalanceList = z.infer<typeof stockBalanceListSchema>;

export const stockMovementSchema = z.strictObject({
  id: z.uuid(),
  type: z.enum(MOVEMENT_TYPES),
  /** Signed: what it added to or took from the stock on hand. */
  quantity: amountOfGoods,
  occurredOn: z.iso.date(),
  /** Where an issue went. */
  wbsNodeId: z.uuid().nullable(),
  adjustmentKind: z.enum(ADJUSTMENT_KINDS).nullable(),
  reason: z.string().nullable(),
});
export type StockMovement = z.infer<typeof stockMovementSchema>;

export const stockLedgerSchema = z.strictObject({
  items: z.array(stockMovementSchema),
  nextCursor: z.string().nullable(),
});
export type StockLedger = z.infer<typeof stockLedgerSchema>;

export const stockQuerySchema = z.strictObject({
  cursor: z.string().max(LIST_CURSOR_MAX).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT),
});
export type StockQuery = z.infer<typeof stockQuerySchema>;

export const issueStockRequestSchema = z.strictObject({
  quantity,
  /** The work package the goods go to. */
  wbsNodeId: z.uuid(),
  note: typedLine(REASON_MAX).optional(),
});
export type IssueStockRequest = z.infer<typeof issueStockRequestSchema>;

export const adjustStockRequestSchema = z.strictObject({
  /** Added to the stock on hand; negative takes away. */
  delta: z
    .number()
    .min(-QUANTITY_MAX)
    .max(QUANTITY_MAX)
    .multipleOf(QUANTITY_STEP)
    .refine((value) => value !== 0, { error: 'Zero changes nothing.' }),
  kind: z.enum(ADJUSTMENT_KINDS),
  reason: typedLine(REASON_MAX).pipe(z.string().min(REASON_MIN)),
});
export type AdjustStockRequest = z.infer<typeof adjustStockRequestSchema>;
