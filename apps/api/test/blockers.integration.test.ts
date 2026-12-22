import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Company } from './support/blocker-fixture.js';
import { type BlockerFixture, provisionBlockerFixture, role } from './support/blocker-fixture.js';
import {
  failureMessage,
  failureOf,
  PROJECT_A1,
  PROJECT_A2,
  TENANT_A,
} from './support/project-structure-fixture.js';

/** The blocker register against a real database: isolation, standing, raising (design section 9). */
let f: BlockerFixture;
let main: Company;
let subA: Company;
let subB: Company;
let outsider: Company;
let consultant: Company;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  // Companies with a login that do not oversee the project (subcontractors have none, L-061).
  subA = await f.company('enabling_contractor');
  subB = await f.company('design_subconsultant');
  outsider = await f.company('commissioning_agent');
  consultant = await f.company('lead_consultant');
});

afterAll(async () => {
  await f.db.postgres.stop();
});

const raise = (who: Company, input: Parameters<BlockerFixture['service']['raise']>[2]) =>
  f.as(who, (tx, viewer) => f.service.raise(tx, viewer, input));
const get = (who: Company, id: string) => f.as(who, (tx, viewer) => f.service.get(tx, viewer, id));
const listIds = async (who: Company) => {
  const page = await f.as(who, (tx, viewer) => f.service.list(tx, viewer, { limit: 100 }));
  return page.items.map((item) => item.id);
};

describe('who sees a blocker', () => {
  it('shows it to both parties, the main contractor and the consultant, and to nobody else', async () => {
    const { blockerId } = await raise(subA, f.raiseInput(subA, subB));

    for (const who of [subA, subB, main, consultant]) {
      expect(await listIds(who)).toContain(blockerId);
      expect((await get(who, blockerId)).id).toBe(blockerId);
    }
    expect(await listIds(outsider)).not.toContain(blockerId);
    await expect(get(outsider, blockerId)).rejects.toMatchObject({ status: 404 });
    await expect(get(outsider, randomUUID())).rejects.toMatchObject({ status: 404 });
    expect(
      await f.as(outsider, (tx, viewer) => f.service.canView(tx, viewer, [blockerId])),
    ).toEqual([]);
    expect(await f.as(subB, (tx, viewer) => f.service.canView(tx, viewer, [blockerId]))).toEqual([
      blockerId,
    ]);
  });

  it('keeps a location-limited user to their own tower', async () => {
    const tower = await raise(main, f.raiseInput(main, subB, { locationId: f.towerB }));
    const near = await raise(main, f.raiseInput(main, subB));
    const roles = [role('project_manager', { locationPrefixes: [f.towerAPath] })];

    const page = await f.as(main, (tx, viewer) => f.service.list(tx, viewer, { limit: 100 }), {
      roles,
    });

    expect(page.items.map((item) => item.id)).toContain(near.blockerId);
    expect(page.items.map((item) => item.id)).not.toContain(tower.blockerId);
    await expect(
      f.as(main, (tx, viewer) => f.service.get(tx, viewer, tower.blockerId), { roles }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('never crosses a project', async () => {
    const elsewhere = await f.company('main_contractor', { projectId: PROJECT_A2 });
    const { blockerId } = await raise(main, f.raiseInput(main, subB));

    await expect(
      f.as(elsewhere, (tx, viewer) => f.service.get(tx, viewer, blockerId), {
        projectId: PROJECT_A2,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('participation state (ruling section 15)', () => {
  it('lets a suspended company read and never write', async () => {
    const suspended = await f.company('enabling_contractor', { status: 'suspended' });
    const { blockerId } = await raise(main, f.raiseInput(suspended, subB));

    expect((await get(suspended, blockerId)).id).toBe(blockerId);
    await expect(raise(suspended, f.raiseInput(suspended, subB))).rejects.toMatchObject({
      status: 403,
    });
  });

  it.each(['removed', 'invited'] as const)(
    'hides the register from a %s company',
    async (status) => {
      const gone = await f.company('enabling_contractor', { status });

      await expect(listIds(gone)).rejects.toMatchObject({ status: 404 });
      await expect(raise(gone, f.raiseInput(gone, subB))).rejects.toMatchObject({ status: 404 });
    },
  );

  it('hides the register from a record-only company', async () => {
    const recordOnly = await f.company('supplier', { accessMode: 'record_only' });

    await expect(listIds(recordOnly)).rejects.toMatchObject({ status: 404 });
  });
});

describe('raising', () => {
  it('lets a company without oversight raise only for itself, without saying whether the other exists', async () => {
    const forOther = await failureOf(raise(subA, f.raiseInput(outsider, subB)));
    const forNobody = await failureOf(
      raise(subA, f.raiseInput(subA, subB, { blockedOrgId: randomUUID() })),
    );

    expect(forOther).toMatchObject({ status: 403 });
    expect(forNobody).toMatchObject({ status: 403, message: (forOther as Error).message });
  });

  it('names the main contractor as proxy for a company without a login', async () => {
    const supplier = await f.company('supplier', { accessMode: 'record_only' });

    const { blockerId } = await raise(main, f.raiseInput(main, supplier));

    const blocker = await get(main, blockerId);
    expect(blocker).toMatchObject({ proxyOrgId: main.orgId, causeClass: 'supplier' });
  });

  it('refuses a party that is not on the project, and a removed one', async () => {
    const removed = await f.company('supplier', { status: 'removed' });

    for (const blocking of [removed, { ...removed, orgId: randomUUID() }]) {
      await expect(raise(main, f.raiseInput(main, blocking))).rejects.toMatchObject({
        status: 422,
        code: 'REFERENCE_INVALID',
      });
    }
  });

  it('refuses money in the free text and stores nothing', async () => {
    const before = await listIds(main);

    await expect(
      raise(main, f.raiseInput(main, subB, { description: 'We lose AED 40,000 a week' })),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(await listIds(main)).toEqual(before);
  });

  it('refuses a needed-by date before today in Dubai, and accepts today', async () => {
    await expect(
      raise(main, f.raiseInput(main, subB, { neededBy: '2026-12-21' })),
    ).rejects.toThrow();
    await expect(
      raise(main, f.raiseInput(main, subB, { neededBy: '2026-12-22' })),
    ).resolves.toMatchObject({ created: true });
  });

  it('numbers each blocker, records the history and writes the audit event', async () => {
    const first = await raise(main, f.raiseInput(main, subB));
    const second = await raise(main, f.raiseInput(main, subB));

    expect(first.ref).toMatch(/^BLK-MT1-\d+/);
    expect(second.ref).not.toBe(first.ref);
    const { rows } = await f.db.postgres.adminPool.query(
      `select (select count(*)::int from blocker_updates where blocker_id = $1 and kind = 'raised') as history,
              (select count(*)::int from audit_event where record_id = $1 and action = 'blocker.raised') as audits`,
      [first.blockerId],
    );
    expect(rows[0]).toEqual({ history: 1, audits: 1 });
  });

  it('returns the same blocker for a repeated clientId, and refuses a reused one', async () => {
    const clientId = randomUUID();
    const input = f.raiseInput(main, subB, { clientId });

    const first = await raise(main, input);
    const again = await raise(main, input);

    expect(again).toEqual({ ...first, created: false });
    await expect(raise(main, { ...input, neededBy: '2027-02-01' })).rejects.toMatchObject({
      code: 'CLIENT_ID_REUSED',
    });
  });

  it('keeps one open blocker per source when twenty raises arrive together', async () => {
    f.sources.register('rfi', async () => true);
    const source = { kind: 'meeting', refType: 'rfi', refId: randomUUID() } as const;

    const results = await Promise.all(
      Array.from({ length: 20 }, () => raise(main, f.raiseInput(main, subB, { source }))),
    );

    expect(new Set(results.map((result) => result.blockerId)).size).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
  });

  it('answers a hidden collision exactly like a source that cannot be seen', async () => {
    f.sources.register('submittal', async () => true);
    const source = { kind: 'manual', refType: 'submittal', refId: randomUUID() } as const;
    const towerUser = [role('project_manager', { locationPrefixes: [f.towerAPath] })];
    // The same key already holds a blocker in a tower this user cannot see.
    await raise(main, f.raiseInput(main, subB, { source, locationId: f.towerB }));

    const hidden = await failureOf(
      f.as(
        main,
        (tx, viewer) => f.service.raise(tx, viewer, f.raiseInput(main, subB, { source })),
        {
          roles: towerUser,
        },
      ),
    );
    const unknown = await failureOf(
      raise(main, f.raiseInput(main, subB, { source: { ...source, refType: 'snag' } })),
    );

    expect(hidden).toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
    expect((hidden as Error).message).toBe((unknown as Error).message);
    expect(f.logged).toContainEqual(
      expect.objectContaining({ reason: 'BLOCKER_SOURCE_COLLISION_HIDDEN' }),
    );
  });
});

describe('the database holds the history', () => {
  it('lets the application neither delete a blocker nor change its history', async () => {
    const { blockerId } = await raise(main, f.raiseInput(main, subB));
    const scoped = (statement: string) =>
      f.db.database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, async (tx) => {
        await tx.execute(sql.raw(statement));
      });

    expect(
      await failureMessage(scoped(`delete from blockers where id = '${blockerId}'`)),
    ).toContain('permission denied');
    expect(await failureMessage(scoped(`update blocker_updates set note = 'x'`))).toContain(
      'permission denied',
    );
    expect(
      await failureMessage(
        f.db.adminExec(`delete from blocker_updates where blocker_id = $1`, [blockerId]),
      ),
    ).toContain('is not allowed');
  });
});
