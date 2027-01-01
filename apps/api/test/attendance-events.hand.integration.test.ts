import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttendanceEvent, AttendanceEventList } from '@pm/contracts';
import {
  CONSULTANT,
  MAIN,
  WORKERS,
  activeDevice,
  onRoster,
  post,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import {
  Browser,
  ISSUER,
  ORIGIN,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/** Attendance typed by hand, its co-signing and the queue, each through a signed-in session. */
let fixture: ProjectStructureFixture;
let app: StartedAuthApp;

interface Company {
  readonly orgId: string;
  readonly participantId: string;
}

interface Seated {
  readonly userId: string;
  readonly subject: string;
  readonly browser: Browser;
}

const run = (text: string, values: unknown[]) => fixture.adminExec(text, values);

async function companyOf(partyType: string): Promise<Company> {
  const orgId = randomUUID();
  const participantId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Org', $3)`,
    [orgId, TENANT_A, [partyType]],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
     values ($1, $2, $3, $4, $5, 'active')`,
    [participantId, TENANT_A, PROJECT_A1, orgId, partyType],
  );
  return { orgId, participantId };
}

async function person(company: Company, roleKey: string): Promise<Seated> {
  const [identityId, userId, subject, memberId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identityId,
    ISSUER,
    subject,
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, 'Person')`,
    [userId, TENANT_A, identityId],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identityId,
    TENANT_A,
  ]);
  await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
    TENANT_A,
    userId,
    company.orgId,
  ]);
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4, $5)`,
    [memberId, TENANT_A, PROJECT_A1, userId, company.participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, $3)`,
    [TENANT_A, memberId, roleKey],
  );
  const browser = new Browser(app);
  await browser.signIn(subject);
  return { userId, subject, browser };
}

/** A contractor with a timekeeper, two who may co-sign, and one worker it holds. */
async function contractor() {
  const company = await companyOf('main_contractor');
  const workerId = randomUUID();
  await onRoster(workerId, company.orgId, company.orgId, null);
  return {
    ...company,
    workerId,
    timekeeper: await person(company, 'timekeeper_hr'),
    manager: await person(company, 'project_manager'),
    supervisor: await person(company, 'security_supervisor'),
  };
}
type Contractor = Awaited<ReturnType<typeof contractor>>;

/** The scene's main contractor, whose workers its gates see. */
let main: Company;
let first: Contractor;
let second: Contractor;
let consultant: Company & { readonly manager: Seated };
let developer: Company & { readonly manager: Seated };

beforeAll(async () => {
  fixture = await startAttendanceScene();
  app = await startAuthApp({}, undefined, fixture.database);
  const [seat] = await fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1 },
    async (tx) =>
      (
        await tx.execute<{ id: string }>(
          sql`select id from participants where organisation_id = ${MAIN} and project_id = ${PROJECT_A1}`,
        )
      ).rows,
  );
  main = { orgId: MAIN, participantId: seat?.id ?? '' };
  first = await contractor();
  second = await contractor();
  const consultantCompany = await companyOf('supervision_consultant');
  consultant = {
    ...consultantCompany,
    manager: await person(consultantCompany, 'resident_engineer'),
  };
  const developerCompany = await companyOf('developer');
  developer = {
    ...developerCompany,
    manager: await person(developerCompany, 'developer_representative'),
  };
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.postgres.stop();
});

const base = `/api/v1/projects/${PROJECT_A1}/attendance`;

const write = (who: Seated, url: string, payload: object, key: string = randomUUID()) =>
  who.browser.request(
    'POST',
    url,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${key}"` },
    undefined,
    payload,
  );

const anHourAgo = () => new Date(Date.now() - 3_600_000).toISOString();

const entry = (workerId: string, extra: Record<string, unknown> = {}) => ({
  workerId,
  occurredAt: anHourAgo(),
  direction: 'in',
  reason: 'FORGOT_TO_SWIPE',
  ...extra,
});

const type = (who: Seated, body: object, key?: string) => write(who, `${base}/events`, body, key);

const typed = async (by: Contractor, extra: Record<string, unknown> = {}) => {
  const response = await type(by.timekeeper, entry(by.workerId, extra));
  expect(response.statusCode, response.body).toBe(201);
  return response.json<AttendanceEvent>();
};

const cosign = (who: Seated, eventId: string, body: object, key?: string) =>
  write(who, `${base}/events/${eventId}/cosign`, body, key);

const confirm = { decision: 'confirmed' };

const read = async (who: Seated, path: string) => {
  const response = await who.browser.request('GET', `${base}/${path}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<AttendanceEventList>();
};

const ids = (list: AttendanceEventList) => list.data.map((item) => item.id);
const eventOf = async (who: Seated, id: string) =>
  (await read(who, 'events?limit=100')).data.find((item) => item.id === id);

describe('typing an entry by hand', () => {
  it('stores it unverified, granted to the holder of the worker only, and names them', async () => {
    const event = await typed(first);

    expect(event).toMatchObject({
      source: 'hand',
      deviceId: null,
      workerReference: first.workerId,
      person: { workerId: first.workerId, fullName: 'Synthetic Person' },
      verificationMethod: 'manual',
      verification: 'unverified',
      unverifiedReason: 'MANUAL_PENDING_COSIGN',
      entryReason: 'FORGOT_TO_SWIPE',
      correctsEventId: null,
      decision: null,
    });
    await expect(eventOf(first.manager, event.id)).resolves.toMatchObject({ id: event.id });
    await expect(eventOf(second.manager, event.id)).resolves.toBeUndefined();
  });

  it('stores one entry however often the request is sent', async () => {
    const [body, key] = [entry(first.workerId), randomUUID()];

    const once = await type(first.timekeeper, body, key);
    const again = await type(first.timekeeper, body, key);

    expect([once.statusCode, again.statusCode]).toEqual([201, 201]);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json<AttendanceEvent>().id).toBe(once.json<AttendanceEvent>().id);
  });

  it('keeps no name in the idempotency store, and a replay still answers with it', async () => {
    const [body, key] = [entry(first.workerId), randomUUID()];
    const once = await type(first.timekeeper, body, key);

    const stored = await fixture.postgres.adminPool.query<{ row: string }>(
      `select row_to_json(k)::text as row from idempotency_key k where k.key = $1`,
      [key],
    );
    const again = await type(first.timekeeper, body, key);

    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]?.row).toContain(once.json<AttendanceEvent>().id);
    expect(stored.rows[0]?.row).not.toContain('Synthetic Person');
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json<AttendanceEvent>().person?.fullName).toBe('Synthetic Person');
  });

  it('refuses a worker another company holds, without saying whether the worker exists', async () => {
    const held = await type(first.timekeeper, entry(second.workerId));
    const unknown = await type(first.timekeeper, entry(randomUUID()));

    expect([held.statusCode, unknown.statusCode]).toEqual([422, 422]);
    expect(held.json<{ detail: string }>().detail).toBe(unknown.json<{ detail: string }>().detail);
  });

  it.each([
    ['a time ahead of the server', { occurredAt: '2999-01-01T00:00:00.000Z' }],
    ['a day before the assignment', { occurredAt: '2019-06-01T08:00:00.000Z' }],
    ['a reason outside the list', { reason: 'because' }],
    ['a correction without the record it corrects', { reason: 'WRONG_RECORD' }],
  ])('refuses %s', async (_case, extra) => {
    const response = await type(first.timekeeper, entry(first.workerId, extra));

    expect([400, 422], response.body).toContain(response.statusCode);
  });

  it('corrects a swipe with a new row and leaves the swipe as it was', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main)]);
    const timekeeper = await person(main, 'timekeeper_hr');
    const swiped = (await read(timekeeper, 'events?limit=100')).data.find(
      (item) => item.deviceId === gate.id,
    );

    const response = await type(timekeeper, {
      ...entry(WORKERS.main, { direction: 'out' }),
      reason: 'WRONG_RECORD',
      correctsEventId: swiped?.id,
    });

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json<AttendanceEvent>().correctsEventId).toBe(swiped?.id);
    await expect(eventOf(timekeeper, swiped?.id ?? '')).resolves.toEqual(swiped);
  });

  it('refuses to correct the record of another company', async () => {
    const theirs = await typed(second);

    const response = await type(
      first.timekeeper,
      entry(first.workerId, { reason: 'WRONG_RECORD', correctsEventId: theirs.id }),
    );

    expect(response.statusCode, response.body).toBe(422);
  });

  it('is refused to a role without the permission and to the other parties', async () => {
    for (const who of [first.manager, consultant.manager, developer.manager]) {
      const response = await type(who, entry(first.workerId));
      expect([403, 404], response.body).toContain(response.statusCode);
    }
  });
});

describe('co-signing', () => {
  it.each(['manager', 'supervisor'] as const)('lets the %s of the holder confirm', async (role) => {
    const event = await typed(first);

    const response = await cosign(first[role], event.id, confirm);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<AttendanceEvent>()).toMatchObject({
      verification: 'unverified',
      effectiveState: 'verified',
      decision: { decision: 'confirmed', reason: null },
    });
  });

  it('refuses with a reason from the list, and the entry never counts', async () => {
    const event = await typed(first);

    const bare = await cosign(first.manager, event.id, { decision: 'rejected' });
    const response = await cosign(first.manager, event.id, {
      decision: 'rejected',
      reason: 'WRONG_TIME',
    });

    expect(bare.statusCode, bare.body).toBe(400);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<AttendanceEvent>()).toMatchObject({
      effectiveState: 'rejected',
      decision: { decision: 'rejected', reason: 'WRONG_TIME' },
    });
  });

  it('is decided once, and a repeat of the same request answers the same', async () => {
    const event = await typed(first);
    const key = randomUUID();

    const once = await cosign(first.manager, event.id, confirm, key);
    const again = await cosign(first.manager, event.id, confirm, key);
    const other = await cosign(first.supervisor, event.id, {
      decision: 'rejected',
      reason: 'DUPLICATE',
    });

    expect([once.statusCode, again.statusCode, other.statusCode]).toEqual([200, 200, 409]);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('is refused to the person who typed the entry, whatever their roles', async () => {
    const event = await typed(first);
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key)
       select tenant_id, id, 'project_manager' from project_members where user_id = $1`,
      [first.timekeeper.userId],
    );
    const again = new Browser(app);
    await again.signIn(first.timekeeper.subject);

    const response = await cosign({ ...first.timekeeper, browser: again }, event.id, confirm);

    expect(response.statusCode, response.body).toBe(403);
    await run(
      `delete from project_member_roles where role_key = 'project_manager'
       and project_member_id in (select id from project_members where user_id = $1)`,
      [first.timekeeper.userId],
    );
  });

  it('is refused to the timekeeper and to every other party', async () => {
    const event = await typed(first);

    const timekeeper = await cosign(first.timekeeper, event.id, confirm);
    expect(timekeeper.statusCode, timekeeper.body).toBe(403);
    for (const who of [second.manager, consultant.manager, developer.manager]) {
      const response = await cosign(who, event.id, confirm);
      expect(response.statusCode, response.body).toBe(404);
    }
  });

  it('answers not found for an id that is not one', async () => {
    for (const id of ['not-a-uuid', randomUUID()]) {
      const response = await cosign(first.manager, id, confirm);
      expect([400, 404], response.body).toContain(response.statusCode);
    }
  });

  it('does not co-sign what a device sent, a swipe keyed on it included', async () => {
    const gate = await activeDevice();
    await post(gate, [
      swipe(1, WORKERS.main),
      swipe(2, WORKERS.main, { verificationMethod: 'manual' }),
    ]);
    const manager = await person(main, 'project_manager');
    const fromGate = (await read(manager, 'events?limit=100')).data.filter(
      (item) => item.deviceId === gate.id,
    );

    expect(fromGate).toHaveLength(2);
    for (const item of fromGate) {
      const response = await cosign(manager, item.id, confirm);
      expect([403, 422], response.body).toContain(response.statusCode);
    }
  });
});

const asCompany = <T>(orgId: string, work: (execute: Execute) => Promise<T>) =>
  fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: orgId },
    (tx) => work((query) => tx.execute(query)),
  );
type Execute = (query: ReturnType<typeof sql>) => Promise<unknown>;

const refusedBy = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  const cause = (error as { cause?: { code?: string; constraint?: string } } | undefined)?.cause;
  return cause?.constraint ?? cause?.code;
};

describe('corrections of one event', () => {
  const correction = async (by: Contractor, targetId: string) =>
    typed(by, { reason: 'WRONG_RECORD', correctsEventId: targetId });

  it.each(['the first', 'the second'])('confirm once, %s correction first', async (order) => {
    const target = await typed(first);
    const pair = [await correction(first, target.id), await correction(first, target.id)];
    const [one, other] = order === 'the first' ? pair : [...pair].reverse();

    const confirmed = await cosign(first.manager, one?.id ?? '', confirm);
    const refused = await cosign(first.supervisor, other?.id ?? '', confirm);

    expect([confirmed.statusCode, refused.statusCode], refused.body).toEqual([200, 409]);
  });

  it('does not count a refused correction', async () => {
    const target = await typed(first);
    const one = await correction(first, target.id);
    const other = await correction(first, target.id);

    await cosign(first.manager, one.id, { decision: 'rejected', reason: 'WRONG_TIME' });
    const confirmed = await cosign(first.manager, other.id, confirm);
    const rejected = await cosign(first.manager, (await correction(first, target.id)).id, {
      decision: 'rejected',
      reason: 'DUPLICATE',
    });

    expect([confirmed.statusCode, rejected.statusCode]).toEqual([200, 200]);
  });

  it('lets only one of two co-signatures at once pass', async () => {
    const target = await typed(first);
    const one = await correction(first, target.id);
    const other = await correction(first, target.id);
    // Two connections of their own: a shared pool could queue the second behind the first.
    const connect = async () => {
      const client = await fixture.postgres.adminPool.connect();
      await client.query('begin');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
           set_config('app.party_org_id', $3, true)`,
        [TENANT_A, PROJECT_A1, first.orgId],
      );
      await client.query('set local role pm_app');
      return client;
    };
    const decide = (client: Awaited<ReturnType<typeof connect>>, id: string, userId: string) =>
      client.query(
        `insert into attendance_event_decision
           (id, tenant_id, project_id, event_id, decision, decided_by)
         values ($1, $2, $3, $4, 'confirmed', $5)`,
        [randomUUID(), TENANT_A, PROJECT_A1, id, userId],
      );
    const [winner, loser] = [await connect(), await connect()];
    try {
      await decide(winner, one.id, first.manager.userId);
      let settled = false;
      const attempt = decide(loser, other.id, first.supervisor.userId)
        .then(
          () => undefined,
          (error: unknown) => (error as { constraint?: string }).constraint,
        )
        .finally(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 500));
      const settledWhileOpen = settled;
      await winner.query('commit');

      await expect(attempt).resolves.toBe('attendance_correction_confirmed');
      expect(settledWhileOpen).toBe(false);
    } finally {
      await winner.query('rollback');
      await loser.query('rollback');
      winner.release();
      loser.release();
    }
  });
});

describe('the review queue', () => {
  it('holds the waiting entries of the holder only, oldest first, and pages them', async () => {
    const holder = await contractor();
    const one = await typed(holder);
    const two = await typed(holder);
    const three = await typed(holder);
    await cosign(holder.manager, two.id, confirm);

    for (const who of [holder.manager, holder.timekeeper, holder.supervisor]) {
      expect(ids(await read(who, 'review-queue'))).toEqual([one.id, three.id]);
    }
    const page = await read(holder.manager, 'review-queue?limit=1');
    const next = await read(
      holder.manager,
      `review-queue?limit=1&cursor=${encodeURIComponent(page.page.nextCursor ?? '')}`,
    );
    expect([...ids(page), ...ids(next)]).toEqual([one.id, three.id]);
    expect(next.page.nextCursor).toBeNull();
    expect(ids(await read(second.manager, 'review-queue'))).not.toContain(one.id);
  });

  it('tells each reader which entries they typed themselves', async () => {
    const holder = await contractor();
    const one = await typed(holder);
    const own = async (who: Seated) =>
      (await read(who, 'review-queue')).data
        .filter((item) => item.id === one.id)
        .map((item) => 'typedByYou' in item && item.typedByYou);
    const typists = [holder.manager, holder.timekeeper, holder.supervisor];

    const answers = await Promise.all(typists.map(own));

    expect(answers.flat().filter((isOwn) => isOwn === true)).toHaveLength(1);
    expect(answers.flat()).toHaveLength(typists.length);
    const list = await read(holder.manager, 'events?limit=100');
    expect(list.data.find((item) => item.id === one.id)).not.toHaveProperty('typedByYou');
  });

  it('holds no unverified event of a device', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main, { verificationMethod: 'manual' })]);
    const manager = await person(main, 'project_manager');
    const fromGate = (await read(manager, 'events?limit=100')).data.filter(
      (item) => item.deviceId === gate.id,
    );

    expect(fromGate).toMatchObject([{ verification: 'unverified' }]);
    expect(ids(await read(manager, 'review-queue?limit=100'))).not.toContain(fromGate[0]?.id);
  });

  it('refuses a cursor of another company, of another list, or a changed one', async () => {
    const holder = await contractor();
    await typed(holder);
    await typed(holder);
    const queue = await read(holder.manager, 'review-queue?limit=1');
    const list = await read(holder.manager, 'events?limit=1');

    for (const [who, path, cursor] of [
      [second.manager, 'review-queue', queue.page.nextCursor],
      // Another person of the same company.
      [holder.timekeeper, 'review-queue', queue.page.nextCursor],
      [holder.manager, 'events', queue.page.nextCursor],
      [holder.manager, 'review-queue', list.page.nextCursor],
      [holder.manager, 'events', `${list.page.nextCursor ?? ''}x`],
    ] as const) {
      const response = await who.browser.request(
        'GET',
        `${base}/${path}?limit=1&cursor=${encodeURIComponent(cursor ?? '')}`,
      );
      expect(response.statusCode, response.body).toBe(400);
      expect(response.body).toContain('CURSOR_INVALID');
    }
  });

  it('answers the consultant and the developer not found', async () => {
    for (const who of [consultant.manager, developer.manager]) {
      const response = await who.browser.request('GET', `${base}/review-queue`);
      expect(response.statusCode, response.body).toBe(404);
    }
  });
});

describe('the database, whatever the route says', () => {
  const decide = (orgId: string, eventId: string, userId: string) =>
    asCompany(orgId, (execute) =>
      execute(sql`insert into attendance_event_decision
        (id, tenant_id, project_id, event_id, decision, decided_by)
        values (${randomUUID()}, ${TENANT_A}, ${PROJECT_A1}, ${eventId}, 'confirmed', ${userId})`),
    );

  it('lets nobody co-sign what they typed', async () => {
    const event = await typed(first);

    await expect(refusedBy(decide(first.orgId, event.id, first.timekeeper.userId))).resolves.toBe(
      'attendance_decision_own_entry',
    );
  });

  it('takes no decision from another company, nor in the name of an outsider', async () => {
    const event = await typed(first);

    await expect(refusedBy(decide(second.orgId, event.id, second.manager.userId))).resolves.toBe(
      'attendance_decision_not_waiting',
    );
    await expect(refusedBy(decide(first.orgId, event.id, second.manager.userId))).resolves.toBe(
      'attendance_decision_outsider',
    );
  });

  it('changes and removes no decision', async () => {
    const event = await typed(first);
    await cosign(first.manager, event.id, confirm);

    for (const query of [
      sql`update attendance_event_decision set decision = 'rejected' where event_id = ${event.id}`,
      sql`delete from attendance_event_decision where event_id = ${event.id}`,
    ]) {
      await expect(refusedBy(asCompany(first.orgId, (execute) => execute(query)))).resolves.toBe(
        '42501',
      );
    }
  });

  const typeAs = (orgId: string, workerId: string, userId: string) =>
    asCompany(orgId, (execute) =>
      execute(sql`select pm_grants.record_manual_attendance(${workerId}::uuid, now(),
        'in', 'FORGOT_TO_SWIPE', ${userId}::uuid, null)`),
    );

  it('types through the function for the company in scope and its own workers only', async () => {
    const theirs = typeAs(second.orgId, first.workerId, second.timekeeper.userId);
    await expect(refusedBy(theirs)).resolves.toBe('attendance_hand_worker');

    const own = typeAs(first.orgId, first.workerId, first.timekeeper.userId);
    await expect(refusedBy(own)).resolves.toBeUndefined();
  });

  it('types nothing for a suspended company', async () => {
    const holder = await contractor();
    await run(`update participants set status = 'suspended' where id = $1`, [holder.participantId]);

    await expect(
      refusedBy(typeAs(holder.orgId, holder.workerId, holder.timekeeper.userId)),
    ).resolves.toBe('GR014');
  });

  it('types in the name of an active member of the holder only', async () => {
    const holder = await contractor();
    const outsider = typeAs(holder.orgId, holder.workerId, second.timekeeper.userId);
    await expect(refusedBy(outsider)).resolves.toBe('attendance_hand_outsider');

    await run(`update memberships set status = 'inactive' where user_id = $1`, [
      holder.timekeeper.userId,
    ]);
    await expect(
      refusedBy(typeAs(holder.orgId, holder.workerId, holder.timekeeper.userId)),
    ).resolves.toBe('attendance_hand_outsider');
  });

  it('lets the application add no event of a device, nor one already verified', async () => {
    const gate = await activeDevice();
    const insert = (deviceId: string | null, verification: string, reason: string | null) => {
      const at = new Date();
      const hex = at.getTime().toString(16).padStart(12, '0');
      const id = `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${randomUUID().slice(-12)}`;
      return asCompany(first.orgId, (execute) =>
        execute(sql`insert into attendance_event (id, tenant_id, project_id, device_id, device_seq,
            device_owner_org_id, worker_ref, worker_id, holder_org_id, employer_org_id, direction,
            verification_method, device_time, received_at, skew_seconds, verification,
            unverified_reason, entry_reason, entered_by)
          values (${id}, ${TENANT_A}, ${PROJECT_A1}, ${deviceId}, ${deviceId === null ? null : 99},
            ${deviceId === null ? null : first.orgId}, ${first.workerId}, ${first.workerId},
            ${first.orgId}, ${first.orgId}, 'in', 'manual', ${at}, ${at}, 0, ${verification},
            ${reason}, ${deviceId === null ? 'FORGOT_TO_SWIPE' : null},
            ${deviceId === null ? first.timekeeper.userId : null})`),
      );
    };

    await expect(refusedBy(insert(gate.id, 'unverified', 'MANUAL_PENDING_COSIGN'))).resolves.toBe(
      '42501',
    );
    await expect(refusedBy(insert(null, 'verified', null))).resolves.toBe('42501');
  });

  it('shows the grants of an attendance event to their own company only', async () => {
    const gate = await activeDevice();
    await post(gate, [swipe(1, WORKERS.main)]);

    const seenBy = async (orgId: string) => {
      const result = await asCompany(orgId, (execute) =>
        execute(
          sql`select org_id from record_party_grant where record_type = 'attendance_event' and org_id <> ${orgId}`,
        ),
      );
      return (result as { rows: unknown[] }).rows;
    };
    const own = await asCompany(MAIN, (execute) =>
      execute(sql`select 1 from record_party_grant where record_type = 'attendance_event'`),
    );

    expect((own as { rows: unknown[] }).rows.length).toBeGreaterThan(0);
    for (const orgId of [consultant.orgId, developer.orgId, second.orgId, CONSULTANT, MAIN]) {
      await expect(seenBy(orgId)).resolves.toEqual([]);
    }
  });
});
