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
] as const;

export const MATERIAL_STATUSES = [
  'approved',
  'approved_with_comments',
  'in_review',
  'rejected',
  'superseded',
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
  supplier_company: z.string(),
  responsible_company: z.string(),
  reviewer_company: z.string(),
  status: z.enum(MATERIAL_STATUSES),
  replaced_by: z.string().nullable(),
  submittal_no: z.string(),
  round: z.number(),
  submitted_date: z.string(),
  decided_date: z.string().optional(),
  decided_by: z.string().nullable(),
  decision_note: z.string().nullable(),
  properties: z.array(z.object({ label: z.string(), value: z.string() })),
  certificates: z.array(
    z.object({
      title: z.string(),
      number: z.string(),
      issued_date: z.string(),
      lab_company: z.string(),
    }),
  ),
});

const checkSchema = z.object({
  id: z.string(),
  material: z.string(),
  location: z.string(),
  checked_by: z.string(),
  checked_date: z.string(),
  result: z.enum(['matches', 'differs']),
  note: z.string(),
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
  unit: z.string(),
  ordered_qty: z.number(),
  delivered_qty: z.number().nullable(),
  refused_qty: z.number(),
  inspection: z.enum(INSPECTIONS).nullable(),
  inspection_no: z.string().nullable(),
  remark: z.string().nullable(),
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
  supplier_company: z.string(),
  responsible_company: z.string(),
  stages: z.array(
    z.object({ key: z.enum(STAGES), day: z.number(), date: z.string(), done: z.boolean() }),
  ),
  needed_day: z.number(),
  needed_date: z.string(),
  note: z.string(),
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

export type Material = z.infer<typeof materialSchema>;
export type Delivery = z.infer<typeof deliverySchema>;
export type StockLine = z.infer<typeof stockSchema>;
export type LongLead = z.infer<typeof longLeadSchema>;
export type MaterialStatus = Material['status'];
