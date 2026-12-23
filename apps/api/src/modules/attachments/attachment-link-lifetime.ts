/**
 * A link that reads a file, shown in place or saved, is used at once, so it lives no longer than
 * this (ADR-0007). A link for uploading is not capped here: on a slow site connection some time
 * may pass before the upload starts.
 */
const READ_LINK_MAX_SECONDS = 60;

/** `configured` is the upload lifetime; a shorter one shortens read links too. */
export function readLinkSeconds(configured: number): number {
  return Math.min(READ_LINK_MAX_SECONDS, configured);
}
