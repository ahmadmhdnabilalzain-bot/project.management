import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { emirateSchema } from '../tenancy/index.js';

/**
 * The codes a project is built to, and the edition of each in force there (design
 * `docs/design/ai-review-hints.md` §3.3). A hint cites only a clause of one of these.
 */
export const MAX_CODE_BASIS_ENTRIES = 50;

export const codeBasisEntrySchema = z.strictObject({
  /** The identifier the clause corpus uses. */
  codeId: z.string().regex(/^[A-Z][A-Z0-9-]{1,31}$/, 'capital letters, digits and "-"'),
  emirate: emirateSchema,
  authority: moneyFreeText(z.string().trim().min(1).max(120)),
  editionInForce: moneyFreeText(z.string().max(16).regex(/^[0-9A-Za-z.-]{1,16}$/)),
  /** The permit date: the edition that governs is the one in force when the permit was issued. */
  editionBasisDate: z.iso.date(),
  sourceNote: moneyFreeText(z.string().trim().min(1).max(500)),
});
export type CodeBasisEntryInput = z.infer<typeof codeBasisEntrySchema>;

const entries = z
  .array(codeBasisEntrySchema)
  .max(MAX_CODE_BASIS_ENTRIES)
  .refine(
    (list) => new Set(list.map((entry) => entry.codeId)).size === list.length,
    'a code is listed twice',
  );

export const projectCodeBasisSchema = z.object({
  projectId: z.uuid(),
  entries: z.array(codeBasisEntrySchema),
  rowVersion: z.int().min(1),
});
export type ProjectCodeBasisResponse = z.infer<typeof projectCodeBasisSchema>;

export const putProjectCodeBasisRequestSchema = z.strictObject({ entries });
export type PutProjectCodeBasisRequest = z.infer<typeof putProjectCodeBasisRequestSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const path = '/v1/projects/{projectId}/project-code-basis';

export const getProjectCodeBasisRoute = defineRoute({
  operationId: 'getProjectCodeBasis',
  method: 'get',
  path,
  summary: 'The codes a project is built to',
  tags: ['hints'],
  responses: {
    200: {
      description: 'The codes; none until somebody records them.',
      schema: projectCodeBasisSchema,
    },
    404: problem('No such project for this caller.'),
  },
});

export const putProjectCodeBasisRoute = defineRoute({
  operationId: 'putProjectCodeBasis',
  method: 'put',
  path,
  summary: 'Record the codes a project is built to (the whole list)',
  tags: ['hints'],
  responses: {
    200: { description: 'The codes after the change.', schema: projectCodeBasisSchema },
    404: problem('No such project for this caller.'),
    409: problem('STALE_VERSION: If-Match is no longer current.'),
    428: problem('PRECONDITION_REQUIRED: no If-Match header.'),
  },
});

export const HINT_ROUTES = [getProjectCodeBasisRoute, putProjectCodeBasisRoute] as const;
