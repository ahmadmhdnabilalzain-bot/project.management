/**
 * Material inspection requests (design `docs/design/04-quality.md` §3.2). They share states, booking
 * and result with work inspections; only the path, the rights (`mir:*`) and the delivery differ. The
 * path is its own because a route asks for one permission, and a storekeeper holds no `wir:*`.
 */
import { z } from 'zod';
import type { RouteContract } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';

export const MATERIAL_LIMITS = { name: 200, unit: 32, quantity: 1_000_000_000 } as const;

const name = visibleTextSchema(MATERIAL_LIMITS.name);
const notes = visibleTextSchema(2_000);

/** What was delivered, and the approval it was bought against. */
export const inspectionMaterialSchema = z.object({
  /** The approved material submittal; `null` only with a reason. */
  materialSubmittalId: z.uuid().nullable(),
  /** What the reader may know of it: its reference, and whether its page opens for them. */
  submittal: z.object({ ref: z.string().nullable(), mayOpen: z.boolean() }).nullable(),
  noMasReason: z.string().nullable(),
  brand: z.string(),
  model: z.string().nullable(),
  batchOrHeatNo: z.string().nullable(),
  quantity: z.number(),
  uom: z.string(),
  poRef: z.string().nullable(),
  deliveryRef: z.string().nullable(),
  damageFound: z.boolean(),
  damageNotes: z.string().nullable(),
});
export type InspectionMaterial = z.infer<typeof inspectionMaterialSchema>;

export const materialRequestSchema = z
  .strictObject({
    materialSubmittalId: z.uuid().optional(),
    noMasReason: notes.optional(),
    brand: name,
    model: name.optional(),
    batchOrHeatNo: name.optional(),
    quantity: z.number().positive().max(MATERIAL_LIMITS.quantity).multipleOf(0.001),
    uom: visibleTextSchema(MATERIAL_LIMITS.unit),
    poRef: name.optional(),
    deliveryRef: name.optional(),
    damageFound: z.boolean(),
    damageNotes: notes.optional(),
  })
  .refine((one) => Boolean(one.materialSubmittalId) !== Boolean(one.noMasReason), {
    path: ['materialSubmittalId'],
    error: 'Name the approved submittal, or say why there is none.',
  })
  .refine((one) => one.damageFound === Boolean(one.damageNotes), {
    path: ['damageNotes'],
    error: 'Describe the damage exactly when some was found.',
  });
export type MaterialRequest = z.infer<typeof materialRequestSchema>;

/** The material twin of a work inspection route: same answers, its own path and name. */
export const asMaterialRoute = (route: RouteContract): RouteContract => ({
  ...route,
  operationId: route.operationId.replace('Inspection', 'MaterialInspection'),
  path: route.path
    .replace('inspection-requests', 'material-inspections')
    .replace('inspection-choices', 'material-inspection-choices'),
  summary: `Material inspections. ${route.summary.replace('Work inspection', 'Material inspection').replace('work inspection', 'material inspection')}`,
});
