import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APPROVER_CALLER,
  ENROLLER_CALLER,
  WORKERS,
  activeDevice,
  post,
  registry,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import { storedEvents } from './support/attendance-events-read.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/** A device that uploads late, was suspended or restarted its counter loses no attendance. */
let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const reasons = async (deviceId: string) =>
  (await storedEvents(fixture, deviceId)).map((row) => row.reason);
const at = (offsetSeconds: number): string =>
  new Date(Date.now() + offsetSeconds * 1_000).toISOString();

interface Rejected {
  device_seq: number;
  rejection_code: string;
  worker_ref: string;
  device_time_as_sent: string;
  direction: string;
}

async function rejectedScans(deviceId: string): Promise<Rejected[]> {
  const { rows } = await fixture.postgres.adminPool.query<Rejected>(
    `select device_seq::int, rejection_code, worker_ref, device_time_as_sent, direction
     from attendance_ingest_rejected where device_id = $1 order by device_seq, device_time_as_sent`,
    [deviceId],
  );
  return rows;
}

const viewOf = (deviceId: string) =>
  registry().view(APPROVER_CALLER, PROJECT_A1, deviceId, () => true);

describe('the flags of an upload', () => {
  it('verifies a scan six hours old from a correct clock', async () => {
    const gate = await activeDevice();

    const response = await post(gate, [swipe(1, WORKERS.main, { deviceTime: at(-21_600) })]);

    expect(response.results[0]?.flags).toEqual([]);
    expect(await reasons(gate.id)).toEqual([null]);
  });

  it('marks an event later than the send time TIME_AFTER_SEND', async () => {
    const gate = await activeDevice();

    const response = await post(gate, [swipe(1, WORKERS.main, { deviceTime: at(60) })]);

    expect(response.results[0]?.flags).toEqual(['TIME_AFTER_SEND']);
    expect(await reasons(gate.id)).toEqual(['TIME_AFTER_SEND']);
  });

  it('marks every event of a clock that is 12 minutes fast', async () => {
    const gate = await activeDevice();
    const events = [
      swipe(1, WORKERS.main, { deviceTime: at(720 - 3_600) }),
      swipe(2, WORKERS.main, { deviceTime: at(720) }),
    ];

    await post(gate, events, 'ingest', at(720));

    expect(await reasons(gate.id)).toEqual(['CLOCK_SKEW', 'CLOCK_SKEW']);
  });
});

describe('a suspended device', () => {
  const suspended = async () => {
    const gate = await activeDevice();
    await registry().suspend(APPROVER_CALLER, PROJECT_A1, gate.id, 2, 'investigation');
    return gate;
  };

  it('uploads again with the same key once another person resumes it', async () => {
    const gate = await suspended();
    await expect(post(gate, [swipe(1, WORKERS.main)])).rejects.toMatchObject({ status: 403 });

    const resumed = await registry().resume(ENROLLER_CALLER, PROJECT_A1, gate.id, 3);
    const response = await post(gate, [swipe(1, WORKERS.main)]);

    expect(resumed).toMatchObject({ status: 'active', suspendedAt: null, suspendReason: null });
    expect(response.results[0]?.status).toBe('accepted');
  });

  it('is not resumed by the person who suspended it', async () => {
    const gate = await suspended();

    await expect(
      registry().resume(APPROVER_CALLER, PROJECT_A1, gate.id, 3),
    ).rejects.toMatchObject({ reason: 'SEPARATION_OF_DUTIES' });

    expect((await viewOf(gate.id)).status).toBe('suspended');
  });

  it('cannot be resumed once revoked', async () => {
    const gate = await suspended();
    await registry().revoke(APPROVER_CALLER, PROJECT_A1, gate.id, 3, 'faulty');

    await expect(
      registry().resume(ENROLLER_CALLER, PROJECT_A1, gate.id, 4),
    ).rejects.toMatchObject({ reason: 'DEVICE_STATE_INVALID' });
  });
});

describe('a scan that is rejected', () => {
  const morning = at(-600);
  const restarted = at(-60);

  it('is kept once however often the device sends it, and counted on the device', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main, { deviceTime: morning })]);
    const again = [swipe(1, WORKERS.sub, { deviceTime: restarted, direction: 'out' })];

    const first = await post(gate, again);
    await post(gate, again);

    expect(first.results[0]).toMatchObject({ status: 'rejected', code: 'SEQUENCE_REUSED' });
    expect(await rejectedScans(gate.id)).toEqual([
      {
        device_seq: 1,
        rejection_code: 'SEQUENCE_REUSED',
        worker_ref: WORKERS.sub,
        device_time_as_sent: restarted,
        direction: 'out',
      },
    ]);
    expect((await viewOf(gate.id)).rejectedScans).toBe(1);
    expect(await reasons(gate.id)).toHaveLength(1);
  });

  it('keeps each distinct payload, and a time that cannot be stored as written', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main)]);

    await post(gate, [
      swipe(1, WORKERS.main, { deviceTime: restarted }),
      swipe(2, WORKERS.main, { deviceTime: '2026-02-30T08:00:00Z' }),
    ]);
    await post(gate, [swipe(1, WORKERS.main, { deviceTime: morning })]);

    expect((await rejectedScans(gate.id)).map((row) => row.rejection_code)).toEqual([
      'SEQUENCE_REUSED',
      'SEQUENCE_REUSED',
      'DEVICE_TIME_UNREPRESENTABLE',
    ]);
  });

  it('stops being stored at the bound of one device', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main)]);
    await fixture.adminExec(
      `insert into attendance_ingest_rejected (tenant_id, project_id, device_id, device_seq,
         payload_hash, rejection_code, worker_ref, device_time_as_sent, direction, received_at)
       select $1, $2, $3, n, sha256(convert_to(n::text, 'UTF8')), 'SEQUENCE_REUSED', 'W-1',
         '2026-01-01T00:00:00Z', 'in', now() from generate_series(1, 9999) as n`,
      [TENANT_A, PROJECT_A1, gate.id],
    );

    await post(gate, [swipe(1, WORKERS.main, { deviceTime: morning })]);
    const response = await post(gate, [swipe(1, WORKERS.main, { deviceTime: restarted })]);

    expect(response.results[0]).toMatchObject({ status: 'rejected' });
    expect((await viewOf(gate.id)).rejectedScans).toBe(10_000);
  });

  it('is read back by no running request, and not at all from another project', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main)]);
    await post(gate, [swipe(1, WORKERS.main, { deviceTime: restarted })]);
    const read = (projectId: string, column: string) =>
      fixture.database.withScope({ tenantId: TENANT_A, projectId }, (tx) =>
        tx.execute(`select ${column} from attendance_ingest_rejected`),
      );

    await expect(read(PROJECT_A1, 'worker_ref')).rejects.toMatchObject({
      cause: { code: '42501' },
    });
    expect((await read(PROJECT_A1, 'device_seq')).rows.length).toBeGreaterThan(0);
    expect((await read('a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2', 'device_seq')).rows).toEqual([]);
  });
});
