import { describe, expect, it, vi } from 'vitest';
import {
  REQUEST,
  setup,
  uploaded,
  uploadedAndConfirmed,
} from '../../../test/support/attachment-service-context.js';
import {
  callerA1,
  callerFor,
  PROJECT_1,
  PROJECT_2,
  principalFor,
  RECORD_ID,
  RECORD_TYPE,
  TENANT_A,
  TENANT_B,
  USER_2,
  UPLOADED_SHA256,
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
  it('stores a pending attachment in the callers project, under a random key with no filename or hash', async () => {
    const context = setup();

    const { attachment, upload } = await context.service.requestUpload(callerA1, REQUEST);

    expect(attachment).toMatchObject({
      tenantId: TENANT_A,
      projectId: PROJECT_1,
      recordType: RECORD_TYPE,
      recordId: RECORD_ID,
      status: 'pending_upload',
      originalFilename: 'Site plan.pdf',
      declaredContentType: 'application/pdf',
      sizeBytes: 2048,
      rowVersion: 1,
      scanAttempts: 0,
      scannedAt: null,
    });
    expect(attachment.storageKey).toBe(`pending/${TENANT_A}/${PROJECT_1}/${attachment.id}`);
    expect(attachment.storageKey).not.toMatch(/plan|pdf/i);
    expect(upload).toMatchObject({
      method: 'PUT',
      headers: { 'content-type': 'application/pdf', 'content-length': '2048' },
    });
  });

  it('signs the upload URL for the configured time, longer than a read link lives', async () => {
    const context = setup();
    const presign = vi.spyOn(context.memory, 'presignPut');

    await context.service.requestUpload(callerA1, REQUEST);

    expect(presign).toHaveBeenCalledWith(expect.objectContaining({ expiresInSeconds: 300 }));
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

  it('takes an IFC model only for a record type whose module converts models', async () => {
    const context = setup({ env: { MODEL_CONVERSION_ENABLED: 'true' } });
    const model = { ...REQUEST, filename: 'Tower.ifc', contentType: 'application/x-step' };

    await expect(context.service.requestUpload(callerA1, model)).rejects.toThrow(
      AttachmentContentTypeNotAllowedError,
    );
    context.policy.takesModelsResult = true;

    await expect(context.service.requestUpload(callerA1, model)).resolves.toMatchObject({
      attachment: { declaredContentType: 'application/x-step' },
    });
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
    context.policy.canViewResult = false;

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
  it('copies a matching upload to the stored key, drops the pending object and, once scanned clean, serves it', async () => {
    const context = setup();

    const result = await uploadedAndConfirmed(context);

    expect(result.status).toBe('clean');
    // Each attempt copies to its own new key, so the name is not the attachment's id.
    expect(result.storageKey).toMatch(new RegExp(`^t/${TENANT_A}/${PROJECT_1}/stored/`));
    expect(result.scannedAt).toEqual(new Date('2026-12-07T10:00:00.000Z'));
    expect(context.memory.keys()).toEqual([result.storageKey]);
    expect(context.scanner.calls).toEqual([{ key: result.storageKey, sizeBytes: 2048 }]);
  });

  it('asks the client to retry when nothing was uploaded yet, and stays pending', async () => {
    const context = setup();
    const attachment = await uploaded(context);

    await expect(
      context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256),
    ).rejects.toBeInstanceOf(AttachmentUploadIncompleteError);
    expect(context.repository.rows.get(attachment.id)?.status).toBe('pending_upload');
    expect(context.scanner.calls).toEqual([]);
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
    expect(context.scanner.calls).toEqual([]);
  });

  it('rejects when the object is replaced between inspection and copy', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
    const realHead = context.memory.head.bind(context.memory);
    vi.spyOn(context.memory, 'head').mockImplementationOnce(async (key) => {
      const inspected = await realHead(key);
      // A swap: other bytes of the same size and type, with a fresh etag.
      context.memory.simulateUpload(key, new Uint8Array(2048).fill(1), 'application/pdf');
      return inspected;
    });

    await expect(
      context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256),
    ).rejects.toBeInstanceOf(AttachmentUploadContentMismatchError);

    expect(context.repository.rows.get(attachment.id)?.status).toBe('rejected');
    expect(context.memory.keys()).toEqual([]);
  });

  it('is idempotent once the file has a verdict: it is returned as it stands, not scanned again', async () => {
    const context = setup();
    const first = await uploadedAndConfirmed(context);

    const second = await context.service.completeUpload(callerA1, first.id, UPLOADED_SHA256);

    expect(second).toEqual(first);
    expect(context.scanner.calls).toHaveLength(1);
  });

  it('answers 404 to anyone but the uploader', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    const other = callerFor(principalFor('site_engineer', { userId: USER_2 }));

    await expect(
      context.service.completeUpload(other, attachment.id, UPLOADED_SHA256),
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

describe('visibility (tenant, project and parent record)', () => {
  it.each([
    ['another tenant', callerFor(principalFor('site_engineer', { tenantId: TENANT_B }))],
    ['another project of the same tenant', callerFor(principalFor('site_engineer'), PROJECT_2)],
  ])('reports an attachment from %s as not found', async (_label, caller) => {
    const context = setup();
    const attachment = await uploaded(context);

    await expect(context.service.getAttachment(caller, attachment.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });

  it('reports an attachment whose parent record the policy hides exactly like a missing one', async () => {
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
