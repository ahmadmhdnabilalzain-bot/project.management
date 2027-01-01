/**
 * Distribution lists (design 02 §2.8): a company's own list of whom it sends what. No other
 * company sees it.
 */
import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import { TRANSMITTAL_PURPOSES } from './transmittals.js';

export const DISTRIBUTION_DOCUMENT_TYPES = ['drawing_revision', 'submittal_revision'] as const;
export const MAX_DISTRIBUTION_MEMBERS = 100;
export const MAX_DISTRIBUTION_LISTS = 200;

export const transmittalAddresseeSchema = z.strictObject({
  participantId: z.uuid(),
  kind: z.enum(['to', 'cc']),
});
export type TransmittalAddressee = z.infer<typeof transmittalAddresseeSchema>;

const oncePer = <T>(key: (item: T) => string) => ({
  check: (items: readonly T[]) => new Set(items.map(key)).size === items.length,
  message: 'Each entry may be named once.',
});
const members = oncePer((member: TransmittalAddressee) => member.participantId);

export const saveDistributionListSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  /** Empty: every kind of document. */
  docTypes: z.array(z.enum(DISTRIBUTION_DOCUMENT_TYPES)).max(DISTRIBUTION_DOCUMENT_TYPES.length),
  /** Empty: every discipline. */
  disciplines: z.array(z.string().regex(/^[A-Z0-9]{1,10}$/)).max(40),
  purposeDefault: z.enum(TRANSMITTAL_PURPOSES),
  members: z
    .array(transmittalAddresseeSchema)
    .min(1)
    .max(MAX_DISTRIBUTION_MEMBERS)
    .refine(members.check, { error: members.message }),
});
export type SaveDistributionList = z.infer<typeof saveDistributionListSchema>;

export const distributionListSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  docTypes: z.array(z.enum(DISTRIBUTION_DOCUMENT_TYPES)),
  disciplines: z.array(z.string()),
  purposeDefault: z.enum(TRANSMITTAL_PURPOSES),
  rowVersion: z.int(),
  members: z.array(
    z.object({
      participantId: z.uuid(),
      kind: z.enum(['to', 'cc']),
      organisationId: z.uuid(),
      name: z.string(),
      nameAr: z.string().nullable(),
    }),
  ),
});
export type DistributionList = z.infer<typeof distributionListSchema>;

export const distributionListsSchema = z.object({ data: z.array(distributionListSchema) });
export type DistributionLists = z.infer<typeof distributionListsSchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the list does not exist for the caller.'),
};
const writeProblems = {
  ...readProblems,
  400: problem('Bad body.'),
  422: problem('A member is not a company of the project that signs in, or is the caller’s own.'),
};
const BASE = '/v1/projects/{projectId}/distribution-lists';
const tags = ['transmittals'];

export const listDistributionListsRoute = defineRoute({
  operationId: 'listDistributionLists',
  method: 'get',
  path: BASE,
  summary: 'The lists of the caller’s company, by name',
  tags,
  responses: {
    200: { description: 'The lists.', schema: distributionListsSchema },
    ...readProblems,
  },
});

export const createDistributionListRoute = defineRoute({
  operationId: 'createDistributionList',
  method: 'post',
  path: BASE,
  summary: 'Make a list',
  tags,
  responses: {
    201: { description: 'The list.', schema: distributionListSchema },
    ...writeProblems,
  },
});

export const updateDistributionListRoute = defineRoute({
  operationId: 'updateDistributionList',
  method: 'put',
  path: `${BASE}/{listId}`,
  summary: 'Replace a list (`If-Match`)',
  tags,
  responses: {
    200: { description: 'The list.', schema: distributionListSchema },
    409: problem('The list changed since it was read.'),
    428: problem('`If-Match` is required.'),
    ...writeProblems,
  },
});

export const retireDistributionListRoute = defineRoute({
  operationId: 'retireDistributionList',
  method: 'post',
  path: `${BASE}/{listId}/retire`,
  summary: 'Stop using a list (`If-Match`)',
  tags,
  responses: {
    204: { description: 'Retired.', schema: z.never() },
    409: problem('The list changed since it was read.'),
    428: problem('`If-Match` is required.'),
    ...readProblems,
  },
});

export const DISTRIBUTION_LIST_ROUTES = [
  listDistributionListsRoute,
  createDistributionListRoute,
  updateDistributionListRoute,
  retireDistributionListRoute,
] as const;
