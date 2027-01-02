import { heartbeatResponseSchema } from './device-heartbeat.js';
import {
  defineRoute,
  LIST_CURSOR_MAX,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';
import {
  CREDENTIAL_CLASSES,
  DEVICE_KINDS,
  DEVICE_MODES,
  DEVICE_REASONS,
  DEVICE_STATUSES,
} from '../../platform/database/schema/index.js';
import { ingestResponseSchema } from './ingest.schema.js';

// TODO(P3-contracts): move these schemas and routes into `@pm/contracts` (and `ALL_ROUTES`) so
// they appear in the published OpenAPI document. They live here, like the attachments
// contract, because this slice does not edit that package beyond the problem codes.

export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;

const deviceName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  // No control characters: a name is plain text shown on screens and in audit exports.
  .refine((value) => !/\p{Cc}/u.test(value), 'must not contain control characters');

export const enrolDeviceRequestSchema = z.strictObject({
  /** Client-generated id of this request: repeating it with the same body returns the same device. */
  clientId: z.uuid(),
  name: deviceName,
  kind: z.enum(DEVICE_KINDS),
  locationId: z.uuid(),
  /** Attended (a person runs it) or unattended (stands alone at a gate). */
  mode: z.enum(DEVICE_MODES).default('unattended'),
  /**
   * How the device proves itself. Slice 1 issues a secret for `vendor_hmac` and `managed`; a
   * `managed_web` or `vendor_pull` device is registered with no secret and cannot ingest yet.
   */
  credentialClass: z.enum(CREDENTIAL_CLASSES).default('vendor_hmac'),
  /** The organisation that runs the device. Defaults to the enroller's own organisation. */
  ownerOrganisationId: z.uuid().optional(),
});
export type EnrolDeviceRequest = z.infer<typeof enrolDeviceRequestSchema>;

export const reasonRequestSchema = z.strictObject({ reason: z.enum(DEVICE_REASONS) });
export type ReasonRequest = z.infer<typeof reasonRequestSchema>;

export const deviceIdParamSchema = z.uuid();
export const projectIdParamSchema = z.uuid();

export const listDevicesQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  status: z.enum(DEVICE_STATUSES).optional(),
});
export type ListDevicesQuery = z.infer<typeof listDevicesQuerySchema>;

export const attendanceDeviceSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  locationId: z.uuid(),
  kind: z.enum(DEVICE_KINDS),
  status: z.enum(DEVICE_STATUSES),
  mode: z.enum(DEVICE_MODES),
  credentialClass: z.enum(CREDENTIAL_CLASSES),
  /** Highest device sequence number accepted so far. */
  lastSeq: z.number().int(),
  /** Scans the platform refused (a reused number, an impossible time) and kept for this device. */
  rejectedScans: z.number().int(),
  /** True only for demo devices a simulator drives. */
  isSimulated: z.boolean(),
  name: z.string(),
  ownerOrganisationId: z.uuid(),
  /** False when the owning employer is suspended or removed: its punches are stored flagged. */
  ownerActive: z.boolean(),
  enrolledBy: z.uuid(),
  approvedBy: z.uuid().nullable(),
  approvedAt: z.iso.datetime().nullable(),
  suspendedAt: z.iso.datetime().nullable(),
  suspendReason: z.enum(DEVICE_REASONS).nullable(),
  revokedAt: z.iso.datetime().nullable(),
  revokeReason: z.enum(DEVICE_REASONS).nullable(),
  /** The concurrency token: send it back in `If-Match` (also in the `ETag` header). */
  rowVersion: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AttendanceDeviceResponse = z.infer<typeof attendanceDeviceSchema>;

/** The credential the enroller copies to the device. Shown once; only a sealed copy is stored. */
export const enrolmentCredentialSchema = z.object({
  /** The value of the `X-Device-Key-Id` header: `pmd1.<tenantId>.<projectId>.<deviceId>`. */
  keyId: z.string(),
  secret: z.string(),
});

export const enrolDeviceResponseSchema = z.object({
  device: attendanceDeviceSchema,
  /** Null when the request repeated an earlier `clientId`: the secret is never shown twice. */
  credential: enrolmentCredentialSchema.nullable(),
});
export type EnrolDeviceResponse = z.infer<typeof enrolDeviceResponseSchema>;

export const deviceListSchema = z.object({
  items: z.array(attendanceDeviceSchema),
  nextCursor: z.string().nullable(),
});
export type DeviceListResponse = z.infer<typeof deviceListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const BASE = '/v1/projects/{projectId}/attendance-devices';

export const enrolDeviceRoute = defineRoute({
  operationId: 'enrolAttendanceDevice',
  method: 'post',
  path: BASE,
  summary: 'Enrol an attendance device (pending until a different user approves it)',
  tags: ['attendance-devices'],
  responses: {
    201: {
      description: 'Device enrolled. The secret is in the response once.',
      schema: enrolDeviceResponseSchema,
    },
    200: {
      description: 'The same clientId and body were sent before.',
      schema: enrolDeviceResponseSchema,
    },
    422: problem('REFERENCE_INVALID (location, owner organisation), CLIENT_ID_REUSED.'),
    503: problem('No sealing key is configured for device secrets.'),
  },
});

export const listDevicesRoute = defineRoute({
  operationId: 'listAttendanceDevices',
  method: 'get',
  path: BASE,
  summary: 'List the attendance devices of a project (keyset pagination)',
  tags: ['attendance-devices'],
  responses: { 200: { description: 'A page of devices.', schema: deviceListSchema } },
});

export const getDeviceRoute = defineRoute({
  operationId: 'getAttendanceDevice',
  method: 'get',
  path: `${BASE}/{deviceId}`,
  summary: 'Read one attendance device',
  tags: ['attendance-devices'],
  responses: {
    200: { description: 'The device. `ETag` is its rowVersion.', schema: attendanceDeviceSchema },
    404: problem('The device does not exist or is hidden from the caller.'),
  },
});

const transition = (operationId: string, action: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${BASE}/{deviceId}/${action}`,
    summary,
    tags: ['attendance-devices'],
    responses: {
      200: { description: 'The device after the change.', schema: attendanceDeviceSchema },
      403: problem('FORBIDDEN: the caller may see the device but not change it.'),
      404: problem('The device does not exist or is hidden from the caller.'),
      409: problem('STALE_VERSION: the If-Match rowVersion is no longer current.'),
      422: problem('DEVICE_STATE_INVALID, SEGREGATION_OF_DUTIES (approver is the enroller).'),
      428: problem('PRECONDITION_REQUIRED: send If-Match.'),
    },
  });

export const approveDeviceRoute = transition(
  'approveAttendanceDevice',
  'approve',
  'Approve a pending device (a user other than the enroller)',
);
export const suspendDeviceRoute = transition(
  'suspendAttendanceDevice',
  'suspend',
  'Suspend an active device',
);
export const resumeDeviceRoute = defineRoute({
  operationId: 'resumeAttendanceDevice',
  method: 'post',
  path: `${BASE}/{deviceId}/resume`,
  summary: 'Resume a suspended device (a user other than the one who suspended it)',
  tags: ['attendance-devices'],
  idempotency: 'required',
  responses: {
    200: { description: 'The device after the change.', schema: attendanceDeviceSchema },
    403: problem('FORBIDDEN: the caller may see the device but not change it.'),
    404: problem('The device does not exist or is hidden from the caller.'),
    409: problem('STALE_VERSION: the If-Match rowVersion is no longer current.'),
    422: problem(
      'DEVICE_STATE_INVALID (also after a suspension as lost, stolen or compromised), SEGREGATION_OF_DUTIES (resumer is the suspender).',
    ),
    428: problem('PRECONDITION_REQUIRED: send If-Match.'),
  },
});
export const revokeDeviceRoute = transition(
  'revokeAttendanceDevice',
  'revoke',
  'Revoke a device for good and retire its credential',
);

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

export const heartbeatRoute = defineRoute({
  operationId: 'attendanceDeviceHeartbeat',
  method: 'post',
  path: '/v1/attendance-heartbeat',
  summary: 'A gate says it is alive and how many events it still holds (device HMAC)',
  tags: ['attendance-ingest'],
  responses: {
    200: {
      description: 'The server time and the last sequence held.',
      schema: heartbeatResponseSchema,
    },
    400: problem('VALIDATION_FAILED.'),
    401: problem('The device could not be authenticated, or the request is not recent.'),
    403: problem('The device is not active.'),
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
