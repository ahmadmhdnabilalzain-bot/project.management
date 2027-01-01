/** An empty field is "none", which the server takes as null. */
export const orNull = (value: string): string | null => (value.trim() ? value.trim() : null);

/** A phone number as the server takes it: digits with an optional +, without spaces or dashes. */
export const dialled = (value: string): string => value.replace(/[\s()-]/g, '');

/** What a phone field accepts while somebody types it. */
export const PHONE_INPUT_PATTERN = String.raw`\+?[0-9 \(\)\-]{3,24}`;
