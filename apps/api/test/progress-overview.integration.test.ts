import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEMO_PACKAGES } from '../src/modules/progress/demo-seed.js';
import {
  addHoliday,
  insertItem,
  insertRevision,
  lockAsProvisioning,
} from './support/progress-baseline.js';
import {
  type DemoHarness,
  packageNode,
  ROOT,
  startProgressDemo,
  TODAY,
} from './support/progress-demo.js';
import { insertNode, ORG } from './support/progress-scenario.js';

/**
 * The live reads over the demo data: the nine packages of the demo tower, seeded on a
 * provisioning connection, then read through the real routes by the runtime role.
 */
let harness: DemoHarness;

beforeAll(async () => {
  harness = await startProgressDemo();
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

interface Figures {
  certifiedBp: number | null;
  claimedBp: number | null;
  plannedBp: number | null;
}
interface Overview extends Figures {
  packages: (Figures & { wbsNodeId: string })[];
}
interface Page {
  data: { wbsNodeId: string; code: string; rowVersion: number | null }[];
  page: { limit: number; nextCursor: string | null };
}

const overview = async (query = '') =>
  (await harness.get('client', `overview${query}`)).json<Overview>();

const participantStatus = (organisationId: string, status: string) =>
  harness.postgres.adminPool.query(
    'update participants set status = $2 where organisation_id = $1',
    [organisationId, status],
  );

describe('the demo story: 54.5% certified against 60.9% planned', () => {
  it('matches the demo seed file', () => {
    const file = parse(
      readFileSync(
        new URL('../../../docs/design/demo-seed/01-project.yaml', import.meta.url),
        'utf8',
      ),
    ) as {
      project: { progress_pct: number; planned_pct: number };
      work_packages: Record<string, unknown>[];
    };

    expect(
      DEMO_PACKAGES.map((item) => ({
        id: item.key,
        weight: item.weightPct,
        planned_pct: item.plannedPct,
        actual_pct: item.actualPct,
        company: item.company,
      })),
    ).toEqual(
      file.work_packages.map(({ id, weight, planned_pct, actual_pct, company }) => ({
        id,
        weight,
        planned_pct,
        actual_pct,
        company,
      })),
    );
    expect([file.project.progress_pct, file.project.planned_pct]).toEqual([54.5, 60.9]);
  });

  it('w03_headline_is_certified', async () => {
    const response = await harness.get('client', 'overview');

    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<Overview>();
    expect(body).toMatchObject({
      asOf: TODAY,
      certifiedBp: 5451,
      claimedBp: 5451,
      plannedBp: 6085,
      svPoints: -634,
      adherenceBp: 8958,
      band: 'late',
      weightSetVersion: 1,
      baselineVersion: 1,
    });
    expect(body.packages).toHaveLength(9);
    expect(response.body.indexOf('"certifiedBp"')).toBeLessThan(
      response.body.indexOf('"claimedBp"'),
    );
  });

  it('has sibling weights that sum to 10,000', async () => {
    const sums = await harness.postgres.adminPool.query<{ total: number }>(
      `select sum(weight_bp)::int as total from progress_weight group by weight_set_id, parent_node_id`,
    );

    expect(sums.rows).toEqual([{ total: 10_000 }]);
  });

  it('can be seeded again without a second copy', async () => {
    await harness.seedAgain();

    await expect(harness.scalar('select count(*)::int as value from progress_entry')).resolves.toBe(
      DEMO_PACKAGES.filter((item) => item.actualPct > 0).length,
    );
  });

  it('a new claim moves the claimed figure and never the certified one', async () => {
    const claimed = await harness.claim('manager', {
      wbsNodeId: packageNode('wp-superstructure'),
      asOfDate: TODAY,
      manualBp: 10_000,
    });
    expect(claimed.statusCode, claimed.body).toBe(201);

    await expect(overview()).resolves.toMatchObject({ certifiedBp: 5451, claimedBp: 5651 });
  });

  it('reads an earlier date from the ledger', async () => {
    await expect(overview('?asOf=2000-01-01')).resolves.toMatchObject({
      certifiedBp: 0,
      claimedBp: 0,
      plannedBp: 0,
    });
    await expect(overview(`?asOf=${TODAY}`)).resolves.toMatchObject({
      certifiedBp: 5451,
      claimedBp: 5651,
      plannedBp: 6085,
    });
  });
});

describe('the node list', () => {
  const list = (person: Parameters<typeof harness.get>[0], query = '') =>
    harness.get(person, `nodes${query}`);

  it('pages the packages in tree order with the version a decision needs', async () => {
    const seen: Page['data'] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? '' : `&cursor=${cursor}`;
      const page: Page = (await list('client', `?limit=4${query}`)).json<Page>();
      expect(page.data.length).toBeLessThanOrEqual(4);
      seen.push(...page.data);
      cursor = page.page.nextCursor;
    } while (cursor !== null);

    expect(seen.map((item) => item.code)).toEqual(
      DEMO_PACKAGES.map((item) => item.key.toUpperCase()),
    );
    expect(seen[0]?.rowVersion).toBe(1);
  });

  it('shows a discipline-limited engineer only the leaves of that discipline', async () => {
    const page = (await list('engineer')).json<Page>();

    expect(page.data.map((item) => item.code)).toEqual(
      DEMO_PACKAGES.filter((item) => item.discipline === 'civil').map((item) =>
        item.key.toUpperCase(),
      ),
    );
  });

  it('refuses the overview to a role limited to a discipline', async () => {
    const response = await harness.get('engineer', 'overview');

    // A refused read answers as a missing one.
    expect(response.statusCode).toBe(404);
  });

  it('query_parent_id_hidden_returns_not_found', async () => {
    const response = await list('engineer', `?parentId=${packageNode('wp-mep-first-fix')}`);

    expect(response.statusCode, response.body).toBe(404);
  });

  it('refuses a bad cursor and a limit over 200', async () => {
    expect((await list('client', '?cursor=nonsense')).statusCode).toBe(400);
    expect((await list('client', '?limit=201')).statusCode).toBe(400);
  });

  it('withholds the roll-up of a package that holds leaves the caller may not see', async () => {
    const group = 'e0000000-0000-4000-8000-000000000099';
    const { adminPool } = harness.postgres;
    await insertNode(adminPool, { id: group, parentId: ROOT, type: 'package', code: 'GROUP' });
    await adminPool.query('update wbs_nodes set parent_id = $1, depth = 2 where id = any($2)', [
      group,
      [packageNode('wp-superstructure'), packageNode('wp-mep-first-fix')],
    ]);
    const groupAs = async (person: 'engineer' | 'manager') =>
      (await list(person))
        .json<Overview & { data: (Figures & { code: string })[] }>()
        .data.find((item) => item.code === 'GROUP');

    await expect(groupAs('engineer')).resolves.toMatchObject({
      certifiedBp: null,
      claimedBp: null,
      plannedBp: null,
    });
    await expect(groupAs('manager')).resolves.toMatchObject({ certifiedBp: 7700 });
  });

  it('is read by a suspended party and hidden from a removed one', async () => {
    await participantStatus(ORG.client, 'suspended');
    expect((await list('client')).statusCode).toBe(200);
    expect((await harness.get('client', 'overview')).statusCode).toBe(200);

    await participantStatus(ORG.client, 'removed');
    expect((await list('client')).statusCode).toBe(404);
    expect((await harness.get('client', 'overview')).statusCode).toBe(404);
    await participantStatus(ORG.client, 'active');
  });
});

describe('a leaf planned by its programme dates', () => {
  const sql = (text: string) => harness.postgres.adminPool.query(text);
  const package_ = () => packageNode('wp-facade');

  /** Replaces the demo baseline by a locked one that plans the facade from dates alone. */
  beforeAll(async () => {
    await sql(`
      with next as (
        insert into baseline_programme (tenant_id, project_id, kind, version_no, weight_set_id)
        select tenant_id, project_id, 'revised', 3, weight_set_id from baseline_programme
        where version_no = 1
        returning tenant_id, project_id, id
      )
      insert into baseline_programme_item
        (tenant_id, project_id, baseline_id, wbs_node_id, planned_start, planned_finish,
         planned_working_days)
      select tenant_id, project_id, id, '${package_()}', date '2026-03-02', date '2026-03-13', 9
      from next`);
    // A second package has dates and a curve of its own: the curve wins.
    const curved = packageNode('wp-blockwork');
    await sql(`
      with item as (
        insert into baseline_programme_item
          (tenant_id, project_id, baseline_id, wbs_node_id, planned_start, planned_finish,
           planned_working_days)
        select tenant_id, project_id, id, '${curved}', date '2026-03-02', date '2026-03-13', 10
        from baseline_programme where version_no = 3
        returning tenant_id, project_id, baseline_id, wbs_node_id
      )
      insert into planned_curve_override
      select tenant_id, project_id, baseline_id, wbs_node_id, date '2026-03-06', 120000 from item`);
    // A newer draft plans the same package differently: only the locked baseline's items count.
    const draft = await insertRevision(harness, 4);
    await insertItem(harness, draft, package_(), ['2026-01-05', '2026-12-31']);
    // It also plans a package the locked one leaves out.
    await insertItem(harness, draft, packageNode('wp-finishes'), ['2026-01-05', '2026-12-31']);
    await addHoliday(harness, '2026-03-04');
    const { rows } = await sql('select id from baseline_programme where version_no = 3');
    await lockAsProvisioning(harness, (rows[0] as { id: string }).id);
  });

  const plannedOn = async (date: string, node = package_()) =>
    (await overview(`?asOf=${date}`)).packages.find((item) => item.wbsNodeId === node)?.plannedBp;

  // Monday 2 to Friday 13 March 2026; the default week ends on Saturday and Sunday, and
  // Wednesday 4 is a holiday: nine working days.
  it.each([
    ['2026-03-01', 0],
    ['2026-03-02', 1111],
    ['2026-03-04', 2222],
    ['2026-03-06', 4444],
    ['2026-03-08', 4444],
    ['2026-03-09', 5556],
    ['2026-03-13', 10_000],
  ])('is planned over working days: %s', async (date, plannedBp) => {
    await expect(plannedOn(date)).resolves.toBe(plannedBp);
  });

  it('takes a curve of the planner before the dates', async () => {
    await expect(plannedOn('2026-03-06', packageNode('wp-blockwork'))).resolves.toBe(1200);
  });

  it('takes no dates from another baseline', async () => {
    await expect(plannedOn('2026-03-06', packageNode('wp-finishes'))).resolves.toBeNull();
  });

  it('gives no project plan while a weighted package has none', async () => {
    await expect(overview('?asOf=2026-03-06')).resolves.toMatchObject({
      baselineVersion: 3,
      plannedBp: null,
    });
  });

  it.each([
    `update baseline_programme_item set planned_finish = planned_finish + 1
     where baseline_id = (select id from baseline_programme where version_no = 3)`,
    `delete from baseline_programme_item
     where baseline_id = (select id from baseline_programme where version_no = 3)`,
    `update baseline_programme_item set baseline_id =
       (select id from baseline_programme where version_no = 1)`,
  ])('is frozen once locked: %s', async (statement) => {
    await expect(sql(statement)).rejects.toMatchObject({ constraint: 'progress_baseline_locked' });
  });
});
