import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type DemoHarness,
  packageNode,
  ROOT,
  startProgressDemo,
  TODAY,
} from './support/progress-demo.js';
import { insertNode, PEOPLE, type Person, PROJECT } from './support/progress-scenario.js';

/** Which rows the two live reads are computed from, and how their input is refused. */
let harness: DemoHarness;

beforeAll(async () => {
  harness = await startProgressDemo();
}, 120_000);

afterAll(async () => {
  await harness.stop();
});

afterEach(() => {
  vi.useRealTimers();
});

const admin = (text: string, values: unknown[] = []) =>
  harness.postgres.adminPool.query(text, values);

interface Overview {
  asOf: string;
  certifiedBp: number;
  plannedBp: number;
  weightSetVersion: number;
  baselineVersion: number;
  packages: { code: string; certifiedBp: number | null }[];
}
interface Page {
  data: { code: string }[];
  page: { limit: number; nextCursor: string | null };
}

const overview = async (query = '') =>
  (await harness.get('client', `overview${query}`)).json<Overview>();

const codes = async (person: Person, query = '') =>
  (await harness.get(person, `nodes${query}`)).json<Page>().data.map((item) => item.code);

describe('which rows the figures come from', () => {
  it('ignores a draft weight set and an unlocked baseline', async () => {
    const before = await overview();
    await admin(`insert into progress_weight_set
                   (tenant_id, project_id, version_no, basis, created_by)
                 select tenant_id, project_id, 7, basis, created_by from progress_weight_set
                 where version_no = 1`);
    await admin(`insert into baseline_programme
                   (tenant_id, project_id, kind, version_no, weight_set_id)
                 select tenant_id, project_id, 'revised', 2, weight_set_id from baseline_programme
                 where version_no = 1`);

    await expect(overview()).resolves.toEqual(before);
  });

  it('takes the newest locked baseline', async () => {
    await admin(`
      with next as (
        insert into baseline_programme (tenant_id, project_id, kind, version_no, weight_set_id)
        select tenant_id, project_id, 'revised', 3, weight_set_id from baseline_programme
        where version_no = 1
        returning tenant_id, project_id, id
      )
      insert into planned_curve_override
      select n.tenant_id, n.project_id, n.id, p.wbs_node_id, p.point_date, p.planned_ppm / 2
      from next n, planned_curve_override p
      where p.baseline_id = (select id from baseline_programme where version_no = 1)`);
    await admin(`update baseline_programme set locked_at = now(),
                 locked_by = '${PEOPLE.manager.userId}' where version_no = 3`);

    await expect(overview()).resolves.toMatchObject({ baselineVersion: 3, plannedBp: 3043 });
  });

  it('takes the newest decision when it reads an earlier date', async () => {
    const wbsNodeId = packageNode('wp-superstructure');
    for (const manualBp of [9500, 9800]) {
      const claimed = await harness.claim('manager', { wbsNodeId, asOfDate: TODAY, manualBp });
      expect(claimed.statusCode, claimed.body).toBe(201);
      const { id } = claimed.json<{ id: string }>();
      const decided = await harness.decide('resident', id, { status: 'accepted' });
      expect(decided.statusCode, decided.body).toBe(201);
    }

    const item = (await overview(`?asOf=${TODAY}`)).packages.find(
      (row) => row.code === 'WP-SUPERSTRUCTURE',
    );
    expect(item?.certifiedBp).toBe(9800);
  });

  it('leaves out a deleted node', async () => {
    const id = 'e0000000-0000-4000-8000-000000000098';
    await insertNode(harness.postgres.adminPool, {
      id,
      parentId: ROOT,
      type: 'package',
      code: 'GONE',
    });
    await admin('update wbs_nodes set deleted_at = now() where id = $1', [id]);

    await expect(codes('client')).resolves.not.toContain('GONE');
    expect((await overview()).packages.map((item) => item.code)).not.toContain('GONE');
  });

  it('dates the reads by the calendar of the site, not of UTC', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-01T21:00:00Z') });

    await expect(overview()).resolves.toMatchObject({ asOf: '2027-03-02' });
  });
});

describe('who sees which leaf on the list', () => {
  const move = (key: string, column: string, value: string) =>
    admin(`update wbs_progress_config set ${column} = $2 where wbs_node_id = $1`, [
      packageNode(key),
      value,
    ]);

  it('keeps a leaf outside their area from a limited engineer', async () => {
    const elsewhere = 'd0000000-0000-4000-8000-000000000002';
    await admin(
      `insert into location_nodes
         (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       select $1, tenant_id, project_id, 'plot', 'OTHER', 'Other', '/OTHER', 0, created_by,
              updated_by
       from location_nodes where path = '/PLOT'`,
      [elsewhere],
    );
    await expect(codes('engineer')).resolves.toContain('WP-SUBSTRUCTURE');

    await move('wp-substructure', 'lbs_node_id', elsewhere);

    await expect(codes('engineer')).resolves.not.toContain('WP-SUBSTRUCTURE');
  });

  it('shows the main contractor the leaves of a company without a login', async () => {
    await move('wp-ceilings', 'discipline', 'civil');
    await move('wp-mep-first-fix', 'discipline', 'civil');

    const seen = await codes('engineer');

    expect(seen).toContain('WP-CEILINGS');
    expect(seen).not.toContain('WP-MEP-FIRST-FIX');
  });
});

describe('the list envelope and its input', () => {
  it('ends without a cursor when the page holds exactly the rest', async () => {
    const all = (await harness.get('client', 'nodes?limit=9')).json<Page>();

    expect(all.data).toHaveLength(9);
    expect(all.page).toEqual({ limit: 9, nextCursor: null });
  });

  it('links the next page, keeping the parent', async () => {
    const response = await harness.get('client', `nodes?limit=4&parentId=${ROOT}`);

    const { nextCursor } = response.json<Page>().page;
    expect(response.headers.link).toBe(
      `</v1/projects/${PROJECT}/progress/nodes?limit=4&parentId=${ROOT}&cursor=${String(nextCursor)}>; rel="next"`,
    );
  });

  it.each(['nonsense', 'x'.repeat(401)])(
    'refuses a cursor it did not issue: %#',
    async (cursor) => {
      const response = await harness.get('client', `nodes?cursor=${cursor}`);

      expect(response.statusCode, response.body).toBe(400);
      expect(response.json<{ errors: unknown[] }>().errors).toEqual([
        { path: 'cursor', message: 'CURSOR_INVALID' },
      ]);
    },
  );

  it.each(['0000-01-01', '1999-12-31'])('refuses a date before 2000: %s', async (date) => {
    const response = await harness.get('client', `overview?asOf=${date}`);

    expect(response.statusCode, response.body).toBe(400);
  });
});

describe('a project without an active weight set', () => {
  it('has no weighted figure, however many drafts there are', async () => {
    await admin(`update progress_weight_set set status = 'superseded' where version_no = 1`);

    await expect(overview()).resolves.toMatchObject({ weightSetVersion: null });
  });
});
