import { describe, expect, it, vi } from 'vitest';
import {
  setup,
  uploaded,
  uploadedAndConfirmed,
} from '../../../test/support/attachment-service-context.js';
import { callerA1, UPLOADED_SHA256 } from '../../../test/support/attachments-fixtures.js';
import { ObjectStorageError } from '../../platform/storage/index.js';

describe('scanning a confirmed upload', () => {
  it('marks a clean verdict clean, with the time it was reached', async () => {
    const context = setup();

    const result = await uploadedAndConfirmed(context);

    expect(result).toMatchObject({ status: 'clean', scanAttempts: 0 });
    expect(result.scannedAt).not.toBeNull();
  });

  it('marks an infected file and removes its object, and logs the signature only to the log', async () => {
    const context = setup();
    context.scanner.next = 'infected';

    const result = await uploadedAndConfirmed(context);

    expect(result.status).toBe('infected');
    expect(context.memory.keys()).toEqual([]);
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ signature: 'Scripted-Test-Signature' }) as unknown,
      'Attachment is infected and was removed',
    );
  });

  it('keeps the infected verdict when the object cannot be deleted, and says so in the log', async () => {
    const context = setup();
    context.scanner.next = 'infected';
    vi.spyOn(context.memory, 'delete')
      .mockResolvedValueOnce() // the pending object, removed at confirmation
      .mockRejectedValueOnce(new ObjectStorageError('delete'));

    const result = await uploadedAndConfirmed(context);

    expect(result.status).toBe('infected');
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentId: result.id }) as unknown,
      'Could not remove an infected object; an orphan sweep removes it once deletion is on',
    );
  });

  it('records the infection before it deletes: a failed mark leaves the object to scan again', async () => {
    const context = setup();
    context.scanner.next = 'infected';
    const transition = context.repository.transition.bind(context.repository);
    vi.spyOn(context.repository, 'transition').mockImplementation((change) =>
      change.to === 'infected' ? Promise.reject(new Error('database is away')) : transition(change),
    );

    await expect(uploadedAndConfirmed(context)).rejects.toThrow('database is away');

    const [row] = [...context.repository.rows.values()];
    expect(context.memory.keys()).toEqual([row?.storageKey]);
  });

  it('leaves a file the scanner could not judge as scan_failed, counting the attempt', async () => {
    const context = setup();
    context.scanner.next = 'fail';

    const result = await uploadedAndConfirmed(context);

    expect(result).toMatchObject({ status: 'scan_failed', scanAttempts: 1, scannedAt: null });
    expect(context.memory.keys()).toEqual([result.storageKey]);
  });

  it('retries a failed scan when the client confirms again, and serves the file once clean', async () => {
    const context = setup();
    context.scanner.next = 'fail';
    const failed = await uploadedAndConfirmed(context);
    context.scanner.next = 'clean';

    const retried = await context.service.completeUpload(callerA1, failed.id, UPLOADED_SHA256);

    expect(retried).toMatchObject({ status: 'clean', scanAttempts: 1 });
  });

  it('stops retrying after the configured number of attempts and leaves the file failed', async () => {
    const context = setup({ env: { ATTACHMENT_SCAN_MAX_ATTEMPTS: '2' } });
    context.scanner.next = 'fail';
    const first = await uploadedAndConfirmed(context);

    const second = await context.service.completeUpload(callerA1, first.id, UPLOADED_SHA256);
    const third = await context.service.completeUpload(callerA1, first.id, UPLOADED_SHA256);

    expect([first.scanAttempts, second.scanAttempts, third.scanAttempts]).toEqual([1, 2, 2]);
    expect(third.status).toBe('scan_failed');
    expect(context.scanner.calls).toHaveLength(2);
  });

  it('does not count an outage: the upload waits, and is scanned once the scanner is back', async () => {
    const context = setup({ env: { ATTACHMENT_SCAN_MAX_ATTEMPTS: '2' } });
    context.scanner.next = 'outage';
    const first = await uploadedAndConfirmed(context);
    const second = await context.service.completeUpload(callerA1, first.id, UPLOADED_SHA256);
    const third = await context.service.completeUpload(callerA1, first.id, UPLOADED_SHA256);

    context.scanner.next = 'clean';
    const after = await context.service.completeUpload(callerA1, first.id, UPLOADED_SHA256);

    expect([first, second, third].map((row) => [row.status, row.scanAttempts])).toEqual([
      ['quarantined', 0],
      ['quarantined', 0],
      ['quarantined', 0],
    ]);
    expect(after.status).toBe('clean');
  });

  it('does not scan a file that already has a verdict, or one that is still pending', async () => {
    const context = setup();
    const pending = await uploaded(context);
    const clean = await uploadedAndConfirmed(context);
    context.scanner.calls.length = 0;

    const pendingResult = await context.scans.scan(pending);
    const cleanResult = await context.scans.scan(clean);

    expect([pendingResult.status, cleanResult.status]).toEqual(['pending_upload', 'clean']);
    expect(context.scanner.calls).toEqual([]);
  });
});
