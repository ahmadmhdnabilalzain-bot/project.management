import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * The work packages a submittal may name (`wbsNodeId`), for whoever prepares one. It needs no
 * right to read the work breakdown or progress, and carries a name and a code only: no weight,
 * quantity, amount, date or progress.
 */
export const DEFAULT_WORK_PACKAGE_LIST_LIMIT = 50;
export const MAX_WORK_PACKAGE_LIST_LIMIT = 200;

export const workPackageNameSchema = z.strictObject({
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
});
export type WorkPackageName = z.infer<typeof workPackageNameSchema>;

/** A package by name, with what it is part of: codes are unique only by path. */
export const namedWorkPackageSchema = workPackageNameSchema.extend({
  /** Outermost first, without the project itself. */
  parents: z.array(workPackageNameSchema),
});
export type NamedWorkPackage = z.infer<typeof namedWorkPackageSchema>;

export const submittalWorkPackageSchema = namedWorkPackageSchema.extend({ id: z.uuid() });
export type SubmittalWorkPackage = z.infer<typeof submittalWorkPackageSchema>;

export const listSubmittalWorkPackagesQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_WORK_PACKAGE_LIST_LIMIT)
    .default(DEFAULT_WORK_PACKAGE_LIST_LIMIT),
  cursor: z.string().min(1).max(2048).optional(),
  /** `activity` lists what a method statement or RAMS is written for. */
  nodeType: z.enum(['package', 'activity']).default('package'),
  /** Part of the code, of either name, or of the codes down to the package (`ST/L1`). */
  q: z.string().trim().min(2).max(100).optional(),
});
export type ListSubmittalWorkPackagesQuery = z.infer<typeof listSubmittalWorkPackagesQuerySchema>;

export const submittalWorkPackagePageSchema = z.object({
  data: z.array(submittalWorkPackageSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type SubmittalWorkPackagePage = z.infer<typeof submittalWorkPackagePageSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const listSubmittalWorkPackagesRoute = defineRoute({
  operationId: 'listSubmittalWorkPackages',
  method: 'get',
  path: '/v1/projects/{projectId}/submittal-work-packages',
  summary: 'The work packages a submittal of this project may name, in tree order.',
  tags: ['submittals'],
  responses: {
    200: { description: 'A page', schema: submittalWorkPackagePageSchema },
    400: problem('Invalid query or cursor'),
    403: problem('Not allowed'),
    404: problem('The project does not exist for the caller'),
    422: problem('`STAGE_GATE_CLOSED`: at this stage of the project nothing can be submitted'),
  },
});
