import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal, RoleAssignment } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import type { PrincipalRequest } from '../src/platform/authz/index.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import { type RosterFixture, startRosterFixture } from './support/roster-fixture.js';

// The roster routes through the real guard, pipes, idempotency and database.

let fixture: RosterFixture;
let app: NestFastifyApplication;
let principal: Principal;
let contractor: Principal;
let otherContractor: Principal;
let consultant: Principal;
let hrOfficer: Principal;
let developer: Principal;
let recordOnlyOrg: string;
let base: string;

const PARTY_TYPES: Readonly<Partial<Record<Principal['partyType'], string>>> = {
  contractor: 'main_contractor',
  consultant: 'lead_consultant',
  developer: 'developer',
};

async function principalOf(
  roleId: RoleAssignment['roleId'],
  partyType: Principal['partyType'],
  ofOrgId?: string,
): Promise<Principal> {
  const partyTypeId = PARTY_TYPES[partyType] ?? '';
  const orgId = ofOrgId ?? (await fixture.company({ partyType: partyTypeId }));
  const userId = randomUUID();
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Tester')`,
    [userId, fixture.tenantId],
  );
  return {
    userId,
    tenantId: fixture.tenantId,
    orgId,
    partyType,
    partyTypeId,
    assignments: [{ roleId, scope: { level: 'project', projectId: fixture.projectIds.main } }],
  };
}

beforeAll(async () => {
  fixture = await startRosterFixture();
  contractor = await principalOf('timekeeper_hr', 'contractor');
  otherContractor = await principalOf('timekeeper_hr', 'contractor');
  consultant = await principalOf('resident_engineer', 'consultant');
  // The one role that may end an assignment; the same company as the contractor's timekeeper.
  hrOfficer = await principalOf('hr_officer', 'contractor', contractor.orgId);
  developer = await principalOf('developer_representative', 'developer');
  recordOnlyOrg = await fixture.company({
    partyType: 'domestic_subcontractor',
    accessMode: 'record_only',
  });
  base = `/api/v1/projects/${fixture.projectIds.main}/people`;

  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({
      // The fixture owns the pool and ends it.
      withScope: fixture.database.withScope.bind(fixture.database),
      withTenant: fixture.database.withTenant.bind(fixture.database),
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      (request as PrincipalRequest).principal = principal;
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await fixture.postgres.stop();
});

const as = (who: Principal) => {
  principal = who;
  return {
    get: (url: string) => app.inject({ method: 'GET', url }),
    add: (payload: object, key: string = randomUUID()) =>
      app.inject({
        method: 'POST',
        url: base,
        payload,
        headers: { 'idempotency-key': `"${key}"` },
      }),
    change: (id: string, payload: object, ifMatch?: string) =>
      app.inject({
        method: 'PATCH',
        url: `${base}/${id}`,
        payload,
        headers: ifMatch === undefined ? {} : { 'if-match': ifMatch },
      }),
    end: (id: string, ifMatch?: string, toDate = '2026-02-01', key: string = randomUUID()) =>
      app.inject({
        method: 'POST',
        url: `${base}/${id}/end`,
        payload: { toDate },
        headers: {
          'idempotency-key': `"${key}"`,
          ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }),
        },
      }),
  };
};
const person = (fullName = 'Amal Test', more: object = {}) => ({
  fullName,
  tradeCode: 'mason',
  fromDate: '2026-01-05',
  status: 'active',
  ...more,
});
interface Entry {
  id: string;
  workerId: string;
  rowVersion: number;
  status: string;
}
const bodyOf = (response: { body: string }): unknown => JSON.parse(response.body);
const codeOf = (response: { body: string }) => (bodyOf(response) as { code: string }).code;

async function added(who: Principal, payload: object = person()): Promise<Entry> {
  const response = await as(who).add(payload);
  expect(response.statusCode, response.body).toBe(201);
  return bodyOf(response) as Entry;
}

describe('the roster HTTP API', () => {
  it('adds a person and lists them, with the name, for the holder', async () => {
    const response = await as(contractor).add(person('Holder Only Name'));
    const entry = bodyOf(response) as Entry;
    const list = await as(contractor).get(`${base}?limit=100`);

    expect(response.statusCode, response.body).toBe(201);
    expect(response.headers.location).toBe(`${base}/${entry.id}`);
    expect(response.headers.etag).toBe('"1"');
    expect(response.body).not.toContain('Holder Only Name');
    expect((bodyOf(list) as { data: object[] }).data).toContainEqual(
      expect.objectContaining({ id: entry.id, fullName: 'Holder Only Name', tradeCode: 'mason' }),
    );
  });

  it('keeps no name in the audit log or the idempotency store', async () => {
    await added(contractor, person('Nowhere Else Name'));

    const { rows } = await fixture.postgres.adminPool.query<{ text: string }>(
      `select row_to_json(a)::text as text from audit_event a
       union all select row_to_json(k)::text from idempotency_key k`,
    );

    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => row.text.includes('Nowhere Else Name'))).toEqual([]);
  });

  it.each([
    ['another contractor', () => otherContractor, 200],
    ['the consultant', () => consultant, undefined],
    ['the client', () => developer, undefined],
  ])('gives %s no name and no person', async (_label, who, status) => {
    const entry = await added(contractor, person('Hidden From Others'));

    const list = await as(who()).get(`${base}?limit=100`);
    const change = await as(who()).change(entry.id, { tradeCode: 'plumber' }, '"1"');

    for (const response of [list, change]) {
      expect(response.body).not.toContain('Hidden From Others');
      expect(response.body).not.toContain(entry.workerId);
    }
    if (status === 200) {
      expect(list.statusCode).toBe(200);
      expect((bodyOf(list) as { data: object[] }).data).toEqual([]);
      expect(change.statusCode).toBe(404);
    } else {
      // No right to view the roster: the list and the change answer as if nothing were there.
      expect(list.statusCode).toBe(404);
      expect(change.statusCode).toBe(404);
    }
  });

  it.each([
    ['the consultant', () => consultant],
    ['the client', () => developer],
    ['another contractor', () => otherContractor],
  ])('gives %s counts that hold no name and no id of a person', async (_label, who) => {
    const entries = [];
    for (let index = 0; index < 5; index += 1) {
      entries.push(await added(contractor, person(`Counted Person ${String(index)}`)));
    }

    const response = await as(who()).get(
      `/api/v1/projects/${fixture.projectIds.main}/attendance/headcount`,
    );

    expect(response.statusCode, response.body).toBe(200);
    expect((bodyOf(response) as { companies: object[] }).companies).toContainEqual(
      expect.objectContaining({ organisationId: contractor.orgId }),
    );
    expect(response.body).not.toContain('Counted Person');
    for (const { id, workerId } of entries) {
      expect(response.body).not.toContain(id);
      expect(response.body).not.toContain(workerId);
    }
  });

  it('pages with a Link header and an opaque cursor', async () => {
    const who = await principalOf('timekeeper_hr', 'contractor');
    const ids = [(await added(who)).id, (await added(who)).id, (await added(who)).id];

    const first = await as(who).get(`${base}?limit=2&status=active`);
    const next = /^<([^>]+)>; rel="next"$/.exec(String(first.headers.link))?.[1] ?? '';
    const second = await as(who).get(next);

    expect(next).toContain('status=active');
    const seen = [first, second].flatMap((response) =>
      (bodyOf(response) as { data: Entry[] }).data.map((entry) => entry.id),
    );
    expect(seen.sort()).toEqual(ids.sort());
    expect(second.headers.link).toBeUndefined();
  });

  it.each([['cursor=nonsense'], [`cursor=${Buffer.from('v1:nope').toString('base64url')}`]])(
    'answers 400 CURSOR_INVALID to %s',
    async (query) => {
      const response = await as(contractor).get(`${base}?${query}`);

      expect(response.statusCode).toBe(400);
      expect(response.body).toContain('CURSOR_INVALID');
    },
  );

  it.each(['limit=0', 'limit=101', 'sort=name'])('answers 400 to %s', async (query) => {
    expect((await as(contractor).get(`${base}?${query}`)).statusCode).toBe(400);
  });

  it('replays a retried add instead of adding twice', async () => {
    const key = randomUUID();
    const first = await as(contractor).add(person('Once Only'), key);
    const retry = await as(contractor).add(person('Once Only'), key);
    const { rows } = await fixture.postgres.adminPool.query<{ n: string }>(
      `select count(*) as n from worker where full_name = 'Once Only'`,
    );

    expect([first.statusCode, retry.statusCode]).toEqual([201, 201]);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(JSON.parse(retry.body)).toEqual(JSON.parse(first.body));
    expect(rows[0]?.n).toBe('1');
  });

  it('requires an Idempotency-Key', async () => {
    principal = contractor;

    const response = await app.inject({ method: 'POST', url: base, payload: person() });

    expect(response.statusCode).toBe(400);
  });

  it('adds a record-only subcontractor’s person for the main contractor', async () => {
    const entry = await added(
      contractor,
      person('Sub Person', { employerOrganisationId: recordOnlyOrg }),
    );

    expect(entry).toMatchObject({ employerOrganisationId: recordOnlyOrg });
  });

  it.each([
    [
      'an employer that manages its own people',
      () => person('X', { employerOrganisationId: otherContractor.orgId }),
      'REFERENCE_INVALID',
    ],
    ['an unknown trade', () => person('X', { tradeCode: 'astronaut' }), 'REFERENCE_INVALID'],
    [
      'a worker nobody holds',
      () => ({ workerId: randomUUID(), tradeCode: 'mason', fromDate: '2026-01-05' }),
      'REFERENCE_INVALID',
    ],
    ['dates the wrong way round', () => person('X', { toDate: '2025-01-01' }), 'VALIDATION_FAILED'],
  ])('refuses %s, and leaves no worker behind', async (_label, payload, code) => {
    const before = await fixture.postgres.adminPool.query('select id from worker');

    const response = await as(contractor).add(payload());

    const after = await fixture.postgres.adminPool.query('select id from worker');
    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe(code);
    expect(after.rowCount).toBe(before.rowCount);
  });

  it('refuses a second open assignment, and allows one after the first ended', async () => {
    const entry = await added(contractor);
    const again = { workerId: entry.workerId, tradeCode: 'plumber', fromDate: '2026-03-01' };

    const conflict = await as(contractor).add(again);
    await as(hrOfficer).end(entry.id, '"1"');
    const after = await as(contractor).add(again);

    expect(conflict.statusCode).toBe(409);
    expect(after.statusCode, after.body).toBe(201);
  });

  it('changes an assignment under If-Match, once', async () => {
    const entry = await added(contractor);

    const none = await as(contractor).change(entry.id, { tradeCode: 'plumber' });
    const changed = await as(contractor).change(entry.id, { tradeCode: 'plumber' }, '"1"');
    const stale = await as(contractor).change(entry.id, { tradeCode: 'mason' }, '"1"');

    expect([none.statusCode, changed.statusCode, stale.statusCode]).toEqual([428, 200, 409]);
    expect(changed.headers.etag).toBe('"2"');
    expect(codeOf(stale)).toBe('STALE_VERSION');
  });

  it('ends an assignment for someone who may offboard, once per key', async () => {
    const entry = await added(contractor);
    const key = randomUUID();

    const noMatch = await as(hrOfficer).end(entry.id);
    const ended = await as(hrOfficer).end(entry.id, '"1"', '2026-02-01', key);
    const retry = await as(hrOfficer).end(entry.id, '"1"', '2026-02-01', key);
    const again = await as(hrOfficer).end(entry.id, '"2"');
    const revived = await as(contractor).change(entry.id, { status: 'active' }, '"2"');

    expect(noMatch.statusCode).toBe(428);
    expect(ended.statusCode, ended.body).toBe(200);
    expect(bodyOf(ended)).toMatchObject({ status: 'ended', toDate: '2026-02-01', rowVersion: 2 });
    expect(ended.headers.etag).toBe('"2"');
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect([again.statusCode, revived.statusCode]).toEqual([422, 422]);
  });

  it('does not let worker:edit end an assignment, by either route', async () => {
    const entry = await added(contractor);

    const byRoute = await as(contractor).end(entry.id, '"1"');
    const byStatus = await as(contractor).change(entry.id, { status: 'ended' }, '"1"');
    const byDate = await as(contractor).change(entry.id, { toDate: '2026-02-01' }, '"1"');
    const byReplanning = await as(contractor).change(entry.id, { status: 'planned' }, '"1"');
    const byStart = await as(contractor).change(entry.id, { fromDate: '2099-01-01' }, '"1"');
    const planned = await as(contractor).change(entry.id, { toDate: '2099-01-01' }, '"1"');

    expect(byRoute.statusCode).toBe(403);
    expect([byStatus.statusCode, byDate.statusCode]).toEqual([400, 422]);
    expect([codeOf(byReplanning), codeOf(byStart)]).toEqual([
      'VALIDATION_FAILED',
      'VALIDATION_FAILED',
    ]);
    expect(planned.statusCode, planned.body).toBe(200);
    expect(bodyOf(planned)).toMatchObject({ status: 'active' });
  });

  it('refuses a last day that has not come yet', async () => {
    const entry = await added(contractor);

    const ahead = await as(hrOfficer).end(entry.id, '"1"', '2099-01-01');

    expect([ahead.statusCode, codeOf(ahead)]).toEqual([422, 'VALIDATION_FAILED']);
    expect((await as(hrOfficer).end(entry.id, '"1"')).statusCode).toBe(200);
  });

  it('takes the last day on the UAE calendar, up to today', async () => {
    const [today, tomorrow] = [await added(contractor), await added(contractor)];
    // 20:00 UTC is midnight in Dubai: the site is already on the next day. Only `Date` is faked.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T20:00:00Z') });
    try {
      const ahead = await as(hrOfficer).end(tomorrow.id, '"1"', '2026-06-17');
      const onTheDay = await as(hrOfficer).end(today.id, '"1"', '2026-06-16');

      expect([ahead.statusCode, codeOf(ahead)]).toEqual([422, 'VALIDATION_FAILED']);
      expect(onTheDay.statusCode, onTheDay.body).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets worker:view alone neither add nor change', async () => {
    const entry = await added(contractor);
    const reader = await principalOf('hr_supervisor', 'contractor', contractor.orgId);

    const list = await as(reader).get(`/api/v1/projects/${fixture.projectIds.main}/people`);
    const add = await as(reader).add(person());
    const change = await as(reader).change(entry.id, { tradeCode: 'plumber' }, '"1"');

    expect([list.statusCode, add.statusCode, change.statusCode]).toEqual([200, 403, 403]);
  });

  it('keeps one company’s key from ever answering another, and replays to its own', async () => {
    const other = await principalOf('timekeeper_hr', 'contractor');
    // The same person, now acting for the other company.
    const moved: Principal = { ...other, userId: contractor.userId };
    const key = randomUUID();
    const body = person('Key Owner');

    const first = await as(contractor).add(body, key);
    const theirs = await as(moved).add(body, key);
    const again = await as(contractor).add(body, key);

    expect(first.statusCode, first.body).toBe(201);
    expect([theirs.statusCode, codeOf(theirs)]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    expect(theirs.body).not.toContain((bodyOf(first) as Entry).id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(bodyOf(again)).toEqual(bodyOf(first));
  });

  it('lists the trades in use by code, a page at a time, for a holder', async () => {
    const trades = `/api/v1/projects/${fixture.projectIds.main}/trades`;

    const first = await as(contractor).get(`${trades}?limit=10`);
    const next = /^<([^>]+)>; rel="next"$/.exec(String(first.headers.link))?.[1] ?? '';
    const second = await as(contractor).get(next);
    const codes = [first, second].flatMap((response) =>
      (bodyOf(response) as { data: { code: string }[] }).data.map((trade) => trade.code),
    );

    expect(codes).toHaveLength(17);
    expect(codes).toEqual([...codes].sort());
    expect(second.headers.link).toBeUndefined();
    expect((await as(consultant).get(trades)).statusCode).toBe(404);
    expect((await as(contractor).get(`${trades}?cursor=nonsense`)).body).toContain(
      'CURSOR_INVALID',
    );
  });

  it('answers 404 to an assignment that does not exist', async () => {
    const response = await as(contractor).change(randomUUID(), { status: 'active' }, '"1"');

    expect(response.statusCode).toBe(404);
  });
});
