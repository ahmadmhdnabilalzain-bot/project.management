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

export const submittalWorkPackageSchema = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
});
export type SubmittalWorkPackage = z.infer<typeof submittalWorkPackageSchema>;

export const listSubmittalWorkPackagesQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_WORK_PACKAGE_LIST_LIMIT)
    .default(DEFAULT_WORK_PACKAGE_LIST_LIMIT),
  cursor: z.string().min(1).max(2048).optional(),
  /** Part of the code or of either name. */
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
