import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Principal, RoleAssignment } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEMO_RESPONSIBILITIES,
  seedDemoResponsibility,
} from '../src/modules/platform/responsibility/index.js';
import { startBlockerApp } from './support/blocker-app.js';
import {
  type BlockerFixture,
  type Company,
  principalOf,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { createNode, ctxA, PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** The five matrix routes over a real database: guard, shapes, status codes and paging. */
let f: BlockerFixture;
let main: Company;
let consultant: Company;
let holder: Company;
let app: NestFastifyApplication;
let caller: Principal | undefined;
let tradeId: string;

const URL_BASE = `/api/v1/projects/${PROJECT_A1}/responsibility-rows`;

const participantOf = async (company: Company): Promise<string> => {
  const found = await f.db.postgres.adminPool.query<{ id: string }>(
    'select id from participants where organisation_id = $1 and project_id = $2',
    [company.orgId, PROJECT_A1],
  );
  return found.rows[0]?.id ?? '';
};

const trade = async (code: string): Promise<string> => {
  const id = randomUUID();
  await f.db.adminExec(
    `insert into trade (id, tenant_id, code, name_en, name_ar, status)
     values ($1, $2, $3, $3, $3, 'active')`,
    [id, TENANT_A, code],
  );
  return id;
};

/** Nine demo rows written by one transaction, so they share their `created_at`. */
const seedDemo = async (): Promise<void> => {
  const organisationIds = new Map([['gc-ironbark', main.orgId]]);
  const packageIds = new Map<string, string>();
  const work = await createNode(f.db.wbs, ctxA, PROJECT_A1, null, 'project', 'DEMO');
  for (const [index, [, workPackage, company]] of DEMO_RESPONSIBILITIES.entries()) {
    if (!organisationIds.has(company)) {
      organisationIds.set(company, (await f.company('domestic_subcontractor')).orgId);
    }
    if (packageIds.has(workPackage)) continue;
    const node = await createNode(f.db.wbs, ctxA, PROJECT_A1, work.id, 'package', `D${index}`);
    packageIds.set(workPackage, node.id);
  }
  await seedDemoResponsibility(f.db.database, {
    tenantId: TENANT_A,
    projectId: PROJECT_A1,
    mainContractorOrgId: main.orgId,
    organisationIds,
    packageIds,
  });
};

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  consultant = await f.company('lead_consultant');
  holder = await f.company('domestic_subcontractor');
  await seedDemo();
  tradeId = await trade('http');
  app = await startBlockerApp(f, () => caller);
});

afterAll(async () => {
  await app.close();
  await f.db.postgres.stop();
});

const asRole = (company: Company, ...roles: RoleAssignment[]) => {
  // The company type, as the session sets it: the matrix permissions are narrowed by it.
  caller = {
    ...principalOf(company, roles.length > 0 ? roles : [role('project_manager')]),
    partyTypeId: company.partyType,
  };
};

const get = (url: string) => app.inject({ method: 'GET', url });
const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url,
    payload,
    headers: { 'idempotency-key': `"${randomUUID()}"`, ...headers },
  });
const newRow = async (kind = 'blocker_holder') => ({
  kind,
  tradeId,
  responsibleParticipantId: await participantOf(holder),
});

interface Page {
  readonly data: readonly { readonly id: string }[];
  readonly page: { readonly limit: number; readonly nextCursor: string | null };
}

describe('responsibility routes', () => {
  it('answers 401 without a session and 403 without the permission', async () => {
    caller = undefined;
    expect((await get(URL_BASE)).statusCode).toBe(401);
    asRole(main, role('foreman'));
    expect((await post(URL_BASE, await newRow())).statusCode).toBe(403);
  });

  it('pages rows written in one transaction to the end, each once', async () => {
    asRole(main);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let turn = 0; turn <= DEMO_RESPONSIBILITIES.length; turn += 1) {
      const from: string = cursor === null ? '' : `&cursor=${cursor}`;
      const response = await get(`${URL_BASE}?limit=2${from}`);
      expect(response.statusCode).toBe(200);
      const body: Page = response.json<Page>();
      expect(body.page.limit).toBe(2);
      seen.push(...body.data.map((row) => row.id));
      cursor = body.page.nextCursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull();
    expect(seen).toHaveLength(DEMO_RESPONSIBILITIES.length);
    expect(new Set(seen).size).toBe(seen.length);
    expect((await get(`${URL_BASE}?cursor=nonsense`)).statusCode).toBe(400);
  });

  it('opens for a resident engineer limited to a discipline and a place', async () => {
    asRole(
      consultant,
      role('resident_engineer', { disciplines: ['MEP'], locationPrefixes: [f.towerAPath] }),
    );
    expect((await get(URL_BASE)).statusCode).toBe(200);
    const resolve = `${URL_BASE}/resolve?kind=blocker_holder&tradeId=${tradeId}`;
    expect((await get(resolve)).statusCode).toBe(200);
    expect((await post(URL_BASE, await newRow('default_reviewer'))).statusCode).toBe(201);
  });

  it('answers 404 for a query id that names nothing', async () => {
    asRole(main);
    for (const query of [
      `tradeId=${randomUUID()}`,
      `tradeId=${tradeId}&wbsNodeId=${randomUUID()}`,
      `tradeId=${tradeId}&lbsNodeId=${randomUUID()}`,
    ]) {
      const response = await get(`${URL_BASE}/resolve?kind=blocker_holder&${query}`);
      expect(response.statusCode).toBe(404);
    }
  });

  it('creates once, changes with the version read, and retires', async () => {
    asRole(main);
    const key = { 'idempotency-key': `"${randomUUID()}"` };
    const payload = await newRow();
    const created = await post(URL_BASE, payload, key);
    const replay = await post(URL_BASE, payload, key);
    expect(created.statusCode).toBe(201);
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(created.headers.etag).toBe('"1"');
    expect((await post(URL_BASE, payload)).statusCode).toBe(422);

    const one = `${URL_BASE}/${created.json<{ id: string }>().id}`;
    const patch = (headers: Record<string, string>) =>
      app.inject({ method: 'PATCH', url: one, headers, payload: { note: 'Call first' } });
    expect((await patch({})).statusCode).toBe(428);
    const changed = await patch({ 'if-match': '"1"' });
    expect(changed.statusCode).toBe(200);
    expect(changed.headers.etag).toBe('"2"');
    expect((await patch({ 'if-match': '"1"' })).statusCode).toBe(409);

    const retired = await post(`${one}/retire`, { reason: 'Left site' }, { 'if-match': '"2"' });
    expect(retired.statusCode).toBe(200);
    expect(retired.json()).toMatchObject({ status: 'retired' });
  });

  it('gives no stored answer to a caller who has since lost the right', async () => {
    asRole(main);
    const key = { 'idempotency-key': `"${randomUUID()}"` };
    const payload = await newRow('escalation_contact');
    expect((await post(URL_BASE, payload, key)).statusCode).toBe(201);
    await f.db.adminExec(
      `update participants set status = 'suspended' where organisation_id = $1`,
      [main.orgId],
    );
    expect((await post(URL_BASE, payload, key)).statusCode).toBe(403);
  });
});
