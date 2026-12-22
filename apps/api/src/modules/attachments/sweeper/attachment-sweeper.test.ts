import { describe, expect, it, vi } from 'vitest';
import {
  FixedRuntime,
  testConfig,
  TENANT_A,
  PROJECT_1,
} from '../../../../test/support/attachments-fixtures.js';
import { InMemoryObjectStorage, ObjectStorageError } from '../../../platform/storage/index.js';
import { type AbandonedUpload, AbandonedUploadStore } from './abandoned-upload.store.js';
import { AttachmentSweeper } from './attachment-sweeper.js';

class FakeStore extends AbandonedUploadStore {
  deleted: string[] = [];
  lastCutoff: Date | undefined;
  lastLimit: number | undefined;
  /** Ids whose row changed under the sweeper (the client confirmed in time). */
  changed = new Set<string>();

  constructor(readonly rows: AbandonedUpload[]) {
    super();
  }

  findAbandoned(createdBefore: Date, _now: Date, limit: number): Promise<AbandonedUpload[]> {
    this.lastCutoff = createdBefore;
    this.lastLimit = limit;
    return Promise.resolve(this.rows);
  }

  markDeleted(upload: AbandonedUpload): Promise<boolean> {
    if (this.changed.has(upload.id)) {
      return Promise.resolve(false);
    }
    this.deleted.push(upload.id);
    return Promise.resolve(true);
  }
}

const upload = (n: number): AbandonedUpload => ({
  id: `00000000-0000-4000-8000-00000000000${String(n)}`,
  tenantId: TENANT_A,
  projectId: PROJECT_1,
  storageKey: `t/${TENANT_A}/pending/${String(n)}`,
  rowVersion: 1,
});

function setup(rows: AbandonedUpload[], env: Record<string, string> = {}) {
  const store = new FakeStore(rows);
  const storage = new InMemoryObjectStorage();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const config = testConfig(env);
  const sweeper = new AttachmentSweeper(
    store,
    storage,
    new FixedRuntime(),
    config.attachments,
    logger,
  );
  return { store, storage, logger, sweeper };
}

describe('AttachmentSweeper', () => {
  it('deletes the pending object and marks the row deleted for each abandoned upload', async () => {
    const { store, storage, sweeper } = setup([upload(1), upload(2)]);
    storage.simulateUpload(upload(1).storageKey, 5, 'application/pdf');

    const result = await sweeper.sweepOnce();

    expect(result).toEqual({ examined: 2, deleted: 2, skipped: 0, failed: 0 });
    expect(store.deleted).toEqual([upload(1).id, upload(2).id]);
    expect(storage.keys()).toEqual([]);
  });

  it('asks only for uploads older than the configured age, in batches of the configured size', async () => {
    const { store, sweeper } = setup([], {
      ATTACHMENT_PENDING_MAX_AGE_SECONDS: '3600',
      ATTACHMENT_SWEEPER_BATCH_SIZE: '7',
    });

    await sweeper.sweepOnce();

    expect(store.lastCutoff).toEqual(new Date('2026-12-07T09:00:00.000Z'));
    expect(store.lastLimit).toBe(7);
  });

  it('leaves a row alone when it changed under the sweeper (the client confirmed in time)', async () => {
    const { store, sweeper } = setup([upload(1)]);
    store.changed.add(upload(1).id);

    const result = await sweeper.sweepOnce();

    expect(result).toEqual({ examined: 1, deleted: 0, skipped: 1, failed: 0 });
  });

  it('logs and counts a storage failure, keeps the row pending, and carries on with the batch', async () => {
    const { store, storage, logger, sweeper } = setup([upload(1), upload(2)]);
    vi.spyOn(storage, 'delete').mockRejectedValueOnce(new ObjectStorageError('delete'));

    const result = await sweeper.sweepOnce();

    expect(result).toEqual({ examined: 2, deleted: 1, skipped: 0, failed: 1 });
    expect(store.deleted).toEqual([upload(2).id]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentId: upload(1).id, tenantId: TENANT_A }) as unknown,
      expect.stringContaining('stays pending') as unknown,
    );
  });

  it('removes the object before marking the row, so a failure between them can be retried', async () => {
    const { store, storage, sweeper } = setup([upload(1)]);
    const order: string[] = [];
    vi.spyOn(storage, 'delete').mockImplementation(() => {
      order.push('object');
      return Promise.resolve();
    });
    vi.spyOn(store, 'markDeleted').mockImplementation(() => {
      order.push('row');
      return Promise.resolve(true);
    });

    await sweeper.sweepOnce();

    expect(order).toEqual(['object', 'row']);
  });
});
