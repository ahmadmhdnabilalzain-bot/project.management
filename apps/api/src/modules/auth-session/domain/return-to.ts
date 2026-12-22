const MAX_RETURN_TO_LENGTH = 2_048;

/**
 * `return_to` is accepted only as a same-origin path: it starts with `/`, not `//`,
 * has no backslash and is at most 2,048 characters once encoded. Anything else becomes `/`.
 * This closes open redirect (threat T-10, ADR-0011 D1).
 */
export function safeReturnTo(value: string | undefined): string {
  if (
    value === undefined ||
    value.length === 0 ||
    value.length > MAX_RETURN_TO_LENGTH ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    // Control characters could smuggle a header line or a different path through a proxy.
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return '/';
  }
  // A header value must be visible ASCII, so everything else is percent-encoded (a lone
  // surrogate becomes U+FFFD first). The encoded form is what is stored and redirected to.
  const encoded = value.toWellFormed().replace(/[^\x21-\x7e]+/g, (run) => encodeURIComponent(run));
  return encoded.length > MAX_RETURN_TO_LENGTH ? '/' : encoded;
}

function marked(returnTo: string, marks: Record<string, string>): string {
  const url = new URL(returnTo, 'http://x.invalid');
  // Resolving `.` and `..` can leave a path that starts `//`, so it is checked again.
  const path = safeReturnTo(url.pathname);
  for (const [name, value] of Object.entries(marks)) url.searchParams.set(name, value);
  return `${path}${url.search}${url.hash}`;
}

/** The page a failed step-up goes back to, marked so that the app can say what happened. */
export function stepUpFailedLocation(returnTo: string): string {
  return marked(returnTo, { step_up: 'failed' });
}

/** The same page, for a step-up that may be tried again after `minutes`. */
export function stepUpWaitLocation(returnTo: string, minutes: number): string {
  return marked(returnTo, { step_up: 'wait', retry_in: String(minutes) });
}

/** The sign-in failure page, keyed by an allow-listed code and never by the provider's words. */
export function loginRefusedLocation(code: string, minutes: number | null): string {
  return `/login-failed?code=${code}${minutes === null ? '' : `&retry_in=${String(minutes)}`}`;
}
