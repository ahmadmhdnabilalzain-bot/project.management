import { describe, expect, it, vi } from 'vitest';
import {
  type ServiceContext,
  setup,
  uploaded,
} from '../../../test/support/attachment-service-context.js';
import { callerA1, UPLOADED_SHA256, TENANT_A } from '../../../test/support/attachments-fixtures.js';
import {
  AttachmentNotFoundError,
  AttachmentOperationNotAllowedError,
} from './attachment.errors.js';

describe('requestDownload', () => {
  async function quarantined(context: ServiceContext) {
    const attachment = await uploaded(context);
    context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
    return context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
  }

  it.each(['pending_upload', 'quarantined', 'rejected'] as const)(
    'refuses a %s attachment as not found',
    async (status) => {
      const context = setup();
      const attachment = await uploaded(context);
      if (status !== 'pending_upload') {
        context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
        await context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
      }
      if (status === 'rejected') {
        const row = context.repository.rows.get(attachment.id);
        if (row !== undefined) {
          context.repository.rows.set(attachment.id, { ...row, status: 'rejected' });
        }
      }

      await expect(context.service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
        AttachmentNotFoundError,
      );
    },
  );

  it('hands out a short-lived link for a clean file', async () => {
    const context = setup({ env: { DEPLOYMENT_PROFILE: 'local' } });
    const attachment = await quarantined(context);
    await context.service.markCleanForLocalDevelopment(callerA1, attachment.id);
    const stored = context.repository.rows.get(attachment.id)?.storageKey;
    const presign = vi.spyOn(context.memory, 'presignGet');

    const link = await context.service.requestDownload(callerA1, attachment.id);

    expect(link.filename).toBe('Site plan.pdf');
    expect(stored).toMatch(new RegExp(`^t/${TENANT_A}/stored/`));
    expect(presign).toHaveBeenCalledWith({
      key: stored,
      expiresInSeconds: 300,
      contentDisposition: expect.stringMatching(
        /^attachment; filename="Site plan\.pdf"/,
      ) as unknown,
      responseContentType: 'application/octet-stream',
    });
  });

  it('answers 404 when the policy hides a clean file', async () => {
    const context = setup({ env: { DEPLOYMENT_PROFILE: 'local' } });
    const attachment = await quarantined(context);
    await context.service.markCleanForLocalDevelopment(callerA1, attachment.id);
    context.policy.canViewResult = false;

    await expect(context.service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });
});

describe('markCleanForLocalDevelopment', () => {
  it.each(['demo', 'production'])('is refused in the %s profile', async (profile) => {
    const context = setup({ env: { DEPLOYMENT_PROFILE: profile, TELEMETRY_MODE: 'off' } });
    const attachment = await uploaded(context);

    await expect(
      context.service.markCleanForLocalDevelopment(callerA1, attachment.id),
    ).rejects.toBeInstanceOf(AttachmentOperationNotAllowedError);
  });

  it('only moves a quarantined attachment to clean in the local profile', async () => {
    const context = setup({ env: { DEPLOYMENT_PROFILE: 'local' } });
    const attachment = await uploaded(context);

    await expect(
      context.service.markCleanForLocalDevelopment(callerA1, attachment.id),
    ).rejects.toThrow(/pending_upload.*clean/);

    context.memory.simulateUpload(attachment.storageKey, 2048, 'application/pdf');
    await context.service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
    const clean = await context.service.markCleanForLocalDevelopment(callerA1, attachment.id);
    expect(clean.status).toBe('clean');
  });
});
