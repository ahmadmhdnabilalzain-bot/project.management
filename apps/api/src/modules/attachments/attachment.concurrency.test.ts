import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import { callerA1, UPLOADED_SHA256 } from '../../../test/support/attachments-fixtures.js';
import { AttachmentConcurrentChangeError } from './attachment.errors.js';
import type { AttachmentRecord } from './attachment.model.js';

/**
 * A guarded update that finds nothing to change means another request moved the row first.
 * The service must then re-read: reaching the wanted status is success, anything else is a
 * retryable 422 ATTACHMENT_STATE_CHANGED.
 */
describe('losing a race to change an attachment', () => {
  async function quarantinedRow(context: ReturnType<typeof setup>): Promise<AttachmentRecord> {
    const attachment = await uploaded(context);
    context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
    return context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
  }

  it('succeeds when the concurrent request already reached the wanted status', async () => {
    const context = setup({ env: { DEPLOYMENT_PROFILE: 'local' } });
    const before = await quarantinedRow(context);
    const winner: AttachmentRecord = {
      ...before,
      status: 'clean',
      rowVersion: before.rowVersion + 1,
    };
    vi.spyOn(context.repository, 'transition').mockResolvedValue(undefined);
    vi.spyOn(context.repository, 'findById')
      .mockResolvedValueOnce(before) // the service's own read
      .mockResolvedValueOnce(winner); // the re-read after the lost update

    const result = await context.service.markCleanForLocalDevelopment(callerA1, before.id);

    expect(result).toEqual(winner);
  });

  it('answers 422 ATTACHMENT_STATE_CHANGED when the row ended up somewhere else', async () => {
    const context = setup({ env: { DEPLOYMENT_PROFILE: 'local' } });
    const before = await quarantinedRow(context);
    const elsewhere: AttachmentRecord = {
      ...before,
      status: 'rejected',
      rowVersion: before.rowVersion + 1,
    };
    vi.spyOn(context.repository, 'transition').mockResolvedValue(undefined);
    vi.spyOn(context.repository, 'findById')
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(elsewhere);

    const attempt = context.service.markCleanForLocalDevelopment(callerA1, before.id);

    await expect(attempt).rejects.toBeInstanceOf(AttachmentConcurrentChangeError);
    await expect(attempt).rejects.toMatchObject({ code: 'ATTACHMENT_STATE_CHANGED', status: 422 });
  });
});
