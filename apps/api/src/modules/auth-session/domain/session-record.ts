import { z } from 'zod';

/** Schema version of the stored record; bump with a migration plan, never silently. */
export const SESSION_RECORD_VERSION = 1;

/** A session is revalidated this long before its access token expires (ADR-0011 D5). */
export const REFRESH_SKEW_MS = 30_000;

/** When a session whose access token lives for `expiresInSeconds` from `nowMs` is next revalidated. */
export function nextRevalidationAt(nowMs: number, expiresInSeconds: number): number {
  return nowMs + Math.max(0, expiresInSeconds * 1000 - REFRESH_SKEW_MS);
}

const timeMs = z.number().int().nonnegative();

/**
 * The server-side session (ADR-0011 D2). It holds identifiers and times, the
 * encrypted refresh token and nothing else: no ID token, no access token, no role
 * list and no permission cache (the policy service reads those per request).
 */
export const sessionRecordSchema = z.object({
  v: z.literal(SESSION_RECORD_VERSION),
  identityId: z.uuid(),
  activeTenantId: z.uuid().nullable(),
  activeProjectId: z.uuid().nullable(),
  /** The company chosen by a person who belongs to several. It narrows screens, never rights. */
  activeOrganisationId: z.uuid().optional(),
  userId: z.uuid().nullable(),
  iss: z.string().min(1),
  sub: z.string().min(1),
  kcSid: z.string().min(1).nullable(),
  createdAt: timeMs,
  lastSeenAt: timeMs,
  absoluteExpiresAt: timeMs,
  authTime: timeMs,
  acr: z.string(),
  /** Absent on sessions written before step-up; those satisfy no step-up requirement. */
  amr: z.array(z.string()).optional(),
  /** Server-made id of the audit event that set `authTime`: evidence points to it. */
  authEventId: z.string().optional(),
  /** The tenant in whose audit chain that event was written; absent when it is in none. */
  authEventTenantId: z.string().optional(),
  /** Revision for compare-and-set (token refresh, slice 2). */
  rev: z.number().int().nonnegative(),
  nextRevalidateAt: timeMs,
  deviceLabel: z.string().max(120),
  ipHash: z.string(),
  refreshTokenEnc: z.object({
    kid: z.uuid(),
    iv: z.string(),
    tag: z.string(),
    ct: z.string(),
  }),
});
export type SessionRecord = z.infer<typeof sessionRecordSchema>;
export type EncryptedRefreshToken = SessionRecord['refreshTokenEnc'];

/** A stored record that fails the schema is treated as invalid, never trusted. */
export function parseSessionRecord(raw: string): SessionRecord | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = sessionRecordSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** The browser and operating-system family, parsed coarsely from the user agent, for the device list. */
export function deviceLabelFrom(userAgent: string | undefined): string {
  if (userAgent === undefined) {
    return 'Unknown device';
  }
  const browser = userAgent.includes('Edg/')
    ? 'Edge'
    : userAgent.includes('Firefox/')
      ? 'Firefox'
      : userAgent.includes('Chrome/')
        ? 'Chrome'
        : userAgent.includes('Safari/')
          ? 'Safari'
          : 'Browser';
  const system = userAgent.includes('Windows')
    ? 'Windows'
    : userAgent.includes('Android')
      ? 'Android'
      : /iPhone|iPad/.test(userAgent)
        ? 'iOS'
        : userAgent.includes('Mac OS X')
          ? 'macOS'
          : userAgent.includes('Linux')
            ? 'Linux'
            : 'Unknown OS';
  return `${browser} on ${system}`;
}
