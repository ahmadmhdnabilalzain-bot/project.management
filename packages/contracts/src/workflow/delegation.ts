import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import type { ResponseContract, RouteContract } from '../route-contract.js';

const problemResponse = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

/**
 * A person hands their review steps to a colleague of the same company for a time (ADR-0014 D2).
 * The delegate acts with their own permissions, and the decision records whom it was for.
 */
export const workflowDelegationCreateSchema = z
  .strictObject({
    delegateUserId: z.uuid(),
    /** Days in the UAE, both included. */
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    /** Only this workflow's steps; every workflow of the project when left out. */
    templateKey: z.string().min(1).max(80).optional(),
  })
  .refine((body) => body.startsOn <= body.endsOn, {
    path: ['endsOn'],
    message: 'ENDS_BEFORE_START',
  });
export type WorkflowDelegationCreateBody = z.infer<typeof workflowDelegationCreateSchema>;

export const workflowDelegationSchema = z.strictObject({
  id: z.uuid(),
  delegatorUserId: z.uuid(),
  delegateUserId: z.uuid(),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  templateKey: z.string().nullable(),
});
export type WorkflowDelegation = z.infer<typeof workflowDelegationSchema>;

const runningDelegationSchema = z.strictObject({
  id: z.uuid(),
  /** The delegate of one that was given, the delegator of one that was received. */
  otherUserId: z.uuid(),
  otherName: z.string(),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
});
export type RunningDelegation = z.infer<typeof runningDelegationSchema>;

/** What the delegation screen shows: one's own, and who may be chosen. Ended ones are left out. */
export const workflowDelegationsSchema = z.strictObject({
  colleagues: z.array(z.strictObject({ userId: z.uuid(), name: z.string() })),
  given: z.array(runningDelegationSchema),
  received: z.array(runningDelegationSchema),
});
export type WorkflowDelegations = z.infer<typeof workflowDelegationsSchema>;

export const listWorkflowDelegationsRoute = {
  operationId: 'listWorkflowDelegations',
  method: 'get',
  path: '/v1/projects/{projectId}/workflow/delegations',
  summary: 'Your running delegations, and the colleagues you may delegate to',
  tags: ['workflow'],
  responses: {
    200: { description: 'The delegations.', schema: workflowDelegationsSchema },
    401: problemResponse('No authenticated caller.'),
    403: problemResponse('The caller may not delegate.'),
  },
} as const satisfies RouteContract;

export const createWorkflowDelegationRoute = {
  operationId: 'createWorkflowDelegation',
  method: 'post',
  path: '/v1/projects/{projectId}/workflow/delegations',
  summary: 'Hand your review steps to a colleague for a time (Idempotency-Key required)',
  tags: ['workflow'],
  responses: {
    201: { description: 'The delegation.', schema: workflowDelegationSchema },
    400: problemResponse('The path, a header or the body is not valid.'),
    401: problemResponse('No authenticated caller.'),
    403: problemResponse('The caller may not delegate.'),
    409: problemResponse('The same key is in progress.'),
    422: problemResponse('A rule refuses this delegate, or the key was reused.'),
  },
} as const satisfies RouteContract;

export const revokeWorkflowDelegationRoute = {
  operationId: 'revokeWorkflowDelegation',
  method: 'delete',
  path: '/v1/projects/{projectId}/workflow/delegations/{id}',
  summary: 'End your own delegation now',
  tags: ['workflow'],
  responses: {
    204: { description: 'Ended.', schema: z.never() },
    401: problemResponse('No authenticated caller.'),
    403: problemResponse('The caller may not delegate.'),
    404: problemResponse('No such delegation of yours.'),
  },
} as const satisfies RouteContract;
