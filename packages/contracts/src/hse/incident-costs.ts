/**
 * What an incident costs under a contract, and the claim on it (design `04-hse-incidents.md` §3.9).
 * Read and written by the two money parties of that contract only. An entry is withdrawn, never
 * deleted, and no amount of it appears on the incident.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';
import { INCIDENT_LIMITS } from './incident-values.js';

export const INCIDENT_COST_KINDS = [
  'medical_treatment_cost',
  'property_damage_repair',
  'third_party_claim',
  'delay_and_standby',
  'authority_fine',
  'insurance_recovery',
] as const;
export const INCIDENT_CLAIM_STATUSES = [
  'none',
  'notified',
  'submitted',
  'settled',
  'rejected',
] as const;

const amountMinor = z.int().positive().max(Number.MAX_SAFE_INTEGER);
const currency = z.string().regex(/^[A-Z]{3}$/);
const note = visibleTextSchema(INCIDENT_LIMITS.summary);
const language = z.enum(['en', 'ar']);
const claimReference = visibleTextSchema(100);

const entryFields = {
  kind: z.enum(INCIDENT_COST_KINDS),
  amountMinor,
  currency,
  incurredOn: z.iso.date(),
  note,
  language,
  claimStatus: z.enum(INCIDENT_CLAIM_STATUSES),
};

export const addIncidentCostSchema = z.strictObject({
  ...entryFields,
  /** The company that bears it. */
  bearingOrgId: z.uuid(),
  /** Which contract, where more than one is possible. */
  contractId: z.uuid().optional(),
  claimReference: claimReference.optional(),
});
export type AddIncidentCost = z.infer<typeof addIncidentCostSchema>;

/** The whole entry as it should read now, or its withdrawal. */
export const changeIncidentCostSchema = z.discriminatedUnion('withdrawn', [
  z.strictObject({
    withdrawn: z.literal(false),
    ...entryFields,
    claimReference: claimReference.nullable(),
  }),
  z.strictObject({ withdrawn: z.literal(true) }),
]);
export type ChangeIncidentCost = z.infer<typeof changeIncidentCostSchema>;

export const incidentCostSchema = z.strictObject({
  id: z.uuid(),
  contractId: z.uuid(),
  bearingOrgId: z.uuid(),
  ...entryFields,
  /**
   * `null` on a medical cost to a company that does not hold the incident. The form says beside
   * the field not to name the person.
   */
  note: note.nullable(),
  claimReference: claimReference.nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
  rowVersion: z.int().positive(),
});
export type IncidentCost = z.infer<typeof incidentCostSchema>;
export const incidentCostListSchema = z.strictObject({ items: z.array(incidentCostSchema) });
export type IncidentCostList = z.infer<typeof incidentCostListSchema>;

const BASE = '/v1/projects/{projectId}/incidents/{incidentId}/cost-entries';
const tags = ['hse'];
const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});
const failures = {
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: problem('Missing, or not one the caller may see'),
};
const changeFailures = {
  ...failures,
  409: problem('The version is stale, or the entry is withdrawn; see `code`'),
  422: problem('A reference, the contract or a text does not allow it; see `code`'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listIncidentCostsRoute = defineRoute({
  operationId: 'listIncidentCosts',
  method: 'get',
  path: BASE,
  summary: 'The costs under the contracts the caller’s company is a money party to.',
  tags,
  responses: { 200: { description: 'The entries', schema: incidentCostListSchema }, ...failures },
});
export const addIncidentCostRoute = defineRoute({
  operationId: 'addIncidentCost',
  method: 'post',
  path: BASE,
  summary: 'Record a cost. Needs `Idempotency-Key`.',
  tags,
  responses: { 201: { description: 'The entry', schema: incidentCostSchema }, ...changeFailures },
});
export const changeIncidentCostRoute = defineRoute({
  operationId: 'changeIncidentCost',
  method: 'put',
  path: `${BASE}/{entryId}`,
  summary: 'Correct an entry or withdraw it. Needs `If-Match`.',
  tags,
  responses: {
    200: { description: 'As it is now', schema: incidentCostSchema },
    ...changeFailures,
  },
});

export const INCIDENT_COST_ROUTES = [
  listIncidentCostsRoute,
  addIncidentCostRoute,
  changeIncidentCostRoute,
] as const;
