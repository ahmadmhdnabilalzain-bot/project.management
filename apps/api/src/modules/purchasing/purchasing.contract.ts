import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import {
  CLOSED_HOW,
  LINE_MATERIALS,
  ORDER_MATERIALS,
  ORDER_STATUSES,
  REQUISITION_STATUSES,
  SUPPLIER_STATUSES,
} from './vocabulary.js';
import { note, printable, quantity, unitPriceMinor } from './purchasing.fields.js';

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;
export const MAX_LINES = 200;

export const idSchema = z.uuid();

export const listQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(600).optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

const supplierFields = {
  name: printable(200),
  tradeLicenceNumber: printable(60).nullable().default(null),
  licenceExpiresOn: z.iso.date().nullable().default(null),
  taxNumber: printable(30).nullable().default(null),
};
export const createSupplierSchema = z.strictObject(supplierFields);
export type CreateSupplier = z.infer<typeof createSupplierSchema>;
export const changeSupplierSchema = z
  .strictObject({
    name: supplierFields.name.optional(),
    tradeLicenceNumber: printable(60).nullable().optional(),
    licenceExpiresOn: z.iso.date().nullable().optional(),
    taxNumber: printable(30).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required');
export type ChangeSupplier = z.infer<typeof changeSupplierSchema>;

/** The approver's note: absent keeps the one there is, null takes it away. */
export const approveSupplierSchema = z.strictObject({
  note: printable(500).nullable().optional(),
});
export type ApproveSupplier = z.infer<typeof approveSupplierSchema>;

const requisitionLine = z.strictObject({
  description: printable(500),
  unit: printable(20),
  quantity,
});
export const requisitionSchema = z.strictObject({
  neededBy: z.iso.date(),
  purpose: printable(500),
  lines: z.array(requisitionLine).min(1).max(MAX_LINES),
});
export type RequisitionInput = z.infer<typeof requisitionSchema>;

const orderLine = z.strictObject({
  requisitionLineId: z.uuid(),
  quantity,
  unitPriceMinor,
  /** The approved material submittal the line is bought against (PU-9). */
  submittalId: z.uuid().nullable().default(null),
});
export const orderSchema = z.strictObject({
  supplierId: z.uuid(),
  paymentTerms: printable(500),
  deliveryDate: z.iso.date(),
  deliveryPlace: printable(200),
  lines: z
    .array(orderLine)
    .min(1)
    .max(MAX_LINES)
    .refine(
      (lines) => new Set(lines.map((line) => line.requisitionLineId)).size === lines.length,
      'a requisition line is on one line of an order',
    ),
});
export type OrderInput = z.infer<typeof orderSchema>;

export const reasonSchema = z.strictObject({ reason: note });
export const waiverSchema = z.strictObject({
  lineNo: z.number().int().min(1).max(MAX_LINES),
  reason: note,
});
export type WaiverInput = z.infer<typeof waiverSchema>;
export const noBodySchema = z.strictObject({}).optional();

const approval = {
  createdBy: z.uuid(),
  preparedBy: z.uuid(),
  submittedBy: z.uuid().nullable(),
  approvedBy: z.uuid().nullable(),
  approvedAt: z.iso.datetime().nullable(),
  decisionNote: z.string().nullable(),
  /** Send it back in `If-Match` (also in the `ETag` header). */
  rowVersion: z.number().int(),
};

export const supplierSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  tradeLicenceNumber: z.string().nullable(),
  licenceExpiresOn: z.iso.date().nullable(),
  taxNumber: z.string().nullable(),
  status: z.enum(SUPPLIER_STATUSES),
  /** The approver's limit or condition (R-21). */
  approvalNote: z.string().nullable(),
  rowVersion: z.number().int(),
});
export type Supplier = z.infer<typeof supplierSchema>;

export const requisitionSummarySchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  neededBy: z.iso.date(),
  purpose: z.string(),
  status: z.enum(REQUISITION_STATUSES),
  /** `ordered`: closed by its last order being issued, and open again if that is cancelled. */
  closedHow: z.enum(CLOSED_HOW).nullable(),
  ...approval,
});
export type RequisitionSummary = z.infer<typeof requisitionSummarySchema>;
export const requisitionDetailSchema = requisitionSummarySchema.extend({
  lines: z.array(
    z.strictObject({
      id: z.uuid(),
      lineNo: z.number().int(),
      description: z.string(),
      unit: z.string(),
      quantity: z.string(),
      /** What live orders of the company already take. */
      ordered: z.string(),
    }),
  ),
});
export type RequisitionDetail = z.infer<typeof requisitionDetailSchema>;

export const orderSummarySchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  supplierId: z.uuid(),
  currency: z.string(),
  paymentTerms: z.string(),
  deliveryDate: z.iso.date(),
  deliveryPlace: z.string(),
  status: z.enum(ORDER_STATUSES),
  issuedAt: z.iso.datetime().nullable(),
  ...approval,
  /**
   * `held`: a line has no approved material and no waiver, so the order is not issued (PU-9). The
   * approval is of the company's material submittal, not checked item by item: a screen says so.
   */
  materialApproval: z.enum(ORDER_MATERIALS),
});
export type OrderSummary = z.infer<typeof orderSummarySchema>;
export const orderDetailSchema = orderSummarySchema.extend({
  /** The supplier's approval note, as it stands now (R-21). */
  supplierNote: z.string().nullable(),
  /** In fils. Absent for a caller who does not see prices (PU-5), as are the line prices. */
  totalMinor: z.number().int().optional(),
  lines: z.array(
    z.strictObject({
      lineNo: z.number().int(),
      requisitionLineId: z.uuid(),
      description: z.string(),
      unit: z.string(),
      quantity: z.string(),
      unitPriceMinor: z.number().int().optional(),
      amountMinor: z.number().int().optional(),
      submittalId: z.uuid().nullable(),
      material: z.enum(LINE_MATERIALS),
      waiver: z.strictObject({ by: z.uuid(), at: z.iso.datetime(), reason: z.string() }).nullable(),
    }),
  ),
  /** Every waiver ever given on the order, oldest first, those a return has ended included. */
  waiverHistory: z.array(
    z.strictObject({
      lineNo: z.number().int(),
      by: z.uuid(),
      at: z.iso.datetime(),
      reason: z.string(),
    }),
  ),
});
export type OrderDetail = z.infer<typeof orderDetailSchema>;

const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    data: z.array(item),
    page: z.strictObject({ limit: z.int(), nextCursor: z.string().nullable() }),
  });

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['purchasing'];
const BASE = '/v1/projects/{projectId}/purchasing';
export const SUPPLIERS_PATH = `${BASE}/suppliers`;
export const REQUISITIONS_PATH = `${BASE}/requisitions`;
export const ORDERS_PATH = `${BASE}/orders`;

const missing = { 404: problem('No such record among your company’s own.') };
const versioned = { 409: problem('STALE_VERSION.'), 428: problem('PRECONDITION_REQUIRED.') };
const rules = {
  422: problem(
    'PURCHASE_STATE_INVALID, PURCHASE_SECOND_PERSON_REQUIRED, ' +
      'PURCHASE_ORDER_EXCEEDS_REQUISITION, PURCHASE_SUPPLIER_NOT_ALLOWED or REFERENCE_INVALID.',
  ),
};

/** A step of a requisition or an order: `POST {record}/{verb}`. */
const commandRoute = (path: string, verb: string, name: string, text: string, detail: z.ZodType) =>
  defineRoute({
    operationId: `${verb}${name}`,
    method: 'post',
    path: `${path}/{recordId}/${verb}`,
    summary: `${text} (If-Match required)`,
    tags,
    responses: {
      200: { description: 'Done.', schema: detail },
      ...missing,
      ...versioned,
      ...rules,
    },
  });

function recordRoutes(
  path: string,
  name: string,
  what: string,
  summary: z.ZodType,
  detail: z.ZodType,
) {
  const item = `${path}/{recordId}`;
  return {
    list: defineRoute({
      operationId: `list${name}s`,
      method: 'get',
      path,
      summary: `Your company’s ${what}, newest first (keyset pagination)`,
      tags,
      responses: {
        200: { description: 'A page.', schema: page(summary) },
        400: problem('VALIDATION_FAILED, including CURSOR_INVALID.'),
      },
    }),
    get: defineRoute({
      operationId: `get${name}`,
      method: 'get',
      path: item,
      summary: `One of your company’s ${what} with its lines`,
      tags,
      responses: { 200: { description: 'The record.', schema: detail }, ...missing },
    }),
    create: defineRoute({
      operationId: `create${name}`,
      method: 'post',
      path,
      summary: `Add to your company’s ${what} (Idempotency-Key required)`,
      tags,
      responses: { 201: { description: 'A draft.', schema: detail }, ...rules },
    }),
    change: defineRoute({
      operationId: `change${name}`,
      method: 'patch',
      path: item,
      summary: 'Replace what a draft says, lines included (If-Match required)',
      tags,
      responses: {
        200: { description: 'Changed.', schema: detail },
        ...missing,
        ...versioned,
        ...rules,
      },
    }),
    submit: commandRoute(path, 'submit', name, 'Send for approval', detail),
    approve: commandRoute(path, 'approve', name, 'Approve, as a second person', detail),
    sendBack: commandRoute(path, 'return', name, 'Send back to draft with a reason', detail),
    cancel: commandRoute(path, 'cancel', name, 'Cancel with a reason', detail),
    close: commandRoute(path, 'close', name, 'Close with a reason', detail),
  };
}

export const requisitionRoutes = recordRoutes(
  REQUISITIONS_PATH,
  'Requisition',
  'requisitions',
  requisitionSummarySchema,
  requisitionDetailSchema,
);

export const orderRoutes = {
  ...recordRoutes(ORDERS_PATH, 'PurchaseOrder', 'orders', orderSummarySchema, orderDetailSchema),
  issue: commandRoute(
    ORDERS_PATH,
    'issue',
    'PurchaseOrder',
    'Issue an approved order to its supplier',
    orderDetailSchema,
  ),
  waiveMaterial: commandRoute(
    ORDERS_PATH,
    'waive-material-approval',
    'PurchaseOrder',
    'As approver, waive the material hold of one line, with a reason',
    orderDetailSchema,
  ),
};

export const supplierRoutes = {
  list: defineRoute({
    operationId: 'listSuppliers',
    method: 'get',
    path: SUPPLIERS_PATH,
    summary: 'Your company’s suppliers, newest first (keyset pagination)',
    tags,
    responses: {
      200: { description: 'A page.', schema: page(supplierSchema) },
      400: problem('VALIDATION_FAILED, including CURSOR_INVALID.'),
    },
  }),
  create: defineRoute({
    operationId: 'createSupplier',
    method: 'post',
    path: SUPPLIERS_PATH,
    summary: 'Record a supplier (Idempotency-Key required)',
    tags,
    responses: { 201: { description: 'Recorded.', schema: supplierSchema } },
  }),
  change: defineRoute({
    operationId: 'changeSupplier',
    method: 'patch',
    path: `${SUPPLIERS_PATH}/{recordId}`,
    summary: 'Change a supplier’s details, which asks for a new approval (If-Match required)',
    tags,
    responses: {
      200: { description: 'Changed.', schema: supplierSchema },
      ...missing,
      ...versioned,
      ...rules,
    },
  }),
  approve: commandRoute(
    SUPPLIERS_PATH,
    'approve',
    'Supplier',
    'Approve a supplier, with or without conditions',
    supplierSchema,
  ),
  suspend: commandRoute(
    SUPPLIERS_PATH,
    'suspend',
    'Supplier',
    'Suspend a supplier',
    supplierSchema,
  ),
  end: commandRoute(
    SUPPLIERS_PATH,
    'end',
    'Supplier',
    'End a supplier for good: it is approved and ordered from no more',
    supplierSchema,
  ),
};

/** Every route of purchasing, for the published API description. */
export const PURCHASING_ROUTES = [
  ...Object.values(requisitionRoutes),
  ...Object.values(orderRoutes),
  ...Object.values(supplierRoutes),
];
