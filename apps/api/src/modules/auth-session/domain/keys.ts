import { sha256Hex } from './ids.js';

/**
 * Every session-store key, built in one place (ADR-0011 D2, threat T-17: no raw
 * string keys). All keys start with `pm:`, and identifiers are hashed so a dump
 * of the store reveals no session id, subject or state value.
 */
export const storeKeys = {
  session: (sessionHash: string): string => `pm:sess:${sessionHash}`,
  /** A session ended by something other than logout; lets the evicted browser learn why. */
  revoked: (sessionHash: string): string => `pm:rev:${sessionHash}`,
  loginTransaction: (txHash: string): string => `pm:tx:${txHash}`,
  /** Keycloak session id to our session hash (back-channel logout, slice 2). */
  kcSession: (issuer: string, sid: string): string => `pm:kcsid:${sha256Hex(`${issuer}|${sid}`)}`,
  /** The set of one identity's session hashes (cap, device list, revoke). */
  userSessions: (issuer: string, subject: string): string =>
    `pm:usess:${sha256Hex(`${issuer}|${subject}`)}`,
  /** The sessions a step-up wrote to take this one's place: an ending of it ends them too. */
  successors: (sessionHash: string): string => `pm:succ:${sessionHash}`,
  /** Held by the one request that is refreshing this session (ADR-0011 D5). */
  refreshLock: (sessionHash: string): string => `pm:lock:${sessionHash}`,
  /** Set for a few seconds after a failed refresh, so a provider that is down is not hammered. */
  refreshBackOff: (sessionHash: string): string => `pm:refail:${sessionHash}`,
  /** A replaced session whose provider session now belongs to the sign-in that replaced it. */
  providerSessionHandedOn: (sessionHash: string): string => `pm:handon:${sessionHash}`,
  /** Set while a failed refresh of this session is already in the audit trail. */
  refreshFailureRecorded: (sessionHash: string): string => `pm:refaudit:${sessionHash}`,
  /** A logout token already acted on (ADR-0011 D6). */
  logoutTokenSeen: (jti: string): string => `pm:jti:${sha256Hex(jti)}`,
  pendingLoginsGlobal: 'pm:tx:pending',
  pendingLoginsFor: (ipHash: string): string => `pm:tx:pending:ip:${ipHash}`,
  rateWindow: (endpoint: string, scope: 'ip' | 'client', id: string, windowIndex: number): string =>
    `pm:rl:${endpoint}:${scope}:${sha256Hex(id)}:${String(windowIndex)}`,
  auditCap: (event: string, ipHash: string, windowIndex: number): string =>
    `pm:acap:${event}:${ipHash}:${String(windowIndex)}`,
} as const;
