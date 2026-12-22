import { describe, expect, it } from 'vitest';
import {
  InMemoryAttachmentRepository,
  PROJECT_1,
  TENANT_A,
} from '../../../test/support/attachments-fixtures.js';
import type { JobSummary } from '../../platform/jobs/define-job.js';
import { InMemoryObjectStorage } from '../../platform/storage/in-memory-object-storage.js';
import { orphanSweepRun, SWEEP_BATCH } from './attachment.orphan-sweep.job.js';
import { SystemAttachmentRuntime } from './attachment.runtime.js';

const DAY_MS = 86_400_000;
const OBJECTS = SWEEP_BATCH * 2 + 50;

const key = (index: number): string =>
  `t/${TENANT_A}/${PROJECT_1}/stored/22222222-0000-4000-8000-${String(index).padStart(12, '0')}`;

/** A store of old files nothing refers to, and one saved value, as the scheduler keeps it. */
function setUp(objects = OBJECTS) {
  const storage = new InMemoryObjectStorage(() => new Date(Date.now() - 2 * DAY_MS));
  for (let index = 0; index < objects; index += 1) {
    storage.simulateUpload(key(index), 1, 'application/pdf');
  }
  const repository = new InMemoryAttachmentRepository();
  const warnings: { fields: unknown; message: string }[] = [];
  const logger = {
    info: () => undefined,
    warn: (fields: unknown, message: string) => {
      warnings.push({ fields, message });
    },
    error: () => undefined,
  };
  let saved: string | undefined;
  const state = {
    read: () => Promise.resolve(saved),
    write: (value: string | undefined) => {
      saved = value;
      return Promise.resolve();
    },
  };
  /** `stop` asks the run to stop before it starts, so it does exactly one batch. */
  const run = (mode: 'delete' | 'dry-run', { stop = false } = {}): Promise<JobSummary> => {
    const controller = new AbortController();
    if (stop) {
      controller.abort();
    }
    return orphanSweepRun(
      { repository, storage, runtime: new SystemAttachmentRuntime(), logger },
      mode,
    )({ signal: controller.signal, state });
  };
  return { storage, repository, warnings, run, saved: () => saved, state };
}

describe('a pass of the orphan sweep over several runs', () => {
  it('stops after the current batch when asked, and says the pass is not complete', async () => {
    const { run } = setUp();

    await expect(run('dry-run', { stop: true })).resolves.toMatchObject({
      examined: SWEEP_BATCH,
      wouldDelete: SWEEP_BATCH,
      complete: 0,
    });
  });

  it('carries on where it stopped and counts the whole pass', async () => {
    const { run, saved } = setUp();
    await run('dry-run', { stop: true });
    await expect(run('dry-run', { stop: true })).resolves.toMatchObject({
      examined: SWEEP_BATCH * 2,
      complete: 0,
    });

    await expect(run('dry-run')).resolves.toMatchObject({
      examined: OBJECTS,
      wouldDelete: OBJECTS,
      complete: 1,
    });
    expect(saved()).toBeUndefined();
  });

  it('starts again at the first file after a complete pass', async () => {
    const { run } = setUp();
    await run('dry-run');

    await expect(run('dry-run')).resolves.toMatchObject({ examined: OBJECTS, complete: 1 });
  });

  it('starts the delete pass at the beginning when the mode changes in the middle', async () => {
    const { run, storage } = setUp();
    await run('dry-run', { stop: true });

    await expect(run('delete')).resolves.toMatchObject({
      examined: OBJECTS,
      deleted: OBJECTS,
      wouldDelete: 0,
      complete: 1,
    });
    expect(storage.keys()).toEqual([]);
  });

  it('starts at the beginning when the saved value cannot be read', async () => {
    const { run, state } = setUp();
    await state.write('t/a-key-saved-by-an-older-release');

    await expect(run('dry-run')).resolves.toMatchObject({ examined: OBJECTS, complete: 1 });
  });

  it('passes a failed delete on as a warning, without the key', async () => {
    const { run, storage, warnings } = setUp(1);
    storage.delete = () => Promise.reject(new Error('store is down'));

    await expect(run('delete')).resolves.toMatchObject({ failed: 1, deleted: 0 });

    expect(warnings.map((warning) => warning.message)).toEqual([
      'The orphan sweep could not delete an object',
    ]);
    expect(JSON.stringify(warnings)).not.toContain(key(0));
  });
});

describe('the orphan sweep and a database that does not know the files', () => {
  it('leaves and counts the files of a tenant it does not know', async () => {
    const { run, storage } = setUp(0);
    const foreign = `t/99999999-0000-4000-8000-000000000009/${PROJECT_1}/stored/22222222-0000-4000-8000-000000000001`;
    storage.simulateUpload(foreign, 1, 'application/pdf');

    await expect(run('delete')).resolves.toMatchObject({ unknownTenant: 1, deleted: 0 });
    expect(storage.keys()).toEqual([foreign]);
  });

  it('stops with an error, deleting nothing, when the database holds no tenant', async () => {
    const { run, storage, repository } = setUp(3);
    repository.tenantIds.clear();

    await expect(run('delete')).rejects.toMatchObject({ code: 'ORPHAN_SWEEP_NO_TENANT' });
    expect(storage.keys()).toHaveLength(3);
  });

  it('succeeds on a new installation: no tenant and no file', async () => {
    const { run, repository } = setUp(0);
    repository.tenantIds.clear();

    await expect(run('delete')).resolves.toMatchObject({ examined: 0, complete: 1 });
  });
});
