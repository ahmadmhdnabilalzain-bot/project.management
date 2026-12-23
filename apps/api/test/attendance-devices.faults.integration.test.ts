import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APPROVER_CALLER,
  ENROLLER_CALLER,
  WORKERS,
  activeDevice,
  company,
  ingestLog,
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
  verification_method: string;
  list_state: string | null;
}

async function rejectedScans(deviceId: string): Promise<Rejected[]> {
  const { rows } = await fixture.postgres.adminPool.query<Rejected>(
    `select device_seq::int, rejection_code, worker_ref, device_time_as_sent, direction,
       verification_method, list_state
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

    await expect(registry().resume(APPROVER_CALLER, PROJECT_A1, gate.id, 3)).rejects.toMatchObject({
      reason: 'SEPARATION_OF_DUTIES',
    });

    expect((await viewOf(gate.id)).status).toBe('suspended');
  });

  it('takes its buffered scans as ordinary ones once resumed, and the audit keeps the window', async () => {
    const gate = await suspended();
    await sleep(20);
    const during = new Date().toISOString();
    await sleep(20);
    await registry().resume(ENROLLER_CALLER, PROJECT_A1, gate.id, 3);

    await post(gate, [swipe(1, WORKERS.main, { deviceTime: during })]);

    expect(await reasons(gate.id)).toEqual([null]);
    // What a later review needs: the device, and when each suspension began and ended.
    const { rows } = await fixture.postgres.adminPool.query<{ action: string; occurred_at: Date }>(
      `select action, occurred_at from audit_event
       where record_type = 'attendance_device' and record_id = $1
         and action in ('device.suspended', 'device.resumed', 'device.revoked') order by seq`,
      [gate.id],
    );
    expect(rows.map((row) => row.action)).toEqual(['device.suspended', 'device.resumed']);
    const [from, to] = rows.map((row) => row.occurred_at.getTime());
    expect(Date.parse(during)).toBeGreaterThan(from ?? Number.NaN);
    expect(Date.parse(during)).toBeLessThan(to ?? Number.NaN);
  });

  it.each(['lost', 'stolen', 'compromised'] as const)(
    'as %s posts on no route and is never resumed',
    async (reason) => {
      const gate = await activeDevice();
      await registry().suspend(APPROVER_CALLER, PROJECT_A1, gate.id, 2, reason);

      await expect(post(gate, [swipe(1, WORKERS.main)])).rejects.toMatchObject({ status: 401 });
      await expect(
        registry().resume(ENROLLER_CALLER, PROJECT_A1, gate.id, 3),
      ).rejects.toMatchObject({ reason: 'DEVICE_STATE_INVALID' });
      await registry().revoke(APPROVER_CALLER, PROJECT_A1, gate.id, 3, 'faulty');
      await expect(post(gate, [swipe(1, WORKERS.main)], 'quarantine')).rejects.toMatchObject({
        status: 401,
      });
      expect(await reasons(gate.id)).toEqual([]);
    },
  );

  it('of a record-only company is not resumed once that company is suspended', async () => {
    const employer = 'b0000000-0000-4000-8000-000000000007';
    await company(employer, 'domestic_subcontractor', 'record_only');
    const gate = await activeDevice(ENROLLER_CALLER, APPROVER_CALLER, {
      ownerOrganisationId: employer,
    });
    await registry().suspend(APPROVER_CALLER, PROJECT_A1, gate.id, 2, 'investigation');
    await fixture.adminExec(
      `update participants set status = 'suspended' where project_id = $1 and organisation_id = $2`,
      [PROJECT_A1, employer],
    );

    await expect(registry().resume(ENROLLER_CALLER, PROJECT_A1, gate.id, 3)).rejects.toMatchObject({
      reason: 'DEVICE_STATE_INVALID',
    });
    expect((await viewOf(gate.id)).status).toBe('suspended');
  });

  it('cannot be resumed once revoked', async () => {
    const gate = await suspended();
    await registry().revoke(APPROVER_CALLER, PROJECT_A1, gate.id, 3, 'faulty');

    await expect(registry().resume(ENROLLER_CALLER, PROJECT_A1, gate.id, 4)).rejects.toMatchObject({
      reason: 'DEVICE_STATE_INVALID',
    });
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
        verification_method: 'card',
        list_state: 'fresh',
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

  it('stops being stored at the bound of one device, and a retry of a kept one is not lost', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main)]);
    await fixture.adminExec(
      `insert into attendance_ingest_rejected (tenant_id, project_id, device_id, device_seq,
         payload_hash, rejection_code, worker_ref, device_time_as_sent, direction,
         verification_method, received_at)
       select $1, $2, $3, n, sha256(convert_to(n::text, 'UTF8')), 'SEQUENCE_REUSED', 'W-1',
         '2026-01-01T00:00:00Z', 'in', 'card', now() from generate_series(1, 9999) as n`,
      [TENANT_A, PROJECT_A1, gate.id],
    );

    const kept = [swipe(1, WORKERS.main, { deviceTime: morning })];
    const notKept = () =>
      ingestLog.warn.mock.calls.filter(([fields]) => (fields as { notKept?: number }).notKept);
    await post(gate, kept);
    await post(gate, kept);
    expect(notKept()).toEqual([]);

    const response = await post(gate, [swipe(1, WORKERS.main, { deviceTime: restarted })]);

    expect(notKept()).toHaveLength(1);
    expect(response.results[0]).toMatchObject({ status: 'rejected' });
    expect((await viewOf(gate.id)).rejectedScans).toBe(10_000);
  });

  it('is written and read by no other project', async () => {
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
    const other = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
    expect((await read(other, 'device_seq')).rows).toEqual([]);
    await expect(
      fixture.database.withScope({ tenantId: TENANT_A, projectId: other }, (tx) =>
        tx.execute(
          sql`insert into attendance_ingest_rejected (tenant_id, project_id, device_id, device_seq,
                payload_hash, rejection_code, worker_ref, device_time_as_sent, direction,
                verification_method, received_at)
              values (${TENANT_A}, ${PROJECT_A1}, ${gate.id}, 9, sha256('x'), 'SEQUENCE_REUSED',
                'W-1', '2026-01-01T00:00:00Z', 'in', 'card', now())`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
