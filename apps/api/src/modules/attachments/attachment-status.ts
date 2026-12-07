import type { AttachmentStatus } from '../../platform/database/schema/index.js';

export type { AttachmentStatus };

/**
 * The only legal status changes (ADR-0007):
 *
 *     pending_upload -> quarantined -> clean | infected | scan_failed -> deleted
 *
 * - `quarantined` is every confirmed upload, waiting for a scan verdict.
 * - `clean` is the only status that is ever served.
 * - `infected` is terminal apart from deletion: the object is removed and never served.
 * - `scan_failed` means the scanner could not decide (error, timeout, file too large). The file
 *   is not served. A retry moves it back to `quarantined` before the new scan, up to a bounded
 *   number of attempts; otherwise it can only be deleted.
 * - A pending upload can also be rejected (it did not match its declaration) or deleted (abandoned).
 * - `deleted` is terminal.
 */
const TRANSITIONS: Readonly<Record<AttachmentStatus, readonly AttachmentStatus[]>> = {
  pending_upload: ['quarantined', 'rejected', 'deleted'],
  quarantined: ['clean', 'infected', 'scan_failed', 'rejected', 'deleted'],
  scan_failed: ['quarantined', 'deleted'],
  clean: ['deleted'],
  infected: ['deleted'],
  rejected: ['deleted'],
  deleted: [],
};

export function canTransition(from: AttachmentStatus, to: AttachmentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Thrown for a transition the state machine forbids: a programming error, never a client error. */
export class IllegalAttachmentTransitionError extends Error {
  constructor(from: AttachmentStatus, to: AttachmentStatus) {
    super(`Attachment cannot move from "${from}" to "${to}".`);
    this.name = 'IllegalAttachmentTransitionError';
  }
}

export function assertTransition(from: AttachmentStatus, to: AttachmentStatus): void {
  if (!canTransition(from, to)) {
    throw new IllegalAttachmentTransitionError(from, to);
  }
}

/** Only a clean file may be handed out. Infected, failed and unscanned files never are. */
export function isDownloadable(status: AttachmentStatus): boolean {
  return status === 'clean';
}

/** A confirmed upload that still needs a verdict: freshly quarantined, or a failed scan to retry. */
export function needsScan(status: AttachmentStatus): boolean {
  return status === 'quarantined' || status === 'scan_failed';
}
