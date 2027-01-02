/**
 * Frozen progress reports (M04-7a, AC-16) behind real sessions: the principal of every request is
 * built by `SessionPrincipalSource`, once for every company around a project.
 */
import { randomUUID } from 'node:crypto';
import {
  frozenReportsSchema,
  type ProgressReportDetail,
  progressReportDetailSchema,
  progressReportListSchema,
} from '@pm/contracts';
import { addDays } from '@pm/progress';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProgressReportRepository } from '../src/modules/progress/reports/report.repository.js';
import { SeriesRepository } from '../src/modules/progress/series/series.repository.js';
import { snapshotHash } from '../src/modules/progress/reports/snapshot.js';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  type CastKey,
  NODES,
  OTHER_PROJECT,
  PROJECT,
  type PlanWorld,
  startPlanWorld,
  TENANT,
} from './support/plan-world.js';
import { Browser, ORIGIN } from './support/auth-session-harness.js';
import { seatsOn } from './support/seats.js';
import { planTheWorld } from './support/walk-plan.js';

let world: PlanWorld;
type Who = CastKey | 'projectManager' | 'wholeResident';
const browsers = new Map<Who, Browser>();
const today = dubaiDateOf(new Date());
const earlier = addDays(today, -7);
let beforeWeights: { statusCode: number; body: string };

const browserOf = (who: Who): Browser => {
  const browser = browsers.get(who) ?? world.members[who as CastKey].browser;
  return browser;
};

const url = (path: string) => `/api/v1/projects/${PROJECT}/${path}`;
const post = (who: Who, path: string, body: object, headers: Record<string, string> = {}) =>
  browserOf(who).request(
    'POST',
    url(path),
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"`, ...headers },
    undefined,
    body,
  );
const get = (who: Who, path: string) => browserOf(who).request('GET', url(path));

const freeze = (who: Who, body: object = {}, headers: Record<string, string> = {}) =>
  post(
    who,
    'progress-reports',
    {
      profileKeys: ['generic.developer_monthly'],
      periodStart: addDays(today, -30),
      dataDate: today,
      ...body,
    },
    headers,
  );

const codeOf = (response: { json: () => unknown }) => (response.json() as { code: string }).code;

async function read(id: string, who: Who = 'developer'): Promise<ProgressReportDetail> {
  const response = await get(who, `progress-reports/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return progressReportDetailSchema.parse(response.json());
}

const nodeOf = (report: ProgressReportDetail, id: string) =>
  report.snapshot.nodes.find((node) => node.wbsNodeId === id);

async function claim(
  asOfDate: string,
  manualBp: number,
  wbsNodeId: string = NODES.a1,
): Promise<void> {
  const claimed = await post('planner', 'progress/entries', {
    wbsNodeId,
    asOfDate,
    manualBp,
    correctionReason: 'Measured again on site',
  });
  expect(claimed.statusCode, claimed.body).toBe(201);
  const { id, rowVersion } = claimed.json<{ id: string; rowVersion: number }>();
  const decided = await post(
    'wholeResident',
    `progress/entries/${id}/verifications`,
    { status: 'accepted' },
    { 'if-match': `"${String(rowVersion)}"` },
  );
  expect(decided.statusCode, decided.body).toBe(201);
}

beforeAll(async () => {
  world = await startPlanWorld();
  for (const node of [NODES.a1, NODES.a2]) {
    await world.run(
      `insert into wbs_progress_config
         (tenant_id, project_id, wbs_node_id, progress_method, responsible_org_id, created_by)
       values ($1, $2, $3, 'manual_percent', $4, $5)`,
      [TENANT, PROJECT, node, world.members.planner.organisationId, world.members.planner.userId],
    );
  }
  const people = seatsOn((text, values) => world.run(text, values), TENANT);
  const signIn = async (who: Who, subject: string) => {
    const browser = new Browser(world.app);
    await browser.signIn(subject);
    browsers.set(who, browser);
  };
  const manager = await people.colleague(PROJECT, world.members.planner, 'project_manager');
  await signIn('projectManager', manager.subject);
  const resident = await people.colleague(PROJECT, world.members.resident, 'resident_engineer');
  await world.run(
    `update project_member_roles r set abac_conditions = '{"disciplines":"all","locations":"all"}'
       from project_members m where m.id = r.project_member_id and m.user_id = $1`,
    [resident.userId],
  );
  await signIn('wholeResident', resident.subject);
  beforeWeights = await freeze('planner');
  await planTheWorld(world, { start: addDays(today, -60), finish: addDays(today, 60) });
}, 180_000);

afterAll(async () => {
  await world.stop();
});

describe('freezing a period (AC-16)', () => {
  let first: string;

  it('is refused while no weight set is active', () => {
    expect(beforeWeights.statusCode, beforeWeights.body).toBe(422);
    expect(JSON.parse(beforeWeights.body)).toMatchObject({ code: 'PROGRESS_REPORT_NOT_READY' });
  });

  // Claims, weights and milestones must come from one state of the database.
  it('reads what it seals in a repeatable-read transaction', async () => {
    const snapshot = vi.spyOn(world.database, 'withScopeSnapshot');

    await freeze('planner', { periodStart: addDays(today, -2), dataDate: addDays(today, -1) });

    expect(snapshot).toHaveBeenCalledOnce();
    snapshot.mockRestore();
    await expect(
      world.database.withScopeSnapshot({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
        const level = await tx.execute('show transaction_isolation');
        const access = await tx.execute('show transaction_read_only');
        return [...level.rows, ...access.rows];
      }),
    ).resolves.toEqual([
      { transaction_isolation: 'repeatable read' },
      { transaction_read_only: 'on' },
    ]);
  });

  it('seals one snapshot and one report per profile, and a replay adds nothing', async () => {
    await claim(today, 5000);
    const key = { 'idempotency-key': `"${randomUUID()}"` };
    const body = { profileKeys: ['generic.developer_monthly', 'dxb.dm.periodic_inspection'] };

    const response = await freeze('planner', body, key);
    expect(response.statusCode, response.body).toBe(201);
    const { data } = frozenReportsSchema.parse(response.json());
    const gathered = vi.spyOn(world.database, 'withScopeSnapshot');
    const replay = await freeze('planner', body, key);

    expect(replay.json()).toEqual(response.json());
    // Answered from the key, before anything is gathered again.
    expect(gathered).not.toHaveBeenCalled();
    gathered.mockRestore();
    expect(data.map((report) => report.number)).toEqual(['PRG-TWR-0002', 'PRG-TWR-0003']);
    expect(new Set(data.map((report) => report.snapshotHash)).size).toBe(1);
    const listed = await get('developer', 'progress-reports');
    expect(progressReportListSchema.parse(listed.json()).data).toHaveLength(3);
    await expect(world.run('select count(*)::int as n from progress_snapshot')).resolves.toEqual([
      { n: 2 },
    ]);
    first = data[0]?.id ?? '';
  });

  it('holds the figures, the weekly curve and the milestones of the cut-off', async () => {
    const report = await read(first);

    // Half of A1, which weighs 30% of the project.
    expect(nodeOf(report, NODES.root)).toMatchObject({ claimedBp: 1500, certifiedBp: 1500 });
    expect(nodeOf(report, NODES.a1)).toMatchObject({
      path: 'ROOT/A/A1',
      method: 'manual_percent',
      responsibleOrgId: world.members.planner.organisationId,
      claimedBp: 5000,
      certifiedBp: 5000,
    });
    const week = report.snapshot.points.find(
      (point) => point.scopeNodeId === NODES.root && point.weekEnding === today,
    );
    expect(week).toMatchObject({ claimedBp: 1500, certifiedBp: 1500 });
    expect(report.snapshot.sections.milestones).toEqual([]);
    expect(report.snapshot.sections.certifiedAfterDataDate).toEqual([]);
  });

  it('can be checked: the stored rows give the sealed hash again', async () => {
    const report = await read(first);

    expect(snapshotHash(report.snapshot)).toBe(report.snapshotHash);
  });

  it('does not move when the ledger moves on', async () => {
    const before = await read(first);
    await claim(today, 8000);

    await expect(read(first)).resolves.toEqual(before);
  });

  it('counts for a past data date what was claimed by then and decided by today', async () => {
    await claim(earlier, 2000);

    const response = await freeze('projectManager', {
      periodStart: addDays(today, -37),
      dataDate: earlier,
    });

    expect(response.statusCode, response.body).toBe(201);
    const [report] = frozenReportsSchema.parse(response.json()).data;
    const detail = await read(report?.id ?? '');
    expect(nodeOf(detail, NODES.a1)).toMatchObject({ claimedBp: 2000, certifiedBp: 2000 });
    // Decided today, after the data date: the curve ends on the tree's figures, with a note.
    const { claimedBp, certifiedBp } = nodeOf(detail, NODES.root) ?? {};
    const last = detail.snapshot.points.find(
      (point) => point.scopeNodeId === NODES.root && point.weekEnding === earlier,
    );
    expect(certifiedBp).toBe(600);
    expect(last).toMatchObject({ claimedBp, certifiedBp });
    expect(detail.snapshot.sections.certifiedAfterDataDate).toEqual([NODES.a1]);
  });

  it('seals a curve that agrees with the tree while the stored series lags behind', async () => {
    // What the consumer has not applied yet: a row that still says nothing was done.
    await world.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
      new SeriesRepository().save(
        tx,
        { tenantId: TENANT, projectId: PROJECT, wbsNodeId: NODES.a1 },
        { claimed: [], certified: [] },
      ),
    );

    const response = await freeze('planner', { periodStart: addDays(today, -6) });

    expect(response.statusCode, response.body).toBe(201);
    const [report] = frozenReportsSchema.parse(response.json()).data;
    const detail = await read(report?.id ?? '');
    const week = detail.snapshot.points.find(
      (point) => point.scopeNodeId === NODES.root && point.weekEnding === today,
    );
    const { claimedBp, certifiedBp } = nodeOf(detail, NODES.root) ?? {};
    expect(claimedBp).toBeGreaterThan(0);
    expect(week).toMatchObject({ claimedBp, certifiedBp });
  });

  it('leaves out a certificate given after the data date', async () => {
    const planned = { kind: 'contractual', nameEn: 'Slab', plannedDate: addDays(today, -10) };
    const created = await post('planner', 'milestones', { ...planned, code: 'M1' });
    expect(created.statusCode, created.body).toBe(201);
    const certified = await post(
      'wholeResident',
      `milestones/${created.json<{ id: string }>().id}/certify`,
      { certifiedDate: today },
      { 'if-match': '"1"' },
    );
    expect(certified.statusCode, certified.body).toBe(200);

    const response = await freeze('planner', {
      periodStart: addDays(today, -30),
      dataDate: addDays(today, -2),
    });

    expect(response.statusCode, response.body).toBe(201);
    const [report] = frozenReportsSchema.parse(response.json()).data;
    const detail = await read(report?.id ?? '');
    expect(detail.snapshot.sections.milestones).toMatchObject([
      { code: 'M1', certifiedDate: null, status: 'overdue' },
    ]);
  });

  it('refuses the same profile and period twice, and seals nothing for it', async () => {
    const response = await freeze('planner');

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('PROGRESS_REPORT_EXISTS');
    await expect(world.run('select count(*)::int as n from progress_snapshot')).resolves.toEqual([
      { n: 5 },
    ]);
  });

  it.each([
    ['a data date after today', { dataDate: addDays(today, 1) }],
    ['a period that starts after its data date', { periodStart: addDays(today, 1) }],
  ])('refuses %s', async (_, body) => {
    const response = await freeze('planner', body);

    expect(response.statusCode, response.body).toBe(400);
  });
});

describe('who freezes and who reads', () => {
  it.each([
    ['projectManager', 200],
    ['planner', 200],
    ['developer', 200],
    ['wholeResident', 200],
    // Not a main contractor: the record of the whole project is not theirs.
    ['otherPlanner', 404],
    ['consultantLead', 404],
  ] as const)('answers the %s', async (who, status) => {
    const response = await get(who, 'progress-reports');

    expect(response.statusCode, response.body).toBe(status);
  });

  it.each([
    ['developer', 403],
    ['wholeResident', 403],
    ['otherPlanner', 404],
  ] as const)('does not let the %s freeze', async (who, status) => {
    const response = await freeze(who, { periodStart: addDays(today, -3) });

    expect(response.statusCode, response.body).toBe(status);
  });

  it('does not tell a person who is not on the project that it exists', async () => {
    const person = await seatsOn((text, values) => world.run(text, values), TENANT).seat(
      OTHER_PROJECT,
    );
    const outsider = new Browser(world.app);
    await outsider.signIn(person.subject);

    const response = await outsider.request('GET', url('progress-reports'));

    expect(response.statusCode, response.body).toBe(404);
  });

  it('wants a session', async () => {
    const response = await world.app.app.inject({
      method: 'GET',
      url: url('progress-reports'),
      headers: { 'x-request-id': randomUUID() },
    });

    expect(response.statusCode, response.body).toBe(401);
  });

  it('answers a report it does not have with "not found"', async () => {
    const response = await get('developer', `progress-reports/${randomUUID()}`);

    expect(response.statusCode, response.body).toBe(404);
  });
});

describe('what a report frozen for a past date holds', () => {
  // The activity runs from 60 days ago to 60 days ahead, and nothing was done on it until today.
  it('forecasts a milestone from the work and the plan of the data date', async () => {
    const created = await post('planner', 'milestones', {
      kind: 'contractual',
      code: 'M2',
      nameEn: 'Roof',
      plannedDate: addDays(today, 60),
      activityIds: [NODES.a2],
    });
    expect(created.statusCode, created.body).toBe(201);
    await claim(today, 10_000, NODES.a2);

    const response = await freeze('planner', {
      periodStart: addDays(today, -45),
      dataDate: addDays(today, -30),
    });

    expect(response.statusCode, response.body).toBe(201);
    const [report] = frozenReportsSchema.parse(response.json()).data;
    const detail = await read(report?.id ?? '');
    const roof = detail.snapshot.sections.milestones.find((item) => item.code === 'M2');
    // A quarter of the time had passed with nothing done: about a month late. Today's claim would
    // say on time, and today's plan with the old claim two months late.
    expect(roof?.forecastDate?.localeCompare(addDays(today, 70))).toBeGreaterThan(0);
    expect(roof?.forecastDate?.localeCompare(addDays(today, 105))).toBeLessThan(0);
  });

  it('marks a snapshot with the transaction that wrote it, whatever the writer says', async () => {
    const scope = { tenantId: TENANT, projectId: PROJECT };
    const rollback = new Error('Read only for the test.');
    let own: unknown;

    await expect(
      world.database.withScope(scope, async (tx) => {
        const written = await tx.execute(`
          insert into progress_snapshot
            (tenant_id, project_id, data_date, cutoff_at, snapshot_hash, weight_set_version,
             created_by, created_txid)
          select tenant_id, project_id, data_date, cutoff_at, snapshot_hash, weight_set_version,
                 created_by, 1
            from progress_snapshot limit 1
          returning created_txid = txid_current() as own`);
        own = written.rows;
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(own).toEqual([{ own: true }]);
  });
});

describe('the limits of the list and the project', () => {
  it('refuses a freeze that would take the project past 500 reports', async () => {
    await world.run(
      `insert into progress_report
         (tenant_id, project_id, number, profile_key, period_start, period_end, revision_no,
          snapshot_id, created_by)
       select tenant_id, project_id, 'FILL-' || n, profile_key, period_start, period_end, n + 1,
              snapshot_id, created_by
         from (select * from progress_report limit 1) r,
              generate_series(1, 499 - (select count(*) from progress_report)) n`,
    );

    const response = await freeze('planner', {
      profileKeys: ['generic.developer_monthly', 'dxb.dm.periodic_inspection'],
      periodStart: addDays(today, -5),
    });

    expect(response.statusCode, response.body).toBe(400);
    await world.run(`delete from progress_report where number like 'FILL-%'`);
  });

  // Both counts are read before either freeze has written, unless the project is locked first.
  it('keeps the limit when two freezes arrive together', async () => {
    const count = Reflect.get<ProgressReportRepository, 'count'>(
      ProgressReportRepository.prototype,
      'count',
    );
    const [row] = await world.run('select count(*)::int as n from progress_report');
    const room = 500 - (row as { n: number }).n - 1;
    const counted = vi
      .spyOn(ProgressReportRepository.prototype, 'count')
      .mockImplementation(async function (this: ProgressReportRepository, ...args) {
        const stored = await count.apply(this, args);
        await new Promise((resolve) => setTimeout(resolve, 500));
        return stored + room;
      });

    const both = await Promise.all(
      [-11, -13].map((start) =>
        freeze('planner', {
          profileKeys: ['generic.developer_monthly'],
          periodStart: addDays(today, start),
        }),
      ),
    );

    counted.mockRestore();
    expect(both.map((response) => response.statusCode).sort()).toEqual([201, 400]);
  });

  it('says so when the project has no main contractor', async () => {
    const change = (from: string, to: string) =>
      world.run(`update participants set party_type = $2 where party_type = $1`, [from, to]);
    await change('main_contractor', 'enabling_contractor');

    const response = await get('developer', 'progress-reports');
    await change('enabling_contractor', 'main_contractor');

    expect(response.statusCode, response.body).toBe(422);
    expect(codeOf(response)).toBe('PROGRESS_NO_MAIN_CONTRACTOR');
  });
});

describe('a sealed snapshot', () => {
  const TABLES = [
    'progress_snapshot',
    'progress_snapshot_node',
    'progress_snapshot_point',
    'progress_snapshot_section',
  ] as const;

  // The owner of the tables, whom no grant stops: the triggers do.
  it.each(TABLES)('refuses every change to %s, for any role', async (table) => {
    await expect(world.run(`update ${table} set tenant_id = tenant_id`)).rejects.toThrow(/sealed/);
    await expect(world.run(`delete from ${table}`)).rejects.toThrow(/sealed/);
    // Named, so that a child table's trigger under CASCADE cannot stand in for this one.
    await expect(world.run(`truncate ${table} cascade`)).rejects.toThrow(`TRUNCATE of ${table} is`);
  });

  it.each(TABLES.slice(1))('takes no later row in %s', async (table) => {
    await expect(world.run(`insert into ${table} select * from ${table} limit 1`)).rejects.toThrow(
      /sealed/,
    );
  });

  it('is not the application’s to change either', async () => {
    await expect(
      world.run(
        `select has_table_privilege('pm_app', t, 'UPDATE, DELETE, TRUNCATE') as may
           from unnest($1::text[]) t`,
        [[...TABLES, 'progress_report']],
      ),
    ).resolves.toEqual(Array.from({ length: 5 }, () => ({ may: false })));
  });
});

describe('who and what a report is about (M04-8a)', () => {
  it('seals the project and the appointed companies into the hash, without subcontractors', async () => {
    const people = seatsOn((text, values) => world.run(text, values), TENANT);
    const subcontractor = await people.organisation('Sub');
    await world.run(
      `insert into participants
         (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
      [TENANT, PROJECT, subcontractor],
    );
    const response = await freeze('planner', { periodStart: addDays(today, -29) });
    expect(response.statusCode, response.body).toBe(201);
    const [frozen] = frozenReportsSchema.parse(response.json()).data;

    const report = await read(frozen?.id ?? '');
    const { identity } = report.snapshot.sections;

    expect(identity?.project.name).not.toBe('');
    const types = identity?.parties.map((party) => party.partyType);
    expect(types).toEqual(expect.arrayContaining(['developer', 'main_contractor']));
    expect(identity?.parties.map((p) => p.organisationId)).not.toContain(subcontractor);
    expect(snapshotHash(report.snapshot)).toBe(report.snapshotHash);
    expect(report.profileVersion).toBe(1);
    expect(report.verificationStatus).toBe('template_pending');
    expect(report.missingFields).toContainEqual({ field: 'daily_report', required: false });
  });

  it('keeps the names as they were when the report was sealed', async () => {
    const { data } = progressReportListSchema.parse(
      (await get('developer', 'progress-reports')).json(),
    );
    const id = data[0]?.id ?? '';
    const before = (await read(id)).snapshot.sections.identity;
    await world.run(`update projects set name = 'Renamed since' where id = $1`, [PROJECT]);

    expect((await read(id)).snapshot.sections.identity).toEqual(before);
  });

  it('seals the official references, which a later change does not move (M04-9a)', async () => {
    await world.run(
      `update projects set plot_number = '613-123', permit_reference = 'BP-1' where id = $1`,
      [PROJECT],
    );
    const response = await freeze('planner', { periodStart: addDays(today, -28) });
    expect(response.statusCode, response.body).toBe(201);
    const id = frozenReportsSchema.parse(response.json()).data[0]?.id ?? '';
    await world.run(`update projects set plot_number = '999' where id = $1`, [PROJECT]);

    const report = await read(id);

    expect(report.snapshot.sections.identity?.project).toMatchObject({
      plotNumber: '613-123',
      area: null,
      permitReference: 'BP-1',
      registrationReference: null,
    });
    expect(snapshotHash(report.snapshot)).toBe(report.snapshotHash);
  });
});
