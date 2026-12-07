import { isIP } from 'node:net';
import { z } from 'zod';

const IPV4 = 4;
const MAX_ACTION_LENGTH = 100;
const MAX_DEVICE_ID_LENGTH = 128;
const MAX_APP_VERSION_LENGTH = 64;

// Dotted lowercase action code: accepts "document.approve" and "login", rejects "Document.Approve" and "a..b".
const ACTION_CODE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
// Lowercase snake_case record type: accepts "ipc_certificate", rejects "IPC" and "ipc-certificate".
const RECORD_TYPE = /^[a-z][a-z0-9_]*$/;
// Opaque device identifier: accepts "dev_01:abc-9", rejects "Mozilla/5.0 (X11)" (a user-agent string has spaces and slashes).
const DEVICE_ID = /^[A-Za-z0-9._:-]+$/;
// Application version: accepts "1.4.2+build.7", rejects "1.4 beta".
const APP_VERSION = /^[A-Za-z0-9._+-]+$/;

/** A UUID in lowercase, the form Postgres returns, so the hashed text equals the stored text. */
const canonicalUuid = z.uuid().transform((value) => value.toLowerCase());

/**
 * One stored and hashed form per address: IPv4 as written (Node rejects leading
 * zeros), IPv6 as the WHATWG URL parser writes it (lowercase, zeros compressed,
 * IPv4-mapped tails in hex), so "2001:DB8:0:0:0:0:0:1" and "2001:db8::1" are the same event field.
 */
export function canonicalIp(address: string): string {
  if (isIP(address) === IPV4) {
    return address;
  }
  return new URL(`http://[${address}]`).hostname.slice(1, -1);
}

/**
 * What a caller reports. There is deliberately no field for free text or for
 * state values (D-14): identifiers and codes only. `before` and `after` are
 * hashed by the writer and never stored. `tenantId`, `seq`, the time and the
 * hashes are set by the writer, so a caller cannot back-date or choose them.
 */
const auditEventInputSchema = z
  .object({
    actorType: z.enum(['user', 'system', 'api_key']),
    /** Required unless the actor is `system`, which must not have one. */
    actorId: canonicalUuid.nullable().default(null),
    actingForId: canonicalUuid.nullable().default(null),
    /** A dotted lowercase code, e.g. `document.approve`. */
    action: z.string().max(MAX_ACTION_LENGTH).regex(ACTION_CODE),
    recordType: z.string().regex(RECORD_TYPE).nullable().default(null),
    recordId: canonicalUuid.nullable().default(null),
    ip: z
      .string()
      .refine(
        (value) => isIP(value) !== 0 && !value.includes('%'),
        'must be an IPv4 or IPv6 address without a zone',
      )
      .transform(canonicalIp)
      .nullable()
      .default(null),
    deviceId: z.string().regex(DEVICE_ID).max(MAX_DEVICE_ID_LENGTH).nullable().default(null),
    appVersion: z.string().regex(APP_VERSION).max(MAX_APP_VERSION_LENGTH).nullable().default(null),
    /** The state before the change. Hashed with canonical JSON, never stored. Omit when there is none. */
    before: z.unknown().optional(),
    /** The state after the change. Hashed with canonical JSON, never stored. Omit when there is none. */
    after: z.unknown().optional(),
  })
  .refine((event) => (event.actorType === 'system') === (event.actorId === null), {
    error: 'a system actor has no actorId; every other actor needs one',
    path: ['actorId'],
  })
  .refine((event) => (event.recordType === null) === (event.recordId === null), {
    error: 'recordType and recordId go together',
    path: ['recordId'],
  });

export type AuditEventInput = z.input<typeof auditEventInputSchema>;
export type ValidAuditEvent = z.output<typeof auditEventInputSchema>;

/** A malformed audit event is a programming error. It aborts the business transaction. */
export class AuditEventInvalidError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('The audit event is malformed.', options);
    this.name = 'AuditEventInvalidError';
  }
}

export function parseAuditEvent(input: AuditEventInput): ValidAuditEvent {
  const parsed = auditEventInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new AuditEventInvalidError({ cause: parsed.error });
  }
  return parsed.data;
}
