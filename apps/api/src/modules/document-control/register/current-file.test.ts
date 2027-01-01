import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { currentFileOf } from './current-file.js';

describe('the file a revision shows', () => {
  it('is none for an archived one, whatever was pinned, without reading anything', async () => {
    const unread = undefined as unknown as TenantTransaction;

    await expect(
      currentFileOf(unread, { id: 'r', container: 'archived', attachmentId: 'f' }),
    ).resolves.toBeUndefined();
  });
});
