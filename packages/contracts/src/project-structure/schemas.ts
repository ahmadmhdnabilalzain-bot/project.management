import { z } from 'zod';
import { nodeCodeSchema, nodePathSchema } from './node-code.js';
import { treeKindSchema } from './node-types.js';

const MAX_NAME_LENGTH = 200;
const MAX_SORT_ORDER = 1_000_000;

const nameSchema = z.string().trim().min(1).max(MAX_NAME_LENGTH);
const sortOrderSchema = z.number().int().min(0).max(MAX_SORT_ORDER);

/** Wire shape of a node of either tree. `costCodeId` is only ever set on WBS nodes. */
export const structureNodeSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  parentId: z.uuid().nullable(),
  kind: treeKindSchema,
  nodeType: z.string(),
  code: nodeCodeSchema,
  nameEn: nameSchema,
  nameAr: nameSchema.nullable(),
  sortOrder: z.number().int(),
  path: nodePathSchema,
  depth: z.number().int().min(0),
  costCodeId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Optimistic-concurrency counter, also sent as the `ETag` (docs/api/conventions.md section 5). Send it back in `If-Match`, never in a body. */
  rowVersion: z.number().int().min(1),
});
export type StructureNode = z.infer<typeof structureNodeSchema>;

export const createNodeInputSchema = z.object({
  parentId: z.uuid().nullable(),
  nodeType: z.string(),
  code: nodeCodeSchema,
  nameEn: nameSchema,
  nameAr: nameSchema.nullable().default(null),
  sortOrder: sortOrderSchema.default(0),
  /** WBS only. A later migration adds the foreign key to `cost_code` (spec 07). */
  costCodeId: z.uuid().nullable().default(null),
});
export type CreateNodeInput = z.input<typeof createNodeInputSchema>;

export const renameNodeInputSchema = z
  .object({
    code: nodeCodeSchema.optional(),
    nameEn: nameSchema.optional(),
    nameAr: nameSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to rename');
export type RenameNodeInput = z.infer<typeof renameNodeInputSchema>;

export const moveNodeInputSchema = z.object({
  newParentId: z.uuid().nullable(),
  sortOrder: sortOrderSchema.optional(),
});
export type MoveNodeInput = z.infer<typeof moveNodeInputSchema>;
