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
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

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

interface Stored {
  readonly id: string;
  readonly seq: number;
  readonly worker: string | null;
  readonly reason: string | null;
  readonly grants: string[];
}

/** What the database holds for one device, with its grants as `org:role`. */
async function stored(deviceId: string): Promise<Stored[]> {
  const { rows } = await fixture.postgres.adminPool.query<Stored>(
    `select e.id, e.device_seq::int as seq, e.worker_id as worker, e.unverified_reason as reason,
       array(select g.org_id || ':' || g.grant_role from record_party_grant g
             where g.record_type = 'attendance_event' and g.record_id = e.id order by g.grant_role) as grants
     from attendance_event e where e.device_id = $1 order by e.device_seq`,
    [deviceId],
  );
  return rows;
}

const readableBy = (orgId: string, deviceId: string) =>
  fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: orgId },
    async (tx) => {
      const found = await tx.execute<{ seq: number }>(
        sql`select device_seq::int as seq from attendance_event where device_id = ${deviceId} order by 1`,
      );
      return found.rows.map((row) => row.seq);
    },
  );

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
    expect(await readableBy(CONSULTANT, device.id)).toEqual([1]);
  });

  it('gives a consultant that runs a gate its own people and nobody else’s', async () => {
    const device = await activeDevice(AS_CONSULTANT, CONSULTANT_APPROVER);

    await post(device, [
      swipe(1, WORKERS.main),
      swipe(2, WORKERS.consultant),
      swipe(3, 'BADGE-404'),
    ]);

    expect(await readableBy(CONSULTANT, device.id)).toEqual([2, 3]);
    expect(await readableBy(MAIN, device.id)).toEqual([1]);
    expect((await stored(device.id))[2]).toMatchObject({
      worker: null,
      reason: 'WORKER_UNMAPPED',
      grants: [`${CONSULTANT}:originator`],
    });
  });

  it('gives a record-only company no grant and another company nothing', async () => {
    const device = await activeDevice();

    await post(device, [swipe(1, WORKERS.specialist)]);

    expect(await readableBy(SPECIALIST, device.id)).toEqual([]);
    expect(await readableBy(CONSULTANT, device.id)).toEqual([]);
    expect(await readableBy(MAIN, device.id)).toEqual([1]);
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
  /** The SQLSTATE of the refusal, or undefined when the statement ran. */
  const asParty = async (orgId: string, statement: ReturnType<typeof sql>) => {
    try {
      await fixture.database.withScope(
        { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: orgId },
        (tx) => tx.execute(statement),
      );
      return undefined;
    } catch (error) {
      const failure = error as { code?: string; cause?: { code?: string } };
      return failure.cause?.code ?? failure.code;
    }
  };

  it('refuses the consultant a grant on the contractor’s event, whoever asks', async () => {
    const device = await activeDevice();
    await post(device, [swipe(1, WORKERS.main)]);
    const eventId = (await stored(device.id))[0]?.id ?? '';

    const refused = await asParty(
      MAIN,
      sql`select pm_grants.grant_record_access('attendance_event', ${eventId}::uuid, ${CONSULTANT}::uuid, 'copy')`,
    );

    expect(refused).toBe('GR015');
    expect(await readableBy(CONSULTANT, device.id)).toEqual([]);
  });

  it.each([
    ['change', sql`update attendance_event set verification = 'verified'`],
    ['delete', sql`delete from attendance_event`],
  ])('lets no running role %s an event', async (_label, statement) => {
    expect(await asParty(MAIN, statement)).toBe('42501');
  });
});
