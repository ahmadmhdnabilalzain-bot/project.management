import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';
import { markUnlessContradicted, STEP_UP_KEY } from './public-or-step-up.js';
import type { PrincipalRequest } from './request-principal.js';

/** The authentication levels of the realm, weakest first (ADR-0011 D5). */
export const ACR_LEVELS = ['pm-password', 'pm-mfa'] as const;
export type AcrLevel = (typeof ACR_LEVELS)[number];

/** "At or above", by the order of the levels. A level the realm does not name satisfies nothing. */
export function acrSatisfies(actual: string, required: AcrLevel): boolean {
  return ACR_LEVELS.indexOf(actual as AcrLevel) >= ACR_LEVELS.indexOf(required);
}

/** What an action demands of the sign-in behind it (ADR-0011 D5). */
export interface AuthenticationLevel {
  readonly minAcr: AcrLevel;
  /** Signing: 300, configurable per template. */
  readonly maxAgeSeconds: number;
}

/** What the server session knows. Every value comes from a validated ID token, none from the request. */
export interface SessionAuthentication {
  readonly authTime: Date;
  readonly acr: string;
  /** Empty when the provider sends none. */
  readonly amr: readonly string[];
  readonly issuerClass: 'platform';
  readonly sidHash: string;
  /**
   * `detail.eventId` of the `auth.login.success` or `auth.stepup.reauthenticated` event that set
   * `authTime`. Made by the server: a request id can be chosen by the caller.
   */
  readonly eventId: string;
  /** Who the provider says this is: the issuer and subject of the ID token. */
  readonly identity: { readonly issuer: string; readonly subject: string };
}

export interface StepUpCheck {
  /** Returns the facts, or throws `401 STEP_UP_REQUIRED` with `acr` and `maxAge`. Fails closed. */
  require(request: PrincipalRequest, level: AuthenticationLevel): Promise<SessionAuthentication>;
}

export const STEP_UP_CHECK = Symbol('STEP_UP_CHECK');
export { STEP_UP_KEY };

/**
 * A route that needs this level whatever the record says. The guard runs it after the permission
 * decision, so a caller who may not act learns nothing about step-up. A level that depends on the
 * record is asked of `StepUpCheck` in the request that writes.
 */
export const RequireStepUp = (level: AuthenticationLevel): MethodDecorator =>
  markUnlessContradicted(STEP_UP_KEY, level);

export class StepUpRequiredError extends DomainError {
  constructor(level: AuthenticationLevel) {
    super(PROBLEM_CODES.stepUpRequired, 401, 'Sign in again to confirm this action.', {
      clientParams: { acr: level.minAcr, maxAge: level.maxAgeSeconds },
    });
  }
}
