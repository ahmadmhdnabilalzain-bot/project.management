/** `scheme://user:password@host`: the shared redactor does not cover credentials inside a URL. */
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@"']*@/gi;

/** A copy of `value` with the user and password of every URL replaced, at any depth. */
export function withoutUrlCredentials(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(URL_CREDENTIALS, '$1[redacted]@');
  }
  if (Array.isArray(value)) {
    return value.map(withoutUrlCredentials);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, withoutUrlCredentials(entry)]),
    );
  }
  return value;
}
