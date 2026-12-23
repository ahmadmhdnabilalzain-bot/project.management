import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MAIN,
  WORKERS,
  activeDevice,
  callersOf,
  company,
  onRoster,
  post,
  revoke,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import { storedEvents } from './support/attendance-events-read.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/** Why an event is not yet counted, and what its method proves (M10-2a). */
let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const stored = (deviceId: string) => storedEvents(fixture, deviceId);
const reasons = async (deviceId: string) => (await stored(deviceId)).map((row) => row.reason);

/** A swipe as a device without an authorisation list reports it. */
const withoutListState = (deviceSeq: number) => {
  const { listState: _omitted, ...rest } = swipe(deviceSeq, WORKERS.main);
  return rest;
};

describe('the authorisation list', () => {
  it('is required from a managed device: no state counts as stale', async () => {
    const gate = await activeDevice(undefined, undefined, { credentialClass: 'managed' });

    await post(gate, [
      withoutListState(1),
      swipe(2, WORKERS.main),
      swipe(3, WORKERS.main, { listState: 'stale' }),
    ]);

    expect(await reasons(gate.id)).toEqual(['LIST_STALE', null, 'LIST_STALE']);
  });

  it('is not expected from a vendor terminal, which keeps none', async () => {
    const gate = await activeDevice();

    await post(gate, [withoutListState(1), swipe(2, WORKERS.main, { listState: 'stale' })]);

    expect(await reasons(gate.id)).toEqual([null, 'LIST_STALE']);
  });
});

describe('the day of an event', () => {
  it('is the UAE day: an assignment that ended on the 1st does not cover 00:30 on the 2nd', async () => {
    const worker = 'c0000000-0000-4000-8000-000000000031';
    await onRoster(worker, MAIN, MAIN, '2021-05-01');
    const gate = await activeDevice();

    await post(gate, [
      swipe(1, worker, { deviceTime: '2021-05-01T19:30:00.000Z' }),
      swipe(2, worker, { deviceTime: '2021-05-01T20:30:00.000Z' }),
    ]);

    expect(await reasons(gate.id)).toEqual([null, 'WORKER_NOT_DEPLOYED']);
  });

  it('is not covered by a planned assignment', async () => {
    const worker = 'c0000000-0000-4000-8000-000000000032';
    await onRoster(worker, MAIN, MAIN, null, 'planned');
    const gate = await activeDevice();

    await post(gate, [swipe(1, worker)]);

    expect(await reasons(gate.id)).toEqual(['WORKER_NOT_DEPLOYED']);
  });
});

describe('the other reasons', () => {
  it('marks a clock that is wrong', async () => {
    const gate = await activeDevice();
    const behind = '2021-05-01T08:00:00.000Z';

    await post(gate, [swipe(1, WORKERS.main, { deviceTime: behind })], 'ingest', behind);

    expect(await reasons(gate.id)).toEqual(['CLOCK_SKEW']);
  });

  it('marks what a revoked device still held', async () => {
    const gate = await activeDevice();
    await revoke(gate);

    await post(gate, [swipe(1, WORKERS.main)], 'quarantine');

    expect(await reasons(gate.id)).toEqual(['LATE_FROM_REVOKED_DEVICE']);
  });

  it('marks the events of a device whose owner is not active', async () => {
    const owner = 'b0000000-0000-4000-8000-000000000041';
    await company(owner, 'enabling_contractor');
    const gate = await activeDevice(...callersOf(owner));
    await fixture.adminExec(
      `update participants set status = 'suspended'
       where tenant_id = $1 and project_id = $2 and organisation_id = $3`,
      [TENANT_A, PROJECT_A1, owner],
    );

    await post(gate, [swipe(1, WORKERS.main)]);

    expect(await reasons(gate.id)).toEqual(['EMPLOYER_INACTIVE']);
  });
});

describe('what a QR code proves', () => {
  it.each([
    ['attended', 'attended_qr'],
    ['unattended', 'unattended_qr'],
  ] as const)('at an %s device: %s', async (mode, assurance) => {
    const gate = await activeDevice(undefined, undefined, { mode });

    await post(gate, [swipe(1, WORKERS.main, { verificationMethod: 'qr' })]);

    expect((await stored(gate.id))[0]?.assurance).toBe(assurance);
  });
});

describe('a removal in progress', () => {
  it('holds the event back until the removal has committed', async () => {
    const gate = await activeDevice();
    const removal = await fixture.postgres.adminPool.connect();
    let ingest: ReturnType<typeof post> | undefined;
    let settled = false;
    try {
      // The lock a removal of a participant takes (migration 0035).
      await removal.query('begin');
      await removal.query(
        `select pg_advisory_xact_lock(hashtextextended('pm.grants.project:' || $1::text || ':' || $2::text, 0))`,
        [TENANT_A, PROJECT_A1],
      );
      ingest = post(gate, [swipe(1, WORKERS.main)]);
      void ingest.finally(() => (settled = true));
      await expect
        .poll(async () => {
          const { rows } = await fixture.postgres.adminPool.query<{ n: number }>(
            `select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
          );
          return rows[0]?.n;
        })
        .toBe(1);
      expect(settled).toBe(false);
      await removal.query('commit');
    } finally {
      removal.release();
    }
    await ingest;
    expect(await stored(gate.id)).toHaveLength(1);
  });
});
