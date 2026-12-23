import { type AcrLevel, acrSatisfies } from '../../../platform/authz/step-up.js';
import type { SessionRecord } from '../domain/session-record.js';
import type { IdentityClaims } from '../ports/oidc-client.port.js';

/**
 * Why this authentication does not raise the session, or `null` when it does (ADR-0011 D1
 * step 6). The text is for the log; the browser only learns `STEP_UP_NOT_SATISFIED`.
 */
export function unmetStepUp(
  asked: { readonly acr: AcrLevel; readonly sub: string },
  claims: IdentityClaims,
  raised: SessionRecord | null,
  started: { readonly startedAtMs: number; readonly leewaySeconds: number },
  tenants: readonly string[],
): string | null {
  if (raised?.sub !== asked.sub) return 'the session has ended';
  if (claims.sub !== asked.sub) return 'another person signed in';
  if (raised.activeTenantId !== null && !tenants.includes(raised.activeTenantId)) {
    return 'the company account is no longer theirs';
  }
  if (!acrSatisfies(claims.acr, asked.acr)) return 'the level is below the one asked';
  return isNewAuthentication(claims, started) ? null : 'the authentication is not new';
}

/** True when the person authenticated after this sign-in started, not before it. */
export function isNewAuthentication(
  claims: IdentityClaims,
  started: { readonly startedAtMs: number; readonly leewaySeconds: number },
): boolean {
  // `auth_time` counts whole seconds, and the two clocks may differ by the leeway.
  return claims.authTimeSeconds * 1000 >= started.startedAtMs - started.leewaySeconds * 1000;
}

/** What the user had chosen in the session being raised stays chosen. */
export function keptAcrossStepUp(record: SessionRecord) {
  const { activeTenantId, activeProjectId, activeOrganisationId, userId } = record;
  return {
    activeTenantId,
    activeProjectId,
    userId,
    ...(activeOrganisationId === undefined ? {} : { activeOrganisationId }),
  };
}
