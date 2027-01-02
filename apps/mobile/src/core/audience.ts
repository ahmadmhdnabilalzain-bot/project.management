/**
 * Which addresses the sign-in server says a token is for. The installation's address is one of
 * them (a mapper on its realm), so a false address that names a true sign-in server gets a token
 * the app will not send to it. The signature is the server's to check: the token came to the app
 * straight from the issuer.
 */
export function isFor(accessToken: string, origin: string): boolean {
  try {
    const part = (accessToken.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/');
    const claims: unknown = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')));
    const audience = (claims as { aud?: unknown } | null)?.aud;
    return (Array.isArray(audience) ? audience : [audience]).includes(origin);
  } catch {
    return false;
  }
}
