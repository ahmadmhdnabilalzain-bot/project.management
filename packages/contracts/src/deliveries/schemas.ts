/**
 * The delivery log (design `docs/design/deliveries-and-site-stock.md` §2 and §3): one delivery note
 * with its lines. Quantities only; nothing here holds a price (DS-3, R7).
 */
import { z } from 'zod';
import { inspectionNodeSchema } from '../quality/inspections.js';
import { LIST_CURSOR_MAX } from '../route-contract.js';
import { typedLine } from '../typed-line.js';
import { lineInspectionSchema } from './stock.js';

export const DELIVERY_STATUSES = ['expected', 'received', 'cancelled'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** Where one material of a delivery stands (design §3.1). Later slices move a line on. */
export const DELIVERY_LINE_STATES = [
  'expected',
  'received',
  'awaiting_inspection',
  'inspected_unlinked',
  'accepted',
  'quarantined',
  'returned',
  'scrapped',
  'cancelled',
] as const;
export type DeliveryLineState = (typeof DELIVERY_LINE_STATES)[number];

export const DELIVERY_LINES_MAX = 50;
const DESCRIPTION_MAX = 200;
const UNIT_MAX = 20;
/** Note, order and batch numbers as a supplier writes them. */
const NUMBER_MAX = 60;
const REASON_MAX = 300;
const QUANTITY_MAX = 999_999_999;
const QUANTITY_STEP = 0.001;
const PAGE_MAX = 100;
const PAGE_DEFAULT = 50;
/** A received quantity above the expected one by more than this is flagged, never refused (DR-2). */
export const OVER_DELIVERY_TOLERANCE = 0.05;

const day = z.iso.date();
/** Three decimals, as the database stores it (`numeric(18,3)`). */
const quantity = z.number().positive().max(QUANTITY_MAX).multipleOf(QUANTITY_STEP);

export const deliveryLineInputSchema = z.strictObject({
  description: typedLine(DESCRIPTION_MAX),
  uom: typedLine(UNIT_MAX),
  expectedQty: quantity,
  /** An approved material submittal the caller may pick; absent when there is none (DS-2). */
  materialSubmittalId: z.uuid().optional(),
});
export type DeliveryLineInput = z.infer<typeof deliveryLineInputSchema>;

const fields = {
  supplierName: typedLine(DESCRIPTION_MAX),
  /** The work package the goods are for (DR-1). */
  wbsNodeId: z.uuid(),
  /** A company on record only whose goods these are; absent for the caller's own (L-061). */
  holderOrgId: z.uuid().optional(),
  deliveryNoteNo: typedLine(NUMBER_MAX).optional(),
  /** The purchase order's number as written on the note. Text only: the order itself is money. */
  poRef: typedLine(NUMBER_MAX).optional(),
  expectedOn: day,
  lines: z.array(deliveryLineInputSchema).min(1).max(DELIVERY_LINES_MAX),
};

export const createDeliveryRequestSchema = z.strictObject(fields);
export type CreateDeliveryRequest = z.infer<typeof createDeliveryRequestSchema>;

/**
 * A line of a change. The lines are replaced whole, so a link the editor may not see, or may no
 * longer pick, is kept by naming the line that carries it.
 */
export const deliveryLineChangeSchema = deliveryLineInputSchema
  .extend({ keepMaterialOf: z.uuid().optional() })
  .refine((line) => line.keepMaterialOf === undefined || line.materialSubmittalId === undefined, {
    path: ['keepMaterialOf'],
    error: 'Keep the link or name another material, not both.',
  });
export type DeliveryLineChange = z.infer<typeof deliveryLineChangeSchema>;

/** The whole expected delivery is replaced; once received or cancelled it is not changed. */
export const putDeliveryRequestSchema = z.strictObject({
  ...fields,
  lines: z.array(deliveryLineChangeSchema).min(1).max(DELIVERY_LINES_MAX),
});
export type PutDeliveryRequest = z.infer<typeof putDeliveryRequestSchema>;

export const receiveDeliveryRequestSchema = z.strictObject({
  /** Every line of the delivery, once. */
  lines: z
    .array(
      z.strictObject({
        lineId: z.uuid(),
        receivedQty: quantity,
        batchNo: typedLine(NUMBER_MAX).optional(),
      }),
    )
    .min(1)
    .max(DELIVERY_LINES_MAX),
  deliveryNoteNo: typedLine(NUMBER_MAX).optional(),
});
export type ReceiveDeliveryRequest = z.infer<typeof receiveDeliveryRequestSchema>;

export const cancelDeliveryRequestSchema = z.strictObject({ reason: typedLine(REASON_MAX) });
export type CancelDeliveryRequest = z.infer<typeof cancelDeliveryRequestSchema>;

/** The submittal a line names, as far as this reader may know it (DR-3). */
export const deliveryMaterialSchema = z.object({
  /** `null` when the reader may not view the submittal: it then shows as restricted. */
  submittal: z
    .object({
      id: z.uuid(),
      ref: z.string().nullable(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
    })
    .nullable(),
});

export const deliveryLineSchema = z.object({
  id: z.uuid(),
  lineNo: z.number().int(),
  description: z.string(),
  uom: z.string(),
  expectedQty: z.number(),
  receivedQty: z.number().nullable(),
  overDelivered: z.boolean(),
  batchNo: z.string().nullable(),
  state: z.enum(DELIVERY_LINE_STATES),
  /** `null` when no material is linked: the screen warns "no approved submittal". */
  material: deliveryMaterialSchema.nullable(),
  /** The material inspection that decides whether the goods enter stock. */
  inspection: lineInspectionSchema.nullable(),
});
export type DeliveryLine = z.infer<typeof deliveryLineSchema>;

export const deliverySummarySchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  supplierName: z.string(),
  holderOrgId: z.uuid(),
  holderName: z.string(),
  expectedOn: day,
  receivedOn: day.nullable(),
  status: z.enum(DELIVERY_STATUSES),
  /** Still expected after its day, in the UAE calendar. Computed when read, never stored. */
  late: z.boolean(),
  lineCount: z.number().int(),
  /** Lines with no linked material submittal. */
  unlinkedCount: z.number().int(),
});
export type DeliverySummary = z.infer<typeof deliverySummarySchema>;

export const deliverySchema = deliverySummarySchema.extend({
  wbsNodeId: z.uuid(),
  deliveryNoteNo: z.string().nullable(),
  poRef: z.string().nullable(),
  cancelReason: z.string().nullable(),
  lines: z.array(deliveryLineSchema),
  rowVersion: z.number().int(),
  /** Whether the caller may change, receive or cancel it. */
  canEdit: z.boolean(),
  /** The caller may link an inspection or dispose of quarantined goods: theirs, and received. */
  canInspect: z.boolean(),
});
export type Delivery = z.infer<typeof deliverySchema>;

export const deliveryListSchema = z.object({
  items: z.array(deliverySummarySchema),
  nextCursor: z.string().nullable(),
});
export type DeliveryList = z.infer<typeof deliveryListSchema>;

export const listDeliveriesQuerySchema = z.strictObject({
  status: z.enum(DELIVERY_STATUSES).optional(),
  late: z.stringbool().optional(),
  holderOrgId: z.uuid().optional(),
  /** A package or any node of the work tree: what stands on it or under it. */
  packageId: z.uuid().optional(),
  /** The expected day, both ends included. */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** `unlinked`: some line names no approved material. `linked`: every line names one. */
  approvalState: z.enum(['linked', 'unlinked']).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;

/** What the delivery form offers the caller. */
export const deliveryChoicesSchema = z.object({
  mayCreate: z.boolean(),
  workPackages: z.array(inspectionNodeSchema),
  /** Companies on record only whose goods the caller may record. */
  holders: z.array(
    z.object({ orgId: z.uuid(), nameEn: z.string(), nameAr: z.string().nullable() }),
  ),
  /** What the register can be narrowed to: only what the caller's own list holds. */
  register: z.object({
    holders: z.array(
      z.object({ orgId: z.uuid(), nameEn: z.string(), nameAr: z.string().nullable() }),
    ),
    workPackages: z.array(inspectionNodeSchema),
  }),
  materialSubmittals: z.array(
    z.object({
      id: z.uuid(),
      ref: z.string().nullable(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
    }),
  ),
});
export type DeliveryChoices = z.infer<typeof deliveryChoicesSchema>;
