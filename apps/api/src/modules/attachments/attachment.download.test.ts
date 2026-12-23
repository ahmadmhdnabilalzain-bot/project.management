import { describe, expect, it, vi } from 'vitest';
import {
  type ServiceContext,
  setup,
  uploaded,
  uploadedAndConfirmed,
} from '../../../test/support/attachment-service-context.js';
import {
  callerA1,
  callerFor,
  PROJECT_2,
  principalFor,
  TENANT_B,
} from '../../../test/support/attachments-fixtures.js';
import { AttachmentNotFoundError } from './attachment.errors.js';
import type { AttachmentStatus } from './attachment-status.js';

async function withStatus(context: ServiceContext, status: AttachmentStatus) {
  const attachment = await uploaded(context);
  const row = context.repository.rows.get(attachment.id);
  if (row === undefined) {
    throw new Error('the row was just inserted');
  }
  context.repository.rows.set(attachment.id, { ...row, status });
  return attachment;
}

describe('requestDownload', () => {
  it.each([
    'pending_upload',
    'quarantined',
    'scan_failed',
    'infected',
    'rejected',
    'deleted',
  ] as const)(
    'refuses a %s attachment as not found: only clean files are served',
    async (status) => {
      const context = setup();
      const attachment = await withStatus(context, status);

      await expect(context.service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
        AttachmentNotFoundError,
      );
    },
  );

  it('never serves a file the scanner called infected, and removes its object', async () => {
    const context = setup();
    context.scanner.next = 'infected';

    const confirmed = await uploadedAndConfirmed(context);

    expect(confirmed.status).toBe('infected');
    expect(context.memory.keys()).toEqual([]);
    await expect(context.service.requestDownload(callerA1, confirmed.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });

  it('hands out a short-lived link for a clean file', async () => {
    const context = setup();
    const confirmed = await uploadedAndConfirmed(context);
    const presign = vi.spyOn(context.memory, 'presignGet');

    const link = await context.service.requestDownload(callerA1, confirmed.id);

    expect(link.filename).toBe('Site plan.pdf');
    expect(presign).toHaveBeenCalledWith({
      key: confirmed.storageKey,
      // The configured lifetime is 300 seconds; a link that reads a file gets a minute.
      expiresInSeconds: 60,
      contentDisposition: expect.stringMatching(
        /^attachment; filename="Site plan\.pdf"/,
      ) as unknown,
      responseContentType: 'application/octet-stream',
    });
  });

  it('answers 404 when the policy hides the parent record of a clean file', async () => {
    const context = setup();
    const confirmed = await uploadedAndConfirmed(context);
    context.policy.canViewResult = false;

    await expect(context.service.requestDownload(callerA1, confirmed.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });

  it.each([
    ['another tenant', callerFor(principalFor('site_engineer', { tenantId: TENANT_B }))],
    ['another project', callerFor(principalFor('site_engineer'), PROJECT_2)],
  ])('answers 404 to a caller from %s, even for a clean file', async (_label, caller) => {
    const context = setup();
    const confirmed = await uploadedAndConfirmed(context);

    await expect(context.service.requestDownload(caller, confirmed.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });
});
