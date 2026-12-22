/**
 * Why a file was refused. The message never holds anything read from a file. Each code carries
 * what the person can do; the job that calls the compositor shows it in their language.
 */
export const OVERLAY_REFUSALS = {
  SOURCE_UNREADABLE: 'The file is not a PDF that can be read. Export it again and upload it.',
  SOURCE_DAMAGED:
    'The file is damaged. Open it in a PDF viewer, use Print and "Save as PDF", and upload the new file.',
  SOURCE_ENCRYPTED: 'The file is protected. Remove its password and restrictions, then upload it.',
  SOURCE_UNFLATTENABLE:
    'The file has comments or fields that only its own program can draw. Use Print and "Save as PDF" and upload the new file.',
  SOURCE_UNSAFE_CONTENT:
    'The drawing instructions of the file are faulty, or viewers read them differently, so a stamp could be hidden. Use Print and "Save as PDF" and upload the new file.',
  SOURCE_UNSUPPORTED_PAGE:
    'A page of the file is turned by an odd angle or shows none of its sheet. Use Print and "Save as PDF" and upload the new file.',
  SOURCE_UNKNOWN_CONTENT:
    'The file holds a kind of content that is not yet supported. Use Print and "Save as PDF", upload the new file, and tell support.',
  INTERRUPTED: 'The processing was interrupted. Try again.',
  TIME_LIMIT: 'The file takes too long to process. Upload it in smaller parts.',
  MEMORY_LIMIT: 'The file is too large to process. Upload it in smaller parts.',
  // Not the person's doing: defects of ours or of the installation.
  NOT_CANONICAL: 'A stamp was asked for on a file that was not prepared. Contact support.',
  OVERLAY_UNUSABLE: 'The markup layer could not be read. Contact support.',
  PAGE_MISMATCH: 'The markup does not match the pages of the file. Contact support.',
  FAILED: 'The file could not be processed. Try again, then contact support.',
} as const;
export type OverlayErrorCode = keyof typeof OVERLAY_REFUSALS;

export class OverlayError extends Error {
  override readonly name = 'OverlayError';

  constructor(
    readonly code: OverlayErrorCode,
    options?: ErrorOptions,
  ) {
    super(`The overlay could not be applied: ${code}`, options);
  }
}
