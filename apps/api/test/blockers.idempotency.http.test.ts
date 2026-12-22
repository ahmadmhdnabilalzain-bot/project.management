import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startBlockerApp } from './support/blocker-app.js';
import {
  type BlockerFixture,
  type Company,
  principalOf,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { PROJECT_A1 } from './support/project-structure-fixture.js';

/** `Idempotency-Key` on the blocker writes (conventions section 4). */
let f: BlockerFixture;
let main: Company;
let sub: Company;
let app: NestFastifyApplication;
let caller: Principal | undefined;

const URL_BASE = `/api/v1/projects/${PROJECT_A1}/blockers`;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  sub = await f.company('enabling_contractor');
  app = await startBlockerApp(f, () => caller);
});

afterAll(async () => {
  await app.close();
  await f.db.postgres.stop();
});

const as = (company: Company, userId = company.userId) => {
  caller = { ...principalOf(company, [role('project_manager')]), userId };
};

const newKey = () => `"${randomUUID()}"`;

const raise = (key: string | undefined, payload: object) =>
  app.inject({
    method: 'POST',
    url: URL_BASE,
    headers: key === undefined ? {} : { 'idempotency-key': key },
    payload,
  });

const raiseBody = () => ({
  clientId: randomUUID(),
  ...f.raiseInput(main, sub, { neededBy: '2099-01-01' }),
});

async function raised(): Promise<string> {
  as(main);
  return (await raise(undefined, raiseBody())).json<{ blockerId: string }>().blockerId;
}

const step = (blockerId: string, name: string, key: string | undefined, version = 1) =>
  app.inject({
    method: 'POST',
    url: `${URL_BASE}/${blockerId}/${name}`,
    headers: {
      'if-match': `"${String(version)}"`,
      ...(key === undefined ? {} : { 'idempotency-key': key }),
    },
    payload: {},
  });

describe('Idempotency-Key on blocker writes', () => {
  it('requires the key on a step', async () => {
    const blockerId = await raised();

    const refused = await step(blockerId, 'escalate', undefined);

    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
  });

  it('answers a repeated step with the stored response, not STALE_VERSION', async () => {
    const blockerId = await raised();
    const key = newKey();

    const first = await step(blockerId, 'escalate', key);
    const repeat = await step(blockerId, 'escalate', key);

    expect([first.statusCode, repeat.statusCode]).toEqual([200, 200]);
    expect(repeat.json()).toEqual(first.json());
    expect(repeat.headers.etag).toBe(first.headers.etag);
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    const current = await app.inject({ method: 'GET', url: `${URL_BASE}/${blockerId}` });
    expect(current.json()).toMatchObject({ escalationLevel: 1, rowVersion: 2 });
  });

  it('refuses the key for another step or another blocker', async () => {
    const [first, second] = [await raised(), await raised()];
    const key = newKey();
    await step(first, 'escalate', key);

    const other = await step(second, 'escalate', key);

    expect(other.statusCode).toBe(422);
    expect(other.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('never gives one company the answer stored for another', async () => {
    const userId = main.userId;
    const payload = raiseBody();
    const key = newKey();
    as(main);
    expect((await raise(key, payload)).statusCode).toBe(201);

    // The same person and key, now acting for the other company.
    as(sub, userId);
    const crossed = await raise(key, payload);

    expect(crossed.statusCode).toBe(422);
    expect(crossed.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('replays a raise made with a key, and still raises without one', async () => {
    as(main);
    const payload = raiseBody();
    const key = newKey();

    const first = await raise(key, payload);
    const repeat = await raise(key, payload);

    expect([first.statusCode, repeat.statusCode]).toEqual([201, 201]);
    expect(repeat.json()).toEqual(first.json());
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    expect((await raise(undefined, payload)).statusCode).toBe(200);
  });
});
