import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PARTY_TYPE_CATALOGUE } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  DEMO_RESPONSIBILITIES,
  seedDemoResponsibility,
} from '../src/modules/platform/responsibility/index.js';
import { ResponsibilityRepository } from '../src/modules/platform/responsibility/responsibility.repository.js';
import { ResponsibilityService } from '../src/modules/platform/responsibility/responsibility.service.js';
import type { NewResponsibility } from '../src/modules/platform/responsibility/responsibility.model.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { MoneyGuard } from '../src/platform/money-guard/index.js';
import type { BlockerFixture, Company } from './support/blocker-fixture.js';
import { NOW, provisionBlockerFixture } from './support/blocker-fixture.js';
import {
  createNode,
  ctxA,
  PROJECT_A1,
  PROJECT_A2,
  TENANT_A,
} from './support/project-structure-fixture.js';

/** The responsibility matrix against a real database (design section 11, AC-RM-1 to 10 and 12). */
let f: BlockerFixture;
let service: ResponsibilityService;
let main: Company;
let consultant: Company;
let ceilings: Company;
let joinery: Company;
let outsider: Company;
let level3: { id: string; path: string };
/** A project has one work breakdown root. */
let work: { id: string };

const trade = async (code: string, status = 'active'): Promise<string> => {
  const id = randomUUID();
  await f.db.adminExec(
    `insert into trade (id, tenant_id, code, name_en, name_ar, status)
     values ($1, $2, $3, $3, $3, $4)`,
    [id, TENANT_A, code, status],
  );
  return id;
};

const participantOf = async (company: Company): Promise<string> => {
  const found = await f.db.postgres.adminPool.query(
    'select id from participants where organisation_id = $1 and project_id = $2',
    [company.orgId, PROJECT_A1],
  );
  return (found.rows[0] as { id: string }).id;
};

const create = (who: Company, input: NewResponsibility) =>
  f.as(who, (tx, viewer) => service.create(tx, viewer, input));
const list = async (who: Company) =>
  (await f.as(who, (tx, viewer) => service.list(tx, viewer, { limit: 100 }))).items;

/** A blocker holder row written by the main contractor. */
const holderRow = async (tradeId: string, holder: Company, lbsNodeId?: string) =>
  create(main, {
    kind: 'blocker_holder',
    tradeId,
    lbsNodeId,
    responsibleParticipantId: await participantOf(holder),
  });

const raiseBy = (who: Company, overrides: Record<string, unknown>) =>
  f.as(who, (tx, viewer) =>
    f.service.raise(tx, viewer, {
      ...f.raiseInput(who, who, { locationId: level3.id }),
      blockingOrgId: undefined,
      ...overrides,
    }),
  );

const holderOfBlocker = async (blockerId: string) =>
  (
    await f.db.postgres.adminPool.query(
      'select blocking_org_id, proxy_org_id from blockers where id = $1',
      [blockerId],
    )
  ).rows[0] as { blocking_org_id: string; proxy_org_id: string | null };

beforeAll(async () => {
  f = await provisionBlockerFixture();
  service = new ResponsibilityService({
    repository: new ResponsibilityRepository(),
    moneyGuard: new MoneyGuard({ warn: () => undefined }),
    audit: new AuditWriter(),
    clock: { now: () => NOW },
    logger: { info: () => undefined },
  });
  main = await f.company('main_contractor');
  consultant = await f.company('lead_consultant');
  ceilings = await f.company('domestic_subcontractor');
  joinery = await f.company('nominated_subcontractor');
  outsider = await f.company('commissioning_agent');
  level3 = await createNode(f.db.locations, ctxA, PROJECT_A1, f.towerA, 'building', 'L3');
  work = await createNode(f.db.wbs, ctxA, PROJECT_A1, null, 'project', 'P1');
  expect(PARTY_TYPE_CATALOGUE.domestic_subcontractor.defaultAccessMode).toBe('record_only');
});

afterAll(async () => {
  await f.db.postgres.stop();
});

describe('keeping the matrix', () => {
  it('lets the main contractor and the lead consultant write, and nobody else', async () => {
    const tradeId = await trade('writers');
    await expect(holderRow(tradeId, ceilings)).resolves.toMatchObject({
      responsibleOrgId: ceilings.orgId,
      status: 'active',
      rowVersion: 1,
    });
    await expect(
      create(consultant, {
        kind: 'default_reviewer',
        tradeId,
        responsibleParticipantId: await participantOf(consultant),
      }),
    ).resolves.toMatchObject({ kind: 'default_reviewer' });
    const attempt = async (who: Company) =>
      create(who, {
        kind: 'escalation_contact',
        tradeId,
        responsibleParticipantId: await participantOf(main),
      });
    await expect(attempt(outsider)).rejects.toMatchObject({ status: 403 });
  });

  it('allows one active row for a scope and place, even under a race', async () => {
    const tradeId = await trade('race');
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => holderRow(tradeId, ceilings)),
    );
    expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
    for (const one of results.filter((r) => r.status === 'rejected')) {
      expect(one.reason).toMatchObject({ code: 'RESPONSIBILITY_SCOPE_TAKEN', status: 422 });
    }
    // Another zone is another scope.
    await expect(holderRow(tradeId, joinery, level3.id)).resolves.toBeDefined();
  });

  it('gives a suspended editor no write', async () => {
    const paused = await f.company('main_contractor', { status: 'suspended' });
    const input = {
      kind: 'blocker_holder',
      tradeId: await trade('paused'),
      responsibleParticipantId: await participantOf(ceilings),
    } as const;
    await expect(create(paused, input)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('never routes a blocker to the company it blocks', async () => {
    const tradeId = await trade('self');
    await holderRow(tradeId, main);
    await expect(raiseBy(main, { tradeId })).rejects.toMatchObject({
      code: 'BLOCKER_HOLDER_UNRESOLVED',
    });
  });

  it('ignores a row on a removed zone or work package', async () => {
    const tradeId = await trade('removed_places');
    const zone = await createNode(f.db.locations, ctxA, PROJECT_A1, f.towerA, 'building', 'GONE');
    const pack = await createNode(f.db.wbs, ctxA, PROJECT_A1, work.id, 'package', 'GONE');
    await create(main, {
      kind: 'blocker_holder',
      tradeId,
      lbsNodeId: zone.id,
      responsibleParticipantId: await participantOf(ceilings),
    });
    await create(main, {
      kind: 'blocker_holder',
      wbsNodeId: pack.id,
      responsibleParticipantId: await participantOf(ceilings),
    });
    const resolve = () =>
      f.as(main, (tx) =>
        service.resolve(tx, PROJECT_A1, {
          kind: 'blocker_holder',
          tradeId,
          wbsNodeId: pack.id,
          lbsNodeId: zone.id,
        }),
      );
    expect((await resolve()).outcome).toBe('resolved');
    for (const [table, id] of [
      ['location_nodes', zone.id],
      ['wbs_nodes', pack.id],
    ]) {
      await f.db.adminExec(`update ${table} set deleted_at = now() where id = $1`, [id]);
    }
    expect((await resolve()).outcome).toBe('none');
  });

  it('refuses money in a retire reason and keeps the row', async () => {
    const tradeId = await trade('money_reason');
    const row = await holderRow(tradeId, ceilings);
    await expect(
      f.as(main, (tx, viewer) =>
        service.retire(tx, viewer, row.id, {
          reason: 'Owes AED 4,000 on the last claim',
          expectedRowVersion: row.rowVersion,
        }),
      ),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    const stored = (await list(main)).find((one) => one.id === row.id);
    expect(stored?.status).toBe('active');
  });

  it('answers a repeated source raise with its blocker, after the matrix moved on', async () => {
    const tradeId = await trade('repeat_source');
    const row = await holderRow(tradeId, ceilings);
    f.sources.register('snag', () => Promise.resolve({ discipline: null }));
    const source = { kind: 'meeting', refType: 'snag', refId: randomUUID() } as const;
    const first = await raiseBy(main, { tradeId, source });
    await f.as(main, (tx, viewer) =>
      service.retire(tx, viewer, row.id, { reason: 'Left site', expectedRowVersion: 1 }),
    );
    const again = await raiseBy(main, { tradeId, source });
    expect(again).toMatchObject({ blockerId: first.blockerId, created: false });
  });

  it('logs the routing of a raise, ids only', async () => {
    const tradeId = await trade('logged_route');
    await holderRow(tradeId, ceilings);
    const other = await f.company('domestic_subcontractor');
    await raiseBy(main, { tradeId, blockingOrgId: other.orgId });
    expect(f.logged.findLast((line) => 'routingSource' in line)).toMatchObject({
      routingSource: 'manual',
      matrixSuggestedOrgId: ceilings.orgId,
    });
  });

  it('refuses a second live row in the database itself, for a trade and for a package', async () => {
    const tradeId = await trade('index');
    const pack = await createNode(f.db.wbs, ctxA, PROJECT_A1, work.id, 'package', 'IX');
    const participant = await participantOf(ceilings);
    const insert = (scope: 'trade_id' | 'wbs_node_id', id: string, zone: string | null) =>
      f.db.adminExec(
        `insert into responsibility_rows
           (tenant_id, project_id, owner_org_id, kind, ${scope}, lbs_node_id,
            responsible_participant_id)
         values ($1, $2, $3, 'blocker_holder', $4, $5, $6)`,
        [TENANT_A, PROJECT_A1, main.orgId, id, zone, participant],
      );
    for (const [scope, id] of [
      ['trade_id', tradeId],
      ['wbs_node_id', pack.id],
    ] as const) {
      for (const zone of [null, level3.id]) {
        await insert(scope, id, zone);
        await expect(insert(scope, id, zone)).rejects.toThrow(/responsibility_rows_scope_uq/);
      }
    }
  });

  it('refuses a reference it cannot use and money in a note', async () => {
    const tradeId = await trade('refs');
    const participant = await participantOf(ceilings);
    const base = { kind: 'blocker_holder' as const, responsibleParticipantId: participant };
    await expect(create(main, { ...base, tradeId: randomUUID() })).rejects.toMatchObject({
      code: 'REFERENCE_INVALID',
    });
    await expect(
      create(main, { ...base, tradeId: await trade('gone', 'retired') }),
    ).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
    await expect(
      create(main, { ...base, tradeId, responsibleParticipantId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
    await expect(
      create(main, { ...base, tradeId, note: 'AED 5,000 per day' }),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
  });

  it('changes and retires with the version it read, and never again after', async () => {
    const row = await holderRow(await trade('life'), ceilings);
    const change = (expectedRowVersion: number) =>
      f.as(main, async (tx, viewer) =>
        service.change(tx, viewer, row.id, {
          responsibleParticipantId: await participantOf(joinery),
          expectedRowVersion,
        }),
      );
    await expect(change(9)).rejects.toMatchObject({ code: 'STALE_VERSION' });
    await expect(change(1)).resolves.toMatchObject({
      responsibleOrgId: joinery.orgId,
      rowVersion: 2,
    });
    const retire = () =>
      f.as(main, (tx, viewer) =>
        service.retire(tx, viewer, row.id, { reason: 'Replaced', expectedRowVersion: 2 }),
      );
    await expect(retire()).resolves.toMatchObject({ status: 'retired', retiredReason: 'Replaced' });
    await expect(retire()).rejects.toMatchObject({ code: 'RESPONSIBILITY_ROW_RETIRED' });
    await expect(
      f.db.adminExec('delete from responsibility_rows where id = $1', [row.id]),
    ).rejects.toThrow(/retire the row/);
  });

  it('shows a company that does not oversee only the rows that name it', async () => {
    const tradeId = await trade('privacy');
    const mine = await holderRow(tradeId, outsider);
    await holderRow(tradeId, joinery, level3.id);
    expect((await list(outsider)).map((row) => row.id)).toEqual([mine.id]);
    expect((await list(consultant)).length).toBeGreaterThan(1);
    await expect(
      f.as(outsider, (tx, viewer) =>
        service.suggest(tx, viewer, { kind: 'blocker_holder', tradeId }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('routing a raise', () => {
  it('takes the holder from the row of the trade at that place, with the main contractor as proxy', async () => {
    const tradeId = await trade('routing');
    await holderRow(tradeId, joinery);
    const floor = await holderRow(tradeId, ceilings, level3.id);
    const raised = await raiseBy(main, { tradeId });
    expect(raised.routing).toEqual({ source: 'matrix', rowId: floor.id });
    expect(await holderOfBlocker(raised.blockerId)).toEqual({
      blocking_org_id: ceilings.orgId,
      proxy_org_id: main.orgId,
    });
  });

  it('obeys the company the raiser names over the matrix', async () => {
    const tradeId = await trade('manual');
    await holderRow(tradeId, ceilings);
    const raised = await raiseBy(main, { tradeId, blockingOrgId: joinery.orgId });
    expect(raised.routing).toBeUndefined();
    expect((await holderOfBlocker(raised.blockerId)).blocking_org_id).toBe(joinery.orgId);
  });

  it('refuses to guess: nothing on record, or two companies of equal rank', async () => {
    await expect(raiseBy(main, { tradeId: await trade('empty') })).rejects.toMatchObject({
      code: 'BLOCKER_HOLDER_UNRESOLVED',
    });
    const tradeId = await trade('tied');
    const pack = await createNode(f.db.wbs, ctxA, PROJECT_A1, work.id, 'package', 'CL');
    const activity = await createNode(f.db.wbs, ctxA, PROJECT_A1, pack.id, 'activity', 'A1');
    await create(main, {
      kind: 'blocker_holder',
      wbsNodeId: pack.id,
      responsibleParticipantId: await participantOf(joinery),
    });
    // The package beats the trade row, so the activity now resolves to one company.
    await holderRow(tradeId, ceilings);
    const raised = await raiseBy(main, { tradeId, wbsNodeId: activity.id, locationId: undefined });
    expect((await holderOfBlocker(raised.blockerId)).blocking_org_id).toBe(joinery.orgId);
  });

  it.each(['suspended', 'removed'])('treats the row of a %s company as no row', async (status) => {
    const tradeId = await trade(`left_${status}`);
    const gone = await f.company('domestic_subcontractor');
    await holderRow(tradeId, gone);
    await f.db.adminExec('update participants set status = $1 where organisation_id = $2', [
      status,
      gone.orgId,
    ]);
    await expect(raiseBy(main, { tradeId })).rejects.toMatchObject({
      code: 'BLOCKER_HOLDER_UNRESOLVED',
    });
  });

  it('does not move an open blocker when a row changes', async () => {
    const tradeId = await trade('frozen');
    const row = await holderRow(tradeId, ceilings);
    const { blockerId } = await raiseBy(main, { tradeId });
    await f.as(main, async (tx, viewer) =>
      service.change(tx, viewer, row.id, {
        responsibleParticipantId: await participantOf(joinery),
        expectedRowVersion: 1,
      }),
    );
    expect((await holderOfBlocker(blockerId)).blocking_org_id).toBe(ceilings.orgId);
  });
});

describe('the demo matrix', () => {
  const seed = parse(
    readFileSync(
      new URL('../../../docs/design/demo-seed/12-provisional-responsibility.yaml', import.meta.url),
      'utf8',
    ),
  ) as {
    provisional_responsibility: {
      rows: { kind: string; work_package: string; organisation: string; status: string }[];
    };
  };

  it('is the rows of the seed file', () => {
    expect(DEMO_RESPONSIBILITIES).toEqual(
      seed.provisional_responsibility.rows.map((row) => [
        row.kind,
        row.work_package,
        row.organisation,
        row.status,
      ]),
    );
  });

  it('is written once, and then routes a raise', async () => {
    const references = [...new Set(DEMO_RESPONSIBILITIES.map(([, , company]) => company))];
    const contractor = await f.company('main_contractor', { projectId: PROJECT_A2 });
    const organisationIds = new Map([['gc-ironbark', contractor.orgId]]);
    for (const reference of references.filter((one) => one !== 'gc-ironbark')) {
      const company = await f.company('domestic_subcontractor', { projectId: PROJECT_A2 });
      organisationIds.set(reference, company.orgId);
    }
    const work = await createNode(f.db.wbs, ctxA, PROJECT_A2, null, 'project', 'DEMO');
    const packageIds = new Map<string, string>();
    for (const [index, reference] of [
      ...new Set(DEMO_RESPONSIBILITIES.map(([, workPackage]) => workPackage)),
    ].entries()) {
      const node = await createNode(f.db.wbs, ctxA, PROJECT_A2, work.id, 'package', `W${index}`);
      packageIds.set(reference, node.id);
    }
    const context = {
      tenantId: TENANT_A,
      projectId: PROJECT_A2,
      mainContractorOrgId: contractor.orgId,
      organisationIds,
      packageIds,
    };
    await seedDemoResponsibility(f.db.database, context);
    await seedDemoResponsibility(f.db.database, context);

    const { rows } = await f.db.postgres.adminPool.query(
      'select count(*)::int as rows from responsibility_rows where project_id = $1',
      [PROJECT_A2],
    );
    expect(rows).toEqual([{ rows: DEMO_RESPONSIBILITIES.length }]);
    const resolution = await f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A2, partyOrgId: contractor.orgId },
      (tx) =>
        service.resolve(tx, PROJECT_A2, {
          kind: 'blocker_holder',
          wbsNodeId: packageIds.get('wp-ceilings'),
        }),
    );
    expect(resolution.outcome).toBe('resolved');
    expect(resolution.rows[0]?.responsibleOrgId).toBe(
      organisationIds.get('dom-meadowlark-ceilings'),
    );
  });
});
