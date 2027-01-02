import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { ingestResponseSchema } from './ingest.schema.js';

/** The device-facing routes: signed by the device, never a person's session. */

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const ingestRoute = defineRoute({
  operationId: 'ingestAttendanceEvents',
  method: 'post',
  path: '/v1/attendance-ingest',
  summary: 'Post a batch of signed attendance events (device HMAC, never a user session)',
  tags: ['attendance-ingest'],
  responses: {
    200: {
      description:
        'One result per event: accepted, duplicate, or rejected (SEQUENCE_REUSED). The rest of the batch applies.',
      schema: ingestResponseSchema,
    },
    400: problem(
      'VALIDATION_FAILED: the batch does not match the schema (unknown properties are refused).',
    ),
    401: problem('The device could not be authenticated.'),
    403: problem('DEVICE_REVOKED, or the device is not active.'),
    429: problem('RATE_LIMITED: see Retry-After.'),
  },
});

export const quarantineIngestRoute = defineRoute({
  operationId: 'quarantineIngestAttendanceEvents',
  method: 'post',
  path: '/v1/attendance-quarantine-ingest',
  summary: 'Post the buffered events of a revoked device: stored quarantined, never trusted',
  tags: ['attendance-ingest'],
  responses: {
    200: { description: 'One result per event.', schema: ingestResponseSchema },
    400: problem('VALIDATION_FAILED.'),
    401: problem('The device could not be authenticated.'),
    403: problem('Only a revoked device may use this route.'),
    429: problem('RATE_LIMITED: see Retry-After.'),
  },
});
