/**
 * Reporting an incident and reading it (design `docs/design/04-hse-incidents.md` §7). Nothing here
 * carries a name, a medical value or an amount: who an injured person is has its own routes.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { inspectionNodeSchema } from '../quality/inspections.js';
import { visibleTextSchema } from '../visible-text.js';
import {
  INCIDENT_CLASSES,
  INCIDENT_LIMITS,
  INCIDENT_STATUSES,
  INJURY_CLASSES,
  OCCURRENCE_TYPES,
  POTENTIAL_SEVERITIES,
  REPORTED_KINDS,
} from './incident-values.js';

const instant = z.iso.datetime();
const lang = z.enum(['en', 'ar']);
const companyName = z.object({ en: z.string(), ar: z.string().nullable() });

export const reportIncidentSchema = z.strictObject({
  reportedKind: z.enum(REPORTED_KINDS),
  occurredAt: instant,
  locationNodeId: z.uuid(),
  wbsNodeId: z.uuid().optional(),
  /** What happened, without names. Only the reporting company reads it. */
  summary: visibleTextSchema(INCIDENT_LIMITS.summary),
  /**
   * What other companies on the project read, the client side among them, so no name belongs here:
   * the form says so beside the field.
   */
  sharedSummary: visibleTextSchema(INCIDENT_LIMITS.summary),
  summaryLanguage: lang,
  /** A crew or work-group label, never a person's name. */
  reportedOnBehalfOf: visibleTextSchema(INCIDENT_LIMITS.crewLabel).optional(),
  workStopped: z.boolean(),
  potentialSeverity: z.enum(POTENTIAL_SEVERITIES).optional(),
  /** One per injured person: the employing company, and no name. */
  injured: z.array(z.strictObject({ employerOrgId: z.uuid() })).max(INCIDENT_LIMITS.cases),
});
export type ReportIncident = z.infer<typeof reportIncidentSchema>;

export const incidentSummarySchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  status: z.enum(INCIDENT_STATUSES),
  class: z.enum(INCIDENT_CLASSES).nullable(),
  occurrenceType: z.enum(OCCURRENCE_TYPES).nullable(),
  reportedKind: z.enum(REPORTED_KINDS),
  occurredAt: instant,
  locationNodeId: z.uuid(),
  /** The place with its ancestors, as a screen names it. */
  location: inspectionNodeSchema,
  ownerOrgId: z.uuid(),
  ownerName: companyName,
  workStopped: z.boolean(),
  /** `null` to another company than the reporting one. */
  personsInjured: z.number().int().nullable(),
  /** That a cost is recorded, and nothing of it. */
  hasCost: z.boolean(),
  lostDaysTotal: z.number().int(),
  workResumedAt: instant.nullable(),
  closedAt: instant.nullable(),
  sharedSummary: z.string(),
  summaryLanguage: lang,
  rowVersion: z.number().int(),
});
export type IncidentSummary = z.infer<typeof incidentSummarySchema>;

export const incidentDetailSchema = incidentSummarySchema.extend({
  wbsNodeId: z.uuid().nullable(),
  /** The description, the crew label and the reporter: `null` to another company. */
  summary: z.string().nullable(),
  reportedOnBehalfOf: z.string().nullable(),
  potentialSeverity: z.enum(POTENTIAL_SEVERITIES).nullable(),
  reportedAt: instant,
  reportedBy: z.uuid().nullable(),
  /**
   * Every case to the reporting company and to who works on the incident; to anybody else, the
   * cases of its own employees only.
   */
  cases: z.array(
    z.object({
      id: z.uuid(),
      caseNo: z.number().int(),
      employerOrgId: z.uuid(),
      employerName: companyName,
      tradeId: z.uuid().nullable(),
      injuryClass: z.enum(INJURY_CLASSES).nullable(),
      lostDays: z.number().int(),
    }),
  ),
});
export type IncidentDetail = z.infer<typeof incidentDetailSchema>;

export const incidentListSchema = z.object({
  items: z.array(incidentSummarySchema),
  nextCursor: z.string().nullable(),
});
export type IncidentList = z.infer<typeof incidentListSchema>;

export const listIncidentsQuerySchema = z.strictObject({
  status: z.enum(INCIDENT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(INCIDENT_LIMITS.page).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListIncidentsQuery = z.infer<typeof listIncidentsQuerySchema>;

/** What a new report may name. */
export const incidentChoicesSchema = z.object({
  locations: z.array(inspectionNodeSchema),
  workPackages: z.array(inspectionNodeSchema),
  /** The companies on the project, as the employer of an injured person. */
  companies: z.array(z.object({ organisationId: z.uuid(), name: companyName })),
});
export type IncidentChoices = z.infer<typeof incidentChoicesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const BASE = '/v1/projects/{projectId}/incidents';
const tags = ['hse'];

export const listIncidentsRoute = defineRoute({
  operationId: 'listIncidents',
  method: 'get',
  path: BASE,
  summary: 'Incidents the caller may see, newest first.',
  tags,
  responses: {
    200: { description: 'The incidents', schema: incidentListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getIncidentRoute = defineRoute({
  operationId: 'getIncident',
  method: 'get',
  path: `${BASE}/{incidentId}`,
  summary: 'One incident.',
  tags,
  responses: {
    200: { description: 'The incident', schema: incidentDetailSchema },
    403: problem('Not allowed'),
    404: problem('Missing, or not one the caller may see'),
  },
});

export const reportIncidentRoute = defineRoute({
  operationId: 'reportIncident',
  method: 'post',
  path: BASE,
  summary: 'Report an incident. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The report', schema: incidentDetailSchema },
    400: problem('Invalid request'),
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
    409: problem('The same request is in progress'),
    422: problem('A reference or a text is not accepted; see `code`'),
    428: problem('`Idempotency-Key` is missing'),
  },
});

export const incidentChoicesRoute = defineRoute({
  operationId: 'getIncidentChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/incident-choices',
  summary: 'The places, work packages and companies a new report may name, for who may report.',
  tags,
  responses: {
    200: { description: 'The choices', schema: incidentChoicesSchema },
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const INCIDENT_ROUTES = [
  listIncidentsRoute,
  getIncidentRoute,
  reportIncidentRoute,
  incidentChoicesRoute,
] as const;
