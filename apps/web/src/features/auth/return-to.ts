/**
 * Where to send the user after sign-in. It travels through Keycloak as OIDC
 * `state`, so it is untrusted input on the way back: only same-origin relative
 * paths are accepted, which closes the open-redirect hole.
 */
export function sanitizeReturnTo(value: unknown): string {
  if (typeof value !== 'string') return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}

export interface ReturnToState {
  readonly returnTo: string;
}

export function returnToFromState(state: unknown): string {
  if (typeof state === 'object' && state !== null && 'returnTo' in state) {
    return sanitizeReturnTo(state.returnTo);
  }
  return '/';
}
