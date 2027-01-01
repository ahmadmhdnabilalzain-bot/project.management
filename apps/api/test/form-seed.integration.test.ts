import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SHIPPED_FORMS, type ShippedForm } from '../src/modules/forms/seed/shipped-forms.js';
import { SYSTEM_CHECKLISTS } from '../src/modules/forms/seed/system-checklists.js';
import { SystemFormSeeder } from '../src/modules/forms/seed/system-form-seeder.js';
import {
  body,
  count,
  DEFINITIONS,
  HOST_ORG,
  insertProject,
  insertRows,
  ORG,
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

const KEYS = SHIPPED_FORMS.map(({ document }) => document.key).sort();
const [shipped] = SYSTEM_CHECKLISTS;
if (shipped === undefined) throw new Error('No checklist ships.');
const first = shipped.document;

/** A form as a later (or the same) release would ship it. */
const release = (seedVersion: number, key = first.key, title?: string): ShippedForm => ({
  seedVersion,
  document: {
    ...first,
    key,
    ...(title === undefined ? {} : { title: { en: title, ar: 'اسم جديد' } }),
  },
});
const added = (definitions: number, versions: number) => ({
  definitions,
  versions,
  conflicts: [],
  withdrawn: [],
});

beforeAll(async () => {
  await startFormsApi();
  await insertProject(PROJECT, 'P1');
  await insertRows(`update organisations set tenant_owned = true where id = $1`, [HOST_ORG]);
});
afterAll(stopFormsApi);

const seed = (forms?: readonly ShippedForm[], hostOrgId = HOST_ORG) =>
  provider(SystemFormSeeder).seed({ tenantId: TENANT_A, hostOrgId }, forms);

async function projectKeys(): Promise<string[]> {
  const listed = await send('GET', `/api/v1/projects/${PROJECT}/forms`);
  return body<{ data: { key: string }[] }>(listed).data.map((item) => item.key);
}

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
    const report = await seed([release(1, 'seed.taken')]);

    expect(report).toEqual({ ...added(0, 0), conflicts: ['seed.taken'] });
    expect(await versionsOf('seed.taken')).toEqual([]);
  });

  it('publishes each as a host system form that projects can use', async () => {
    const report = await seed();

    expect(report).toEqual(added(KEYS.length, KEYS.length));
    const system = (await definitions()).filter((item) => KEYS.includes(item.key));
    expect(system.map((item) => [item.origin, item.ownerIsHost])).toEqual(
      KEYS.map(() => ['system', true]),
    );
    expect(await projectKeys()).toEqual(expect.arrayContaining(KEYS));
  });

  it('records the release, an audit entry and an event for each version', async () => {
    await seed([release(3, 'seed.traced')]);
    const [version] = await versionsOf('seed.traced');

    expect(
      await count('form_version where id = $1 and seed_version = 3 and published_by is null', [
        version?.id,
      ]),
    ).toBe(1);
    expect(
      await count(
        `audit_event where action = 'form.version_published' and actor_type = 'system'
           and record_type = 'form_version' and record_id = $1`,
        [version?.id],
      ),
    ).toBe(1);
    expect(
      await count(
        `outbox_event where event_type = 'form_version.published.v1' and aggregate_id = $1`,
        [version?.id],
      ),
    ).toBe(1);
  });

  it('adds nothing on a second run', async () => {
    await seed();

    expect(await seed()).toEqual(added(0, 0));
  });

  it('seeds each form once when two runs meet', async () => {
    const forms = ['seed.meet_a', 'seed.meet_b', 'seed.meet_c'].map((key) => release(1, key));
    const reports = await Promise.all([seed(forms), seed(forms)]);

    expect(reports).toEqual(expect.arrayContaining([added(3, 3), added(0, 0)]));
    for (const { document } of forms) expect(await versionsOf(document.key)).toHaveLength(1);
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
    const key = 'seed.changed';
    await seed([release(1, key)]);
    const changed = await seed([release(2, key, 'Renamed')]);
    const again = await seed([release(2, key, 'Renamed')]);
    // An older build seeding afterwards does not bring its document back.
    const older = await seed([release(1, key)]);

    expect([changed.versions, again.versions, older.versions]).toEqual([1, 0, 0]);
    expect((await versionsOf(key)).map((version) => version.number)).toEqual([2, 1]);
  });

  it('publishes nothing from a build older than the newest release it holds', async () => {
    const key = 'seed.skipped';
    await seed([release(3, key)]);

    expect(await seed([release(2, key, 'Never seeded here')])).toEqual(added(0, 0));
    expect(await versionsOf(key)).toHaveLength(1);
  });

  it('does not publish again a document that was a version once', async () => {
    const key = 'seed.reverted';
    await seed([release(1, key)]);
    await seed([release(2, key, 'Renamed')]);

    expect(await seed([release(3, key)])).toEqual(added(0, 0));
  });

  it('refuses a change that gives a field key another meaning', async () => {
    await seed();
    const [details, ...rest] = first.sections;
    const retyped = details?.fields.map((field) =>
      field.key === 'inspected_on' ? { ...field, type: 'text' } : field,
    );
    const document = { ...first, sections: [{ ...details, fields: retyped }, ...rest] };

    await expect(seed([{ seedVersion: 3, document } as ShippedForm])).rejects.toThrow(
      'FORM_LINEAGE_TYPE_CHANGED',
    );
  });

  it.each(['retire', 'revoke'])(
    'keeps a form withdrawn when the tenant did %s every version, and says so',
    async (action) => {
      const key = `seed.${action}`;
      await seed([release(1, key)]);
      await seed([release(2, key, 'Renamed')]);
      for (const version of await versionsOf(key)) {
        const done = await send('POST', `${VERSIONS}/${version.id}/${action}`, {
          payload: { reason: 'Not used' },
        });
        expect(done.statusCode, done.body).toBeLessThan(300);
      }

      const report = await seed([release(3, key, 'Changed again')]);

      expect(report).toEqual({ ...added(0, 0), withdrawn: [key] });
      expect(await versionsOf(key)).toHaveLength(2);
      expect(await projectKeys()).not.toContain(key);
    },
  );

  it('publishes the next release while an older version is still in use', async () => {
    const key = 'seed.partly';
    await seed([release(1, key)]);
    await seed([release(2, key, 'Renamed')]);
    const [newest] = await versionsOf(key);
    await send('POST', `${VERSIONS}/${newest?.id ?? ''}/retire`, { payload: { reason: 'Back' } });

    expect(await seed([release(3, key, 'Changed again')])).toEqual(added(0, 1));
  });

  it.each([
    ['a guest organisation', ORG],
    ['an organisation that does not exist', '99999999-9999-4999-8999-999999999999'],
  ])('refuses %s as the host', async (_case, orgId) => {
    await expect(seed([release(1, 'seed.guest')], orgId)).rejects.toMatchObject({
      code: 'FORM_SEED_NOT_HOST',
    });
    expect((await definitions()).map((item) => item.key)).not.toContain('seed.guest');
    expect(await count(`form_definition where key = 'seed.guest'`)).toBe(0);
  });

  it('stores nothing when a shipped document does not pass the publish checks', async () => {
    const broken = { seedVersion: 1, document: { ...first, key: 'seed.broken', sections: [] } };

    await expect(seed([release(1, 'seed.fine'), broken])).rejects.toThrow();
    expect(await count(`form_definition where key = 'seed.fine'`)).toBe(0);
  });
});
