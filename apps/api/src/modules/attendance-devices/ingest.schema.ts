import { z } from 'zod';
import {
  ATTENDANCE_DIRECTIONS,
  VERIFICATION_METHODS,
  WORKER_REF_REGEX,
} from '../../platform/database/schema/index.js';

/** Largest batch the schema itself accepts. The configured limit (default 100) is checked on top. */
export const HARD_MAX_EVENTS_PER_BATCH = 500;

/** `YYYY-MM-DDTHH:mm:ss` with optional milliseconds and a mandatory `Z`: UTC, one canonical form. */
const DEVICE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * One attendance event as a device reports it. STRICT: any other property is rejected, so no
 * biometric template, image, raw sample or personal data can ride along (ADR-0010 D3, L-053).
 */
export const ingestEventSchema = z.strictObject({
  /** The device's own monotonic counter. With the device id it makes ingest idempotent. */
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  /** Opaque worker reference. Never a name or an identity document number. */
  workerRef: z.string().regex(new RegExp(WORKER_REF_REGEX)),
  /** The device's own clock, UTC. Untrusted: the server stores its receive time beside it. */
  deviceTime: z
    .string()
    .regex(DEVICE_TIME)
    .refine((value) => !Number.isNaN(Date.parse(value)), 'not a real date and time'),
  direction: z.enum(ATTENDANCE_DIRECTIONS),
  verificationMethod: z.enum(VERIFICATION_METHODS),
});
export type IngestEvent = z.infer<typeof ingestEventSchema>;

export const ingestBatchSchema = z
  .strictObject({
    events: z.array(ingestEventSchema).min(1).max(HARD_MAX_EVENTS_PER_BATCH),
  })
  .refine(({ events }) => new Set(events.map((event) => event.seq)).size === events.length, {
    error: 'seq must be unique within a batch',
    path: ['events'],
  });
export type IngestBatch = z.infer<typeof ingestBatchSchema>;

export const INGEST_RESULT_STATUSES = ['accepted', 'duplicate'] as const;

export const ingestResultSchema = z.object({
  seq: z.number().int(),
  status: z.enum(INGEST_RESULT_STATUSES),
  /** Present when the device clock differs from the server's by more than the limit. */
  flags: z.array(z.enum(['CLOCK_SKEW'])),
});

export const ingestResponseSchema = z.object({
  receivedAt: z.iso.datetime(),
  results: z.array(ingestResultSchema),
});
export type IngestResponse = z.infer<typeof ingestResponseSchema>;

export interface SkewVerdict {
  /** `deviceTime - receivedAt` in whole seconds, rounded toward zero. Never corrected. */
  readonly skewSeconds: number;
  readonly flagged: boolean;
}

/** A device-time skew beyond the limit is kept and flagged, never silently corrected (L-053). */
export function assessSkew(deviceTime: Date, receivedAt: Date, limitSeconds: number): SkewVerdict {
  const skewSeconds = Math.trunc((deviceTime.getTime() - receivedAt.getTime()) / 1_000);
  return { skewSeconds, flagged: Math.abs(skewSeconds) > limitSeconds };
}
