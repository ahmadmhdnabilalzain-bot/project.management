import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_CHECKLISTS } from '../src/modules/forms/seed/system-checklists.js';
import { SystemFormSeeder } from '../src/modules/forms/seed/system-form-seeder.js';
import {
  body,
  DEFINITIONS,
  HOST_ORG,
  insertProject,
  PROJECT,
  provider,
  send,
  startFormsApi,
  stopFormsApi,
  TENANT_A,
  VERSIONS,
  create,
} from './support/forms-http.js';

// The checklists the product ships, copied into a tenant (design forms-builder §2.3).

interface Definition {
  id: string;
  key: string;
  origin: string;
  ownerIsHost: boolean;
  versions: { id: string; number: number; status: string }[];
}

const KEYS = SYSTEM_CHECKLISTS.map((document) => document.key).sort();
const [first] = SYSTEM_CHECKLISTS;
if (first === undefined) throw new Error('No checklist ships.');
const renamed = { ...first, title: { en: 'Renamed', ar: 'اسم جديد' } };

beforeAll(async () => {
  await startFormsApi();
  await insertProject(PROJECT, 'P1');
});
afterAll(stopFormsApi);

const seed = (documents?: readonly Readonly<Record<string, unknown>>[]) =>
  provider(SystemFormSeeder).seed({ tenantId: TENANT_A, hostOrgId: HOST_ORG }, documents);

async function definitions(): Promise<Definition[]> {
  return body<{ data: Definition[] }>(await send('GET', DEFINITIONS)).data;
}

async function versionsOf(key: string): Promise<Definition['versions']> {
  const id = (await definitions()).find((item) => item.key === key)?.id ?? '';
  return body<Definition>(await send('GET', `${DEFINITIONS}/${id}`)).versions;
}

describe('seeding the shipped checklists', () => {
  it('leaves a key the tenant already uses alone, and says so', async () => {
    await create('seed.taken');
    const report = await seed([{ ...first, key: 'seed.taken' }]);

    expect(report).toEqual({ definitions: 0, versions: 0, conflicts: ['seed.taken'] });
    expect(await versionsOf('seed.taken')).toEqual([]);
  });

  it('publishes each as a host system form that projects can use', async () => {
    const report = await seed();

    expect(report).toEqual({ definitions: KEYS.length, versions: KEYS.length, conflicts: [] });
    const shipped = (await definitions()).filter((item) => KEYS.includes(item.key));
    expect(shipped.map((item) => [item.origin, item.ownerIsHost])).toEqual(
      KEYS.map(() => ['system', true]),
    );
    const used = body<{ data: { key: string }[] }>(
      await send('GET', `/api/v1/projects/${PROJECT}/forms`),
    ).data.map((item) => item.key);
    expect(used).toEqual(expect.arrayContaining(KEYS));
  });

  it('adds nothing on a second run', async () => {
    await seed();

    expect(await seed()).toEqual({ definitions: 0, versions: 0, conflicts: [] });
  });

  it('has no draft, so nobody changes a shipped form through the routes', async () => {
    await seed();
    const id = (await definitions()).find((item) => item.key === first.key)?.id ?? '';
    const draft = `${DEFINITIONS}/${id}/draft`;
    const statuses = [
      (await send('GET', draft)).statusCode,
      (await send('PUT', draft, { ifMatch: '"1"', payload: { document: first } })).statusCode,
      (await send('POST', `${DEFINITIONS}/${id}/versions`, { ifMatch: '"1"' })).statusCode,
    ];

    expect(statuses).toEqual([404, 404, 404]);
  });

  it('gives a changed checklist the next version, once', async () => {
    await seed();
    const changed = await seed([renamed]);
    const again = await seed([renamed]);
    // An older build seeding afterwards does not bring its document back.
    const older = await seed([first]);

    expect([changed.versions, again.versions, older.versions]).toEqual([1, 0, 0]);
    expect((await versionsOf(first.key)).map((version) => version.number)).toEqual([2, 1]);
  });

  it('refuses a change that gives a field key another meaning', async () => {
    await seed();
    const [details, ...rest] = first.sections;
    const retyped = details?.fields.map((field) =>
      field.key === 'inspected_on' ? { ...field, type: 'text' } : field,
    );

    await expect(
      seed([{ ...first, sections: [{ ...details, fields: retyped }, ...rest] }]),
    ).rejects.toThrow();
  });

  it('does not bring back a version the tenant retired', async () => {
    await seed();
    for (const version of await versionsOf(first.key)) {
      await send('POST', `${VERSIONS}/${version.id}/retire`, { payload: { reason: 'Not used' } });
    }

    expect((await seed([renamed])).versions).toBe(0);
  });

  it('stores nothing when a shipped document does not pass the publish checks', async () => {
    const broken = { ...first, key: 'seed.broken', sections: [] };

    await expect(seed([{ ...first, key: 'seed.fine' }, broken])).rejects.toThrow();
    const keys = (await definitions()).map((item) => item.key);
    expect(keys).not.toContain('seed.fine');
  });
});
