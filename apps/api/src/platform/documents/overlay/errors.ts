/** Why a file could not be flattened. The message never holds anything read from the file. */
export const OVERLAY_ERROR_CODES = [
  'SOURCE_UNREADABLE',
  'SOURCE_ENCRYPTED',
  /** A part of the file cannot be kept as it looks. */
  'SOURCE_UNFLATTENABLE',
  'PAGE_MISMATCH',
  'TIME_LIMIT',
  'MEMORY_LIMIT',
  'FAILED',
] as const;
export type OverlayErrorCode = (typeof OVERLAY_ERROR_CODES)[number];

export class OverlayError extends Error {
  override readonly name = 'OverlayError';

  constructor(
    readonly code: OverlayErrorCode,
    options?: ErrorOptions,
  ) {
    super(`The overlay could not be applied: ${code}`, options);
  }
}
