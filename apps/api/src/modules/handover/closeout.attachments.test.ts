import { describe, expect, it, vi } from 'vitest';
import * as repository from './closeout-item.repository.js';
import { closeoutAttachments } from './closeout.attachments.js';

const database = { withScope: <T>(_scope: unknown, work: (tx: never) => T) => work({} as never) };
const files = closeoutAttachments(database);
const scope = (partyOrgId: string) => ({ tenantId: 't', projectId: 'p', partyOrgId });

const stored = (status: string) =>
  vi
    .spyOn(repository, 'findItem')
    .mockResolvedValue({ status, ownerOrgId: 'provider' } as repository.StoredItem);

describe('the files of a close-out item', () => {
  it('are added by the providing company alone', async () => {
    stored('draft');

    await expect(files.takesFiles?.(scope('provider'), 'i')).resolves.toBe(true);
    await expect(files.takesFiles?.(scope('rival'), 'i')).resolves.toBe(false);
  });

  it.each(['in_review', 'accepted', 'waived', 'not_applicable'])(
    'are no longer added once the item is %s',
    async (status) => {
      stored(status);

      await expect(files.takesFiles?.(scope('provider'), 'i')).resolves.toBe(false);
    },
  );

  it('are as private as the item: its provider is what permission is decided on', async () => {
    stored('draft');

    await expect(files.resolve(scope('rival'), 'i', 'write')).resolves.toMatchObject({
      ownerOrgId: 'provider',
    });
  });

  it('belong to no item that does not exist', async () => {
    vi.spyOn(repository, 'findItem').mockResolvedValue(undefined);

    await expect(files.resolve(scope('provider'), 'i', 'write')).resolves.toBeUndefined();
    await expect(files.takesFiles?.(scope('provider'), 'i')).resolves.toBe(false);
  });
});
