import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** No usable session cookie on a route that needs one. */
export class NotSignedInError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.unauthorized, 401, 'Sign in to continue.');
  }
}

export class SessionExpiredError extends DomainError {
  /** `provider`: the identity provider no longer honours the session. */
  constructor(readonly limit: 'idle' | 'absolute' | 'provider') {
    super(PROBLEM_CODES.sessionExpired, 401, 'Your session expired. Sign in again.');
  }
}

export class SessionRevokedError extends DomainError {
  constructor(readonly reason: string) {
    super(PROBLEM_CODES.sessionRevoked, 401, 'Your session was ended. Sign in again.');
  }
}

/** The session cannot be revalidated and its access token has expired. The session is kept. */
export class IdentityProviderUnavailableError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.identityProviderUnavailable,
      503,
      'The sign-in service is temporarily unavailable. Try again shortly.',
    );
  }
}

export class CsrfRejectedError extends DomainError {
  constructor(readonly reason: string) {
    super(PROBLEM_CODES.csrfRejected, 403, 'The request was refused.');
  }
}

/** The action needs a more recent sign-in (ADR-0011 D12). */
export class RecentSignInRequiredError extends DomainError {
  constructor(readonly maxAgeSeconds: number) {
    super(PROBLEM_CODES.stepUpRequired, 401, 'Sign in again to confirm this action.');
  }
}

export class SessionNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
  }
}
