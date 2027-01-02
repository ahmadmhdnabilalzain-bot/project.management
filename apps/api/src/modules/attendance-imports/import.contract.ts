import {
  defineRoute,
  LIST_CURSOR_MAX,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';
import { WORKER_REF_REGEX } from '../../platform/database/schema/attendance-devices.js';
import { IMPORT_STATUSES } from './vocabulary.js';

const DEVICE_PATH = '/v1/projects/{projectId}/attendance/devices/{deviceId}';
export const COLUMN_MAPPING_PATH = `${DEVICE_PATH}/column-mapping`;
export const WORKER_MAP_PATH = `${DEVICE_PATH}/worker-map`;
export const IMPORTS_PATH = '/v1/projects/{projectId}/attendance/imports';
export const IMPORT_COSIGN_PATH = `${IMPORTS_PATH}/{importId}/cosign`;
export const IMPORT_REJECT_PATH = `${IMPORTS_PATH}/{importId}/reject`;

/** Design 06 section 5.4: a file is at most 2 MB. */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const IMPORT_CONTENT_TYPE = 'text/csv';
export const MAX_WORKER_MAP_ENTRIES = 2_000;

const columnName = z.string().trim().min(1).max(64);
const written = z.string().trim().min(1).max(16);

export const columnMappingSchema = z.strictObject({
  columns: z.strictObject({
    person: columnName,
    record: columnName,
    time: columnName,
    direction: columnName,
    confidence: columnName.optional(),
  }),
  timeFormat: z.enum(['year-month-day', 'day-month-year', 'month-day-year']),
  timeZone: z.enum(['Asia/Dubai', 'UTC']),
  directionValues: z
    .strictObject({ in: written, out: written })
    .refine((v) => v.in.toLowerCase() !== v.out.toLowerCase(), 'the two directions must differ'),
});

export const storedColumnMappingSchema = z.strictObject({
  id: z.uuid(),
  mapping: columnMappingSchema,
});
export type StoredColumnMapping = z.infer<typeof storedColumnMappingSchema>;

export const workerMapSchema = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        externalPersonId: z.string().regex(new RegExp(WORKER_REF_REGEX)),
        workerId: z.uuid(),
      }),
    )
    .max(MAX_WORKER_MAP_ENTRIES)
    .refine(
      (entries) => new Set(entries.map((e) => e.externalPersonId)).size === entries.length,
      'a person of the terminal stands once',
    ),
});
export type WorkerMap = z.infer<typeof workerMapSchema>;

export const uploadImportQuerySchema = z.strictObject({
  deviceId: z.uuid(),
  columnMappingId: z.uuid(),
});
export type UploadImportQuery = z.infer<typeof uploadImportQuerySchema>;

export const attendanceImportSchema = z.strictObject({
  id: z.uuid(),
  deviceId: z.uuid(),
  status: z.enum(IMPORT_STATUSES),
  rowCount: z.number().int(),
  /** Rows whose person the map and the roster do not know: they stay uncounted when approved. */
  unknownPeople: z.number().int(),
  uploadedAt: z.iso.datetime(),
  uploadedByCaller: z.boolean(),
});
export type AttendanceImport = z.infer<typeof attendanceImportSchema>;

export const importListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ImportListQuery = z.infer<typeof importListQuerySchema>;

export const attendanceImportListSchema = z.strictObject({
  data: z.array(attendanceImportSchema),
  page: z.strictObject({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type AttendanceImportList = z.infer<typeof attendanceImportListSchema>;

const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});
const missing = problem('The device or import does not exist or is not your company’s.');
const invalid = problem('VALIDATION_FAILED.');

export const getColumnMappingRoute = defineRoute({
  operationId: 'getAttendanceColumnMapping',
  method: 'get',
  path: COLUMN_MAPPING_PATH,
  summary: 'How the columns of this device’s files are read',
  tags: ['attendance'],
  responses: {
    200: { description: 'The mapping in use.', schema: storedColumnMappingSchema },
    404: missing,
  },
});

export const putColumnMappingRoute = defineRoute({
  operationId: 'putAttendanceColumnMapping',
  method: 'put',
  path: COLUMN_MAPPING_PATH,
  summary: 'Set how the columns of this device’s files are read; a change is a new mapping',
  tags: ['attendance'],
  responses: {
    200: { description: 'The stored mapping.', schema: storedColumnMappingSchema },
    400: invalid,
    404: missing,
  },
});

export const getWorkerMapRoute = defineRoute({
  operationId: 'getAttendanceWorkerMap',
  method: 'get',
  path: WORKER_MAP_PATH,
  summary: 'Which worker each person id of the terminal stands for',
  tags: ['attendance'],
  responses: { 200: { description: 'The map.', schema: workerMapSchema }, 404: missing },
});

export const putWorkerMapRoute = defineRoute({
  operationId: 'putAttendanceWorkerMap',
  method: 'put',
  path: WORKER_MAP_PATH,
  summary: 'Replace the map of the terminal’s person ids to workers',
  tags: ['attendance'],
  responses: {
    200: { description: 'The stored map.', schema: workerMapSchema },
    400: invalid,
    404: missing,
    422: problem('REFERENCE_INVALID: a worker is not on this project.'),
  },
});

export const listImportsRoute = defineRoute({
  operationId: 'listAttendanceImports',
  method: 'get',
  path: IMPORTS_PATH,
  summary: 'Your company’s imported files, newest first',
  tags: ['attendance'],
  responses: {
    200: { description: 'One page of imports.', schema: attendanceImportListSchema },
    400: invalid,
  },
});

export const uploadImportRoute = defineRoute({
  operationId: 'uploadAttendanceImport',
  method: 'post',
  path: IMPORTS_PATH,
  summary: 'Import a terminal’s CSV file (text/csv, at most 2 MB); a second person approves it',
  tags: ['attendance'],
  responses: {
    201: { description: 'Stored, waiting for a second person.', schema: attendanceImportSchema },
    400: invalid,
    404: missing,
    413: problem('PAYLOAD_TOO_LARGE.'),
    415: problem('UNSUPPORTED_MEDIA_TYPE: send text/csv.'),
    422: problem(
      'IMPORT_MAPPING_INVALID (params.row and params.fault), IMPORT_DUPLICATE_FILE, IMPORT_FILE_REFUSED, DEVICE_STATE_INVALID.',
    ),
    503: problem('SERVICE_UNAVAILABLE: the file could not be scanned.'),
  },
});

const decide = (operationId: string, path: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path,
    summary,
    tags: ['attendance'],
    responses: {
      200: { description: 'The decided import.', schema: attendanceImportSchema },
      403: problem('FORBIDDEN: nobody decides a file they uploaded.'),
      404: missing,
      409: problem('CONFLICT: decided already.'),
      422: problem('DEVICE_STATE_INVALID: a file is approved only while its device is active.'),
    },
  });

export const cosignImportRoute = decide(
  'cosignAttendanceImport',
  IMPORT_COSIGN_PATH,
  'Approve a file another person uploaded: its rows count',
);
export const rejectImportRoute = decide(
  'rejectAttendanceImport',
  IMPORT_REJECT_PATH,
  'Refuse a file another person uploaded: none of its rows counts',
);
