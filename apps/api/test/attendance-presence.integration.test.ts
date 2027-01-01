import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttendanceEntryService } from '../src/modules/attendance-events/attendance-entry.service.js';
import type {
  RecordEntryRequest,
  CosignRequest,
} from '../src/modules/attendance-events/attendance-event.contract.js';
import { PresenceReads } from '../src/modules/attendance-presence/index.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { RequestValidationError } from '../src/platform/errors/request-validation.error.js';
import { systemClock } from '../src/platform/events/clock.js';
import { CursorSigner } from '../src/platform/http/cursor/signed-cursor.js';
import {
  AS_CONSULTANT,
  CONSULTANT,
  CONSULTANT_APPROVER,
  MAIN,
  SPECIALIST,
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
 * Presence, muster, late, absent and manpower (M10-3a), read as one company over a fixed clock, so
 * that the edges of the Dubai day are the same on every run.
 */
let fixture: ProjectStructureFixture;

const SECOND_USER = 'b9000000-0000-4000-8000-000000000051';
const cursors = new CursorSigner(Buffer.alloc(32, 9), systemClock);
const truncated = vi.fn();

const dubai = (day: string, time: string) => new Date(`2025-03-${day}T${time}:00+04:00`);
const readsAt = (now: Date, swipeLimit?: number) =>
  new PresenceReads({
    database: fixture.database,
    cursors,
    clock: { now: () => now },
    onTruncated: truncated,
    ...(swipeLimit === undefined ? {} : { swipeLimit }),
  });
const as = (orgId: string, userId = ACTOR) => ({ tenantId: TENANT_A, orgId, userId });

let sequence = 0;
let gate: Awaited<ReturnType<typeof activeDevice>>;
const scan = (worker: string, direction: 'in' | 'out', at: Date, extra = {}) => {
  sequence += 1;
  return swipe(sequence, worker, {
    deviceTime: at.toISOString(),
    direction,
    verificationMethod: 'device_verified',
    ...extra,
  });
};

const workersOn = (list: readonly { workerReference: string }[]) =>
  list.map((entry) => entry.workerReference).sort();

beforeAll(async () => {
  fixture = await startAttendanceScene();
  await fixture.adminExec(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Second')`,
    [SECOND_USER, TENANT_A],
  );
  for (const userId of [ACTOR, SECOND_USER]) {
    await fixture.adminExec(
      `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)
       on conflict do nothing`,
      [TENANT_A, userId, MAIN],
    );
  }
  gate = await activeDevice();
  // Wednesday the 12th of March 2025 on the UAE calendar.
  await post(gate, [
    // The specialist's worker is on a night shift from the 11th.
    scan(WORKERS.specialist, 'in', dubai('11', '22:00')),
    // The main contractor's own worker is late, the subcontractor's is on time.
    scan(WORKERS.sub, 'in', dubai('12', '07:10')),
    scan(WORKERS.main, 'in', dubai('12', '07:30')),
    // A consultant's worker at the contractor's gate: counted by the gate, never named to it.
    scan(WORKERS.consultant, 'in', dubai('12', '07:40')),
  ]);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('the muster', () => {
  it('keeps a night shift on it past midnight, and names only the people the reader holds', async () => {
    const atTwo = await readsAt(dubai('12', '02:00')).muster(as(MAIN), PROJECT_A1);
    expect(workersOn(atTwo.accountedFor)).toEqual([WORKERS.specialist]);
    expect(atTwo.accountedFor[0]).toMatchObject({
      person: { fullName: 'Synthetic Person' },
      employerOrganisationId: SPECIALIST,
      deviceId: gate.id,
      deviceName: 'Gate turnstile',
    });

    const atEight = await readsAt(dubai('12', '08:00')).muster(as(MAIN), PROJECT_A1);
    const theirs = atEight.accountedFor.find(
      (entry) => entry.workerReference === WORKERS.consultant,
    );
    expect(theirs).toMatchObject({ person: null, employerOrganisationId: CONSULTANT });
    expect(atEight.accountedFor).toHaveLength(4);
    expect(atEight.complete).toBe(true);
  });

  it('gives the holder at a gate of another its own worker, and that company nothing of others', async () => {
    const seen = await readsAt(dubai('12', '08:00')).muster(as(CONSULTANT), PROJECT_A1);

    expect(workersOn(seen.accountedFor)).toEqual([WORKERS.consultant]);
  });

  it('drops an arrival after the longest shift', async () => {
    const muster = await readsAt(dubai('12', '14:01')).muster(as(MAIN), PROJECT_A1);

    expect(workersOn(muster.accountedFor)).not.toContain(WORKERS.specialist);
  });

  it('says when it could not read every swipe', async () => {
    const muster = await readsAt(dubai('12', '08:00'), 2).muster(as(MAIN), PROJECT_A1);

    expect(muster.complete).toBe(false);
    expect(truncated).toHaveBeenCalledWith(PROJECT_A1, MAIN);
  });
});

describe('the live list', () => {
  const page = (cursor?: string, userId = ACTOR) =>
    readsAt(dubai('12', '08:00')).presence(as(MAIN, userId), PROJECT_A1, {
      limit: 3,
      ...(cursor === undefined ? {} : { cursor }),
    });

  it('pages newest arrival first without repeating', async () => {
    const first = await page();
    const second = await page(first.page.nextCursor ?? '');

    expect([...first.data, ...second.data].map((entry) => entry.workerReference)).toEqual([
      WORKERS.consultant,
      WORKERS.main,
      WORKERS.sub,
      WORKERS.specialist,
    ]);
    expect(second.page.nextCursor).toBeNull();
  });

  it('refuses a cursor of another person and one made by hand', async () => {
    const { page: first } = await page();
    const forged = Buffer.from(JSON.stringify({ since: 'x' })).toString('base64url');

    await expect(page(first.nextCursor ?? '', SECOND_USER)).rejects.toThrow(RequestValidationError);
    await expect(page(`${forged}.${forged}`)).rejects.toThrow(RequestValidationError);
  });
});

describe('late, absent and manpower', () => {
  it('lists the own workers who came late', async () => {
    const late = await readsAt(dubai('12', '10:00')).late(as(MAIN), PROJECT_A1);

    expect(late).toMatchObject({ day: '2025-03-12', workingDay: true });
    expect(late.data).toMatchObject([{ person: { workerId: WORKERS.main } }]);
  });

  it('names nobody absent before the cutoff, on a weekend, or while a night shift is inside', async () => {
    const before = await readsAt(dubai('12', '08:59')).absent(as(MAIN), PROJECT_A1);
    const after = await readsAt(dubai('12', '09:00')).absent(as(MAIN), PROJECT_A1);
    const saturday = await readsAt(dubai('15', '12:00')).absent(as(MAIN), PROJECT_A1);

    expect(before).toMatchObject({ due: false, data: [] });
    expect(after).toMatchObject({ due: true, data: [] });
    expect(saturday).toMatchObject({ workingDay: false, data: [] });
  });

  it('turns the day at Dubai midnight, not at UTC midnight', async () => {
    // 20:00Z on the 12th is already the 13th in Dubai.
    const absent = await readsAt(new Date('2025-03-12T20:00:00Z')).absent(as(MAIN), PROJECT_A1);

    expect(absent).toMatchObject({ day: '2025-03-13', due: false });
  });

  it('names the absent with their trade, and only the reader’s own people', async () => {
    const thursday = await readsAt(dubai('13', '12:00')).absent(as(MAIN), PROJECT_A1);
    const consultant = await readsAt(dubai('13', '12:00')).absent(as(CONSULTANT), PROJECT_A1);

    expect(thursday.data.map((entry) => entry.person.workerId).sort()).toEqual([
      WORKERS.main,
      WORKERS.sub,
      WORKERS.specialist,
    ]);
    expect(thursday.data[0]).toMatchObject({ tradeCode: 'mason', pendingConfirmation: false });
    expect(consultant.data.map((entry) => entry.person.workerId)).toEqual([WORKERS.consultant]);
  });

  it('counts the own people of the day by employer and trade', async () => {
    const manpower = await readsAt(dubai('12', '10:00')).manpower(
      as(MAIN),
      PROJECT_A1,
      '2025-03-12',
    );

    expect(manpower.total).toBe(2);
    expect(manpower.lines).toEqual([
      { employerOrganisationId: MAIN, tradeCode: 'mason', people: 1 },
      { employerOrganisationId: SUB, tradeCode: 'mason', people: 1 },
    ]);
  });
});

describe('entries typed by hand', () => {
  const entries = () => new AttendanceEntryService(fixture.database, new AuditWriter());
  const principal = (userId: string) => ({ tenantId: TENANT_A, orgId: MAIN, userId });
  const inScope = <T>(work: Parameters<ProjectStructureFixture['database']['withScope']>[1]) =>
    fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: MAIN },
      work,
    ) as Promise<T>;
  const type = (body: RecordEntryRequest) =>
    inScope<{ id: string }>((tx) =>
      entries().recordIn(tx, principal(ACTOR), PROJECT_A1, body),
    );
  const decide = (eventId: string, body: CosignRequest) =>
    inScope((tx) =>
      entries().cosignIn(tx, principal(SECOND_USER), PROJECT_A1, eventId, body),
    );
  const musterAt = (time: Date) => readsAt(time).muster(as(MAIN), PROJECT_A1);

  it('show a waiting arrival as possibly on site, count a confirmed one, drop a refused one', async () => {
    const at = dubai('18', '08:00');
    const entry = (workerId: string): RecordEntryRequest => ({
      workerId,
      occurredAt: at.toISOString(),
      direction: 'in',
      reason: 'FORGOT_TO_SWIPE',
    });
    const waiting = await type(entry(WORKERS.main));
    const confirmed = await type(entry(WORKERS.sub));
    const refused = await type(entry(WORKERS.specialist));
    await decide(confirmed.id, { decision: 'confirmed' });
    await decide(refused.id, { decision: 'rejected', reason: 'NOT_ON_SITE' });

    const muster = await musterAt(dubai('18', '09:00'));

    expect(muster.unconfirmed.map((each) => each.eventId)).toEqual([waiting.id]);
    expect(muster.unconfirmed[0]).toMatchObject({ reason: 'MANUAL_PENDING_COSIGN' });
    expect(muster.lowAssurance.map((each) => each.eventId)).toEqual([confirmed.id]);
    expect(muster.accountedFor).toEqual([]);
  });

  it('stop counting the event a confirmed correction replaces', async () => {
    const device = await activeDevice(AS_CONSULTANT, CONSULTANT_APPROVER);
    await post(device, [
      swipe(1, WORKERS.main, { deviceTime: dubai('20', '07:00').toISOString() }),
    ]);
    const before = await musterAt(dubai('20', '09:00'));
    const original = [...before.lowAssurance, ...before.accountedFor][0];
    const correction = await type({
      workerId: WORKERS.main,
      occurredAt: dubai('20', '08:00').toISOString(),
      direction: 'out',
      reason: 'WRONG_RECORD',
      correctsEventId: original?.eventId ?? '',
    });
    await decide(correction.id, { decision: 'confirmed' });

    const after = await musterAt(dubai('20', '09:00'));

    expect([...after.accountedFor, ...after.lowAssurance, ...after.unconfirmed]).toEqual([]);
  });

  it('apply the holder’s correction at another company’s gate, which is not granted it', async () => {
    const holderUsers = ['b9000000-0000-4000-8000-000000000061', SECOND_USER.replace('51', '62')];
    for (const userId of holderUsers) {
      await fixture.adminExec(
        `insert into users (id, tenant_id, display_name) values ($1, $2, 'Holder')`,
        [userId, TENANT_A],
      );
      await fixture.adminExec(
        `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`,
        [TENANT_A, userId, CONSULTANT],
      );
    }
    const [typist = '', cosigner = ''] = holderUsers;
    const asHolder = <T>(
      work: Parameters<ProjectStructureFixture['database']['withScope']>[1],
    ): Promise<T> =>
      fixture.database.withScope(
        { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: CONSULTANT },
        work,
      ) as Promise<T>;
    const holder = (userId: string) => ({ tenantId: TENANT_A, orgId: CONSULTANT, userId });
    await post(gate, [
      scan(WORKERS.consultant, 'in', dubai('24', '06:00')),
      scan(WORKERS.consultant, 'out', dubai('24', '07:00')),
    ]);
    const [departure] = (
      await fixture.postgres.adminPool.query<{ id: string }>(
        `select id from attendance_event where worker_id = $1 and device_time = $2`,
        [WORKERS.consultant, dubai('24', '07:00').toISOString()],
      )
    ).rows;
    // The turnstile read an arrival as a departure; the holder says so and confirms it.
    const correction = await asHolder<{ id: string }>((tx) =>
      entries().recordIn(tx, holder(typist), PROJECT_A1, {
        workerId: WORKERS.consultant,
        occurredAt: dubai('24', '07:00').toISOString(),
        direction: 'in',
        reason: 'WRONG_RECORD',
        correctsEventId: departure?.id ?? '',
      }),
    );
    await asHolder((tx) =>
      entries().cosignIn(tx, holder(cosigner), PROJECT_A1, correction.id, {
        decision: 'confirmed',
      }),
    );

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
              sql`select direction from attendance_superseded(${sql.param([departure?.id])}::uuid[])`,
            )
          ).rows.map((row) => row.direction),
      );
    expect(await toldTo(MAIN)).toEqual(['in']);
    // A company that is not granted the event learns nothing about it.
    expect(await toldTo(SUB)).toEqual([]);

    // The correction is corrected in turn: the last confirmed one stands, at every gate.
    const second = await asHolder<{ id: string }>((tx) =>
      entries().recordIn(tx, holder(typist), PROJECT_A1, {
        workerId: WORKERS.consultant,
        occurredAt: dubai('24', '07:30').toISOString(),
        direction: 'out',
        reason: 'WRONG_RECORD',
        correctsEventId: correction.id,
      }),
    );
    await asHolder((tx) =>
      entries().cosignIn(tx, holder(cosigner), PROJECT_A1, second.id, { decision: 'confirmed' }),
    );

    for (const orgId of [MAIN, CONSULTANT]) {
      const muster = await readsAt(dubai('24', '09:00')).muster(as(orgId), PROJECT_A1);
      expect([...muster.accountedFor, ...muster.lowAssurance], orgId).toEqual([]);
    }
  });
});

describe('swipes dated ahead of the server', () => {
  it('do not use up the read limit and push real arrivals off the muster', async () => {
    await post(gate, [
      scan(WORKERS.main, 'in', dubai('26', '07:00')),
      scan(WORKERS.sub, 'in', dubai('28', '07:00')),
      scan(WORKERS.sub, 'out', dubai('28', '08:00')),
      scan(WORKERS.sub, 'in', dubai('28', '09:00')),
    ]);

    const muster = await readsAt(dubai('26', '08:00'), 2).muster(as(MAIN), PROJECT_A1);

    expect(workersOn(muster.accountedFor)).toEqual([WORKERS.main]);
  });
});
