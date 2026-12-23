import { z } from 'zod';
import {
  ATTENDANCE_DIRECTIONS,
  EARLIEST_ATTENDANCE_YEAR,
  LIST_STATES,
  REJECTED_SCAN_CODES,
  VERIFICATION_METHODS,
  WORKER_REF_REGEX,
} from '../../platform/database/schema/index.js';

/** Largest batch the schema itself accepts. The configured limit (default 100) is checked on top. */
export const HARD_MAX_EVENTS_PER_BATCH = 500;

/**
 * Request body limit of the two ingest routes. The largest legal batch (500 events, every field at
 * its longest) is under half of this; a test computes it. Above it the answer is 413.
 */
export const INGEST_BODY_LIMIT_BYTES = 262_144;

/** `YYYY-MM-DDTHH:mm:ss` with optional milliseconds and a mandatory `Z`: UTC, one canonical form. */
const DEVICE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * One attendance event as a device reports it. STRICT: any other property is rejected, so no
 * biometric template, image, raw sample or personal data can ride along (ADR-0010 D3, L-053).
 */
export const ingestEventSchema = z.strictObject({
  /** The device's own monotonic counter. With the device id it makes ingest idempotent. */
  deviceSeq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /** Opaque worker reference. Never a name or an identity document number. */
  workerRef: z.string().regex(new RegExp(WORKER_REF_REGEX)),
  /** The device's own clock, UTC. Untrusted: the server stores its receive time beside it. */
  deviceTime: z
    .string()
    .regex(DEVICE_TIME)
    .refine((value) => !Number.isNaN(Date.parse(value)), 'not a real date and time'),
  direction: z.enum(ATTENDANCE_DIRECTIONS),
  verificationMethod: z.enum(VERIFICATION_METHODS),
  /** Managed devices only: whether the authorisation list the device used was fresh (design 06, D4). */
  listState: z.enum(LIST_STATES).optional(),
});
export type IngestEvent = z.infer<typeof ingestEventSchema>;

export const ingestBatchSchema = z
  .strictObject({
    /** The device's own id for this upload. It is covered by the signature. */
    batchId: z.uuid(),
    /** The device's clock when it sent the batch (UTC). Untrusted: used only to flag skew. */
    sentAtDeviceTime: z
      .string()
      .regex(DEVICE_TIME)
      .refine((value) => !Number.isNaN(Date.parse(value)), 'not a real date and time'),
    events: z.array(ingestEventSchema).min(1).max(HARD_MAX_EVENTS_PER_BATCH),
  })
  .refine(({ events }) => new Set(events.map((event) => event.deviceSeq)).size === events.length, {
    error: 'deviceSeq must be unique within a batch',
    path: ['events'],
  });
export type IngestBatch = z.infer<typeof ingestBatchSchema>;

export const INGEST_RESULT_STATUSES = ['accepted', 'duplicate', 'rejected'] as const;

/** Why an event was rejected while the rest of the batch applied. */
export const INGEST_REJECTION_CODES = REJECTED_SCAN_CODES;
export type RejectionCode = (typeof INGEST_REJECTION_CODES)[number];

export const INGEST_FLAGS = ['CLOCK_SKEW', 'TIME_AFTER_SEND'] as const;

export const ingestResultSchema = z.object({
  deviceSeq: z.number().int(),
  status: z.enum(INGEST_RESULT_STATUSES),
  /** Present only on a rejected event. */
  code: z.enum(INGEST_REJECTION_CODES).optional(),
  /**
   * `CLOCK_SKEW`: the device's send time differs from the server's receive time by more than the
   * limit. `TIME_AFTER_SEND`: the event is later than the send time of its own batch.
   */
  flags: z.array(z.enum(INGEST_FLAGS)),
});

export const ingestResponseSchema = z.object({
  receivedAt: z.iso.datetime(),
  results: z.array(ingestResultSchema),
});
export type IngestResponse = z.infer<typeof ingestResponseSchema>;
export type IngestResult = z.infer<typeof ingestResultSchema>;

/**
 * The instant a shape-valid `deviceTime` names, or null when it cannot be stored as written: a date
 * that does not exist, which JavaScript would roll forward, or one before attendance could happen
 * (a clock that was never set). Such an event is rejected alone; the rest of its batch applies.
 */
export function parseDeviceTime(text: string): Date | null {
  const time = new Date(text);
  const asWritten = time.toISOString().slice(0, 19) === text.slice(0, 19);
  return asWritten && time.getUTCFullYear() >= EARLIEST_ATTENDANCE_YEAR ? time : null;
}

/** The range of the `skew_seconds` column (int4). */
const MIN_SKEW_SECONDS = -2_147_483_648;
const MAX_SKEW_SECONDS = 2_147_483_647;

export interface SkewVerdict {
  /** `deviceTime - receivedAt` in whole seconds, rounded toward zero, clamped to int4. */
  readonly skewSeconds: number;
  readonly flagged: boolean;
}

/** A device-time skew beyond the limit is kept and flagged, never silently corrected (L-053). */
export function assessSkew(deviceTime: Date, receivedAt: Date, limitSeconds: number): SkewVerdict {
  const skewSeconds = Math.trunc((deviceTime.getTime() - receivedAt.getTime()) / 1_000);
  return {
    skewSeconds: Math.min(MAX_SKEW_SECONDS, Math.max(MIN_SKEW_SECONDS, skewSeconds)),
    flagged: Math.abs(skewSeconds) > limitSeconds,
  };
}
