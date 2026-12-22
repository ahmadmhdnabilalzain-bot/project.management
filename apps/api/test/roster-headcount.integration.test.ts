import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toHeadcount } from '../src/modules/roster/roster.headcount.js';
import { RosterRepository } from '../src/modules/roster/roster.repository.js';
import { projectPeople, workers } from '../src/platform/database/schema/index.js';
import { type RosterFixture, startRosterFixture } from './support/roster-fixture.js';

/**
 * The deployed headcount (docs/design/named-people-privacy.md sections 4 and 5): what a party that
 * reads no name learns, and the small-count rule the database applies before anything leaves it.
 */

let fixture: RosterFixture;
let trades: Map<string, string>;

beforeAll(async () => {
  fixture = await startRosterFixture();
  const { rows } = await fixture.postgres.adminPool.query<{ code: string; id: string }>(
    'select code, id from trade',
  );
  trades = new Map(rows.map(({ code, id }) => [code, id]));
});

afterAll(async () => {
  await fixture.postgres.stop();
});

type Deployed = Readonly<Record<string, number>>;
interface Overrides {
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly status?: 'planned' | 'active' | 'ended';
  /** A record-only employer, whose people `orgId` holds. */
  readonly employerOrgId?: string;
}

async function deploy(
  projectId: string,
  orgId: string,
  cells: Deployed,
  { status = 'active', employerOrgId = orgId, ...dates }: Overrides = {},
): Promise<void> {
  const { admin, tenantId } = fixture;
  for (const [code, count] of Object.entries(cells)) {
    for (let index = 0; index < count; index += 1) {
      const holding = { tenantId, ownerOrgId: orgId, employerOrgId };
      const [worker] = await admin
        .insert(workers)
        .values({ ...holding, fullName: 'Test Person' })
        .returning({ id: workers.id });
      await admin.insert(projectPeople).values({
        ...holding,
        projectId,
        workerId: worker?.id ?? '',
        tradeId: trades.get(code) ?? '',
        fromDate: '2026-01-05',
        status,
        ...dates,
      });
    }
  }
}

/** A company on record only, appointed to the project. */
async function recordOnly(projectId: string): Promise<string> {
  const { tenantId, postgres } = fixture;
  const orgId = await fixture.company({
    partyType: 'domestic_subcontractor',
    accessMode: 'record_only',
  });
  await postgres.adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
    [tenantId, projectId, orgId],
  );
  return orgId;
}

/** A project of its own, with one company per entry, each an active party of it. */
async function site(...companies: Deployed[]) {
  const { tenantId, postgres } = fixture;
  const { rows } = await postgres.adminPool.query<{ id: string }>(
    `insert into projects (tenant_id, code, name)
     values ($1, 'S' || substr(upper(md5(random()::text)), 1, 6), 'Site') returning id`,
    [tenantId],
  );
  const projectId = rows[0]?.id ?? '';
  const ids: string[] = [];
  for (const cells of companies) {
    const orgId = await fixture.company();
    await postgres.adminPool.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'main_contractor', 'user', 'active')`,
      [tenantId, projectId, orgId],
    );
    await deploy(projectId, orgId, cells);
    ids.push(orgId);
  }
  return { projectId, ids };
}

/** Exactly what the route does: the application role, no party bound. */
async function headcount(projectId: string) {
  const { database, tenantId } = fixture;
  const { day, rows } = await database.withScope({ tenantId, projectId }, (transaction) =>
    new RosterRepository().readHeadcount(transaction),
  );
  return toHeadcount(day, rows);
}

type Counts = Awaited<ReturnType<typeof headcount>>;
const published = (counts: Counts, orgId: string | undefined) => {
  const company = counts.companies.find((each) => each.organisationId === orgId);
  return (
    company && {
      deployed: company.deployed,
      trades: Object.fromEntries(
        company.trades.map((trade) => [trade.tradeCode ?? 'other', trade.deployed]),
      ),
    }
  );
};

describe('the deployed headcount', () => {
  it('publishes the worked example of the design', async () => {
    const { projectId, ids } = await site(
      { mason: 7, carpenter: 4, steel_fixer: 2, plumber: 1 },
      { mason: 9, steel_fixer: 2, plumber: 1 },
      { plumber: 3 },
      { steel_fixer: 4 },
      { carpenter: 4 },
    );
    const [a, b, c, d] = ids;

    const counts = await headcount(projectId);

    expect(published(counts, a)).toEqual({ deployed: 14, trades: { mason: 7, other: 7 } });
    expect(published(counts, b)).toEqual({ deployed: 12, trades: { other: 12 } });
    expect([published(counts, c), published(counts, d)]).toEqual([undefined, undefined]);
    expect(counts.others).toEqual({ deployed: 11 });
    expect(counts.total).toEqual({ deployed: 37 });
    expect(counts.incomplete).toBe(false);
  });

  it.each<[string, Deployed]>([
    ['two trades of three and one of four', { rigger: 3, plumber: 3, carpenter: 4 }],
    ['a trade of exactly four beside one of six', { plumber: 4, mason: 6 }],
  ])('pools %s', async (_name, cells) => {
    const { projectId, ids } = await site(cells);

    const counts = await headcount(projectId);

    expect(published(counts, ids[0])).toEqual({ deployed: 10, trades: { other: 10 } });
  });

  it('does not count a company whose participation is deleted, whatever its status', async () => {
    const { projectId, ids } = await site({ mason: 5 }, { plumber: 6 });
    await fixture.postgres.adminPool.query(
      'update participants set deleted_at = now() where project_id = $1 and organisation_id = $2',
      [projectId, ids[1]],
    );

    const counts = await headcount(projectId);

    expect(counts.total).toEqual({ deployed: 5 });
    expect(published(counts, ids[1])).toBeUndefined();
  });

  it('pools nothing a holder could subtract its own people from', async () => {
    const { projectId } = await site({ mason: 5 }, { mason: 4 }, { plumber: 1 });

    const counts = await headcount(projectId);

    expect(counts).toMatchObject({ others: null, total: { deployed: 5 }, incomplete: true });
  });

  it('counts record-only companies with the organisation that holds them', async () => {
    const { projectId, ids } = await site({ mason: 5 }, { plumber: 4 });
    const [mainContractor = ''] = ids;
    await deploy(
      projectId,
      mainContractor,
      { rigger: 3 },
      { employerOrgId: await recordOnly(projectId) },
    );
    await deploy(
      projectId,
      mainContractor,
      { rigger: 3 },
      { employerOrgId: await recordOnly(projectId) },
    );

    const counts = await headcount(projectId);

    // Three small companies hold ten, but the main contractor put six of them in.
    expect(counts).toMatchObject({ others: null, total: { deployed: 5 }, incomplete: true });
  });

  describe('a line that one organisation alone holds, or that two share', () => {
    /** A record-only company with people of its own on each holder. */
    async function shared(projectId: string, held: readonly (readonly [string, Deployed])[]) {
      const employerOrgId = await recordOnly(projectId);
      for (const [holder, cells] of held) {
        await deploy(projectId, holder, cells, { employerOrgId });
      }
      return employerOrgId;
    }

    it.each([
      [[2, 2], null, true],
      [[3, 2], 5, false],
    ])('shows the pool of one holder, companies of %j, only from five', async (sizes, n, out) => {
      const { projectId, ids } = await site({ mason: 5 });
      const [holder = ''] = ids;
      for (const size of sizes) {
        await shared(projectId, [[holder, { rigger: size }]]);
      }

      const counts = await headcount(projectId);

      expect(counts.others).toEqual(n === null ? null : { deployed: n });
      expect(counts.incomplete).toBe(out);
    });

    it('answers the same way for one holder and for two with enough besides the largest', async () => {
      const one = await site({ mason: 5 });
      for (const size of [4, 4, 2]) {
        await shared(one.projectId, [[one.ids[0] ?? '', { rigger: size }]]);
      }
      const two = await site({ mason: 5 }, { plumber: 5 });
      const [first = '', second = ''] = two.ids;
      for (const [holder, size] of [
        [first, 4],
        [first, 1],
        [second, 3],
        [second, 2],
      ] as const) {
        await shared(two.projectId, [[holder, { rigger: size }]]);
      }

      for (const projectId of [one.projectId, two.projectId]) {
        const { others, incomplete } = await headcount(projectId);
        expect({ others, incomplete }).toEqual({ others: { deployed: 10 }, incomplete: false });
      }
    });

    it('stops showing the pool when a second holder adds three: never how many joined', async () => {
      const { projectId, ids } = await site({ mason: 5 }, { plumber: 5 });
      const [first = '', second = ''] = ids;
      for (let company = 0; company < 6; company += 1) {
        await shared(projectId, [[first, { rigger: 4 }]]);
      }
      expect(await headcount(projectId)).toMatchObject({
        others: { deployed: 24 },
        total: { deployed: 34 },
        incomplete: false,
      });

      await shared(projectId, [[second, { rigger: 3 }]]);

      expect(await headcount(projectId)).toMatchObject({
        others: null,
        total: { deployed: 10 },
        incomplete: true,
      });
    });

    it.each([
      [4, false],
      [5, true],
    ])('gives a company shared by two holders, %i of the second, a line: %s', async (n, line) => {
      const { projectId, ids } = await site({ mason: 5 }, { plumber: 5 });
      const [first = '', second = ''] = ids;
      const company = await shared(projectId, [
        [first, { rigger: 10 }],
        [second, { rigger: n }],
      ]);

      const counts = await headcount(projectId);

      expect(published(counts, company)?.deployed).toBe(line ? 10 + n : undefined);
      expect(counts.total.deployed).toBe(line ? 20 + n : 10);
      expect(counts.incomplete).toBe(!line);
    });

    it('holds every trade line to the same rule, and "other trades" too', async () => {
      const { projectId, ids } = await site({ mason: 5 }, { plumber: 5 });
      const [first = '', second = ''] = ids;
      // Masons: 12, two of them the second holder's. Steel fixers (6) do not cover that; carpenters do.
      const company = await shared(projectId, [
        [first, { mason: 10, steel_fixer: 6, carpenter: 6, rigger: 30 }],
        [second, { mason: 2, carpenter: 5 }],
      ]);

      expect(published(await headcount(projectId), company)).toEqual({
        deployed: 59,
        trades: { rigger: 30, other: 29 },
      });
    });
  });

  it('leaves small companies out, and says so without their number', async () => {
    const { projectId, ids } = await site({ mason: 5 }, { plumber: 3 });

    const counts = await headcount(projectId);

    expect(counts.companies.map((company) => company.organisationId)).toEqual([ids[0]]);
    expect(counts).toMatchObject({ others: null, total: { deployed: 5 }, incomplete: true });
  });

  it('keeps a trade of five and pools nothing when no trade is small', async () => {
    const { projectId, ids } = await site({ mason: 5, plumber: 6 });

    const counts = await headcount(projectId);

    expect(published(counts, ids[0])).toEqual({ deployed: 11, trades: { mason: 5, plumber: 6 } });
  });

  it('pools only as far as five: a pool already that large takes no published trade', async () => {
    const { projectId, ids } = await site({ plumber: 4, rigger: 1, mason: 6 });

    const counts = await headcount(projectId);

    expect(published(counts, ids[0])).toEqual({ deployed: 11, trades: { mason: 6, other: 5 } });
  });

  it('pools every small trade, also after the pool has reached five', async () => {
    const { projectId, ids } = await site({ plumber: 3, rigger: 3, steel_fixer: 3, mason: 6 });

    const counts = await headcount(projectId);

    expect(published(counts, ids[0])).toEqual({ deployed: 15, trades: { mason: 6, other: 9 } });
  });

  it('counts only active assignments that cover today, of active workers of a party still there', async () => {
    const { projectId, ids } = await site({ mason: 5 }, { plumber: 6 });
    const [orgId, leaving] = ids as [string, string];
    await deploy(projectId, orgId, { mason: 1 }, { status: 'planned' });
    await deploy(projectId, orgId, { mason: 1 }, { status: 'ended', toDate: '2099-01-01' });
    await deploy(projectId, orgId, { mason: 1 }, { fromDate: '2099-01-01' });
    await deploy(projectId, orgId, { mason: 1 }, { toDate: '2026-01-06' });
    await deploy(projectId, orgId, { carpenter: 1 });
    await fixture.postgres.adminPool.query(
      `update worker set status = 'offboarded' where id in
         (select worker_id from project_person where trade_id = $1 and project_id = $2)`,
      [trades.get('carpenter'), projectId],
    );
    await fixture.postgres.adminPool.query(
      `update participants set status = 'removed' where organisation_id = $1`,
      [leaving],
    );

    const counts = await headcount(projectId);

    expect(counts.companies).toEqual([
      { organisationId: orgId, deployed: 5, trades: [{ tradeCode: 'mason', deployed: 5 }] },
    ]);
  });

  it('counts the project of the request only', async () => {
    const first = await site({ mason: 5 });
    await site({ plumber: 8 });

    const counts = await headcount(first.projectId);

    expect(counts.total).toEqual({ deployed: 5 });
  });

  it('shows a transaction of another tenant nothing', async () => {
    const { projectId } = await site({ mason: 5 });

    const { rows } = await fixture.database.withScope(
      { tenantId: '99999999-9999-4999-8999-999999999999', projectId },
      (transaction) => new RosterRepository().readHeadcount(transaction),
    );

    expect(rows).toEqual([]);
  });

  it('still gives a transaction with no party bound no named row', async () => {
    const { projectId } = await site({ mason: 5 });

    const rows = await fixture.database.withScope(
      { tenantId: fixture.tenantId, projectId },
      (transaction) => transaction.select().from(projectPeople),
    );

    expect(rows).toEqual([]);
  });

  /** Runs as the function's owner, with a request's settings, on the database itself. */
  async function asDefiner<T>(projectId: string, work: (client: pg.PoolClient) => Promise<T>) {
    const client = await fixture.postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
        [fixture.tenantId, projectId],
      );
      await client.query('set local role pm_roster_definer');
      return await work(client);
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  it('gives the function owner no name', async () => {
    const { projectId } = await site({ mason: 5 });

    await expect(
      asDefiner(projectId, (client) => client.query('select full_name from worker')),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('holds the function owner to the project of the request', async () => {
    const first = await site({ mason: 5 });
    await site({ plumber: 8 });

    const { rows } = await asDefiner(first.projectId, (client) =>
      client.query<{ project_id: string }>('select project_id from project_person'),
    );

    expect(rows.map((row) => row.project_id)).toEqual(Array(5).fill(first.projectId));
  });
});
