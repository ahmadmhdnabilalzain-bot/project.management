/**
 * Cookie names and attributes of the browser session (ADR-0011 D1, D3).
 * One name in every environment, including local development: `__Host-` makes a
 * browser refuse the cookie unless it is `Secure`, has `Path=/` and no `Domain`.
 */
export const SESSION_COOKIE = '__Host-pm_sid';
const TX_COOKIE_PREFIX = '__Host-pm_tx_';
/** At most this many login-transaction cookies per browser; the sixth start is refused. */
export const MAX_TX_COOKIES = 5;
const TX_COOKIE_MAX_AGE_SECONDS = 600;
const TX_NAME_HASH_CHARS = 16;

/** The transaction cookie's name is bound to `state`, so concurrent logins do not overwrite each other. */
export function txCookieName(stateHashHex: string): string {
  return `${TX_COOKIE_PREFIX}${stateHashHex.slice(0, TX_NAME_HASH_CHARS)}`;
}

/** Parses a `Cookie` header into name/value pairs. Later duplicates are ignored (the first wins). */
export function parseCookieHeader(header: string | undefined): ReadonlyMap<string, string> {
  const cookies = new Map<string, string>();
  if (header === undefined) {
    return cookies;
  }
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name !== '' && !cookies.has(name)) {
      cookies.set(name, value);
    }
  }
  return cookies;
}

export function countTransactionCookies(cookies: ReadonlyMap<string, string>): number {
  let count = 0;
  for (const name of cookies.keys()) {
    if (name.startsWith(TX_COOKIE_PREFIX)) {
      count += 1;
    }
  }
  return count;
}

/**
 * The session cookie: `HttpOnly; Secure; Path=/; SameSite=Strict`, no `Domain`, and
 * no `Max-Age` or `Expires` (a browser-session cookie; the server enforces the lifetimes).
 */
export function sessionCookie(sessionId: string): string {
  return `${SESSION_COOKIE}=${sessionId}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/** The transaction cookie is `SameSite=Lax`: the callback is a cross-site top-level navigation from the identity provider. */
export function transactionCookie(name: string, txId: string): string {
  return `${name}=${txId}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${String(TX_COOKIE_MAX_AGE_SECONDS)}`;
}

export function clearedTransactionCookie(name: string): string {
  return `${name}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}
