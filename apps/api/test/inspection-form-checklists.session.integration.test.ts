/**
 * M18-5a: the list an inspection request starts from is a published form. Here it is published and
 * retired through the routes, on a seeded installation, and a request is raised by a real session.
 */
import { inspectionDetailSchema } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SystemFormSeeder } from '../src/modules/forms/seed/system-form-seeder.js';
import { type Inspections, startInspectionWorld } from './support/inspection-checklist-world.js';

let world: Inspections;

const SHIPPED = ['approved_drawings', 'approved_materials', 'area_ready', 'remarks'];

beforeAll(async () => {
  world = await startInspectionWorld();
  await world.app.app
    .get(SystemFormSeeder)
    .seed({ tenantId: world.tenantId, hostOrgId: world.host.organisationId });
});

afterAll(async () => {
  await world.stop();
});

const raise = async (disciplineCode: string): Promise<string> => {
  const response = await world.send(world.engineer, 'POST', '/inspection-requests', {
    disciplineCode,
    ...world.where,
    lang: 'en',
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
};

const asked = async (id: string): Promise<string[]> => {
  const response = await world.get(world.engineer, `/inspection-requests/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return inspectionDetailSchema.parse(response.json()).checklist.map((item) => item.itemKey);
};

const keysOf = async (disciplineCode: string) => asked(await raise(disciplineCode));

const begunWith = async (id: string): Promise<(string | null)[]> => {
  const { rows } = await world.run(
    `select checklist_version_id from inspection_attempts where request_id = $1 order by attempt_no`,
    [id],
  );
  return (rows as { checklist_version_id: string | null }[]).map((row) => row.checklist_version_id);
};

const list = (key: string, ...itemKeys: string[]) => ({
  schema: 1,
  key,
  title: { en: 'List', ar: 'قائمة' },
  kind: 'checklist',
  bind: { mode: 'embedded', host: 'wir', slots: ['requester', 'inspector'] },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'checks',
      title: { en: 'Checks', ar: 'بنود' },
      fields: itemKeys.map((itemKey) => ({
        key: itemKey,
        type: 'check',
        label: { en: 'Line', ar: 'بند' },
        required: true,
      })),
    },
  ],
});

const own = async (method: 'POST' | 'PUT', url: string, body: object, version?: number) => {
  const response = await world.company(world.host, method, url, body, version);
  expect([200, 201], response.body).toContain(response.statusCode);
  return response.json<{ id: string; rowVersion: number }>();
};

/** Creates and publishes a list as the host, and says which version came out. */
async function publish(key: string, ...itemKeys: string[]) {
  const { id: definitionId } = await own('POST', '/form-definitions', {
    document: list(key, ...itemKeys),
  });
  const version = await own('POST', `/form-definitions/${definitionId}/versions`, {}, 1);
  return { definitionId, versionId: version.id };
}

const retire = (versionId: string) =>
  own('POST', `/form-versions/${versionId}/retire`, { reason: 'Replaced on site.' });

describe('where the checklist of a request comes from', () => {
  it('is the shipped list on a seeded installation, and the attempt says which version', async () => {
    const id = await raise('CIVIL');
    expect(await asked(id)).toEqual(SHIPPED);
    const { rows } = await world.run(
      `select v.id from form_version v join form_definition d on d.id = v.definition_id
        where d.key = 'quality.wir.default'`,
    );
    expect(await begunWith(id)).toEqual([(rows[0] as { id: string }).id]);
  });

  it('takes the host’s list for the discipline, then its general one, which it may write', async () => {
    const general = await publish('quality.wir.general', 'house_rule');
    expect(await keysOf('CIVIL')).toEqual(['house_rule']);
    // A discipline coded like the shipped list's key does not put that list before the host's.
    expect(await keysOf('DEFAULT')).toEqual(['house_rule']);
    const civil = await publish('quality.wir.civil', 'cover_to_rebar');
    const id = await raise('CIVIL');
    expect(await asked(id)).toEqual(['cover_to_rebar']);
    expect(await begunWith(id)).toEqual([civil.versionId]);
    expect(await keysOf('MEP')).toEqual(['house_rule']);

    // Retiring the newest version does not bring the one before it back.
    const draft = `/form-definitions/${civil.definitionId}/draft`;
    await own('PUT', draft, { document: list('quality.wir.civil', 'cover_again') }, 2);
    const second = await own('POST', `/form-definitions/${civil.definitionId}/versions`, {}, 3);
    expect(await keysOf('CIVIL')).toEqual(['cover_again']);
    await retire(second.id);
    expect(await keysOf('CIVIL')).toEqual(['house_rule']);

    await retire(general.versionId);
    expect(await keysOf('CIVIL')).toEqual(SHIPPED);
  });

  it('is not changed by a draft that was never published', async () => {
    await own('POST', '/form-definitions', { document: list('quality.wir.arch', 'not_yet') });
    expect(await keysOf('ARCH')).toEqual(SHIPPED);
  });

  it('is never a list of the company whose work is inspected', async () => {
    // The contractor keeps forms of its own, under the very key a host list would have.
    const write = async (url: string, body: object, version?: number) => {
      const made = await world.company(world.engineer, 'POST', url, body, version);
      expect(made.statusCode, made.body).toBe(201);
      return made.json<{ id: string }>();
    };
    const { id } = await write('/form-definitions', {
      document: list('quality.wir.mep', 'always_fine'),
    });
    await write(`/form-definitions/${id}/versions`, {}, 1);
    // The server gives a guest's form a key of its own. Were one stored under the list's key all
    // the same, it still would not be read.
    const moved = await world.run(
      `update form_definition set key = 'quality.wir.mep' where id = $1 and key like 'org.%'`,
      [id],
    );
    expect(moved.rowCount).toBe(1);
    expect(await keysOf('MEP')).toEqual(SHIPPED);
  });

  it('prefers the project’s own version to the installation’s, and no other project’s', async () => {
    const structural = await publish('quality.wir.str', 'tenant_line');
    const override = async (projectId: string, itemKey: string, number: number) => {
      // No route publishes a project override yet, so the row is written as one would leave it.
      await world.run(
        `insert into form_version (id, tenant_id, definition_id, project_id, number, status,
           document, document_sha256, dsl_schema, published_at, published_by)
         values ($1, $2, $3, $4, $5, 'published', $6, $7, 1, now(), $8)`,
        [
          randomUUID(),
          world.tenantId,
          structural.definitionId,
          projectId,
          number,
          list('quality.wir.str', itemKey),
          'b'.repeat(64),
          world.host.userId,
        ],
      );
    };
    await override(world.otherProjectId, 'elsewhere_line', 1);
    expect(await keysOf('STR')).toEqual(['tenant_line']);
    await override(world.projectId, 'project_line', 1);
    expect(await keysOf('STR')).toEqual(['project_line']);
  });

  it.each([
    ['a text field', { key: 'other', type: 'text', label: { en: 'Text', ar: 'نص' } }],
    [
      'a condition',
      { key: 'other', type: 'check', label: { en: 'B', ar: 'ب' }, requiredWhen: "a == 'no'" },
    ],
  ])('is refused at publication with %s, in both languages', async (name, field) => {
    const document = list(`quality.wir.refused_${name.replaceAll(' ', '_')}`, 'a');
    document.sections[0]?.fields.push(field as never);
    const { id } = await own('POST', '/form-definitions', { document });
    const lint = await world.company(world.host, 'POST', `/form-definitions/${id}/lint`, {});
    const report = lint.json<{
      ok: boolean;
      issues: { message: { en: string; ar: string } }[];
    }>();
    expect(report.ok, lint.body).toBe(false);
    expect(report.issues[0]?.message.ar).toContain('الفحص');
    const published = await world.company(
      world.host,
      'POST',
      `/form-definitions/${id}/versions`,
      {},
      1,
    );
    expect(published.statusCode, published.body).toBe(422);
    expect(published.json<{ code: string }>().code).toBe('FORM_DEFINITION_INVALID');
  });

  // Published before the publish checks knew what an inspection can honour.
  it.each([
    ['a form of its own', 'ext', '{bind}', { mode: 'standalone' }],
    [
      'a list without a check',
      'lnd',
      '{sections,0,fields}',
      [{ key: 'words', type: 'text', label: { en: 'Words', ar: 'كلمات' } }],
    ],
  ])('passes over an older publication that is %s', async (_name, code, path, value) => {
    const old = await publish(`quality.wir.${code}`, 'old_line');
    // A published document never changes, so the older shape is put in behind the trigger.
    await world.run(`alter table form_version disable trigger user`);
    await world.run(
      `update form_version set document = jsonb_set(document, $2, $3) where id = $1`,
      [old.versionId, path, JSON.stringify(value)],
    );
    await world.run(`alter table form_version enable trigger user`);
    expect(await keysOf(code.toUpperCase())).toEqual(SHIPPED);
  });

  it('keeps asking on the next attempt what the first one began with', async () => {
    const id = await raise('CIVIL');
    const [first] = await begunWith(id);
    await world.run(`update inspection_requests set status = 'returned' where id = $1`, [id]);
    const { rows } = await world.run(`select row_version from inspection_requests where id = $1`, [
      id,
    ]);
    const response = await world.send(
      world.engineer,
      'POST',
      `/inspection-requests/${id}/attempts`,
      {},
      (rows[0] as { row_version: number }).row_version,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(await begunWith(id)).toEqual([first, first]);
  });
});
