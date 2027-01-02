import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttendanceEntryService } from '../src/modules/attendance-events/attendance-entry.service.js';
import { PresenceReads } from '../src/modules/attendance-presence/index.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { systemClock } from '../src/platform/events/clock.js';
import { CursorSigner } from '../src/platform/http/cursor/signed-cursor.js';
import {
  CONSULTANT,
  MAIN,
  SUB,
  WORKERS,
  activeDevice,
  post,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import {
  ACTOR,
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/**
 * A holder's correction of a swipe at another company's gate (M10-3a). The gate is not granted the
 * correction, and its lists must still show what the holder put right.
 */
let fixture: ProjectStructureFixture;
let gate: Awaited<ReturnType<typeof activeDevice>>;

const TYPIST = 'b9000000-0000-4000-8000-000000000061';
const COSIGNER = 'b9000000-0000-4000-8000-000000000062';
const cursors = new CursorSigner(Buffer.alloc(32, 9), systemClock);

const dubai = (day: string, time: string) => new Date(`2025-03-${day}T${time}:00+04:00`);
const readsAt = (now: Date) =>
  new PresenceReads({
    database: fixture.database,
    cursors,
    clock: { now: () => now },
    onTruncated: () => undefined,
  });
const as = (orgId: string) => ({ tenantId: TENANT_A, orgId, userId: ACTOR });
const workersOn = (list: readonly { workerReference: string }[]) =>
  list.map((entry) => entry.workerReference).sort();

let sequence = 0;
const scan = (worker: string, direction: 'in' | 'out', at: Date) => {
  sequence += 1;
  return swipe(sequence, worker, {
    deviceTime: at.toISOString(),
    direction,
    verificationMethod: 'device_verified',
  });
};

const entries = () => new AttendanceEntryService(fixture.database, new AuditWriter());
const holder = (userId: string) => ({ tenantId: TENANT_A, orgId: CONSULTANT, userId });
const asHolder = <T>(
  work: Parameters<ProjectStructureFixture['database']['withScope']>[1],
): Promise<T> =>
  fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: CONSULTANT },
    work,
  ) as Promise<T>;

const eventAt = async (time: Date) => {
  const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
    `select id from attendance_event where worker_id = $1 and device_time = $2`,
    [WORKERS.consultant, time.toISOString()],
  );
  return rows[0]?.id ?? '';
};

/** The holder types a correction of one of its worker's events and a second person confirms it. */
async function correct(eventId: string, direction: 'in' | 'out', at: Date) {
  const correction = await asHolder<{ id: string }>((tx) =>
    entries().recordIn(tx, holder(TYPIST), PROJECT_A1, {
      workerId: WORKERS.consultant,
      occurredAt: at.toISOString(),
      direction,
      reason: 'WRONG_RECORD',
      correctsEventId: eventId,
    }),
  );
  await asHolder((tx) =>
    entries().cosignIn(tx, holder(COSIGNER), PROJECT_A1, correction.id, { decision: 'confirmed' }),
  );
  return correction;
}

beforeAll(async () => {
  fixture = await startAttendanceScene();
  for (const userId of [TYPIST, COSIGNER]) {
    await fixture.adminExec(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Holder')`,
      [userId, TENANT_A],
    );
    await fixture.adminExec(
      `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`,
      [TENANT_A, userId, CONSULTANT],
    );
  }
  gate = await activeDevice();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('a holder’s correction at another company’s gate', () => {
  it('is applied there too, though the gate is not granted it', async () => {
    await post(gate, [
      scan(WORKERS.consultant, 'in', dubai('24', '06:00')),
      scan(WORKERS.consultant, 'out', dubai('24', '07:00')),
    ]);
    const departure = await eventAt(dubai('24', '07:00'));
    // The turnstile read an arrival as a departure.
    const correction = await correct(departure, 'in', dubai('24', '07:00'));

    for (const orgId of [MAIN, CONSULTANT]) {
      const muster = await readsAt(dubai('24', '09:00')).muster(as(orgId), PROJECT_A1);
      expect(workersOn(muster.lowAssurance), orgId).toEqual([WORKERS.consultant]);
      expect(muster.accountedFor, orgId).toEqual([]);
    }

    const toldTo = (orgId: string) =>
      fixture.database.withScope(
        { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: orgId },
        async (tx) =>
          (
            await tx.execute<{ direction: string }>(
              sql`select direction from attendance_superseded(${sql.param([departure])}::uuid[])`,
            )
          ).rows.map((row) => row.direction),
      );
    expect(await toldTo(MAIN)).toEqual(['in']);
    // A company that is not granted the event learns nothing about it.
    expect(await toldTo(SUB)).toEqual([]);

    // The correction is corrected in turn: the last confirmed one stands, at every gate.
    await correct(correction.id, 'out', dubai('24', '07:30'));

    for (const orgId of [MAIN, CONSULTANT]) {
      const muster = await readsAt(dubai('24', '09:00')).muster(as(orgId), PROJECT_A1);
      expect([...muster.accountedFor, ...muster.lowAssurance], orgId).toEqual([]);
    }
  });

  it('brings back onto the muster an arrival the device dated ahead', async () => {
    await post(gate, [scan(WORKERS.consultant, 'in', dubai('30', '07:00'))]);
    await correct(await eventAt(dubai('30', '07:00')), 'in', dubai('29', '07:00'));

    for (const orgId of [MAIN, CONSULTANT]) {
      const muster = await readsAt(dubai('29', '08:00')).muster(as(orgId), PROJECT_A1);
      expect(workersOn(muster.lowAssurance), orgId).toEqual([WORKERS.consultant]);
    }
  });
});
