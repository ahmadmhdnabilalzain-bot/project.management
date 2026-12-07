import type { AttachmentStatus } from '../../platform/database/schema/index.js';

export type { AttachmentStatus };

/**
 * The only legal status changes (ADR-0007):
 * `pending_upload -> quarantined -> clean | rejected -> deleted`, plus two exits that need no
 * scan: a pending upload can be rejected (it did not match its declaration) or deleted
 * (abandoned). `deleted` is terminal. Nothing is downloadable before `clean`.
 */
const TRANSITIONS: Readonly<Record<AttachmentStatus, readonly AttachmentStatus[]>> = {
  pending_upload: ['quarantined', 'rejected', 'deleted'],
  quarantined: ['clean', 'rejected', 'deleted'],
  clean: ['deleted'],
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

/** Only a clean file may be handed out. */
export function isDownloadable(status: AttachmentStatus): boolean {
  return status === 'clean';
}
