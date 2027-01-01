/**
 * Who was hurt and how (design `04-hse-incidents.md` §3.4 and §7). These are the only shapes in
 * the product that hold health data: no list, export, notification or event carries them.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';

export const TREATMENT_LEVELS = ['none', 'first_aid', 'clinic', 'hospital'] as const;

const name = visibleTextSchema(200);
const notes = visibleTextSchema(2_000);

export const injuredPersonSchema = z.strictObject({
  fullName: name,
  nationality: name.optional(),
  contact: name.optional(),
  identityDocumentRef: name.optional(),
});
export type InjuredPerson = z.infer<typeof injuredPersonSchema>;

export const injuryMedicalSchema = z.strictObject({
  injuryNature: notes,
  bodyPart: name.optional(),
  treatmentLevel: z.enum(TREATMENT_LEVELS),
  treatmentNotes: notes.optional(),
  lostDaysBasis: notes.optional(),
  fitToReturnOn: z.iso.date().optional(),
});
export type InjuryMedical = z.infer<typeof injuryMedicalSchema>;

/** A write answers with the case alone: nothing that was sent comes back or is kept for a replay. */
export const privateRecordedSchema = z.object({ caseId: z.uuid() });
export type PrivateRecorded = z.infer<typeof privateRecordedSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const CASE = '/v1/projects/{projectId}/incidents/{incidentId}/cases/{caseId}';
const tags = ['hse'];
const hidden = problem('Missing, or not one the caller may see');

const record = (operationId: string, path: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'put',
    path,
    summary,
    tags,
    responses: {
      200: { description: 'Recorded', schema: privateRecordedSchema },
      400: problem('Invalid request'),
      403: problem('Not allowed'),
      404: hidden,
      409: problem('Already recorded, or the incident takes no new record'),
      422: problem('The case has no single company that holds its record'),
    },
  });

export const recordInjuredPersonRoute = record(
  'recordInjuredPerson',
  `${CASE}/person`,
  'Record who was hurt. Only the company that holds the record may.',
);
export const recordInjuryMedicalRoute = record(
  'recordInjuryMedical',
  `${CASE}/medical`,
  'Record the injury and its treatment. Only the company that holds the record may.',
);

export const getInjuredPersonRoute = defineRoute({
  operationId: 'getInjuredPerson',
  method: 'get',
  path: `${CASE}/person`,
  summary: 'Who was hurt. Every read is audited.',
  tags,
  responses: {
    200: { description: 'The person', schema: injuredPersonSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});
export const getInjuryMedicalRoute = defineRoute({
  operationId: 'getInjuryMedical',
  method: 'get',
  path: `${CASE}/medical`,
  summary: 'The injury and its treatment. Every read is audited.',
  tags,
  responses: {
    200: { description: 'The medical record', schema: injuryMedicalSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const INCIDENT_PRIVATE_ROUTES = [
  recordInjuredPersonRoute,
  recordInjuryMedicalRoute,
  getInjuredPersonRoute,
  getInjuryMedicalRoute,
] as const;
