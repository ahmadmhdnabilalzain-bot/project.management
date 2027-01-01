/**
 * The emergency contact tree over real sessions: every party reads it, only the contractor's HSE
 * manager and project manager keep it, and what a reader sees follows the organisation chart.
 */
import { randomUUID } from 'node:crypto';
import type { EmergencyEntryView, EmergencyPlanView } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const ROLE = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const PHONE = '+971000000111';
const OTHER_PHONE = '+971000000222';

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
const people = new Map<string, Person>();
const browsers = new Map<string, Browser>();

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const PARTIES = [
  ['hse', 'main_contractor', 'hse_manager'],
  ['manager', 'main_contractor', 'project_manager'],
  ['foreman', 'main_contractor', 'foreman'],
  ['resident', 'supervision_consultant', 'resident_engineer'],
  ['representative', 'developer', 'developer_representative'],
] as const;

async function company(project: string, partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(project);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  return person;
}

const who = (name: string): Person => {
  const person = people.get(name);
  if (!person) throw new Error(`Nobody is called ${name}.`);
  return person;
};

async function as(name: string): Promise<Browser> {
  let browser = browsers.get(name);
  if (!browser) {
    browser = new Browser(app);
    await browser.signIn(who(name).subject);
    browsers.set(name, browser);
  }
  return browser;
}

const headers = (extra: Record<string, string> = {}) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  ...extra,
});

async function post(name: string, url: string, body?: object, key: string = randomUUID()) {
  const browser = await as(name);
  return browser.request(
    'POST',
    `${BASE}${url}`,
    headers({ 'idempotency-key': `"${key}"` }),
    undefined,
    body,
  );
}

async function patch(name: string, url: string, version: number, body: object) {
  const browser = await as(name);
  return browser.request(
    'PATCH',
    `${BASE}${url}`,
    headers({ 'if-match': `"${String(version)}"` }),
    undefined,
    body,
  );
}

async function tree(name = 'hse'): Promise<EmergencyPlanView> {
  const response = await (await as(name)).request('GET', `${BASE}/emergency-plan`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<EmergencyPlanView>();
}

const ok = (response: { statusCode: number; body: string; json: <T>() => T }) => {
  expect(response.statusCode, response.body).toBe(200);
  return response.json<EmergencyPlanView>();
};

const list = (view: EmergencyPlanView, kind: string): EmergencyEntryView[] =>
  view.entries.filter((entry) => entry.emergencyKind === kind);

const line = (emergencyKind: string, target: object, label = 'Fire warden') => ({
  emergencyKind,
  labelEn: label,
  labelAr: null,
  instructionEn: null,
  instructionAr: null,
  showNameOnKiosk: false,
  target,
});

const named = (phone = PHONE) => ({
  entryKind: 'named_contact',
  participantId: who('manager').participantId,
  contactName: 'Sami Noor',
  phone,
  phoneBasis: 'site_issued',
});

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  for (const [id, code] of [
    [PROJECT, 'TWR'],
    [OTHER_PROJECT, 'VIL'],
  ]) {
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, $3, $3)`, [
      id,
      TENANT,
      code,
    ]);
  }
  await run(
    `insert into staff_role (id, tenant_id, code, name_en, name_ar, department_code, tier,
       party_types, sort_order, origin, catalogue_version)
     values ($1, $2, 'hse_manager', 'HSE manager', 'مدير السلامة', 'management', 'management',
       '{main_contractor}', 1, 'system', 1)`,
    [ROLE, TENANT],
  );
  for (const [name, partyType, role] of PARTIES) {
    people.set(name, await company(PROJECT, partyType, role));
  }
  people.set('outsider', await company(OTHER_PROJECT, 'main_contractor', 'project_manager'));
  app = await startAuthApp({}, undefined, database);
}, 240_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('before a plan exists', () => {
  it('shows every party an empty tree, and says who may keep it', async () => {
    for (const [name] of PARTIES) {
      const view = await tree(name);
      expect(view.plan, name).toBeNull();
      expect(view.mayEdit, name).toBe(name === 'hse' || name === 'manager');
      expect(view.choices.companies.length > 0, name).toBe(view.mayEdit);
    }
  });

  it('is unknown to somebody of another project', async () => {
    const response = await (await as('outsider')).request('GET', `${BASE}/emergency-plan`);
    expect(response.statusCode).toBe(404);
    expect((await post('outsider', '/emergency-plan')).statusCode).toBe(404);
  });

  it.each(['foreman', 'resident', 'representative'])('is not set up by %s', async (name) => {
    expect((await post(name, '/emergency-plan')).statusCode).toBe(403);
  });
});

describe('setting up and confirming', () => {
  it('suggests the public numbers, once, with their source', async () => {
    const key = randomUUID();
    const view = ok(await post('hse', '/emergency-plan', undefined, key));
    expect(view.plan?.status).toBe('draft');
    expect(view.externals.map((one) => [one.phone, one.verification])).toEqual(
      expect.arrayContaining([
        ['999', 'verified'],
        ['998', 'verified'],
        ['997', 'verified'],
      ]),
    );
    expect(view.externals.every((one) => one.sourceCheckedOn === '2026-12-07')).toBe(true);
    expect(list(view, 'fire').map((one) => [one.phone, one.status])).toEqual([
      ['997', 'suggested'],
    ]);
    expect(list(view, 'collapse').map((one) => one.phone)).toEqual(['997', '998']);
    // The same key answers as before; another key is told the plan is there.
    expect((await post('hse', '/emergency-plan', undefined, key)).statusCode).toBe(200);
    expect((await post('manager', '/emergency-plan')).statusCode).toBe(409);
  });

  it('activates the suggested lines and sets the next review', async () => {
    const view = ok(await post('hse', '/emergency-plan/confirm'));
    expect(view.plan).toMatchObject({
      status: 'confirmed',
      changedSinceConfirmation: false,
      overdue: false,
    });
    expect(view.plan?.nextReviewOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(view.entries.every((one) => one.status === 'active')).toBe(true);
  });

  it('flags a change made after the confirmation to every reader', async () => {
    const before = await tree();
    const version = before.plan?.rowVersion ?? 0;
    const body = { siteAddressEn: 'Plot 12', siteAddressAr: null, siteGateNote: 'Gate 2' };
    const view = ok(await patch('manager', '/emergency-plan', version, body));
    expect(view.plan).toMatchObject({ siteGateNote: 'Gate 2', changedSinceConfirmation: true });
    expect((await tree('representative')).plan?.changedSinceConfirmation).toBe(true);
    expect((await patch('manager', '/emergency-plan', version, body)).statusCode).toBe(409);
  });
});

describe('the call lists', () => {
  it('says a confirmed plan changed when a line does', async () => {
    ok(await post('hse', '/emergency-plan/confirm'));
    const added = ok(await post('hse', '/emergency-entries', line('utility_strike', named())));
    expect(added.plan?.changedSinceConfirmation).toBe(true);
    const again = ok(await post('manager', '/emergency-plan/confirm'));
    expect(again.plan?.changedSinceConfirmation).toBe(false);
  });

  it('adds a line at the end and leaves a repeat alone', async () => {
    const key = randomUUID();
    const body = line('fire', named());
    ok(await post('hse', '/emergency-entries', body, key));
    const view = ok(await post('hse', '/emergency-entries', body, key));
    expect(list(view, 'fire').map((one) => one.phone)).toEqual(['997', PHONE]);
    expect(list(view, 'fire')[1]).toMatchObject({
      name: 'Sami Noor',
      verification: 'tenant_entered',
      vacant: false,
    });
  });

  it.each(['foreman', 'resident', 'representative'])('takes no line from %s', async (name) => {
    expect((await post(name, '/emergency-entries', line('fire', named()))).statusCode).toBe(403);
    expect(list(await tree(name), 'fire')).toHaveLength(2);
  });

  it('gives lines added at the same moment places of their own', async () => {
    const adds = Array.from({ length: 5 }, () =>
      post('hse', '/emergency-entries', line('security', named())),
    );
    for (const response of await Promise.all(adds)) ok(response);
    const { rows } = await run(
      `select call_order from emergency_entries
        where emergency_kind = 'security' order by call_order`,
    );
    expect(rows.map((row: { call_order: number }) => row.call_order)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reorders a whole list and refuses a part of one', async () => {
    const ids = list(await tree(), 'fire').map((one) => one.id);
    const reversed = [...ids].reverse();
    const body = { emergencyKind: 'fire', entryIds: reversed };
    const view = ok(await post('hse', '/emergency-entries/reorder', body));
    expect(list(view, 'fire').map((one) => one.id)).toEqual(reversed);
    for (const entryIds of [ids.slice(1), [ids[0], ids[0]], [...ids, randomUUID()]]) {
      const refused = await post('hse', '/emergency-entries/reorder', { ...body, entryIds });
      expect(refused.statusCode).toBe(422);
      expect(refused.json<{ code: string }>().code).toBe('EMERGENCY_REORDER_INCOMPLETE');
    }
  });

  it('follows the holder of a seat, and says when it is empty', async () => {
    const seat = ok(
      await (async () => {
        const made = await post('manager', '/positions', {
          participantId: who('manager').participantId,
          staffRoleId: ROLE,
        });
        expect(made.statusCode, made.body).toBe(201);
        return (await as('hse')).request('GET', `${BASE}/emergency-plan`);
      })(),
    ).choices.seats[0];
    expect(seat).toMatchObject({ titleEn: 'HSE manager', holder: null });
    const target = {
      entryKind: 'position',
      positionId: seat?.id,
      phone: PHONE,
      phoneBasis: 'work',
    };
    let view = ok(await post('hse', '/emergency-entries', line('injury', target, 'HSE manager')));
    expect(list(view, 'injury')[1]).toMatchObject({ name: null, vacant: true });
    await run(
      `insert into position_holder (tenant_id, project_id, position_id, holder_kind, contact_name,
         valid_from) values ($1, $2, $3, 'contact', 'Rana Aziz', current_date)`,
      [TENANT, PROJECT, seat?.id],
    );
    view = await tree('resident');
    expect(list(view, 'injury')[1]).toMatchObject({ name: 'Rana Aziz', vacant: false });
  });

  it('changes a line only with its current version, and retires it with a reason', async () => {
    const entry = list(await tree(), 'fire').find((one) => one.entryKind === 'named_contact');
    if (!entry) throw new Error('No named line.');
    const { emergencyKind: _kind, ...body } = line('fire', named(OTHER_PHONE));
    const url = `/emergency-entries/${entry.id}`;
    expect((await patch('foreman', url, entry.rowVersion, body)).statusCode).toBe(403);
    const view = ok(await patch('hse', url, entry.rowVersion, body));
    expect(view.entries.find((one) => one.id === entry.id)?.phone).toBe(OTHER_PHONE);
    expect((await patch('hse', url, entry.rowVersion, body)).statusCode).toBe(409);
    const retired = ok(await post('hse', `${url}/retire`, { reason: 'Left the site' }));
    expect(retired.entries.some((one) => one.id === entry.id)).toBe(false);
    expect((await post('hse', `${url}/retire`, { reason: 'Again' })).statusCode).toBe(404);
  });

  it('refuses a personal basis, a foreign reference and a price', async () => {
    const cases: [object, number, string][] = [
      [line('fire', { ...named(), phoneBasis: 'personal' }), 400, 'VALIDATION_FAILED'],
      [line('fire', { ...named(), phone: '050 123' }), 400, 'VALIDATION_FAILED'],
      [line('fire', { ...named(), participantId: randomUUID() }), 422, 'REFERENCE_INVALID'],
      [line('fire', { entryKind: 'external', externalId: randomUUID() }), 422, 'REFERENCE_INVALID'],
      [
        { ...line('fire', named()), instructionEn: 'Fine of AED 5,000 applies' },
        422,
        'MONEY_IN_TEXT',
      ],
    ];
    for (const [body, status, code] of cases) {
      const response = await post('hse', '/emergency-entries', body);
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json<{ code: string }>().code).toBe(code);
    }
  });
});

describe('outside services', () => {
  const hospital = {
    serviceKind: 'hospital',
    labelEn: 'Harbour hospital',
    labelAr: null,
    publicNumberCode: null,
    phone: OTHER_PHONE,
    addressEn: 'Road 1',
    addressAr: null,
    sourceUrl: null,
    sourceCheckedOn: null,
    verification: 'unverified',
  };

  it('calls no number verified without its source', async () => {
    const response = await post('hse', '/emergency-external-contacts', {
      ...hospital,
      verification: 'verified',
    });
    expect(response.statusCode).toBe(400);
  });

  it('records, changes and retires one that no line calls', async () => {
    let view = ok(await post('hse', '/emergency-external-contacts', hospital));
    const row = view.externals.find((one) => one.serviceKind === 'hospital');
    if (!row) throw new Error('No hospital.');
    const url = `/emergency-external-contacts/${row.id}`;
    const checked = {
      ...hospital,
      verification: 'verified',
      sourceUrl: 'https://example.ae/hospital',
      sourceCheckedOn: '2024-01-01',
    };
    view = ok(await patch('manager', url, row.rowVersion, checked));
    expect(view.externals.find((one) => one.id === row.id)?.recheck).toBe(true);
    view = ok(
      await post(
        'hse',
        '/emergency-entries',
        line('injury', { entryKind: 'external', externalId: row.id }, 'Hospital'),
      ),
    );
    expect((await post('hse', `${url}/retire`, { reason: 'Closed' })).statusCode).toBe(409);
    const entry = view.entries.find((one) => one.externalId === row.id);
    ok(await post('hse', `/emergency-entries/${entry?.id ?? ''}/retire`, { reason: 'Closed' }));
    view = ok(await post('hse', `${url}/retire`, { reason: 'Closed' }));
    expect(view.externals.some((one) => one.id === row.id)).toBe(false);
  });
});

describe('the audit log', () => {
  it('names every change and holds no number', async () => {
    const { rows } = await run(
      `select action, actor_id, a::text as whole from audit_event a
        where action like 'emergency.%'`,
    );
    const actions = new Set(rows.map((row: { action: string }) => row.action));
    expect([...actions].sort()).toEqual([
      'emergency.entry_changed',
      'emergency.entry_created',
      'emergency.entry_retired',
      'emergency.external_changed',
      'emergency.plan_changed',
      'emergency.plan_confirmed',
      'emergency.reordered',
    ]);
    const whole = rows.map((row: { whole: string }) => row.whole).join();
    expect(whole).not.toContain(PHONE);
    expect(whole).not.toContain(OTHER_PHONE);
    expect(whole).not.toContain('Sami Noor');
  });
});
