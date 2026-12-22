import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import {
  type BlockerFixture,
  type Company,
  principalOf,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { PROJECT_A1 } from './support/project-structure-fixture.js';

/** The booted application over a real database: guard, validation, status codes and paging. */
let f: BlockerFixture;
let main: Company;
let sub: Company;
let stranger: Company;
let app: NestFastifyApplication;
let off: NestFastifyApplication;
let caller: Principal | undefined;

const URL_BASE = `/api/v1/projects/${PROJECT_A1}/blockers`;

async function start(disabled: string): Promise<NestFastifyApplication> {
  const config = testConfig({ MODULES_DISABLED: disabled });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    // Both applications share the fixture's pool, which the fixture closes.
    .useValue(
      Object.assign(Object.create(f.db.database) as Database, {
        onApplicationShutdown: () => Promise.resolve(),
      }),
    )
    .compile();
  const built = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(config),
  );
  await configureHttpApp(built, config);
  built
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      Object.assign(request, { principal: caller });
      done();
    });
  await built.init();
  await built.getHttpAdapter().getInstance().ready();
  return built;
}

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  sub = await f.company('enabling_contractor');
  stranger = await f.company('commissioning_agent');
  app = await start('');
  off = await start('blockers');
});

afterAll(async () => {
  await app.close();
  await off.close();
  await f.db.postgres.stop();
});

const asRole = (company: Company, ...roles: Parameters<typeof principalOf>[1]) => {
  caller = principalOf(company, roles.length > 0 ? roles : [role('project_manager')]);
};

const body = (overrides: Record<string, unknown> = {}) => ({
  clientId: randomUUID(),
  ...f.raiseInput(main, sub, { neededBy: '2099-01-01' }),
  ...overrides,
});

const post = (payload: unknown) =>
  app.inject({ method: 'POST', url: URL_BASE, payload: payload as object });
const read = (url: string, target = app) => target.inject({ method: 'GET', url });

describe('blocker routes', () => {
  it('answers 401 without a session and 403 without the permission', async () => {
    caller = undefined;
    expect((await read(URL_BASE)).statusCode).toBe(401);
    expect((await post(body())).statusCode).toBe(401);
    // A quantity surveyor reads and does not raise.
    asRole(main, role('quantity_surveyor'));
    expect((await post(body())).statusCode).toBe(403);
  });

  it('raises with 201, replays with 200, and reads it back with an ETag', async () => {
    asRole(main);
    const payload = body();

    const created = await post(payload);
    const replay = await post(payload);

    expect(created.statusCode).toBe(201);
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const { blockerId } = created.json<{ blockerId: string }>();
    const one = await read(`${URL_BASE}/${blockerId}`);
    expect(one.statusCode).toBe(200);
    expect(one.headers.etag).toBe('"1"');
    expect(one.json()).toMatchObject({ id: blockerId, status: 'open', description: null });
    // Exactly these: no clientId, author or other internal column leaves the server.
    expect(Object.keys(one.json<object>()).sort()).toEqual([
      'acknowledgedAt',
      'blockedOrgId',
      'blockingOrgId',
      'causeAuthorityKind',
      'causeClass',
      'closedAt',
      'createdAt',
      'crewIdleCount',
      'description',
      'discipline',
      'escalationLevel',
      'estimatedDelayDays',
      'expectedClearDate',
      'hasCost',
      'id',
      'impactLevel',
      'lang',
      'locationId',
      'neededBy',
      'ownerOrgId',
      'projectId',
      'proxyOrgId',
      'reasonCategory',
      'ref',
      'resolvedAt',
      'rowVersion',
      'sourceKind',
      'sourceRefId',
      'sourceRefType',
      'status',
      'titleAr',
      'titleEn',
      'updatedAt',
      'wbsNodeId',
    ]);
  });

  it('takes a step only with the version read, and answers with the new ETag', async () => {
    asRole(main);
    const created = await post(body());
    const { blockerId } = created.json<{ blockerId: string }>();
    const step = (headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: `${URL_BASE}/${blockerId}/escalate`,
        headers,
        payload: {},
      });

    expect((await step({})).statusCode).toBe(428);
    const moved = await step({ 'if-match': '"1"' });
    expect(moved.statusCode).toBe(200);
    expect(moved.headers.etag).toBe('"2"');
    expect(moved.json()).toMatchObject({ escalationLevel: 1, status: 'open' });
    expect((await step({ 'if-match': '"1"' })).statusCode).toBe(409);
  });

  it('lets a foreman retry a raise and get the same record', async () => {
    asRole(main, role('foreman', { locationPrefixes: [f.towerAPath] }));
    const payload = body();

    const created = await post(payload);
    const replay = await post(payload);

    expect(created.statusCode).toBe(201);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ ...created.json<object>(), created: false });
  });

  it('pages newest first without repeating a row', async () => {
    asRole(main);
    await post(body());
    await post(body());
    const all = (await read(`${URL_BASE}?limit=100`)).json<{ items: { id: string }[] }>().items;

    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page: { items: { id: string }[]; nextCursor: string | null } = (
        await read(`${URL_BASE}?limit=2${cursor === '' ? '' : `&cursor=${cursor}`}`)
      ).json();
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    }

    expect(seen).toEqual(all.map((item) => item.id));
  });

  it('lets a location-limited user list', async () => {
    asRole(main, role('project_manager', { locationPrefixes: [f.towerAPath] }));

    expect((await read(URL_BASE)).statusCode).toBe(200);
  });

  it('answers 404 to a company that is not a party, and for a hidden id as for an unknown one', async () => {
    asRole(main);
    const { blockerId } = (await post(body())).json<{ blockerId: string }>();

    asRole(stranger);
    const hidden = await read(`${URL_BASE}/${blockerId}`);
    const unknown = await read(`${URL_BASE}/${randomUUID()}`);

    expect(hidden.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    expect(hidden.json<{ code: string }>().code).toBe(unknown.json<{ code: string }>().code);
  });

  it('refuses a bad body, money in the text and a bad cursor', async () => {
    asRole(main);

    expect((await post(body({ titleEn: undefined }))).statusCode).toBe(400);
    expect((await post(body({ source: { kind: 'manual', refType: 'contract' } }))).statusCode).toBe(
      400,
    );
    const money = await post(body({ titleEn: 'Claim of AED 5,000' }));
    expect(money.statusCode).toBe(422);
    expect(money.json<{ code: string }>().code).toBe('MONEY_IN_TEXT');
    expect((await read(`${URL_BASE}?cursor=nonsense`)).statusCode).toBe(400);
  });

  it('is absent when the module is switched off', async () => {
    asRole(main);

    expect((await read(URL_BASE, off)).statusCode).toBe(404);
  });
});
