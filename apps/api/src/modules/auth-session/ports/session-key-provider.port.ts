import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** Injection token for the key provider port. */
export const SESSION_KEY_PROVIDER = 'AUTH_SESSION_KEY_PROVIDER';

/**
 * Wraps and unwraps the data keys that encrypt refresh tokens (ADR-0011 "Ports and
 * provider requirements"). The key-encryption key never leaves the provider: the
 * `local` adapter holds it in process memory for local and demo use; a managed
 * adapter (cloud KMS, HSM) replaces it in production without changing callers.
 *
 * `context` is bound into the wrap as additional authenticated data, so a wrapped
 * key cannot be replayed under another key id.
 */
export interface SessionKeyProvider {
  readonly name: string;
  wrap(dataKey: Buffer, context: string): Promise<Buffer>;
  unwrap(wrapped: Buffer, context: string): Promise<Buffer>;
}

/** The provider could not wrap or unwrap: login and refresh fail closed with `503`. */
export class SessionKeyUnavailableError extends DomainError {
  constructor(options?: { readonly cause?: unknown }) {
    super(
      PROBLEM_CODES.sessionKeyUnavailable,
      503,
      'The session service is temporarily unavailable. Try again shortly.',
      options,
    );
  }
}
