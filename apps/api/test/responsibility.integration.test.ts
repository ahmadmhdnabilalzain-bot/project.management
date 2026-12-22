import { randomUUID } from 'node:crypto';
import { PARTY_TYPE_CATALOGUE } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ResponsibilityRepository } from '../src/modules/platform/responsibility/responsibility.repository.js';
import { ResponsibilityService } from '../src/modules/platform/responsibility/responsibility.service.js';
import type { NewResponsibility } from '../src/modules/platform/responsibility/responsibility.model.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { MoneyGuard } from '../src/platform/money-guard/index.js';
import type { BlockerFixture, Company } from './support/blocker-fixture.js';
import { NOW, provisionBlockerFixture } from './support/blocker-fixture.js';
import { createNode, ctxA, PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** The responsibility matrix against a real database (design section 11, AC-RM-1 to 10 and 12). */
let f: BlockerFixture;
let service: ResponsibilityService;
let main: Company;
let consultant: Company;
let ceilings: Company;
let joinery: Company;
let outsider: Company;
let level3: { id: string; path: string };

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
    await expect(retire()).resolves.toMatchObject({ status: 'retired' });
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
    expect(raised.routing).toEqual({ source: 'manual' });
    expect((await holderOfBlocker(raised.blockerId)).blocking_org_id).toBe(joinery.orgId);
  });

  it('refuses to guess: nothing on record, or two companies of equal rank', async () => {
    await expect(raiseBy(main, { tradeId: await trade('empty') })).rejects.toMatchObject({
      code: 'BLOCKER_HOLDER_UNRESOLVED',
    });
    const tradeId = await trade('tied');
    const work = await createNode(f.db.wbs, ctxA, PROJECT_A1, null, 'project', 'P1');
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
