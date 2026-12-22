import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import { callerA1, TENANT_B, UPLOADED_SHA256 } from '../../../test/support/attachments-fixtures.js';
import { AttachmentKeyMismatchError, tenantOfKey } from './attachment.storage.js';

const OTHER_ID = '6c3f9a52-1d4e-4b8a-9f27-0c5e8d7a1b23';
const SIZE = 2048;

/** A tenant A row that names a key of tenant B: only a bug or tampering could write it. */
async function poisoned() {
  const context = setup();
  const attachment = await uploaded(context);
  const foreignKey = attachment.storageKey.replace(callerA1.tenantId, TENANT_B);
  context.memory.simulateUpload(foreignKey, SIZE, 'application/pdf');
  const poison = (status: 'pending_upload' | 'clean') =>
    context.repository.rows.set(attachment.id, {
      ...attachment,
      status,
      storageKey: foreignKey,
    });
  return { ...context, attachment, foreignKey, poison };
}

describe('a storage key of another tenant', () => {
  it('is never signed for download', async () => {
    const { service, memory: storage, attachment, poison } = await poisoned();
    const presign = vi.spyOn(storage, 'presignGet');
    poison('clean');

    await expect(service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
      AttachmentKeyMismatchError,
    );
    expect(presign).not.toHaveBeenCalled();
  });

  it('is never read, copied or deleted by a completion', async () => {
    const { service, memory: storage, attachment, foreignKey, poison } = await poisoned();
    const touched = [vi.spyOn(storage, 'head'), vi.spyOn(storage, 'copy')];
    poison('pending_upload');

    await expect(
      service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256),
    ).rejects.toBeInstanceOf(AttachmentKeyMismatchError);
    touched.forEach((call) => {
      expect(call).not.toHaveBeenCalled();
    });
    expect(storage.keys()).toContain(foreignKey);
  });

  it('is recognised from every layout an upload key can have', () => {
    const keys = [
      `pending/${TENANT_B}/${OTHER_ID}`,
      `t/${TENANT_B}/pending/${OTHER_ID}`,
      `t/${TENANT_B}/stored/${OTHER_ID}`,
    ];

    expect(keys.map(tenantOfKey)).toEqual([TENANT_B, TENANT_B, TENANT_B]);
    expect(tenantOfKey(`pending/${TENANT_B}/../${OTHER_ID}`)).toBeUndefined();
    expect(tenantOfKey(`t/${TENANT_B}/exports/${OTHER_ID}`)).toBeUndefined();
  });
});
