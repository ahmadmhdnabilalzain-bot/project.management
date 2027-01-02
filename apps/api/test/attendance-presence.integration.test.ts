import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttendanceEntryService } from '../src/modules/attendance-events/attendance-entry.service.js';
import type { RecordEntryRequest, CosignRequest } from '@pm/contracts';
import { readEffectiveSwipes, readLastSwipes } from '../src/modules/attendance-events/index.js';
import { PresenceReads } from '../src/modules/attendance-presence/index.js';
import { expectedWorkers } from '../src/modules/roster/index.js';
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
  onRoster,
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
    // The gate is the main contractor's; its holder still reads which gate it was.
    expect(seen.accountedFor[0]).toMatchObject({ deviceName: 'Gate turnstile' });
    expect(seen.gates).toEqual([]);
  });

  it('moves whoever never swiped out to a group of their own, and keeps them for good', async () => {
    const at = async (day: string, time: string) =>
      readsAt(dubai(day, time)).muster(as(MAIN), PROJECT_A1);

    // In since 07:30 on the 12th: over a shift at 23:31, an earlier day from midnight.
    const lateThatDay = await at('12', '23:31');
    expect(workersOn(lateThatDay.accountedFor)).toContain(WORKERS.main);
    expect(lateThatDay.noExit.map((each) => each.workerReference)).not.toContain(WORKERS.main);

    const nextDay = await at('13', '00:01');
    expect(nextDay.accountedFor).toEqual([]);
    expect(workersOn(nextDay.noExit)).toEqual(
      [WORKERS.main, WORKERS.specialist, WORKERS.sub].sort(),
    );

    const muchLater = await readsAt(new Date('2026-06-01T08:00:00+04:00')).muster(
      as(MAIN),
      PROJECT_A1,
    );
    expect(workersOn(muchLater.noExit)).toContain(WORKERS.main);
    // The live list keeps the shift's rule.
    const live = await readsAt(dubai('13', '07:00')).presence(as(MAIN), PROJECT_A1, { limit: 50 });
    expect(live.data).toEqual([]);
  });

  it('keeps a night shift that crossed midnight with the people of today', async () => {
    const night = await readsAt(dubai('12', '13:59')).muster(as(MAIN), PROJECT_A1);
    const over = await readsAt(dubai('12', '14:01')).muster(as(MAIN), PROJECT_A1);

    expect(workersOn(night.accountedFor)).toContain(WORKERS.specialist);
    expect(workersOn(over.noExit)).toEqual([WORKERS.specialist]);
  });

  it('leaves another company’s worker to its holder after a shift', async () => {
    const owner = await readsAt(dubai('13', '00:01')).muster(as(MAIN), PROJECT_A1);
    const holder = await readsAt(dubai('13', '00:01')).muster(as(CONSULTANT), PROJECT_A1);

    expect(owner.noExit.map((each) => each.workerReference)).not.toContain(WORKERS.consultant);
    expect(workersOn(holder.noExit)).toEqual([WORKERS.consultant]);
  });

  it('counts as the gate owner’s own only the people it holds', async () => {
    const reads = readsAt(dubai('12', '08:00'));

    // Four are on its gate; the consultant's worker is one of them and is not its own. The night
    // shift came in the day before, so it is inside but did not arrive today.
    expect((await reads.muster(as(MAIN), PROJECT_A1)).accountedFor).toHaveLength(4);
    expect(await reads.ownCounts(as(MAIN), PROJECT_A1)).toEqual({
      onSiteNow: 3,
      presentToday: 2,
    });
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

  it('holds a name back until the cutoff has passed', async () => {
    // Nobody came in on the 13th, so there are names to give the moment the day says so.
    const before = await readsAt(dubai('13', '08:59')).absent(as(MAIN), PROJECT_A1);
    const after = await readsAt(dubai('13', '09:00')).absent(as(MAIN), PROJECT_A1);

    expect(before).toMatchObject({ due: false, data: [] });
    expect(after.data.length).toBeGreaterThan(0);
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
    inScope<{ id: string }>((tx) => entries().recordIn(tx, principal(ACTOR), PROJECT_A1, body));
  const decide = (eventId: string, body: CosignRequest) =>
    inScope((tx) => entries().cosignIn(tx, principal(SECOND_USER), PROJECT_A1, eventId, body));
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

    const unconfirmed = muster.unconfirmed;
    expect(unconfirmed.map((each) => each.eventId)).toEqual([waiting.id]);
    expect(unconfirmed[0]).toMatchObject({ reason: 'MANUAL_PENDING_COSIGN' });
    expect(muster.lowAssurance.map((each) => each.eventId)).toEqual([confirmed.id]);
    expect(muster.accountedFor).toEqual([]);
    // The main contractor's worker never left on the 12th: today's arrival replaces that entry.
    const everywhere = [...muster.accountedFor, ...muster.lowAssurance, ...muster.unconfirmed];
    expect(workersOn(everywhere).filter((worker) => worker === WORKERS.main)).toHaveLength(1);
  });

  it('stop counting the event a confirmed correction replaces', async () => {
    const device = await activeDevice(AS_CONSULTANT, CONSULTANT_APPROVER);
    await post(device, [
      swipe(1, WORKERS.main, { deviceTime: dubai('20', '07:00').toISOString() }),
    ]);
    const before = await musterAt(dubai('20', '09:00'));
    const [original] = [...before.lowAssurance, ...before.accountedFor];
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

  it('take somebody off the group only once an exit is confirmed', async () => {
    const held = async () => workersOn((await musterAt(dubai('22', '09:00'))).noExit);
    expect(await held()).toContain(WORKERS.specialist);

    const exit = await type({
      workerId: WORKERS.specialist,
      occurredAt: dubai('21', '17:00').toISOString(),
      direction: 'out',
      reason: 'FORGOT_TO_SWIPE',
    });
    expect(await held()).toContain(WORKERS.specialist);
    await decide(exit.id, { decision: 'confirmed' });

    expect(await held()).not.toContain(WORKERS.specialist);
  });

  it('take somebody off the group when a gate records their exit', async () => {
    const held = async () => workersOn((await musterAt(dubai('23', '09:00'))).noExit);
    expect(await held()).toContain(WORKERS.sub);

    await post(gate, [scan(WORKERS.sub, 'out', dubai('22', '17:00'))]);

    expect(await held()).not.toContain(WORKERS.sub);
  });

  it('keep an old arrival that nobody decided, behind a newer one that was refused', async () => {
    const arrival = (day: string) =>
      type({
        workerId: WORKERS.main,
        occurredAt: dubai(day, '08:00').toISOString(),
        direction: 'in',
        reason: 'FORGOT_TO_SWIPE',
      });
    const held = async () => (await musterAt(dubai('27', '09:00'))).noExit;
    const waiting = await arrival('24');
    const refused = await arrival('25');
    await decide(refused.id, { decision: 'rejected', reason: 'NOT_ON_SITE' });

    expect((await held()).find((each) => each.eventId === waiting.id)).toMatchObject({
      reason: 'MANUAL_PENDING_COSIGN',
    });
    await decide(waiting.id, { decision: 'rejected', reason: 'NOT_ON_SITE' });
    expect(workersOn(await held())).not.toContain(WORKERS.main);
  });

  it('keep an old arrival behind a newer row of a refused file', async () => {
    const arrival = (day: string) =>
      type({
        workerId: WORKERS.main,
        occurredAt: dubai(day, '08:00').toISOString(),
        direction: 'in',
        reason: 'FORGOT_TO_SWIPE',
      });
    const waiting = await arrival('22');
    const ofRefusedFile = await arrival('23');
    // As `decide_attendance_import` leaves the rows of a file that was refused.
    await fixture.adminExec(
      `update attendance_event set unverified_reason = 'IMPORT_REJECTED' where id = $1`,
      [ofRefusedFile.id],
    );

    const { noExit } = await musterAt(dubai('27', '09:00'));

    expect(noExit.map((each) => each.eventId)).toContain(waiting.id);
    expect(noExit.map((each) => each.eventId)).not.toContain(ofRefusedFile.id);
    await decide(waiting.id, { decision: 'rejected', reason: 'NOT_ON_SITE' });
  });

  it('keep somebody whose old arrival was corrected to an earlier hour', async () => {
    await post(gate, [scan(WORKERS.sub, 'in', dubai('28', '17:00'))]);
    const held = async () =>
      (await musterAt(dubai('30', '09:00'))).noExit.filter(
        (each) => each.workerReference === WORKERS.sub || each.person !== null,
      );
    const wrong = (await held()).find((each) => each.since === dubai('28', '17:00').toISOString());
    const correction = await type({
      workerId: WORKERS.sub,
      occurredAt: dubai('28', '07:00').toISOString(),
      direction: 'in',
      reason: 'WRONG_RECORD',
      correctsEventId: wrong?.eventId ?? '',
    });
    await decide(correction.id, { decision: 'confirmed' });

    expect((await held()).find((each) => each.eventId === correction.id)).toMatchObject({
      since: dubai('28', '07:00').toISOString(),
    });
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

  it('do not count as an arrival until their time has come', async () => {
    await post(gate, [scan(WORKERS.main, 'in', dubai('27', '10:00'))]);

    const early = await readsAt(dubai('27', '08:00')).late(as(MAIN), PROJECT_A1);
    const then = await readsAt(dubai('27', '10:00')).late(as(MAIN), PROJECT_A1);

    expect(early.data).toEqual([]);
    expect(then.data).toMatchObject([{ person: { workerId: WORKERS.main } }]);
  });
});

describe('a gate that has gone quiet', () => {
  const heardAt = (time: Date | null) =>
    fixture.adminExec('update attendance_devices set last_received_at = $1 where id = $2', [
      time,
      gate.id,
    ]);
  const musterAt = (time: Date) => readsAt(time).muster(as(MAIN), PROJECT_A1);
  const ofGate = async (time: Date) => {
    const muster = await musterAt(time);
    return { muster, line: muster.gates.find((each) => each.deviceId === gate.id) };
  };

  const heard = async () => {
    const { rows } = await fixture.postgres.adminPool.query<{ heard: Date | null }>(
      'select last_received_at as heard from attendance_devices where id = $1',
      [gate.id],
    );
    return rows[0]?.heard ?? null;
  };

  it('is noted by a batch with new swipes, and not by an old one sent again', async () => {
    const batch = [scan(WORKERS.main, 'out', dubai('27', '07:00'))];
    await heardAt(null);
    await post(gate, batch);
    const first = await heard();
    // Nothing limits the age of a signed batch: a copy of one must not make a dead gate look alive.
    await heardAt(dubai('12', '06:00'));
    await post(gate, batch);

    expect(Date.now() - (first?.getTime() ?? 0)).toBeLessThan(60_000);
    expect(await heard()).toEqual(dubai('12', '06:00'));
  });

  it('makes the muster say it may be incomplete, with the time it was last heard', async () => {
    await heardAt(dubai('12', '07:45'));

    const onTime = await ofGate(dubai('12', '08:00'));
    const late = await ofGate(dubai('12', '08:01'));

    expect(onTime.line).toEqual({
      deviceId: gate.id,
      name: 'Gate turnstile',
      lastReceivedAt: dubai('12', '07:45').toISOString(),
      silent: false,
    });
    expect(late.line).toMatchObject({ silent: true });
    expect(late.muster.complete).toBe(false);
  });

  it('counts a gate never heard from as quiet, and a gate that is not active not at all', async () => {
    const other = await activeDevice();
    await heardAt(null);

    const both = await musterAt(dubai('12', '08:00'));
    await fixture.adminExec(
      `update attendance_devices set status = 'suspended', suspended_by = approved_by,
         suspended_at = now(), suspend_reason = 'faulty' where id = any($1::uuid[])`,
      [[other.id]],
    );
    const after = await musterAt(dubai('12', '08:00'));

    expect(both.gates.filter((each) => [gate.id, other.id].includes(each.deviceId))).toEqual([
      expect.objectContaining({ lastReceivedAt: null, silent: true }),
      expect.objectContaining({ lastReceivedAt: null, silent: true }),
    ]);
    const listed = after.gates.map((each) => each.deviceId);
    expect(listed).toContain(gate.id);
    expect(listed).not.toContain(other.id);
  });

  it('names a gate to the company that runs it, and counts it for anybody else', async () => {
    const theirs = await activeDevice();
    await heardAt(null);
    const owner = (orgId: string) =>
      fixture.adminExec('update attendance_devices set owner_org_id = $1 where id = $2', [
        orgId,
        theirs.id,
      ]);
    const ids = async (orgId: string) => {
      const muster = await readsAt(dubai('12', '08:00')).muster(as(orgId), PROJECT_A1);
      return {
        named: muster.gates.map((each) => each.deviceId),
        others: muster.otherSilentGates,
        complete: muster.complete,
      };
    };
    // A subcontractor without a login: its main contractor runs its devices (RULINGS section 14).
    await owner(SUB);
    const asMain = await ids(MAIN);
    const asConsultant = await ids(CONSULTANT);

    expect(asMain.named).toEqual(expect.arrayContaining([gate.id, theirs.id]));
    expect(asMain.others).toBe(0);
    expect(asConsultant.named).not.toContain(gate.id);
    expect(asConsultant.named).not.toContain(theirs.id);
    // The gate of the scene and the subcontractor's were never heard from.
    expect(asConsultant.others).toBeGreaterThanOrEqual(2);
    expect(asConsultant.complete).toBe(false);
    await fixture.adminExec(
      `update attendance_devices set status = 'suspended', suspended_by = approved_by,
         suspended_at = now(), suspend_reason = 'faulty' where id = $1`,
      [theirs.id],
    );
  });
});

describe('who was expected on a day', () => {
  const expected = () =>
    fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: MAIN },
      (tx) => expectedWorkers(tx, PROJECT_A1, '2025-03-12'),
    );
  const person = (suffix: string) => `c0000000-0000-4000-8000-0000000000${suffix}`;
  const add = async (suffix: string, changes: string) => {
    await onRoster(person(suffix), MAIN, MAIN, null);
    await fixture.adminExec(
      `update ${changes} where ${changes.startsWith('worker') ? 'id' : 'worker_id'} = $1`,
      [person(suffix)],
    );
  };

  it.each([
    ['only planned', '31', "project_person set status = 'planned'"],
    ['starting later', '32', "project_person set from_date = '2025-03-13'"],
    ['already gone', '33', "project_person set status = 'ended', to_date = '2025-03-11'"],
    ['offboarded', '34', "worker set status = 'offboarded'"],
  ])('leaves out a worker who is %s', async (_name, suffix, changes) => {
    await add(suffix, changes);

    expect((await expected()).map((each) => each.workerId)).not.toContain(person(suffix));
  });

  it('takes the newer of two assignments that cover the day', async () => {
    await add('35', "project_person set status = 'ended', to_date = '2025-03-31'");
    await fixture.adminExec(
      `insert into trade (tenant_id, code, name_en, name_ar) values ($1, 'welder', 'Welder', 'لحام')`,
      [TENANT_A],
    );
    await fixture.adminExec(
      `insert into project_person (tenant_id, project_id, owner_org_id, employer_org_id, worker_id,
         trade_id, from_date, status)
       select $1, $2, $3, $3, $4, t.id, '2025-03-01', 'active' from trade t
       where t.tenant_id = $1 and t.code = 'welder'`,
      [TENANT_A, PROJECT_A1, MAIN, person('35')],
    );

    const found = (await expected()).find((each) => each.workerId === person('35'));

    expect(found?.tradeCode).toBe('welder');
  });
});

describe('what only some rows may reach', () => {
  it('counts no manpower from an arrival nobody has confirmed', async () => {
    const before = await readsAt(dubai('24', '12:00')).manpower(as(MAIN), PROJECT_A1);
    await fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: MAIN },
      (tx) =>
        new AttendanceEntryService(fixture.database, new AuditWriter()).recordIn(
          tx,
          { tenantId: TENANT_A, orgId: MAIN, userId: ACTOR },
          PROJECT_A1,
          {
            workerId: WORKERS.main,
            occurredAt: dubai('24', '07:00').toISOString(),
            direction: 'in',
            reason: 'FORGOT_TO_SWIPE',
          },
        ),
    );

    const after = await readsAt(dubai('24', '12:00')).manpower(as(MAIN), PROJECT_A1);

    expect(before.total).toBe(0);
    expect(after.total).toBe(0);
  });

  it('calls nobody late on a day off, and nobody late or absent on a holiday', async () => {
    await post(gate, [scan(WORKERS.main, 'in', dubai('22', '11:00'))]);
    const saturday = await readsAt(dubai('22', '12:00')).late(as(MAIN), PROJECT_A1);
    const working = await readsAt(dubai('25', '12:00')).absent(as(MAIN), PROJECT_A1);
    await fixture.adminExec(
      `insert into tenant_calendar_holiday (tenant_id, holiday_date, label)
       values ($1, '2025-03-25', 'Synthetic holiday')`,
      [TENANT_A],
    );

    const holiday = await readsAt(dubai('25', '12:00')).absent(as(MAIN), PROJECT_A1);

    expect(saturday).toMatchObject({ workingDay: false, data: [] });
    expect(working.data.length).toBeGreaterThan(0);
    expect(holiday).toMatchObject({ workingDay: false, data: [] });
  });
});

describe('the last swipes of a worker', () => {
  const NIGHT = 'b9000000-0000-4000-8000-000000000061';
  const GONE = 'b9000000-0000-4000-8000-000000000062';
  const inScope = <T>(work: Parameters<ProjectStructureFixture['database']['withScope']>[1]) =>
    fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: MAIN },
      work,
    ) as Promise<T>;
  const typed = (workerId: string, direction: 'in' | 'out', at: Date) =>
    inScope<{ id: string }>((tx) =>
      new AttendanceEntryService(fixture.database, new AuditWriter()).recordIn(
        tx,
        { tenantId: TENANT_A, orgId: MAIN, userId: ACTOR },
        PROJECT_A1,
        { workerId, direction, occurredAt: at.toISOString(), reason: 'FORGOT_TO_SWIPE' },
      ),
    );
  const notDeployed = { reason: 'WORKER_UNKNOWN' };

  beforeAll(async () => {
    // Both were assigned until the 23rd.
    await onRoster(NIGHT, MAIN, MAIN, '2025-03-23');
    await onRoster(GONE, MAIN, MAIN, '2025-03-23');
  });

  it('believe no swipe dated at or after the instant asked about', async () => {
    await post(gate, [
      scan(GONE, 'in', dubai('02', '07:00')),
      scan(GONE, 'out', dubai('03', '07:00')),
    ]);
    const lastBefore = (before: Date) =>
      inScope<{ direction: string }[]>((tx) =>
        readLastSwipes(tx, {
          tenantId: TENANT_A,
          projectId: PROJECT_A1,
          workerIds: [GONE],
          before,
        }),
      ).then((swipes) => swipes.map((swipe) => swipe.direction));

    expect(await lastBefore(dubai('02', '12:00'))).toEqual(['in']);
    expect(await lastBefore(dubai('03', '07:00'))).toEqual(['in']);
    expect(await lastBefore(dubai('03', '12:00'))).toEqual(['out']);
  });

  it('take a typed exit after the assignment ended, for an open arrival only', async () => {
    // GONE left on the 3rd: nothing is open.
    await expect(typed(GONE, 'out', dubai('24', '06:00'))).rejects.toMatchObject(notDeployed);
    // A refused arrival opens nothing.
    const refused = await typed(GONE, 'in', dubai('23', '08:00'));
    await inScope((tx) =>
      new AttendanceEntryService(fixture.database, new AuditWriter()).cosignIn(
        tx,
        { tenantId: TENANT_A, orgId: MAIN, userId: SECOND_USER },
        PROJECT_A1,
        refused.id,
        { decision: 'rejected', reason: 'NOT_ON_SITE' },
      ),
    );
    await expect(typed(GONE, 'out', dubai('24', '06:00'))).rejects.toMatchObject(notDeployed);
    // A night shift of the last day of the assignment.
    await post(gate, [scan(NIGHT, 'in', dubai('23', '22:00'))]);
    await expect(typed(NIGHT, 'in', dubai('24', '06:00'))).rejects.toMatchObject(notDeployed);
    // Only the company that holds the worker closes the shift.
    await fixture.adminExec(
      `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)
       on conflict do nothing`,
      [TENANT_A, ACTOR, CONSULTANT],
    );
    const byAnother = fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: CONSULTANT },
      (tx) =>
        new AttendanceEntryService(fixture.database, new AuditWriter()).recordIn(
          tx,
          { tenantId: TENANT_A, orgId: CONSULTANT, userId: ACTOR },
          PROJECT_A1,
          {
            workerId: NIGHT,
            direction: 'out',
            occurredAt: dubai('24', '06:00').toISOString(),
            reason: 'FORGOT_TO_SWIPE',
          },
        ),
    );
    await expect(byAnother).rejects.toMatchObject(notDeployed);

    const exit = await typed(NIGHT, 'out', dubai('24', '06:00'));
    await inScope((tx) =>
      new AttendanceEntryService(fixture.database, new AuditWriter()).cosignIn(
        tx,
        { tenantId: TENANT_A, orgId: MAIN, userId: SECOND_USER },
        PROJECT_A1,
        exit.id,
        { decision: 'confirmed' },
      ),
    );

    // Once the exit counts, the arrival is closed.
    await expect(typed(NIGHT, 'out', dubai('24', '07:00'))).rejects.toMatchObject(notDeployed);
  });

  /** An arrival of the last day of an assignment that ended on the 23rd, at the gate. */
  const lastArrival = async (worker: string) => {
    await onRoster(worker, MAIN, MAIN, '2025-03-23');
    await post(gate, [scan(worker, 'in', dubai('23', '22:00'))]);
    const [row] = await inScope<{ id: string }[]>((tx) =>
      readLastSwipes(tx, {
        tenantId: TENANT_A,
        projectId: PROJECT_A1,
        workerIds: [worker],
        before: dubai('24', '00:00'),
      }).then((swipes) => swipes.map((swipe) => ({ id: swipe.eventId }))),
    );
    return row?.id ?? '';
  };
  const refuseAsFile = (eventId: string) =>
    // As `decide_attendance_import` leaves the rows of a file that was refused.
    fixture.adminExec(
      `update attendance_event set verification = 'unverified', unverified_reason = 'IMPORT_REJECTED'
       where id = $1`,
      [eventId],
    );

  it('close nothing for a row of a refused file, which also is no swipe of the day', async () => {
    const worker = 'b9000000-0000-4000-8000-000000000063';
    const arrival = await lastArrival(worker);
    const ofTheDay = () =>
      inScope<string[]>((tx) =>
        readEffectiveSwipes(tx, {
          tenantId: TENANT_A,
          projectId: PROJECT_A1,
          orgId: MAIN,
          from: dubai('23', '00:00'),
          to: dubai('24', '00:00'),
          limit: 100,
        }).then(({ swipes }) => swipes.map((swipe) => swipe.eventId)),
      );
    expect(await ofTheDay()).toContain(arrival);

    await refuseAsFile(arrival);

    expect(await ofTheDay()).not.toContain(arrival);
    await expect(typed(worker, 'out', dubai('24', '06:00'))).rejects.toMatchObject(notDeployed);
  });

  it('close nothing for an arrival a confirmed correction replaced', async () => {
    const worker = 'b9000000-0000-4000-8000-000000000064';
    const arrival = await lastArrival(worker);
    // "That was the exit, an hour earlier": nothing of the correction can close or be closed.
    const correction = await inScope<{ id: string }>((tx) =>
      new AttendanceEntryService(fixture.database, new AuditWriter()).recordIn(
        tx,
        { tenantId: TENANT_A, orgId: MAIN, userId: ACTOR },
        PROJECT_A1,
        {
          workerId: worker,
          direction: 'out',
          occurredAt: dubai('23', '21:00').toISOString(),
          reason: 'WRONG_RECORD',
          correctsEventId: arrival,
        },
      ),
    );
    await inScope((tx) =>
      new AttendanceEntryService(fixture.database, new AuditWriter()).cosignIn(
        tx,
        { tenantId: TENANT_A, orgId: MAIN, userId: SECOND_USER },
        PROJECT_A1,
        correction.id,
        { decision: 'confirmed' },
      ),
    );

    await expect(typed(worker, 'out', dubai('24', '06:00'))).rejects.toMatchObject(notDeployed);
  });

  it('take no exit dated before the arrival it would close', async () => {
    const worker = 'b9000000-0000-4000-8000-000000000065';
    await lastArrival(worker);
    // The assignment turns out to have ended days earlier: only an open arrival can carry an exit.
    await fixture.adminExec(
      `update project_person set to_date = '2025-03-20' where worker_id = $1`,
      [worker],
    );

    await expect(typed(worker, 'out', dubai('23', '21:00'))).rejects.toMatchObject(notDeployed);
    expect((await typed(worker, 'out', dubai('24', '06:00'))).id).toBeDefined();
  });
});
