/** The static header a cross-origin request cannot send without a CORS preflight, which the API never approves. */
export const CSRF_HEADER = 'x-pm-csrf';

export type CsrfFailureReason =
  'missing-header' | 'bad-origin' | 'bad-fetch-site' | 'not-a-navigation';

export interface CsrfInput {
  readonly method: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly publicOrigin: string;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * CSRF defence for requests authenticated by the session cookie (ADR-0011 D4).
 * For any method but GET, HEAD and OPTIONS, all of these must hold:
 * 1. `X-PM-CSRF: 1`;
 * 2. `Origin` equals the public origin exactly, or, when `Origin` is missing,
 *    `Sec-Fetch-Site` is `same-origin` (both missing is a rejection);
 * 3. when `Sec-Fetch-Site` is present, it is `same-origin`.
 * Returns `null` when the request passes, else the reason.
 */
export function checkCsrf(input: CsrfInput): CsrfFailureReason | null {
  if (SAFE_METHODS.has(input.method.toUpperCase())) {
    return null;
  }
  if (single(input.headers[CSRF_HEADER]) !== '1') {
    return 'missing-header';
  }
  const origin = single(input.headers['origin']);
  const fetchSite = single(input.headers['sec-fetch-site']);
  if (origin !== undefined) {
    if (origin !== input.publicOrigin) {
      return 'bad-origin';
    }
  } else if (fetchSite !== 'same-origin') {
    return fetchSite === undefined ? 'bad-origin' : 'bad-fetch-site';
  }
  if (fetchSite !== undefined && fetchSite !== 'same-origin') {
    return 'bad-fetch-site';
  }
  return null;
}
