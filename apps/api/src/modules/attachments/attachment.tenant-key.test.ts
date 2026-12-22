import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import {
  callerA1,
  PROJECT_2,
  TENANT_B,
  UPLOADED_SHA256,
} from '../../../test/support/attachments-fixtures.js';
import { AttachmentKeyMismatchError, scopeOfKey } from './attachment.storage.js';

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
      `pending/${TENANT_B}/${PROJECT_2}/${OTHER_ID}`,
      `t/${TENANT_B}/${PROJECT_2}/stored/${OTHER_ID}`,
    ];
    const scope = { tenantId: TENANT_B, projectId: PROJECT_2 };

    expect(keys.map(scopeOfKey)).toEqual([scope, scope]);
    expect(scopeOfKey(`pending/${TENANT_B}/${PROJECT_2}/../${OTHER_ID}`)).toBeUndefined();
    expect(scopeOfKey(`t/${TENANT_B}/${PROJECT_2}/exports/${OTHER_ID}`)).toBeUndefined();
    expect(scopeOfKey(`pending/${TENANT_B}/${OTHER_ID}`)).toBeUndefined();
  });
});

describe('a storage key of another project', () => {
  it('is never signed for download', async () => {
    const context = setup();
    const attachment = await uploaded(context);
    context.repository.rows.set(attachment.id, {
      ...attachment,
      status: 'clean',
      storageKey: attachment.storageKey.replace(callerA1.projectId, PROJECT_2),
    });
    const presign = vi.spyOn(context.memory, 'presignGet');

    await expect(context.service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
      AttachmentKeyMismatchError,
    );
    expect(presign).not.toHaveBeenCalled();
  });
});
