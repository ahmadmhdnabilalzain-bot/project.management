import { randomUUID } from 'node:crypto';
import type { BaselineImport, ProgressOverview, WeightSet } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectStorage } from '../src/platform/storage/object-storage.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import {
  type CastKey,
  NODES,
  PROJECT,
  type PlanWorld,
  startPlanWorld,
  TENANT,
} from './support/plan-world.js';

/** The CSV import of a baseline through the real routes and sessions (M04-3a part 4). */
let world: PlanWorld;
const stored = new Map<string, Uint8Array>();

beforeAll(async () => {
  world = await startPlanWorld();
  await world.run(`update organisations set legal_name_en = 'Ironbark' where id = $1`, [
    world.members.planner.organisationId,
  ]);
  const storage = world.app.app.get(ObjectStorage);
  vi.spyOn(storage, 'readBytes').mockImplementation((key) => {
    const found = stored.get(key);
    return found === undefined ? Promise.reject(new Error('no object')) : Promise.resolve(found);
  });
}, 120_000);

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

const IMPORTS = 'baseline-imports';

async function open(kind: 'programme' | 'weekly' = 'programme'): Promise<BaselineImport> {
  const response = await world.call('planner', 'POST', IMPORTS, { body: { kind } });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<BaselineImport>();
}

/** Stands in for the upload and its virus scan. */
async function attach(importId: string, text: string, status = 'clean') {
  const id = randomUUID();
  const storageKey = `${TENANT}/${id}`;
  stored.set(storageKey, new TextEncoder().encode(text));
  await world.run(
    `insert into attachments
       (id, tenant_id, project_id, record_type, record_id, uploaded_by, original_filename,
        declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, $3, 'baseline_import', $4, $5, 'programme.csv', 'text/csv', $6, $7, $8)`,
    [id, TENANT, PROJECT, importId, world.members.planner.userId, text.length, status, storageKey],
  );
  return { id, storageKey };
}

const validate = (importId: string, attachmentId: string, who: CastKey = 'planner') =>
  world.call(who, 'POST', `${IMPORTS}/${importId}/validate`, { body: { attachmentId } });

const commit = (importId: string, key?: string) =>
  world.call('planner', 'POST', `${IMPORTS}/${importId}/commit`, key === undefined ? {} : { key });

async function checked(text: string, kind: 'programme' | 'weekly' = 'programme') {
  const opened = await open(kind);
  const file = await attach(opened.id, text);
  const response = await validate(opened.id, file.id);
  expect(response.statusCode, response.body).toBe(200);
  return { file, import: response.json<BaselineImport>() };
}

const PROGRAMME = [
  'wbs_code,parent_wbs_code,name_en,name_ar,node_type,planned_start,planned_finish,effort_hours,responsible_org,method,uom,total_quantity,trade,Budgeted Cost',
  'A,,Substructure,,package,,,,,,,,,',
  'A1,A,Excavation,الحفر,activity,2026-03-02,2026-03-13,300,Ironbark,units_complete,m3,120,civil,990',
  'A2,A,Raft,,activity,2026-03-09,2026-03-27,100,Ironbark,,,,civil,450',
  'B,,Facade,,package,2026-03-16,2026-03-27,400,Ironbark,,,,,7',
  'C,,Fit out,,package,,,,,,,,,',
  'C1,C,Ceilings,,activity,2026-03-23,2026-03-27,200,Ironbark,,,,,',
].join('\n');

const WEEKLY = [
  'scopeCode,weekEnding,plannedPct',
  ',2026-03-06,15',
  ',2026-03-13,30',
  ',2026-03-20,65',
  ',2026-03-27,100',
  'A,2026-03-06,40',
  'A,2026-03-13,100',
].join('\n');

const count = async (table: string): Promise<number> =>
  (await world.run<{ n: number }>(`select count(*)::int as n from ${table}`))[0]?.n ?? 0;

describe('a programme file', () => {
  it('has no draft to put a weekly curve into until a programme is committed', async () => {
    const weekly = await checked(WEEKLY.split('\n').slice(0, 5).join('\n'), 'weekly');

    const response = await commit(weekly.import.id);

    expect(response.json()).toMatchObject({ status: 422, code: 'BASELINE_NO_DRAFT' });
  });

  it('is reported on without changing anything else', async () => {
    const nodes = await count('wbs_nodes');

    const { import: report } = await checked(PROGRAMME);

    expect(report).toMatchObject({
      status: 'valid',
      baselineId: null,
      report: { rowCount: 6, ignoredColumns: ['budgeted cost'], errors: [] },
    });
    expect(await count('wbs_nodes')).toBe(nodes);
    expect(await count('wbs_progress_config')).toBe(0);
  });

  it('becomes nodes, how they are measured, draft weights and a draft baseline', async () => {
    const { import: valid } = await checked(PROGRAMME);
    const key = randomUUID();

    const response = await commit(valid.id, key);

    expect(response.statusCode, response.body).toBe(200);
    const written = response.json<BaselineImport>();
    expect(written).toMatchObject({ status: 'committed' });
    const items = await world.run<{ code: string; days: number; effort: string }>(
      `select n.code, i.planned_working_days as days, i.effort_milli_hours::text as effort
         from baseline_programme_item i join wbs_nodes n on n.id = i.wbs_node_id
        where i.baseline_id = $1 order by n.code`,
      [written.baselineId],
    );
    expect(items.map((item) => [item.code, item.days, item.effort])).toEqual([
      ['A1', 10, '300000'],
      ['A2', 15, '100000'],
      ['B', 10, '400000'],
      ['C1', 5, '200000'],
    ]);
    const weights = await world.run<{ code: string; bp: number }>(
      `select n.code, w.weight_bp as bp from progress_weight w
         join wbs_nodes n on n.id = w.wbs_node_id where w.weight_set_id = $1 order by n.code`,
      [written.weightSetId],
    );
    // By man-hours: A holds 400 of 1,000, A1 three quarters of those.
    expect(weights.map((row) => [row.code, row.bp])).toEqual([
      ['A', 4000],
      ['A1', 7500],
      ['A2', 2500],
      ['B', 4000],
      ['C', 2000],
      ['C1', 10_000],
    ]);
    const sets = await world.run<{ status: string; basis: string }>(
      `select status, basis from progress_weight_set where id = $1`,
      [written.weightSetId],
    );
    expect(sets).toEqual([{ status: 'draft', basis: 'effort' }]);
    const excavation = await world.run<{ uom: string; total: string; name_ar: string }>(
      `select c.uom, c.total_quantity_milli::text as total, n.name_ar
         from wbs_progress_config c join wbs_nodes n on n.id = c.wbs_node_id
        where c.wbs_node_id = $1`,
      [NODES.a1],
    );
    expect(excavation).toEqual([{ uom: 'm3', total: '120000', name_ar: 'الحفر' }]);
    const replay = await commit(valid.id, key);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(written);
    const again = await commit(valid.id);
    expect(again.json()).toMatchObject({ status: 422, code: 'BASELINE_IMPORT_COMMITTED' });
    const audits = await world.run<{ action: string }>(
      `select action from audit_event where record_id = $1 order by seq`,
      [valid.id],
    );
    expect(audits.map((row) => row.action)).toEqual([
      'baseline.import_validate',
      'baseline.import_commit',
    ]);
  });

  it('with a fault writes nothing', async () => {
    const before = await count('baseline_programme');
    const { import: faulty } = await checked(
      `${PROGRAMME}\nD,,Roof,,package,2026-03-02,2026-03-01,,Nobody,,,,,`,
    );

    expect(faulty.status).toBe('invalid');
    expect(faulty.report?.errors).toEqual([
      { line: 8, column: 'planned_finish', code: 'DATE_ORDER' },
      { line: 8, column: 'responsible_org', code: 'ORG_UNKNOWN' },
    ]);
    const response = await commit(faulty.id);
    expect(response.json()).toMatchObject({ status: 422, code: 'BASELINE_IMPORT_INVALID' });
    expect(await count('baseline_programme')).toBe(before);
  });

  it('that is no CSV says why', async () => {
    const { import: report } = await checked('wbs_code,name_en\n"A,x', 'programme');

    expect(report).toMatchObject({
      status: 'invalid',
      report: { errors: [{ line: 2, column: '', code: 'QUOTING' }] },
    });
  });

  it.each(['pending_upload', 'quarantined', 'infected'])(
    'is not read while it is %s',
    async (status) => {
      const opened = await open();
      const file = await attach(opened.id, PROGRAMME, status);

      const response = await validate(opened.id, file.id);

      expect(response.json()).toMatchObject({ status: 422, code: 'BASELINE_IMPORT_FILE_UNUSABLE' });
    },
  );

  it('is only a file of this import', async () => {
    const other = await open();
    const file = await attach(other.id, PROGRAMME);
    const opened = await open();

    const response = await validate(opened.id, file.id);

    expect(response.json()).toMatchObject({ code: 'BASELINE_IMPORT_FILE_UNUSABLE' });
  });

  it('is committed only as the bytes that were checked', async () => {
    const { import: valid, file } = await checked(PROGRAMME);
    stored.set(file.storageKey, new TextEncoder().encode(PROGRAMME.replace('Raft', 'Piles')));

    const response = await commit(valid.id);

    expect(response.json()).toMatchObject({ status: 422, code: 'BASELINE_IMPORT_FILE_UNUSABLE' });
  });
});

describe('the weekly curve', () => {
  it('goes into the draft, and is what the locked baseline plans with', async () => {
    const programme = await checked(PROGRAMME);
    const draft = (await commit(programme.import.id)).json<BaselineImport>();
    const weekly = await checked(WEEKLY, 'weekly');

    const response = await commit(weekly.import.id);

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<BaselineImport>().baselineId).toBe(draft.baselineId);
    expect(await count('baseline_week_point')).toBe(6);

    const set = await world.run<{ row_version: number }>(
      `select row_version from progress_weight_set where id = $1`,
      [draft.weightSetId],
    );
    const activated = await world.call(
      'planner',
      'POST',
      `progress/weight-sets/${String(draft.weightSetId)}/activate`,
      { ifMatch: set[0]?.row_version ?? 0 },
    );
    expect(activated.json<WeightSet>().status).toBe('active');
    await world.run(
      `update baseline_programme set locked_at = now(), locked_by = $2, weekend_days = '{6,7}',
         days_off = '{}' where id = $1`,
      [draft.baselineId, world.members.planner.userId],
    );
    const overview = await world.call('planner', 'GET', 'progress/overview?asOf=2026-03-13');
    expect(overview.statusCode, overview.body).toBe(200);
    const figures = overview.json<ProgressOverview>();
    expect(figures.plannedBp).toBe(3000);
    expect(figures.packages.find((item) => item.code === 'A')?.plannedBp).toBe(10_000);
    // No weekly curve of its own: the dates of its leaf say.
    expect(figures.packages.find((item) => item.code === 'B')?.plannedBp).toBe(0);
  });

  it('of a locked baseline no longer changes', async () => {
    const weekly = await checked(WEEKLY, 'weekly');

    const response = await commit(weekly.import.id);

    expect(response.json()).toMatchObject({ status: 422, code: 'BASELINE_NO_DRAFT' });
    await expect(world.run(`update baseline_week_point set planned_ppm = 0`)).rejects.toMatchObject(
      { constraint: 'progress_baseline_locked' },
    );
  });
});

describe('who may import', () => {
  const routes = (id: string) =>
    [
      ['POST', IMPORTS, { kind: 'programme' }],
      ['GET', `${IMPORTS}/${id}`],
      ['POST', `${IMPORTS}/${id}/validate`, { attachmentId: randomUUID() }],
      ['POST', `${IMPORTS}/${id}/commit`],
    ] as const;

  it.each(['otherPlanner', 'resident', 'developer'] as const)(
    'refuses %s every route',
    async (who) => {
      const opened = await open();
      const before = await count('baseline_import');
      for (const [method, path, body] of routes(opened.id)) {
        const response = await world.call(who, method, path, body === undefined ? {} : { body });
        expect([403, 404], `${method} ${path}`).toContain(response.statusCode);
      }
      expect(await count('baseline_import')).toBe(before);
    },
  );

  it('answers 404 for an import the project does not have', async () => {
    for (const [method, path, body] of routes(randomUUID()).slice(1)) {
      const response = await world.call(
        'planner',
        method,
        path,
        body === undefined ? {} : { body },
      );
      expect([404, 422], `${method} ${path}`).toContain(response.statusCode);
    }
  });

  it('lets the planner attach the file, and no other company', async () => {
    const storage = world.app.app.get(ObjectStorage);
    vi.spyOn(storage, 'presignPut').mockResolvedValue({
      url: 'https://files.example.test/upload',
      method: 'PUT',
      headers: {},
      expiresAt: new Date(Date.now() + 60_000),
    });
    const opened = await open();
    const upload = (who: CastKey) =>
      world.call(who, 'POST', 'attachments', {
        body: {
          recordType: 'baseline_import',
          recordId: opened.id,
          filename: 'programme.csv',
          contentType: 'text/csv',
          sizeBytes: 100,
        },
      });

    const own = await upload('planner');
    expect(own.statusCode, own.body).toBe(201);
    for (const who of ['otherPlanner', 'developer'] as const) {
      expect([403, 404, 422]).toContain((await upload(who)).statusCode);
    }
  });
});

/** The programme with one cell of the leaf A2 changed. */
const withRaft = (method: string, company = 'Ironbark'): string =>
  PROGRAMME.replace(
    'A2,A,Raft,,activity,2026-03-09,2026-03-27,100,Ironbark,,,,civil,450',
    `A2,A,Raft,,activity,2026-03-09,2026-03-27,100,${company},${method},${method === '' ? '' : 'm3'},${method === '' ? '' : '80'},civil,450`,
  );

async function claimOnRaft(): Promise<void> {
  const [raft] = await world.run<{ id: string }>(`select id from wbs_nodes where code = 'A2'`);
  const response = await world.call('planner', 'POST', 'progress/entries', {
    body: { wbsNodeId: raft?.id, asOfDate: '2026-03-10', manualBp: 2500 },
  });
  expect(response.statusCode, response.body).toBe(201);
}

const raftConfig = () =>
  world.run<{ method: string; org: string }>(
    `select c.progress_method as method, c.responsible_org_id as org
       from wbs_progress_config c join wbs_nodes n on n.id = c.wbs_node_id where n.code = 'A2'`,
  );

describe('a leaf that got progress', () => {
  it('after the check, refuses the commit and writes nothing', async () => {
    const { import: valid } = await checked(withRaft('units_complete'));
    expect(valid.status).toBe('valid');
    await claimOnRaft();
    const baselines = await count('baseline_programme');
    const before = await raftConfig();

    const response = await commit(valid.id);

    expect(response.json()).toMatchObject({ status: 422, code: 'BASELINE_IMPORT_INVALID' });
    expect(await count('baseline_programme')).toBe(baselines);
    expect(await raftConfig()).toEqual(before);
  });

  it('keeps its responsible company', async () => {
    await world.run(`update organisations set legal_name_en = 'Cobalt' where id = $1`, [
      world.members.otherPlanner.organisationId,
    ]);

    const { import: faulty } = await checked(withRaft('', 'Cobalt'));

    expect(faulty.status).toBe('invalid');
    expect(faulty.report?.errors).toEqual([
      { line: 4, column: 'responsible_org', code: 'RESPONSIBLE_FIXED' },
    ]);
    expect((await checked(withRaft(''))).import.status).toBe('valid');
  });
});
