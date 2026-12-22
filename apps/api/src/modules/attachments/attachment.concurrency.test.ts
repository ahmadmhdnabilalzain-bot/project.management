import { describe, expect, it, vi } from 'vitest';
import { setup, uploadedAndConfirmed } from '../../../test/support/attachment-service-context.js';
import { AttachmentConcurrentChangeError } from './attachment.errors.js';
import type { AttachmentRecord } from './attachment.model.js';

/**
 * A guarded update that finds nothing to change means another request moved the row first. The
 * transition helper must then re-read: reaching the wanted status is success, anything else is a
 * retryable 422 ATTACHMENT_STATE_CHANGED.
 */
describe('losing a race to change an attachment', () => {
  async function cleanRow() {
    const context = setup();
    const before = await uploadedAndConfirmed(context);
    return { context, before };
  }

  it('succeeds when the concurrent request already reached the wanted status', async () => {
    const { context, before } = await cleanRow();
    const winner: AttachmentRecord = {
      ...before,
      status: 'deleted',
      rowVersion: before.rowVersion + 1,
    };
    vi.spyOn(context.repository, 'transition').mockResolvedValue(undefined);
    vi.spyOn(context.repository, 'findById').mockResolvedValueOnce(winner);

    const result = await context.transitions.moveTo(before, 'deleted');

    expect(result).toEqual(winner);
  });

  it('answers 422 ATTACHMENT_STATE_CHANGED when the row ended up somewhere else', async () => {
    const { context, before } = await cleanRow();
    const elsewhere: AttachmentRecord = {
      ...before,
      status: 'infected',
      rowVersion: before.rowVersion + 1,
    };
    vi.spyOn(context.repository, 'transition').mockResolvedValue(undefined);
    vi.spyOn(context.repository, 'findById').mockResolvedValueOnce(elsewhere);

    const attempt = context.transitions.moveTo(before, 'deleted');

    await expect(attempt).rejects.toBeInstanceOf(AttachmentConcurrentChangeError);
    await expect(attempt).rejects.toMatchObject({ code: 'ATTACHMENT_STATE_CHANGED', status: 422 });
  });

  it('refuses a transition the state machine forbids without touching the database', async () => {
    const { context, before } = await cleanRow();
    const spy = vi.spyOn(context.repository, 'transition');

    await expect(context.transitions.moveTo(before, 'quarantined')).rejects.toThrow(
      /clean.*quarantined/,
    );
    expect(spy).not.toHaveBeenCalled();
  });
});
