import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { PartyType, Principal, RoleId } from '@pm/policy';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testConfig } from '../../../test/support/attachments-fixtures.js';
import { InMemoryAttendanceRepository } from '../../../test/support/in-memory-attendance-repository.js';
import { AppModule } from '../../app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../bootstrap/configure-http-app.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  type PermissionRequirement,
  type PrincipalRequest,
  REQUIRE_PERMISSION_KEY,
} from '../../platform/authz/index.js';
import { AesGcmSecretSealer, SECRET_SEALER } from '../../platform/crypto/secret-sealer.js';
import { Database } from '../../platform/database/database.js';
import { AttendanceDeviceController } from './attendance-device.controller.js';
import { AttendanceDeviceRepository } from './attendance-device.repository.js';

/**
 * Who may see and change which device, through the real routes, the real `PolicyGuard`, the real
 * role grants and the real resource resolvers. Only storage, audit and sealing are doubles.
 */
const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const LOCATION = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const MAIN = '11111111-1111-4111-8111-111111111111';
const SUB = '22222222-2222-4222-8222-222222222222';
const OTHER_SUB = '33333333-3333-4333-8333-333333333333';
/** A contractor-class organisation that is not the project's contractor. */
const OUTSIDER = '44444444-4444-4444-8444-444444444444';
const BASE = `/api/v1/projects/${PROJECT}/attendance-devices`;

function principal(
  userSuffix: number,
  orgId: string,
  partyType: PartyType,
  ...roles: RoleId[]
): Principal {
  return {
    userId: `00000000-0000-4000-9000-${String(userSuffix).padStart(12, '0')}`,
    tenantId: TENANT,
    orgId,
    partyType,
    assignments: roles.map((roleId) => ({
      roleId,
      scope: { level: 'project', projectId: PROJECT },
    })),
  };
}

const PEOPLE = {
  mainHr: principal(1, MAIN, 'contractor', 'hr_officer'),
  mainManager: principal(2, MAIN, 'contractor', 'project_manager'),
  mainSecurity: principal(3, MAIN, 'contractor', 'security_supervisor'),
  subHr: principal(4, SUB, 'subcontractor', 'hr_officer'),
  otherSubHr: principal(5, OTHER_SUB, 'subcontractor', 'hr_officer'),
  outsiderSecurity: principal(6, OUTSIDER, 'contractor', 'security_supervisor'),
  nobody: principal(7, MAIN, 'contractor'),
  outsiderManager: principal(8, OUTSIDER, 'contractor', 'project_manager'),
} as const;
type Person = keyof typeof PEOPLE;

let app: NestFastifyApplication;
const repository = new InMemoryAttendanceRepository();

beforeAll(async () => {
  const config = testConfig();
  const sealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(repository.database())
    .overrideProvider(AttendanceDeviceRepository)
    .useValue(repository)
    .overrideProvider(SECRET_SEALER)
    .useValue(sealer)
    .overrideProvider(AuditWriter)
    .useValue({ record: () => Promise.resolve({ seq: 1, hash: 'h' }) })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  // Stands in for the auth-session module (ADR-0011), which will set the principal.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target: PrincipalRequest = request;
      const person = request.headers['x-test-person'] as Person | undefined;
      if (person !== undefined) target.principal = PEOPLE[person];
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  repository.devices.clear();
  repository.credentials.clear();
  repository.projects.add(PROJECT);
  repository.locations.add(LOCATION);
  for (const org of [MAIN, SUB, OTHER_SUB, OUTSIDER]) repository.organisations.add(org);
  repository.parties = [
    { organisationId: MAIN, partyType: 'main_contractor' },
    { organisationId: SUB, partyType: 'domestic_subcontractor' },
    { organisationId: OTHER_SUB, partyType: 'domestic_subcontractor' },
  ];
});

let sequence = 0;
function get(person: Person, path = '') {
  return app.inject({
    method: 'GET',
    url: `${BASE}${path}`,
    headers: { 'x-test-person': person },
  });
}

function act(person: Person, id: string, action: string, rowVersion: number) {
  return app.inject({
    method: 'POST',
    url: `${BASE}/${id}/${action}`,
    headers: { 'x-test-person': person, 'if-match': `"${String(rowVersion)}"` },
    ...(action === 'approve' ? {} : { payload: { reason: 'investigation' } }),
  });
}

async function enrol(person: Person): Promise<string> {
  sequence += 1;
  const response = await app.inject({
    method: 'POST',
    url: BASE,
    headers: { 'x-test-person': person },
    payload: {
      clientId: `cccccccc-cccc-4ccc-8ccc-${String(sequence).padStart(12, '0')}`,
      name: `Gate ${String(sequence)}`,
      kind: 'turnstile',
      locationId: LOCATION,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ device: { id: string } }>().device.id;
}

async function activeDevice(owner: Person, approver: Person): Promise<string> {
  const id = await enrol(owner);
  expect((await act(approver, id, 'approve', 1)).statusCode).toBe(200);
  return id;
}

interface Page {
  items: { id: string; ownerOrganisationId: string }[];
  nextCursor: string | null;
}

async function listedOwners(person: Person): Promise<string[]> {
  const response = await get(person);
  expect(response.statusCode).toBe(200);
  return response
    .json<Page>()
    .items.map((item) => item.ownerOrganisationId)
    .sort();
}

describe('list and get follow one visibility rule', () => {
  const owners = { MAIN, SUB, OTHER_SUB };
  const visibility: readonly [Person, readonly (keyof typeof owners)[]][] = [
    ['mainHr', ['MAIN']],
    ['mainManager', ['MAIN', 'SUB', 'OTHER_SUB']],
    ['mainSecurity', ['MAIN', 'SUB', 'OTHER_SUB']],
    ['subHr', ['SUB']],
    ['otherSubHr', ['OTHER_SUB']],
    ['outsiderSecurity', []],
  ];

  it.each(visibility)('%s sees only the devices of %j', async (person, visible) => {
    const ids = {
      MAIN: await enrol('mainHr'),
      SUB: await enrol('subHr'),
      OTHER_SUB: await enrol('otherSubHr'),
    };

    expect(await listedOwners(person)).toEqual(visible.map((key) => owners[key]).sort());
    for (const key of Object.keys(owners) as (keyof typeof owners)[]) {
      const response = await get(person, `/${ids[key]}`);
      expect([key, response.statusCode]).toEqual([key, visible.includes(key) ? 200 : 404]);
    }
  });

  it('answers 404 to a caller with no role, for the list and for a device', async () => {
    const id = await enrol('mainHr');

    expect((await get('nobody')).statusCode).toBe(404);
    expect((await get('nobody', `/${id}`)).statusCode).toBe(404);
  });
});

describe('approval', () => {
  it.each(['mainManager', 'mainSecurity'] as const)(
    "lets the main contractor's approver (%s) approve a subcontractor's device",
    async (approver) => {
      const id = await enrol('subHr');

      const response = await act(approver, id, 'approve', 1);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ status: 'active', ownerOrganisationId: SUB });
    },
  );

  it.each([
    ['outsiderSecurity', 'mainHr', 404],
    ['outsiderSecurity', 'subHr', 404],
    ['subHr', 'mainHr', 404],
    ['nobody', 'mainHr', 404],
    ['mainHr', 'subHr', 404],
    ['subHr', 'subHr', 403],
  ] as const)('refuses %s on a device of %s with %d', async (person, owner, status) => {
    const id = await enrol(owner);

    expect((await act(person, id, 'approve', 1)).statusCode).toBe(status);
    expect(repository.devices.get(id)).toMatchObject({ status: 'pending', rowVersion: 1 });
  });
});

describe.each(['suspend', 'revoke'])('%s is for the owning organisation only', (action) => {
  it('lets the owner do it', async () => {
    const id = await activeDevice('mainHr', 'mainManager');

    expect((await act('mainSecurity', id, action, 2)).statusCode).toBe(200);
  });

  it.each([
    ['outsiderSecurity', 'mainHr', 404],
    ['outsiderSecurity', 'subHr', 404],
    ['otherSubHr', 'subHr', 404],
    ['subHr', 'mainHr', 404],
    ['nobody', 'mainHr', 404],
    // The main contractor can see a subcontractor's device, so the refusal is visible.
    ['mainSecurity', 'subHr', 403],
    ['mainManager', 'subHr', 403],
  ] as const)('refuses %s on a device of %s with %d', async (person, owner, status) => {
    const id = await activeDevice(owner, 'mainManager');

    expect((await act(person, id, action, 2)).statusCode).toBe(status);
    expect(repository.devices.get(id)).toMatchObject({ status: 'active', rowVersion: 2 });
  });

  it('does not reveal the version or state of a hidden device', async () => {
    const id = await activeDevice('mainHr', 'mainManager');

    expect((await act('outsiderSecurity', id, action, 99)).statusCode).toBe(404);
  });
});

describe.each(['outsiderSecurity', 'outsiderManager'] as const)(
  'a hidden device looks like a missing one to %s',
  (person) => {
    const MISSING = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const IF_MATCH = { 'if-match': '"1"' };
    const reason = { reason: 'investigation' };
    const requests: readonly {
      name: string;
      method: 'GET' | 'POST';
      action: string;
      headers?: Record<string, string>;
      payload?: Record<string, string>;
    }[] = [
      { name: 'get', method: 'GET', action: '' },
      { name: 'approve', method: 'POST', action: '/approve', headers: IF_MATCH },
      { name: 'approve without If-Match', method: 'POST', action: '/approve' },
      ...['suspend', 'revoke'].flatMap((action) => [
        {
          name: action,
          method: 'POST' as const,
          action: `/${action}`,
          headers: IF_MATCH,
          payload: reason,
        },
        {
          name: `${action} without If-Match`,
          method: 'POST' as const,
          action: `/${action}`,
          payload: reason,
        },
        {
          name: `${action} with a bad body`,
          method: 'POST' as const,
          action: `/${action}`,
          headers: IF_MATCH,
          payload: { reason: 'nonsense' },
        },
      ]),
    ];

    it.each(requests)('$name', async ({ method, action, headers, payload }) => {
      const answer = async (id: string) => {
        const response = await app.inject({
          method,
          url: `${BASE}/${id}${action}`,
          headers: { 'x-test-person': person, ...headers },
          ...(payload === undefined ? {} : { payload }),
        });
        const problem = response.json<{ code: string; detail: string }>();
        return { status: response.statusCode, code: problem.code, detail: problem.detail };
      };

      for (const owner of ['mainHr', 'subHr'] as const) {
        const hidden = await answer(await enrol(owner));

        expect(hidden).toEqual(await answer(MISSING));
        expect(hidden.status).toBe(404);
      }
    });
  },
);

/** Today's approver roles carry no own-organisation condition, so only the attributes show this. */
describe('the resource each route hands to the policy', () => {
  async function resourceOf(route: 'get' | 'approve' | 'suspend' | 'revoke', id: string) {
    const handler = Object.getOwnPropertyDescriptor(AttendanceDeviceController.prototype, route)
      ?.value as object;
    const requirement = Reflect.getMetadata(
      REQUIRE_PERMISSION_KEY,
      handler,
    ) as PermissionRequirement;
    return requirement.resolve({
      principal: PEOPLE.mainManager,
      params: { projectId: PROJECT, deviceId: id },
    } as unknown as PrincipalRequest);
  }

  it.each(['get', 'approve'] as const)(
    "%s assigns a subcontractor's device to its main contractor",
    async (route) => {
      const resource = await resourceOf(route, await enrol('subHr'));

      expect(resource).toMatchObject({ ownerOrgId: SUB, assignedOrgId: MAIN });
    },
  );

  it.each(['suspend', 'revoke'] as const)('%s does not', async (route) => {
    const resource = await resourceOf(route, await enrol('subHr'));

    expect(resource).toMatchObject({ ownerOrgId: SUB });
    expect(resource).not.toHaveProperty('assignedOrgId');
  });

  it("does not assign the caller's own device", async () => {
    const resource = await resourceOf('approve', await enrol('mainHr'));

    expect(resource).not.toHaveProperty('assignedOrgId');
  });
});

describe('pagination', () => {
  it('counts and cursors never include hidden devices', async () => {
    const mine: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      mine.push(await enrol('subHr'));
      await enrol('mainHr');
      await enrol('otherSubHr');
    }

    const seen: string[] = [];
    let pages = 0;
    let cursor: string | null = null;
    do {
      const response = await get('subHr', `?limit=1${cursor === null ? '' : `&cursor=${cursor}`}`);
      const page: Page = response.json<Page>();
      expect(page.items).toHaveLength(1);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 20);

    expect(pages).toBe(3);
    expect(seen.sort()).toEqual(mine.sort());
  });
});
