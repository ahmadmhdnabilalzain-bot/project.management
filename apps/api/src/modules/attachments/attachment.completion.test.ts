import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import { callerA1, UPLOADED_SHA256 } from '../../../test/support/attachments-fixtures.js';
import { ObjectChangedError, ObjectStorageError } from '../../platform/storage/index.js';
import {
  AttachmentConcurrentChangeError,
  AttachmentRecordClosedError,
  AttachmentStorageUnavailableError,
  AttachmentUploadContentMismatchError,
} from './attachment.errors.js';
import { objectRef } from './attachment.log-fields.js';

async function ready() {
  const context = setup();
  const attachment = await uploaded(context);
  context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
  const complete = (sha256: string = UPLOADED_SHA256) =>
    context.service.completeUpload(callerA1, attachment.id, sha256);
  const status = () => context.repository.rows.get(attachment.id)?.status;
  return { context, attachment, complete, status };
}

/** As if the attempt holding the attachment had outlived its lease. */
function expireLease({ repository }: ReturnType<typeof setup>): void {
  repository.rows.forEach((row, id) => {
    repository.rows.set(id, { ...row, completionLeaseUntil: new Date(0) });
  });
}

describe('a record that takes no more files', () => {
  it('refuses the confirmation of a slot given before it closed', async () => {
    const { context, complete, status } = await ready();
    context.policy.takesFilesResult = false;

    await expect(complete()).rejects.toBeInstanceOf(AttachmentRecordClosedError);

    expect(status()).toBe('pending_upload');
  });

  it('refuses a new slot', async () => {
    const context = setup();
    context.policy.takesFilesResult = false;

    await expect(uploaded(context)).rejects.toBeInstanceOf(AttachmentRecordClosedError);

    expect(context.repository.rows.size).toBe(0);
  });
});

describe('completeUpload when a step fails', () => {
  it.each(['copy', 'digest'] as const)(
    'keeps the upload pending and retryable when %s fails, leaving no copy',
    async (operation) => {
      const { context, attachment, complete, status } = await ready();
      vi.spyOn(context.memory, operation).mockRejectedValueOnce(new ObjectStorageError(operation));

      await expect(complete()).rejects.toBeInstanceOf(AttachmentStorageUnavailableError);

      expect(status()).toBe('pending_upload');
      expect(context.memory.keys()).toEqual([attachment.storageKey]);
      expect((await complete()).status).toBe('clean');
    },
  );

  it('gives up with a retryable error when the object keeps being replaced', async () => {
    const { context, complete, status } = await ready();
    const copy = vi.spyOn(context.memory, 'copy').mockRejectedValue(new ObjectChangedError());

    await expect(complete()).rejects.toBeInstanceOf(AttachmentConcurrentChangeError);

    expect(copy).toHaveBeenCalledTimes(3);
    expect(status()).toBe('pending_upload');
  });

  it('succeeds, and logs, when the pending object cannot be deleted afterwards', async () => {
    const { context, attachment, complete } = await ready();
    vi.spyOn(context.memory, 'delete').mockRejectedValueOnce(new ObjectStorageError('delete'));

    expect((await complete()).status).toBe('clean');

    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        attachmentId: attachment.id,
        objectRef: objectRef(attachment.storageKey),
      }),
      'Could not delete an unreferenced object',
    );
  });

  it('keeps the recorded copy when the status change committed but reported a failure', async () => {
    const { context, complete } = await ready();
    const real = context.repository.transition.bind(context.repository);
    vi.spyOn(context.repository, 'transition').mockImplementationOnce(async (change) => {
      await real(change);
      throw new Error('acknowledgement lost');
    });

    await expect(complete()).rejects.toThrow('acknowledgement lost');

    const done = await complete();
    expect(done.status).toBe('clean');
    expect(context.memory.keys()).toContain(done.storageKey);
  });

  it('keeps the copy, and logs, when the database cannot say what happened', async () => {
    const { context, attachment, complete } = await ready();
    vi.spyOn(context.repository, 'transition').mockRejectedValue(new Error('database down'));

    await expect(complete()).rejects.toThrow('database down');

    expect(context.memory.keys()).toHaveLength(2);
    expect(context.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentId: attachment.id }),
      'Outcome of a status change is unknown; keeping the stored copy',
    );
  });

  it('leaves the upload in place when the rejection cannot be recorded', async () => {
    const { context, attachment, complete } = await ready();
    vi.spyOn(context.repository, 'transition').mockRejectedValueOnce(new Error('database down'));

    await expect(complete('0'.repeat(64))).rejects.toThrow('database down');

    expect(context.memory.keys()).toEqual([attachment.storageKey]);
  });

  it('returns the recorded outcome to a rejected attempt that lost the race', async () => {
    const { context, complete } = await ready();
    const realDigest = context.memory.digest.bind(context.memory);
    let winner: Awaited<ReturnType<typeof complete>> | undefined;
    vi.spyOn(context.memory, 'digest').mockImplementationOnce(async (input) => {
      const digest = await realDigest(input);
      expireLease(context);
      winner = await complete();
      return digest;
    });

    expect(await complete('0'.repeat(64))).toEqual(winner);
  });

  it('refuses a wrong hash the same way when another attempt already rejected it', async () => {
    const { context, complete, status } = await ready();
    const realDigest = context.memory.digest.bind(context.memory);
    vi.spyOn(context.memory, 'digest').mockImplementationOnce(async (input) => {
      const digest = await realDigest(input);
      expireLease(context);
      await expect(complete('1'.repeat(64))).rejects.toBeInstanceOf(
        AttachmentUploadContentMismatchError,
      );
      return digest;
    });

    await expect(complete('0'.repeat(64))).rejects.toBeInstanceOf(
      AttachmentUploadContentMismatchError,
    );
    expect(status()).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it.each([
    ['the right hash', UPLOADED_SHA256],
    ['a wrong hash', '0'.repeat(64)],
  ])('never logs the hash: %s', async (_what, declared) => {
    const { context, complete } = await ready();
    await complete(declared).catch(() => undefined);

    const calls = Object.values(context.logger).flatMap((level) =>
      vi.isMockFunction(level) ? level.mock.calls : [],
    );
    expect(calls).not.toEqual([]);
    expect(JSON.stringify(calls)).not.toContain(UPLOADED_SHA256);
    expect(JSON.stringify(calls)).not.toContain(declared);
  });
});
