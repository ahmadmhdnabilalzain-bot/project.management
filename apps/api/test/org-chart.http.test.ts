import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Principal, RoleAssignment } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_SEATS, seedDemoOrgChart } from '../src/modules/platform/org-chart/index.js';
import { startBlockerApp } from './support/blocker-app.js';
import {
  type BlockerFixture,
  type Company,
  principalOf,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** The organisation chart over a real database: who reads it, who changes it, and what it holds. */
let f: BlockerFixture;
let main: Company;
let consultant: Company;
let client: Company;
let sub: Company;
let app: NestFastifyApplication;
let caller: Principal | undefined;

const BASE = `/api/v1/projects/${PROJECT_A1}`;
const ROLES = [
  ['project_manager', 'management'],
  ['hse_officer', 'supervisor'],
  ['qa_qc_engineer', 'engineer'],
  ['site_engineer', 'engineer'],
  ['labourer', 'labour'],
  ['electrician', 'trade'],
] as const;
const roleIds = new Map<string, string>();

interface Chart {
  companies: {
    participantId: string;
    nameEn: string;
    mayEdit: boolean;
    recordOnly: boolean;
    seats: {
      id: string;
      roleCode: string;
      rowVersion: number;
      holders: {
        id: string;
        kind: string;
        name: string;
        workPhone: string | null;
        workEmail: string | null;
        contactVisibility: string | null;
        rowVersion: number;
      }[];
    }[];
    gaps: { roleCode: string; missing: number }[];
    members: { userId: string; name: string }[];
  }[];
  roles: { code: string }[];
}

const participantOf = async (company: Company): Promise<string> => {
  const found = await f.db.postgres.adminPool.query<{ id: string }>(
    'select id from participants where organisation_id = $1 and project_id = $2',
    [company.orgId, PROJECT_A1],
  );
  return found.rows[0]?.id ?? '';
};

beforeAll(async () => {
  f = await provisionBlockerFixture();
  client = await f.company('developer');
  main = await f.company('main_contractor');
  consultant = await f.company('lead_consultant');
  sub = await f.company('domestic_subcontractor');
  for (const [code, tier] of ROLES) {
    const id = randomUUID();
    roleIds.set(code, id);
    await f.db.adminExec(
      `insert into staff_role (id, tenant_id, code, name_en, name_ar, department_code, tier,
         party_types, sort_order, origin, catalogue_version)
       values ($1, $2, $3, $3, $3, 'management', $4,
         '{main_contractor,lead_consultant,supervision_consultant,domestic_subcontractor}', 1,
         'system', 1)`,
      [id, TENANT_A, code, tier],
    );
  }
  await f.db.adminExec(
    `insert into position_requirement (tenant_id, party_type, staff_role_id, min_count, basis)
     values ($1, 'main_contractor', $2, 1, 'practice')`,
    [TENANT_A, roleIds.get('hse_officer')],
  );
  app = await startBlockerApp(f, () => caller);
});

afterAll(async () => {
  await app.close();
  await f.db.postgres.stop();
});

const as = (company: Company, ...roles: RoleAssignment[]) => {
  caller = {
    ...principalOf(company, roles.length > 0 ? roles : [role('project_manager')]),
    partyTypeId: company.partyType,
  };
};

const chart = async (): Promise<Chart> => {
  const response = await app.inject({ method: 'GET', url: `${BASE}/org-chart` });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Chart>();
};
const post = (url: string, payload: object, key = randomUUID()) =>
  app.inject({
    method: 'POST',
    url: `${BASE}${url}`,
    payload,
    headers: { 'idempotency-key': `"${key}"` },
  });
const change = (
  method: 'PATCH' | 'DELETE',
  url: string,
  version: number | undefined,
  payload?: object,
) =>
  app.inject({
    method,
    url: `${BASE}${url}`,
    ...(payload === undefined ? {} : { payload }),
    headers: version === undefined ? {} : { 'if-match': `"${version}"` },
  });

const seatFor = async (company: Company, code = 'project_manager') =>
  post('/positions', {
    participantId: await participantOf(company),
    staffRoleId: roleIds.get(code),
  });
const companyIn = async (all: Chart, company: Company) => {
  const id = await participantOf(company);
  const found = all.companies.find((one) => one.participantId === id);
  if (found === undefined) throw new Error('The company is not on the chart.');
  return found;
};

describe('the organisation chart', () => {
  it('answers 401 without a session, and lets a company change only its own seats', async () => {
    caller = undefined;
    expect((await app.inject({ method: 'GET', url: `${BASE}/org-chart` })).statusCode).toBe(401);

    as(main);
    expect((await seatFor(consultant)).statusCode).toBe(403);
    expect((await seatFor(main)).statusCode).toBe(201);

    // A consultant's project role changes the consultant's own seats and nobody else's.
    as(consultant, role('resident_engineer'));
    expect((await seatFor(main)).statusCode).toBe(403);
    const seen = await chart();
    const ownId = await participantOf(consultant);
    expect(seen.companies.filter((one) => one.mayEdit).map((one) => one.participantId)).toEqual([
      ownId,
    ]);

    as(main, role('site_engineer'));
    expect((await seatFor(main)).statusCode).toBe(403);
    const readOnly = await chart();
    expect(readOnly.companies.every((one) => !one.mayEdit && one.members.length === 0)).toBe(true);
    expect(readOnly.roles).toEqual([]);
  });

  it('refuses a seat for a worker trade, in the service and in the database', async () => {
    as(main);
    for (const code of ['labourer', 'electrician']) {
      const response = await seatFor(main, code);
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    }
    await expect(
      f.db.adminExec(
        `insert into project_position (tenant_id, project_id, participant_id, staff_role_id)
         values ($1, $2, $3, $4)`,
        [TENANT_A, PROJECT_A1, await participantOf(main), roleIds.get('labourer')],
      ),
    ).rejects.toThrow(/staff role/);
    as(main);
    expect((await chart()).roles.map((one) => one.code)).not.toContain('labourer');
  });

  it('refuses a role that is not of the company’s type', async () => {
    as(client, role('developer_representative'));
    const refused = await seatFor(client, 'site_engineer');
    expect(refused.statusCode).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('shows the gap of an expected seat until somebody holds it', async () => {
    as(main);
    expect((await companyIn(await chart(), main)).gaps).toMatchObject([
      { roleCode: 'hse_officer', missing: 1 },
    ]);
    const seat = (await seatFor(main, 'hse_officer')).json<{ id: string }>();
    // A seat nobody holds is still a gap.
    expect((await companyIn(await chart(), main)).gaps).toHaveLength(1);

    const held = await post(`/positions/${seat.id}/holders`, {
      kind: 'contact',
      contactName: 'Dana Invented',
    });
    expect(held.statusCode, held.body).toBe(201);
    expect((await companyIn(await chart(), main)).gaps).toEqual([]);
  });

  it('keeps a work contact from the readers it is kept from', async () => {
    as(main);
    const seat = (await seatFor(main, 'qa_qc_engineer')).json<{ id: string }>();
    await post(`/positions/${seat.id}/holders`, {
      kind: 'contact',
      contactName: 'Rami Invented',
      contactWorkPhone: '+971 4 000 0000',
      contactWorkEmail: 'rami@ironbark.example.com',
      contactVisibility: 'organisation',
    });
    const holderSeen = async (company: Company, ...roles: RoleAssignment[]) => {
      as(company, ...roles);
      const found = (await companyIn(await chart(), main)).seats.find((one) => one.id === seat.id);
      return found?.holders[0];
    };

    await expect(holderSeen(consultant, role('resident_engineer'))).resolves.toMatchObject({
      name: 'Rami Invented',
      workPhone: null,
      workEmail: null,
      contactVisibility: null,
    });
    await expect(holderSeen(main)).resolves.toMatchObject({
      workPhone: '+971 4 000 0000',
      contactVisibility: 'organisation',
    });
  });

  it('allows one holder of a seat, ends a holding, and removes only an empty seat', async () => {
    as(main);
    const seat = (await seatFor(main, 'site_engineer')).json<{ id: string; rowVersion: number }>();
    const holders = `/positions/${seat.id}/holders`;
    const first = (await post(holders, { kind: 'contact', contactName: 'First Invented' })).json<{
      id: string;
      rowVersion: number;
    }>();
    const second = await post(holders, { kind: 'contact', contactName: 'Second Invented' });
    expect(second.statusCode).toBe(422);
    expect(second.json()).toMatchObject({ code: 'POSITION_HOLDER_CONFLICT' });

    const held = await change('DELETE', `/positions/${seat.id}`, seat.rowVersion);
    expect(held.json()).toMatchObject({ code: 'POSITION_HELD' });

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
    expect((await change('PATCH', `${holders}/${first.id}`, undefined, {})).statusCode).toBe(428);
    const ended = await change('PATCH', `${holders}/${first.id}`, first.rowVersion, {
      validTo: today,
    });
    expect(ended.statusCode, ended.body).toBe(200);
    expect(
      (await post(holders, { kind: 'contact', contactName: 'Second Invented' })).statusCode,
    ).toBe(201);
    const stale = await change('PATCH', `${holders}/${first.id}`, first.rowVersion, {
      contactVisibility: 'hidden',
    });
    expect(stale.statusCode).toBe(409);
  });

  it('seats a person who signs in only for their own company, and replays a repeated request', async () => {
    as(main);
    const seat = (await seatFor(main)).json<{ id: string }>();
    const stranger = principalOf(consultant, [role('resident_engineer')]).userId;
    const refused = await post(`/positions/${seat.id}/holders`, { kind: 'user', userId: stranger });
    expect(refused.statusCode).toBe(422);

    const body = {
      participantId: await participantOf(main),
      staffRoleId: roleIds.get('site_engineer'),
    };
    const key = randomUUID();
    const once = await post('/positions', body, key);
    const again = await post('/positions', body, key);
    expect(again.json()).toEqual(once.json());
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('lets the main contractor seat the people of a subcontractor without a login', async () => {
    await f.db.adminExec(`update participants set access_mode = 'record_only' where id = $1`, [
      await participantOf(sub),
    ]);
    as(main);
    expect((await companyIn(await chart(), sub)).mayEdit).toBe(true);
    expect((await seatFor(sub)).statusCode).toBe(201);
    as(client, role('developer_representative'));
    const listed = await companyIn(await chart(), sub);
    expect(listed).toMatchObject({ recordOnly: true, mayEdit: false, gaps: [] });
  });

  it('seats the demo people once', async () => {
    const supervision = await f.company('supervision_consultant');
    const context = {
      tenantId: TENANT_A,
      projectId: PROJECT_A1,
      actorId: principalOf(main, [role('project_manager')]).userId,
      organisationIds: new Map([['sup-keystone', supervision.orgId]]),
    };
    const expected = DEMO_SEATS.filter(([company]) => company === 'sup-keystone').length;

    await expect(seedDemoOrgChart(f.db.database, context)).resolves.toBe(expected);
    await expect(seedDemoOrgChart(f.db.database, context)).resolves.toBe(0);
    as(main);
    const listed = await companyIn(await chart(), supervision);
    expect(listed.seats.flatMap((seat) => seat.holders.map((one) => one.name)).sort()).toEqual([
      'Ibrahim Novak',
      'Salma Reyes',
    ]);
  });
});
