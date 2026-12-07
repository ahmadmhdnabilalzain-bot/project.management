const MAX_RETURN_TO_LENGTH = 2_048;

/**
 * `return_to` is accepted only as a same-origin path: it starts with `/`, not `//`,
 * has no backslash and is at most 2,048 characters. Anything else becomes `/`.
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
  return value;
}
