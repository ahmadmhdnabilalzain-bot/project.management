import { z } from 'zod';

/**
 * Settings of the device attendance ingest (ADR-0010 D1, D4; leader ruling L-053). All values are
 * product defaults, not legal values, and tenant-level overrides arrive with the settings module.
 */

const integerVariable = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === '' ? Number.NaN : value),
    z.coerce.number().int().min(min).max(max),
  );

const SEALING_KEY_BYTES = 32;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** 32 random bytes, base64: the key that seals device secrets at rest (AES-256-GCM). Blank means unset. */
const sealingKey = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(BASE64, 'must be base64')
    .refine((value) => Buffer.from(value, 'base64').length === SEALING_KEY_BYTES, {
      error: `must decode to ${String(SEALING_KEY_BYTES)} bytes`,
    })
    .optional(),
);

const sealingKeyId = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,32}$/)
    .default('v1'),
);

export const attendanceEnvShape = {
  /** Allowed difference between a request's signed timestamp and the server clock. */
  ATTENDANCE_INGEST_SIGNATURE_WINDOW_SECONDS: integerVariable(30, 900).default(300),
  /** An event whose device time differs from the server receive time by more is kept and flagged. */
  ATTENDANCE_INGEST_SKEW_LIMIT_SECONDS: integerVariable(30, 86_400).default(300),
  /** Ingest requests per device per minute (a batch is one request). */
  ATTENDANCE_INGEST_RATE_PER_MINUTE: integerVariable(1, 6_000).default(60),
  /** Events accepted in one batch. */
  ATTENDANCE_INGEST_MAX_EVENTS_PER_BATCH: integerVariable(1, 500).default(100),
  /** Key that seals device secrets in the database. Unset: enrolment answers 503 until a key is set. */
  ATTENDANCE_DEVICE_SECRET_SEALING_KEY: sealingKey,
  ATTENDANCE_DEVICE_SECRET_SEALING_KEY_ID: sealingKeyId,
} as const;

export interface AttendanceConfig {
  readonly signatureWindowSeconds: number;
  readonly skewLimitSeconds: number;
  readonly ratePerMinute: number;
  readonly maxEventsPerBatch: number;
  /** Base64 key and its id, or null when none is configured. */
  readonly sealingKey: { readonly id: string; readonly material: string } | null;
}

export function toAttendanceConfig(
  env: z.output<z.ZodObject<typeof attendanceEnvShape>>,
): AttendanceConfig {
  return {
    signatureWindowSeconds: env.ATTENDANCE_INGEST_SIGNATURE_WINDOW_SECONDS,
    skewLimitSeconds: env.ATTENDANCE_INGEST_SKEW_LIMIT_SECONDS,
    ratePerMinute: env.ATTENDANCE_INGEST_RATE_PER_MINUTE,
    maxEventsPerBatch: env.ATTENDANCE_INGEST_MAX_EVENTS_PER_BATCH,
    sealingKey:
      env.ATTENDANCE_DEVICE_SECRET_SEALING_KEY === undefined
        ? null
        : {
            id: env.ATTENDANCE_DEVICE_SECRET_SEALING_KEY_ID,
            material: env.ATTENDANCE_DEVICE_SECRET_SEALING_KEY,
          },
  };
}
