import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { seedDemoProgress, DEMO_PACKAGES } from '../src/modules/progress/demo-seed.js';
import { ProgressRepository } from '../src/modules/progress/progress.repository.js';
import { siteDate } from '../src/modules/progress/progress-rules.js';
import { startProgressApp } from './support/progress-app.js';
import {
  insertNode,
  LOCATION,
  ORG,
  PEOPLE,
  PROJECT,
  seedProgressParties,
  TENANT,
} from './support/progress-scenario.js';

/**
 * The live reads over the demo data: the nine packages of the demo tower, seeded through the
 * runtime role, then read through the real routes.
 */
const ROOT = 'e0000000-0000-4000-8000-000000000000';
const packageNode = (key: string): string => {
  const index = DEMO_PACKAGES.findIndex((item) => item.key === key) + 1;
  return `e0000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
};
const COMPANY: Readonly<Record<string, string>> = {
  'gc-ironbark': ORG.main,
  'mep-palmcool': ORG.second,
  'dom-meadowlark-ceilings': ORG.recordOnly,
  'nsc-sentinel-vision': ORG.recordOnly,
};
const TODAY = siteDate(new Date());

async function seedDemoTree(admin: pg.Pool): Promise<void> {
  await seedProgressParties(admin);
  await insertNode(admin, { id: ROOT, parentId: null, type: 'project', code: 'ROOT' });
  for (const [sortOrder, item] of DEMO_PACKAGES.entries()) {
    await insertNode(admin, {
      id: packageNode(item.key),
      parentId: ROOT,
      type: 'package',
      code: item.key.toUpperCase(),
      sortOrder,
    });
  }
}

let harness: Awaited<ReturnType<typeof startProgressApp>>;

const seed = () =>
  harness.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
    seedDemoProgress(tx, new ProgressRepository(), {
      tenantId: TENANT,
      projectId: PROJECT,
      today: TODAY,
      rootNodeId: ROOT,
      locationNodeId: LOCATION,
      nodeIdOf: packageNode,
      organisationIdOf: (key) => COMPANY[key] ?? '',
      contractor: { userId: PEOPLE.engineer.userId, orgId: ORG.main },
      consultant: { userId: PEOPLE.resident.userId, orgId: ORG.consultant },
    }),
  );

beforeAll(async () => {
  harness = await startProgressApp(seedDemoTree);
  await seed();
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
  items: { wbsNodeId: string; code: string; rowVersion: number | null }[];
  nextCursor: string | null;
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
    await seed();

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
    const seen: Page['items'] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? '' : `&cursor=${cursor}`;
      const page: Page = (await list('client', `?limit=4${query}`)).json<Page>();
      expect(page.items.length).toBeLessThanOrEqual(4);
      seen.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== null);

    expect(seen.map((item) => item.code)).toEqual(
      DEMO_PACKAGES.map((item) => item.key.toUpperCase()),
    );
    expect(seen[0]?.rowVersion).toBe(1);
  });

  it('shows a discipline-limited engineer only the leaves of that discipline', async () => {
    const page = (await list('engineer')).json<Page>();

    expect(page.items.map((item) => item.code)).toEqual(
      DEMO_PACKAGES.filter((item) => item.discipline === 'civil').map((item) =>
        item.key.toUpperCase(),
      ),
    );
  });

  it('refuses the overview to a role limited to a discipline', async () => {
    const response = await harness.get('engineer', 'overview');

    expect([403, 404]).toContain(response.statusCode);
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
        .json<Overview & { items: (Figures & { code: string })[] }>()
        .items.find((item) => item.code === 'GROUP');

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

describe('the locked baseline, in the database', () => {
  const admin = (text: string) => harness.postgres.adminPool.query(text);
  const locked = { constraint: 'progress_baseline_locked' };

  it.each([
    'update baseline_programme set version_no = 2',
    'delete from baseline_programme',
    'update planned_curve_override set planned_ppm = 0',
    'delete from planned_curve_override',
    `insert into planned_curve_override
     select tenant_id, project_id, baseline_id, wbs_node_id, date '2001-01-01', 0
     from planned_curve_override limit 1`,
  ])('is frozen: %s', async (statement) => {
    await expect(admin(statement)).rejects.toMatchObject(locked);
  });

  it('refuses a planned curve that falls', async () => {
    await expect(
      admin(`
        with draft as (
          insert into baseline_programme
            (tenant_id, project_id, kind, version_no, weight_set_id)
          select tenant_id, project_id, 'revised', 2, weight_set_id from baseline_programme
          returning tenant_id, project_id, id
        )
        insert into planned_curve_override
        select d.tenant_id, d.project_id, d.id, '${packageNode('wp-facade')}', p.day, p.ppm
        from draft d,
          (values (date '2026-01-01', 500000), (date '2026-02-01', 400000)) p (day, ppm)
      `),
    ).rejects.toMatchObject({ constraint: 'progress_planned_curve_falls' });
  });
});
