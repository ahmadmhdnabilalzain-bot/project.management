import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** Injection token for the session store port. */
export const SESSION_STORE = 'AUTH_SESSION_STORE';

export type PendingReservation = 'reserved' | 'global_full' | 'ip_full';

/**
 * The Redis-protocol operations the auth-session module needs (ADR-0011 "Ports and
 * provider requirements"). Every adapter must behave the same way; the shared
 * contract tests (`session-store.contract.ts`) run against each one.
 *
 * Times are absolute milliseconds since the epoch (`PEXPIREAT`), so expiry never
 * depends on when a write happened to arrive. Any failure surfaces as
 * `SessionStoreUnavailableError`: callers must never treat it as "no session".
 */
export interface SessionStore {
  get(key: string): Promise<string | null>;
  /** Atomic read and delete, for single-use values (login transactions). */
  getAndDelete(key: string): Promise<string | null>;
  put(key: string, value: string, expireAtMs: number): Promise<void>;
  /** `SET NX`: true when the key was created. */
  putIfAbsent(key: string, value: string, expireAtMs: number): Promise<boolean>;
  /** `SET XX`: never resurrects a key that was deleted or expired meanwhile. */
  replaceIfExists(key: string, value: string, expireAtMs: number): Promise<boolean>;
  /**
   * Writes `value` only while the key still holds `previous`, in one atomic step. It is how a
   * record is changed without losing what another request wrote in between.
   */
  replaceIfUnchanged(
    key: string,
    previous: string,
    value: string,
    expireAtMs: number,
  ): Promise<boolean>;
  delete(keys: readonly string[]): Promise<number>;
  /** Adds a member and extends the set's expiry to at least `expireAtMs`. */
  setAdd(key: string, member: string, expireAtMs: number): Promise<void>;
  setRemove(key: string, member: string): Promise<void>;
  setMembers(key: string): Promise<string[]>;
  /** Fixed-window counter: increments, sets the expiry on first use, returns the new count. */
  incrementWindow(key: string, expireAtMs: number): Promise<number>;
  /**
   * One atomic step: drops expired pending logins, refuses when the global or per-address
   * set is full, otherwise adds `member` to both (ADR-0011 D11).
   */
  reservePendingLogin(input: {
    readonly nowMs: number;
    readonly member: string;
    readonly expireAtMs: number;
    readonly globalCap: number;
    readonly ipCap: number;
    readonly globalKey: string;
    readonly ipKey: string;
  }): Promise<PendingReservation>;
  releasePendingLogin(input: {
    readonly member: string;
    readonly globalKey: string;
    readonly ipKey: string;
  }): Promise<void>;
}

/** The store is unreachable or refused a write: `503`, logged at error, never anonymous (ADR-0011 D2). */
export class SessionStoreUnavailableError extends DomainError {
  constructor(options?: { readonly cause?: unknown }) {
    super(
      PROBLEM_CODES.sessionStoreUnavailable,
      503,
      'The session service is temporarily unavailable. Try again shortly.',
      options,
    );
  }
}
