import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { PresignGetInput } from '../../platform/storage/index.js';
import { pendingKeyFor } from './attachment.storage.js';
import { RecordFileLinks } from './record-file-links.js';

const owner = {
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  projectId: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
};
const row = {
  ...owner,
  status: 'clean',
  storageKey: pendingKeyFor(owner, 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0'),
  originalFilename: 'sheet A.pdf',
  declaredContentType: 'application/pdf',
};
const transaction = {
  select: () => ({ from: () => ({ where: () => Promise.resolve([row]) }) }),
} as unknown as TenantTransaction;

async function signed(disposition: 'inline' | 'attachment', configuredTtl = 300) {
  const asked: PresignGetInput[] = [];
  const links = new RecordFileLinks(
    {
      presignGet: (input) => {
        asked.push(input);
        return Promise.resolve({ url: 'x', method: 'GET', headers: {}, expiresAt: new Date(0) });
      },
    },
    configuredTtl,
  );
  await links.linkTo(
    transaction,
    { recordType: 'drawing_revision', recordId: 'r', fileId: 'f' },
    disposition,
  );
  return asked[0];
}

describe('the link to the file of a record', () => {
  it('saves a file under a neutral type, by a link that lives a minute at most', async () => {
    expect((await signed('attachment', 30))?.expiresInSeconds).toBe(30);
    expect(await signed('attachment')).toMatchObject({
      expiresInSeconds: 60,
      responseContentType: 'application/octet-stream',
      contentDisposition: expect.stringMatching(/^attachment; filename="sheet A.pdf"/) as string,
    });
  });

  it('shows a file in place under its own type, for a minute at most', async () => {
    expect(await signed('inline')).toMatchObject({
      expiresInSeconds: 60,
      responseContentType: 'application/pdf',
      contentDisposition: expect.stringMatching(/^inline; filename="sheet A.pdf"/) as string,
    });
    expect((await signed('inline', 30))?.expiresInSeconds).toBe(30);
  });
});
