import { describe, expect, it, vi } from 'vitest';
import { setup, uploaded } from '../../../test/support/attachment-service-context.js';
import {
  callerA1,
  FixedRuntime,
  PROJECT_1,
  TENANT_A,
  UPLOADED_SHA256,
} from '../../../test/support/attachments-fixtures.js';
import { InMemoryObjectStorage } from '../../platform/storage/index.js';
import { completionLeaseMs } from './attachment.completion-admission.js';
import {
  MIN_SWEEP_AGE_MS,
  sweepOrphanedUploads,
  type ProtectedFileLookup,
  type SweepOptions,
} from './attachment.orphan-sweep.js';
import type { AttachmentStatus } from './attachment-status.js';

const HOUR_MS = 3_600_000;
const TWO_DAYS_H = 48;
const ONE_MINUTE_H = 1 / 60;
const JUST_UNDER_A_DAY_H = 23;
const A_YEAR_H = 8_760;
const SIZE = 2048;
/** The upload and the copy being checked. */
const BOTH_COPIES = 2;
const BATCH = 4;
const START = new FixedRuntime().now().getTime();
const LARGEST_CONFIGURABLE_BYTES = 5_368_709_120;
const UUID = '12345678-1234-4123-8123-123456789012';
const ORPHAN_PENDING = `pending/${TENANT_A}/${PROJECT_1}/${UUID}`;
const ORPHAN_STORED = `t/${TENANT_A}/${PROJECT_1}/stored/${UUID}`;
const PROTECTED_PENDING = `pending/${TENANT_A}/${PROJECT_1}/protected-${UUID}`;
const PROTECTED_STORED = `t/${TENANT_A}/${PROJECT_1}/stored/protected-${UUID}`;
/** A layout from before keys named the project: its row cannot be looked up, so it stays. */
const UNSCOPED = `t/${TENANT_A}/pending/${UUID}`;

/** Stands in for `grt_attachments`, which the sweep can only ask about, one key at a time. */
class FakeProtectedFiles implements ProtectedFileLookup {
  readonly keys = new Map<string, AttachmentStatus>();
  failAfter = Number.POSITIVE_INFINITY;
  private calls = 0;

  statusOfKey(_scope: unknown, storageKey: string): Promise<AttachmentStatus | undefined> {
    this.calls += 1;
    return this.calls > this.failAfter
      ? Promise.reject(new Error('lookup is down'))
      : Promise.resolve(this.keys.get(storageKey));
  }
}

class ClockAt extends FixedRuntime {
  constructor(private readonly hours: number) {
    super();
  }

  override now(): Date {
    return new Date(START + this.hours * HOUR_MS);
  }
}

/** Objects are written "at the start"; the sweep runs two days later unless told otherwise. */
function world() {
  const clock = { hours: 0 };
  const memory = new InMemoryObjectStorage(() => new Date(START + clock.hours * HOUR_MS));
  const context = setup({ storage: memory });
  const counter = { add: vi.fn() };
  const protectedFiles = new FakeProtectedFiles();
  const sweep = (options: SweepOptions = { dryRun: false }, hoursLater = TWO_DAYS_H) =>
    sweepOrphanedUploads(
      {
        repository: context.repository,
        protectedFiles,
        storage: memory,
        runtime: new ClockAt(hoursLater),
        logger: context.logger,
        counter,
      },
      options,
    );
  const put = (key: string) => {
    memory.simulateUpload(key, SIZE, 'application/pdf');
  };
  const slot = async () => {
    const attachment = await uploaded(context);
    put(attachment.storageKey);
    return attachment;
  };
  const row = (id: string) => context.repository.rows.get(id);
  return { ...context, memory, clock, counter, protectedFiles, sweep, put, slot, row };
}

describe('sweeping orphaned uploads', () => {
  it('removes old objects that no row refers to, under every layout', async () => {
    const { put, sweep, memory } = world();
    const keys = [ORPHAN_PENDING, ORPHAN_STORED];
    keys.forEach(put);

    const report = await sweep();

    expect(memory.keys()).toEqual([]);
    expect(report).toMatchObject({ examined: keys.length, deleted: keys.length, kept: 0 });
    expect(report.nextCursor).toBeUndefined();
  });

  it.each([
    ['pending_upload', PROTECTED_PENDING, true],
    ['quarantined', PROTECTED_STORED, true],
    ['clean', PROTECTED_STORED, true],
    ['scan_failed', PROTECTED_STORED, true],
    ['infected', PROTECTED_STORED, false],
    ['deleted', PROTECTED_PENDING, false],
    ['rejected', PROTECTED_STORED, true],
  ] as const)(
    'treats an object named by a %s grant-protected row correctly: %s',
    async (status, key, kept) => {
      const { put, sweep, memory, protectedFiles } = world();
      put(key);
      protectedFiles.keys.set(key, status);

      await sweep();

      expect(memory.keys()).toEqual(kept ? [key] : []);
    },
  );

  it('removes nothing when it cannot ask about grant-protected files', async () => {
    const { put, sweep, memory, protectedFiles } = world();
    // The first is an ordinary orphan, judged for removal before the lookup fails.
    const keys = [ORPHAN_PENDING, PROTECTED_STORED];
    keys.forEach(put);
    protectedFiles.failAfter = 0;

    await expect(sweep()).rejects.toThrow('lookup is down');

    expect(memory.keys().sort()).toEqual([...keys].sort());
  });

  it('keeps every grant-protected object when nothing can be asked about it', async () => {
    const { repository, memory, logger, put } = world();
    [ORPHAN_PENDING, ORPHAN_STORED, PROTECTED_PENDING, PROTECTED_STORED].forEach(put);

    // As the worker runs it: no lookup, because it does not hold the sweeper's login.
    const report = await sweepOrphanedUploads(
      { repository, storage: memory, runtime: new ClockAt(TWO_DAYS_H), logger },
      { dryRun: false },
    );

    expect(memory.keys().sort()).toEqual([PROTECTED_PENDING, PROTECTED_STORED].sort());
    expect(report).toMatchObject({ deleted: 2, kept: 2 });
  });

  it('removes the object of an infected file whose delete failed at scan time', async () => {
    const { slot, row, repository, sweep, memory, put } = world();
    const attachment = await slot();
    const storageKey = ORPHAN_STORED;
    put(storageKey);
    repository.rows.set(attachment.id, {
      ...(row(attachment.id) ?? attachment),
      status: 'infected',
      storageKey,
    });

    await sweep();

    expect(memory.keys()).not.toContain(storageKey);
  });

  it('leaves a key that names no project: no row can be looked up for it', async () => {
    const { put, sweep, memory } = world();
    put(UNSCOPED);

    const report = await sweep();

    expect(memory.keys()).toEqual([UNSCOPED]);
    expect(report).toMatchObject({ deleted: 0, unrecognised: 1 });
  });

  it('keeps an object younger than the minimum age', async () => {
    const { put, sweep, memory } = world();
    put(ORPHAN_STORED);

    const report = await sweep({ dryRun: false }, JUST_UNDER_A_DAY_H);

    expect(memory.keys()).toEqual([ORPHAN_STORED]);
    expect(report).toMatchObject({ deleted: 0, kept: 1 });
  });

  it('keeps the stored copy of a completed upload, however old', async () => {
    const { slot, service, sweep, memory } = world();
    const attachment = await slot();
    const done = await service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);

    await sweep({ dryRun: false }, A_YEAR_H);

    expect(memory.keys()).toEqual([done.storageKey]);
  });

  it('closes an upload nobody confirmed, then removes its object', async () => {
    const { slot, sweep, memory, row } = world();
    const attachment = await slot();

    const report = await sweep();

    expect(row(attachment.id)?.status).toBe('deleted');
    expect(memory.keys()).toEqual([]);
    expect(report.deleted).toBe(1);
  });

  it.each(['rejected', 'deleted'] as const)(
    'removes what a %s upload left behind',
    async (status) => {
      const { slot, sweep, memory, repository, row } = world();
      const attachment = await slot();
      repository.rows.set(attachment.id, { ...attachment, status });

      await sweep();

      expect(memory.keys()).toEqual([]);
      expect(row(attachment.id)?.status).toBe(status);
    },
  );

  it('keeps the upload of a slot issued recently, however old the object looks', async () => {
    const { slot, sweep, memory, clock, row } = world();
    clock.hours = -TWO_DAYS_H;
    const attachment = await slot(); // the row is created now

    await sweep({ dryRun: false }, ONE_MINUTE_H);

    expect(memory.keys()).toEqual([attachment.storageKey]);
    expect(row(attachment.id)?.status).toBe('pending_upload');
  });

  it.each(['rejected', 'deleted'] as const)(
    'keeps the checked copy a %s row still refers to',
    async (status) => {
      const { slot, service, sweep, memory, repository } = world();
      const attachment = await slot();
      const done = await service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
      repository.rows.set(done.id, { ...done, status });

      await sweep();

      expect(memory.keys()).toEqual([done.storageKey]);
    },
  );

  it('never touches an object a running completion is using', async () => {
    const { slot, service, sweep, memory, clock, repository, row } = world();
    clock.hours = -TWO_DAYS_H; // uploaded long ago, confirmed only now
    const attachment = await slot();
    repository.rows.set(attachment.id, { ...attachment, createdAt: new Date(0) });
    clock.hours = 0;
    const realDigest = memory.digest.bind(memory);
    let during: { keys: number; status: string | undefined } | undefined;
    vi.spyOn(memory, 'digest').mockImplementationOnce(async (input) => {
      await sweep({ dryRun: false }, ONE_MINUTE_H);
      during = { keys: memory.keys().length, status: row(attachment.id)?.status };
      return realDigest(input);
    });

    const done = await service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);

    expect(during).toEqual({ keys: BOTH_COPIES, status: 'pending_upload' });
    expect(done.status).toBe('clean');
  });

  it('leaves keys it does not recognise', async () => {
    const { put, sweep, memory } = world();
    const unknown = ['pending/notes.txt', `t/${TENANT_A}/exports/${UUID}`, 't/x/stored/y'];
    unknown.forEach(put);

    const report = await sweep();

    expect(memory.keys()).toEqual([...unknown].sort());
    expect(report).toMatchObject({ deleted: 0, unrecognised: unknown.length });
  });

  it('changes nothing in a dry run, which is the default', async () => {
    const { put, slot, sweep, memory, row, counter } = world();
    put(ORPHAN_STORED);
    const attachment = await slot();

    const report = await sweep({});

    const orphanAndAbandoned = 2;
    expect(report).toMatchObject({ deleted: 0, wouldDelete: orphanAndAbandoned });
    expect(memory.keys()).toHaveLength(orphanAndAbandoned);
    expect(row(attachment.id)).toMatchObject({ status: 'pending_upload', rowVersion: 1 });
    expect(counter.add).toHaveBeenCalledWith(orphanAndAbandoned, {
      'pm.sweep.outcome': 'would_delete',
    });
  });

  it('examines at most the batch limit and resumes where it stopped', async () => {
    const { put, sweep, memory } = world();
    const keys = ['1', '2', '3'].flatMap((n) => [
      `pending/${TENANT_A}/${PROJECT_1}/${UUID.slice(0, -1)}${n}`,
      `t/${TENANT_A}/${PROJECT_1}/stored/${UUID.slice(0, -1)}${n}`,
    ]);
    keys.forEach(put);

    const first = await sweep({ dryRun: false, limit: BATCH });
    const second = await sweep({ dryRun: false, limit: BATCH, cursor: first.nextCursor });

    expect([first.examined, second.examined]).toEqual([BATCH, keys.length - BATCH]);
    expect(second.nextCursor).toBeUndefined();
    expect(memory.keys()).toEqual([]);
  });

  it('pages past objects it keeps until the cursor is empty', async () => {
    const { put, sweep, memory } = world();
    const ids = ['1', '2', '3', '4', '5'].map((n) => `${UUID.slice(0, -1)}${n}`);
    const keys = ids.map((id, n) =>
      n < 3 ? `pending/${TENANT_A}/${PROJECT_1}/${id}` : `t/${TENANT_A}/${PROJECT_1}/stored/${id}`,
    );
    keys.forEach(put);
    const limit = 2;

    let examined = 0;
    let cursor: string | undefined;
    let calls = 0;
    do {
      // Too young to remove, so nothing leaves the listing and only the cursor makes progress.
      const report = await sweep({ dryRun: false, limit, cursor }, JUST_UNDER_A_DAY_H);
      examined += report.kept;
      cursor = report.nextCursor;
      calls += 1;
    } while (cursor !== undefined && calls < keys.length);

    expect({ examined, cursor }).toEqual({ examined: keys.length, cursor: undefined });
    expect(memory.keys()).toHaveLength(keys.length);
  });

  it('refuses a minimum age a completion could outlast', async () => {
    const { sweep } = world();

    await expect(sweep({ minAgeMs: MIN_SWEEP_AGE_MS - 1 })).rejects.toThrow(RangeError);
    await expect(sweep({ limit: 0 })).rejects.toThrow(RangeError);
    expect(MIN_SWEEP_AGE_MS).toBeGreaterThan(completionLeaseMs(LARGEST_CONFIGURABLE_BYTES));
  });

  it('counts and logs a failed delete, and carries on', async () => {
    const { put, sweep, memory, logger, counter } = world();
    put(ORPHAN_PENDING);
    put(ORPHAN_STORED);
    vi.spyOn(memory, 'delete').mockRejectedValueOnce(new Error('refused'));

    const report = await sweep();

    expect(report).toMatchObject({ deleted: 1, failed: 1 });
    expect(counter.add).toHaveBeenCalledWith(1, { 'pm.sweep.outcome': 'failed' });
    expect(counter.add).toHaveBeenCalledWith(1, { 'pm.sweep.outcome': 'deleted' });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ objectRef: expect.any(String) as string }),
      'The orphan sweep could not delete an object',
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(ORPHAN_PENDING);
  });

  it('deletes nothing when the database cannot say whether a row refers to an object', async () => {
    const { put, sweep, memory, repository } = world();
    put(ORPHAN_STORED);
    vi.spyOn(repository, 'findByStorageKey').mockRejectedValueOnce(new Error('database down'));

    await expect(sweep()).rejects.toThrow('database down');
    expect(memory.keys()).toEqual([ORPHAN_STORED]);
  });
});

describe('a truncated listing that names no key', () => {
  const emptyAndTruncated = { objects: [], truncated: true };

  it('fails on the first prefix, without a cursor', async () => {
    const { memory, sweep } = world();
    const list = vi.spyOn(memory, 'list').mockResolvedValue(emptyAndTruncated);

    await expect(sweep()).rejects.toMatchObject({ code: 'ORPHAN_SWEEP_EMPTY_LISTING' });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('fails with a cursor, and does not report the pass as complete', async () => {
    const { memory, sweep } = world();
    vi.spyOn(memory, 'list').mockResolvedValue(emptyAndTruncated);

    await expect(sweep({ dryRun: false, cursor: ORPHAN_STORED })).rejects.toMatchObject({
      code: 'ORPHAN_SWEEP_EMPTY_LISTING',
    });
  });
});
