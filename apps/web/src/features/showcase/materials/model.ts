/**
 * The records of the materials area as `data/*.yaml` holds them. The loader adds a `*_date` beside
 * every `*_day`, counted from today in the UAE.
 */
import { z } from 'zod';

export const CATEGORIES = [
  'floors',
  'walls_ceilings',
  'structure',
  'facade_roof',
  'services',
  'fire',
  'doors',
] as const;

/** What a material's submittal says about it; without one it is still to be submitted. */
export const MATERIAL_STATUSES = [
  'approved',
  'approved_with_comments',
  'in_review',
  'returned',
  'revise',
  'rejected',
  'to_be_submitted',
] as const;

export const INSPECTIONS = [
  'accepted',
  'accepted_with_remarks',
  'refused_partial',
  'refused',
  'pending',
] as const;

export const STAGES = ['ordered', 'factory_test', 'shipped', 'due_on_site'] as const;

const materialSchema = z.object({
  id: z.string(),
  ref: z.string(),
  name: z.string(),
  name_ar: z.string(),
  category: z.enum(CATEGORIES),
  picture: z.string(),
  maker: z.string(),
  model: z.string(),
  spec_section: z.string(),
  spec_title: z.string(),
  used_in: z.string(),
  used_in_ar: z.string(),
  supplier_company: z.string(),
  responsible_company: z.string(),
  reviewer_company: z.string(),
  /** The id of its submittal in the example data (file 03), which holds number, state and dates. */
  submittal: z.string().nullable(),
  note: z.string().nullable(),
  note_ar: z.string().nullable(),
  /** What the developer still has to choose on an item whose product is approved. */
  open_choice: z.string().optional(),
  open_choice_ar: z.string().optional(),
  properties: z.array(
    z.object({ label: z.string(), value: z.string(), value_ar: z.string().optional() }),
  ),
  certificates: z.array(
    z.object({
      title: z.string(),
      title_ar: z.string(),
      number: z.string(),
      /** The test standard, by number only. */
      standard: z.string(),
      issued_date: z.string(),
      lab_company: z.string(),
    }),
  ),
});

const checkSchema = z.object({
  id: z.string(),
  material: z.string(),
  location: z.string(),
  location_ar: z.string(),
  checked_by: z.string(),
  checked_date: z.string(),
  result: z.enum(['matches', 'differs']),
  note: z.string(),
  note_ar: z.string(),
  installed_picture: z.string(),
});

const deliverySchema = z.object({
  id: z.string(),
  material: z.string(),
  delivery_note_no: z.string().nullable(),
  supplier_company: z.string(),
  buyer_company: z.string(),
  due_day: z.number(),
  due_date: z.string(),
  received_day: z.number().nullable(),
  unit: z.string(),
  ordered_qty: z.number(),
  delivered_qty: z.number().nullable(),
  refused_qty: z.number(),
  inspection: z.enum(INSPECTIONS).nullable(),
  inspection_no: z.string().nullable(),
  /** The record of that inspection in the quality area. */
  inspection_record: z.string().nullable(),
  remark: z.string().nullable(),
  remark_ar: z.string().nullable(),
  storage_place: z.string().nullable(),
  unit_price_aed: z.number(),
});

const stockSchema = z.object({
  id: z.string(),
  material: z.string(),
  holder_company: z.string(),
  unit: z.string(),
  on_hand: z.number(),
  minimum: z.number(),
  used_per_week: z.number(),
  storage_place: z.string(),
});

const longLeadSchema = z.object({
  id: z.string(),
  name: z.string(),
  name_ar: z.string(),
  picture: z.string(),
  quantity: z.string(),
  quantity_ar: z.string(),
  supplier_company: z.string(),
  responsible_company: z.string(),
  stages: z.array(
    z.object({ key: z.enum(STAGES), day: z.number(), date: z.string(), done: z.boolean() }),
  ),
  needed_day: z.number(),
  needed_date: z.string(),
  note: z.string(),
  note_ar: z.string(),
});

/** What this area reads of a submittal in file 03. */
export const submittalsFileSchema = z.object({
  submittals: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      title: z.string(),
      revision: z.number(),
      status: z.string(),
      review_code: z.enum(['A', 'B', 'C', 'D']).nullish(),
      submitted_date: z.string().optional(),
      answered_date: z.string().optional(),
    }),
  ),
});

export const materialsFileSchema = z.object({
  materials: z.array(materialSchema),
  checks: z.array(checkSchema),
});

export const deliveriesFileSchema = z.object({
  deliveries: z.array(deliverySchema),
  stock: z.array(stockSchema),
  long_lead: z.array(longLeadSchema),
});

export type Submittal = z.infer<typeof submittalsFileSchema>['submittals'][number];
export type Material = z.infer<typeof materialSchema> & {
  readonly status: (typeof MATERIAL_STATUSES)[number];
  readonly record: Submittal | undefined;
};
export type Delivery = z.infer<typeof deliverySchema>;
export type StockLine = z.infer<typeof stockSchema>;
export type LongLead = z.infer<typeof longLeadSchema>;
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number];
