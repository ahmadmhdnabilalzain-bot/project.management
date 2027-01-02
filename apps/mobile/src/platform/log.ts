/**
 * The one place the app writes to the device's log. Never a token, an address with a signature,
 * or anything a person typed: a phone's log can be read off the phone.
 */
export function warn(message: string, error: unknown): void {
  // eslint-disable-next-line no-console
  console.warn(message, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
}
