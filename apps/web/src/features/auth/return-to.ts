/** Never contacted; only used as a base so relative values parse and cross-origin ones are detectable. */
const PLACEHOLDER_ORIGIN = 'http://x.invalid';

function hasForbiddenCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f) || character === '\\') return true;
  }
  return false;
}

/**
 * Where to send the user after sign-in. It travels through Keycloak as OIDC
 * `state`, so it is untrusted input on the way back: only same-origin relative
 * paths are accepted, which closes the open-redirect hole.
 */
export function sanitizeReturnTo(value: unknown): string {
  if (typeof value !== 'string') return '/';
  // Browsers strip tab, CR and LF while parsing URLs, so "/\t/evil.example" would become
  // "//evil.example". Reject every control or whitespace character and any backslash first.
  if (hasForbiddenCharacter(value)) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  // Then let the URL parser have the last word: the result must stay on our origin.
  try {
    const parsed = new URL(value, PLACEHOLDER_ORIGIN);
    if (parsed.origin !== PLACEHOLDER_ORIGIN) return '/';
    // Resolving dot segments can leave "//host", which a browser reads as another site.
    if (parsed.pathname.startsWith('//')) return '/';
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return '/'; // Unparseable means not a path we should navigate to.
  }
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
