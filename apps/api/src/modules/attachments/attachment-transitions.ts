import { rowAddress, scopeOfRow } from './attachment.repository.js';
import { Inject, Injectable } from '@nestjs/common';
import { AttachmentConcurrentChangeError } from './attachment.errors.js';
import type { AttachmentRefusalReason } from '../../platform/database/schema/index.js';
import type { AttachmentRecord } from './attachment.model.js';
import { AttachmentRuntime } from './attachment.ports.js';
import { type Admission, AttachmentRepository } from './attachment.repository.js';
import { assertTransition, type AttachmentStatus } from './attachment-status.js';

export interface TransitionExtras {
  readonly storageKey?: string;
  readonly countScanAttempt?: boolean;
  readonly scannedAt?: Date;
  readonly refusalReason?: AttachmentRefusalReason;
  readonly after?: Admission;
}

/**
 * Moves an attachment along its state machine, one guarded update at a time. If a concurrent
 * request moved the row first, reaching the wanted status counts as success; anything else is a
 * retryable 422 `ATTACHMENT_STATE_CHANGED`.
 */
@Injectable()
export class AttachmentTransitions {
  constructor(
    @Inject(AttachmentRepository) private readonly repository: AttachmentRepository,
    @Inject(AttachmentRuntime) private readonly runtime: AttachmentRuntime,
  ) {}

  async moveTo(
    attachment: AttachmentRecord,
    to: AttachmentStatus,
    extras: TransitionExtras = {},
  ): Promise<AttachmentRecord> {
    assertTransition(attachment.status, to);
    const updated = await this.repository.transition({
      ...rowAddress(attachment),
      id: attachment.id,
      from: attachment.status,
      expectedRowVersion: attachment.rowVersion,
      to,
      now: this.runtime.now(),
      ...extras,
    });
    if (updated !== undefined) {
      return updated;
    }
    const current = await this.repository.findById(scopeOfRow(attachment), attachment.id);
    if (current?.status === to) {
      return current;
    }
    throw new AttachmentConcurrentChangeError();
  }
}
