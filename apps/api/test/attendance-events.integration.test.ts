import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AS_CONSULTANT,
  CONSULTANT,
  CONSULTANT_APPROVER,
  MAIN,
  SPECIALIST,
  WORKERS,
  activeDevice,
  post,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import { readableBy, refusalFor, storedEvents } from './support/attendance-events-read.js';
import type { ProjectStructureFixture } from './support/project-structure-fixture.js';

/**
 * Attendance events against real PostgreSQL (M10-2a, rulings on #315): who is granted each event,
 * why one is not yet counted, and what the database refuses.
 */
let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const stored = (deviceId: string) => storedEvents(fixture, deviceId);
const readable = (orgId: string, deviceId: string) => readableBy(fixture, orgId, deviceId);
const asParty = (orgId: string, statement: ReturnType<typeof sql>) =>
  refusalFor(fixture, orgId, statement);

describe('who is granted an event', () => {
  it('grants the holder of the worker, and nobody else when the holder runs the device', async () => {
    const device = await activeDevice();

    await post(device, [swipe(1, WORKERS.main), swipe(2, WORKERS.sub)]);

    expect(await stored(device.id)).toMatchObject([
      { seq: 1, worker: WORKERS.main, reason: null, grants: [`${MAIN}:originator`] },
      { seq: 2, worker: WORKERS.sub, reason: null, grants: [`${MAIN}:originator`] },
    ]);
  });

  it('shows the contractor gate the consultant’s own person, as addressee', async () => {
    const device = await activeDevice();

    await post(device, [swipe(1, WORKERS.consultant)]);

    expect((await stored(device.id))[0]?.grants).toEqual([
      `${MAIN}:addressee`,
      `${CONSULTANT}:originator`,
    ]);
    expect(await readable(CONSULTANT, device.id)).toEqual([1]);
  });

  it('gives a consultant that runs a gate its own people and nobody else’s', async () => {
    const device = await activeDevice(AS_CONSULTANT, CONSULTANT_APPROVER);

    await post(device, [
      swipe(1, WORKERS.main),
      swipe(2, WORKERS.consultant),
      swipe(3, 'BADGE-404'),
    ]);

    expect(await readable(CONSULTANT, device.id)).toEqual([2, 3]);
    expect(await readable(MAIN, device.id)).toEqual([1]);
    expect((await stored(device.id))[2]).toMatchObject({
      worker: null,
      reason: 'WORKER_UNMAPPED',
      grants: [`${CONSULTANT}:originator`],
    });
  });

  it('gives a record-only company no grant and another company nothing', async () => {
    const device = await activeDevice();

    await post(device, [swipe(1, WORKERS.specialist)]);

    expect(await readable(SPECIALIST, device.id)).toEqual([]);
    expect(await readable(CONSULTANT, device.id)).toEqual([]);
    expect(await readable(MAIN, device.id)).toEqual([1]);
  });
});

describe('when an event is not yet counted', () => {
  it('says why, and still stores it', async () => {
    const device = await activeDevice();

    await post(device, [
      swipe(1, WORKERS.ended),
      swipe(2, WORKERS.main, { listState: 'stale' }),
      swipe(3, WORKERS.main, { verificationMethod: 'manual' }),
      swipe(5, WORKERS.main),
    ]);

    expect((await stored(device.id)).map((row) => row.reason)).toEqual([
      'WORKER_NOT_DEPLOYED',
      'LIST_STALE',
      'MANUAL_PENDING_COSIGN',
      'SEQ_GAP',
    ]);
  });

  it('makes one event however often the batch is sent', async () => {
    const device = await activeDevice();
    const events = [swipe(1, WORKERS.main)];

    await post(device, events);
    await post(device, events);

    expect(await stored(device.id)).toHaveLength(1);
  });
});

describe('what the database refuses', () => {
  it('refuses the consultant a grant on the contractor’s event, whoever asks', async () => {
    const device = await activeDevice();
    await post(device, [swipe(1, WORKERS.main)]);
    const eventId = (await stored(device.id))[0]?.id ?? '';

    const refused = await asParty(
      MAIN,
      sql`select pm_grants.grant_record_access('attendance_event', ${eventId}::uuid, ${CONSULTANT}::uuid, 'copy')`,
    );

    expect(refused).toBe('GR018');
    expect(await readable(CONSULTANT, device.id)).toEqual([]);
  });

  it.each([
    ['change', sql`update attendance_event set verification = 'verified'`],
    ['delete', sql`delete from attendance_event`],
  ])('lets no running role %s an event', async (_label, statement) => {
    expect(await asParty(MAIN, statement)).toBe('42501');
  });
});
