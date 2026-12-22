import { describe, expect, it, vi } from 'vitest';
import { REQUEST, setup, uploaded } from '../../../test/support/attachment-service-context.js';
import {
  callerA1,
  UPLOADED_SHA256,
  TENANT_A,
  TENANT_B,
  USER_2,
} from '../../../test/support/attachments-fixtures.js';
import { createStub } from '../../../test/support/create-stub.js';
import { type ObjectStorage, ObjectStorageError } from '../../platform/storage/index.js';
import {
  AttachmentContentTypeNotAllowedError,
  AttachmentFilenameInvalidError,
  AttachmentNotFoundError,
  AttachmentRecordInvalidError,
  AttachmentStorageUnavailableError,
  AttachmentTooLargeError,
  AttachmentUploadContentMismatchError,
  AttachmentUploadIncompleteError,
} from './attachment.errors.js';

describe('requestUpload', () => {
  it('stores a pending attachment under a random tenant-prefixed key with no filename or hash', async () => {
    const context = setup();

    const { attachment, upload } = await context.service.requestUpload(callerA1, REQUEST);

    expect(attachment).toMatchObject({
      tenantId: TENANT_A,
      status: 'pending_upload',
      originalFilename: 'Site plan.pdf',
      declaredContentType: 'application/pdf',
      sizeBytes: 2048,
      rowVersion: 1,
    });
    expect(attachment.storageKey).toBe(`pending/${TENANT_A}/${attachment.id}`);
    expect(attachment.storageKey).not.toMatch(/plan|pdf/i);
    expect(upload).toMatchObject({
      method: 'PUT',
      headers: { 'content-type': 'application/pdf', 'content-length': '2048' },
    });
  });

  it('signs the URL for at most five minutes', async () => {
    const context = setup();

    const { upload } = await context.service.requestUpload(callerA1, REQUEST);

    expect(upload.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(300_000);
  });

  it('normalises the filename and the declared content type', async () => {
    const context = setup();

    const attachment = await uploaded(context, {
      filename: '../../x/ Plan‮.PDF ',
      contentType: 'Application/PDF; charset=binary',
    });

    expect(attachment.originalFilename).toBe('Plan.PDF');
    expect(attachment.declaredContentType).toBe('application/pdf');
  });

  it('refuses a content type outside the allow-list', async () => {
    const context = setup();

    await expect(
      context.service.requestUpload(callerA1, { ...REQUEST, contentType: 'text/html' }),
    ).rejects.toBeInstanceOf(AttachmentContentTypeNotAllowedError);
    expect(context.repository.rows.size).toBe(0);
  });

  it('refuses a file over the configured maximum', async () => {
    const context = setup({ env: { ATTACHMENT_MAX_SIZE_BYTES: '1000' } });

    await expect(context.service.requestUpload(callerA1, REQUEST)).rejects.toBeInstanceOf(
      AttachmentTooLargeError,
    );
  });

  it('refuses a filename with nothing usable in it', async () => {
    const context = setup();

    await expect(
      context.service.requestUpload(callerA1, { ...REQUEST, filename: '../..' }),
    ).rejects.toBeInstanceOf(AttachmentFilenameInvalidError);
  });

  it('refuses when the policy does not let the caller attach to the record', async () => {
    const context = setup();
    context.policy.canAttachResult = false;

    await expect(context.service.requestUpload(callerA1, REQUEST)).rejects.toBeInstanceOf(
      AttachmentRecordInvalidError,
    );
    expect(context.repository.rows.size).toBe(0);
  });

  it('leaves no row behind when storage cannot presign', async () => {
    const failing = createStub<ObjectStorage>({
      presignPut: () => Promise.reject(new ObjectStorageError('presignPut')),
    });
    const context = setup({ storage: failing });

    await expect(context.service.requestUpload(callerA1, REQUEST)).rejects.toBeInstanceOf(
      AttachmentStorageUnavailableError,
    );
    expect(context.repository.rows.size).toBe(0);
  });

  it('never logs the presigned URL', async () => {
    const context = setup();

    await context.service.requestUpload(callerA1, REQUEST);

    expect(JSON.stringify(context.logger.info.mock.calls)).not.toMatch(/X-Amz|https?:/);
  });
});

describe('completeUpload', () => {
  it('moves a matching upload to quarantine, copies it to the stored key and drops the pending object', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');

    const result = await context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);

    expect(result.status).toBe('quarantined');
    // A new random key, never derived from the attachment, so no later attempt can reach it.
    expect(result.storageKey).toMatch(new RegExp(`^t/${TENANT_A}/stored/[0-9a-f-]{36}$`));
    expect(result.storageKey).not.toContain(attachment.id);
    expect(result.rowVersion).toBe(3); // claimed, then recorded
    expect(context.memory.keys()).toEqual([result.storageKey]);
  });

  it('asks the client to retry when nothing was uploaded yet, and stays pending', async () => {
    const context = setup();
    const attachment = await uploaded(context);

    await expect(
      context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256),
    ).rejects.toBeInstanceOf(AttachmentUploadIncompleteError);
    expect(context.repository.rows.get(attachment.id)?.status).toBe('pending_upload');
  });

  it.each([
    ['a different size', 4096, 'application/pdf'],
    ['a different content type', 2048, 'text/html'],
    ['no content type', 2048, undefined],
  ])('rejects the upload and deletes the object when it has %s', async (_label, size, type) => {
    const context = setup();
    const attachment = await uploaded(context);
    context.memory.simulateUpload(attachment.storageKey, size, type);

    await expect(
      context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256),
    ).rejects.toBeInstanceOf(AttachmentUploadContentMismatchError);

    expect(context.repository.rows.get(attachment.id)?.status).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it('rejects when the object is replaced between inspection and copy', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
    const realHead = context.memory.head.bind(context.memory);
    vi.spyOn(context.memory, 'head').mockImplementationOnce(async (key) => {
      const inspected = await realHead(key);
      context.memory.simulateUpload(key, new Uint8Array(2048).fill(1), 'application/pdf'); // swapped
      return inspected;
    });

    await expect(
      context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256),
    ).rejects.toBeInstanceOf(AttachmentUploadContentMismatchError);

    expect(context.repository.rows.get(attachment.id)?.status).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it('is idempotent once the upload was confirmed', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
    const first = await context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);

    const second = await context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);

    expect(second).toEqual(first);
  });

  it('answers 404 to anyone but the uploader', async () => {
    const context = setup();
    const attachment = await uploaded(context);

    await expect(
      context.service.completeUpload(
        { tenantId: TENANT_A, userId: USER_2 },
        attachment.id,
        UPLOADED_SHA256,
      ),
    ).rejects.toBeInstanceOf(AttachmentNotFoundError);
  });

  it('surfaces a storage outage as a retryable 503 and keeps the attachment pending', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    vi.spyOn(context.memory, 'head').mockRejectedValueOnce(new ObjectStorageError('head'));

    await expect(
      context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256),
    ).rejects.toBeInstanceOf(AttachmentStorageUnavailableError);
    expect(context.repository.rows.get(attachment.id)?.status).toBe('pending_upload');
  });
});

describe('visibility', () => {
  it('reports an attachment from another tenant as not found', async () => {
    const context = setup();
    const attachment = await uploaded(context);

    await expect(
      context.service.getAttachment({ tenantId: TENANT_B, userId: USER_2 }, attachment.id),
    ).rejects.toBeInstanceOf(AttachmentNotFoundError);
  });

  it('reports an attachment the policy hides exactly like a missing one', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    context.policy.canViewResult = false;

    const failure = async (id: string): Promise<unknown> => {
      try {
        await context.service.getAttachment(callerA1, id);
      } catch (error) {
        return error;
      }
      throw new Error('expected a failure');
    };
    const hidden = await failure(attachment.id);
    const missing = await failure('12345678-1234-4234-8234-123456789012');

    expect(hidden).toBeInstanceOf(AttachmentNotFoundError);
    expect(hidden).toEqual(missing);
  });
});
