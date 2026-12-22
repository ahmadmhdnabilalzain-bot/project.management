import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import {
  createNode,
  ctxA,
  failureMessage,
  PROJECT_A1,
} from './support/project-structure-fixture.js';

/** Each protection of a raise on its own, so removing one fails a test. */
let f: BlockerFixture;
let main: Company;
let other: Company;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  other = await f.company('enabling_contractor');
});

afterAll(async () => {
  await f.db.postgres.stop();
});

const raise = (input: Parameters<BlockerFixture['service']['raise']>[2]) =>
  f.as(main, (tx, viewer) => f.service.raise(tx, viewer, input));

describe('raise guards', () => {
  it('refuses a caller of the port without blocker:create', async () => {
    await expect(
      f.as(main, (tx, viewer) => f.service.raise(tx, viewer, f.raiseInput(main, other)), {
        roles: [role('quantity_surveyor')],
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('accepts an activity and refuses any other kind of WBS node', async () => {
    const node = async (parent: string | null, type: string, code: string) =>
      (await createNode(f.db.wbs, ctxA, PROJECT_A1, parent, type, code)).id;
    const root = await node(null, 'project', 'P');
    const pack = await node(root, 'package', 'WP1');
    const activity = await node(pack, 'activity', 'A1');
    const at = (wbsNodeId: string) =>
      raise(f.raiseInput(main, other, { locationId: undefined, wbsNodeId }));

    await expect(at(activity)).resolves.toMatchObject({ created: true });
    await expect(at(pack)).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
    await expect(at(randomUUID())).rejects.toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('makes a second raise of one source wait for the first, then return it', async () => {
    f.sources.register('snag', () => Promise.resolve({ discipline: null }));
    const source = { kind: 'inspection', refType: 'snag', refId: randomUUID() } as const;
    const input = f.raiseInput(main, other, { source });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let inserted: () => void = () => undefined;
    const firstInserted = new Promise<void>((resolve) => (inserted = resolve));

    // The first transaction stays open after its insert, so the second runs into it.
    const first = f.as(main, async (tx, viewer) => {
      const raised = await f.service.raise(tx, viewer, input);
      inserted();
      await held;
      return raised;
    });
    await firstInserted;
    const second = raise(input);
    // Condition-based: release only once Postgres shows the second transaction waiting on a lock.
    await vi.waitFor(async () => {
      const { rows } = await f.db.postgres.adminPool.query<{ waiting: number }>(
        `select count(*)::int as waiting from pg_stat_activity
         where datname = current_database() and wait_event_type = 'Lock'`,
      );
      expect(rows[0]?.waiting).toBeGreaterThan(0);
    });
    release();

    const [one, two] = await Promise.all([first, second]);
    expect(two).toEqual({ blockerId: one.blockerId, ref: one.ref, created: false });
  });

  it('cannot register a GRT source before grt_blockers exists', () => {
    for (const type of ['submittal', 'rfi', 'drawing_revision', 'minutes_item'] as const) {
      expect(() => {
        f.sources.register(type, () => Promise.resolve({ discipline: null }));
      }).toThrow('GRT');
    }
  });
});

describe('the database', () => {
  it('refuses to change history even for the owner of the tables', async () => {
    const { blockerId } = await raise(f.raiseInput(main, other));

    expect(
      await failureMessage(
        f.db.adminExec(`update blocker_updates set note = 'x' where blocker_id = $1`, [blockerId]),
      ),
    ).toContain('is not allowed');
  });

  it('forces row security on both tables', async () => {
    const { rows } = await f.db.postgres.adminPool.query(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
       where relname in ('blockers', 'blocker_updates') and relkind = 'r' order by relname`,
    );

    expect(rows).toEqual([
      { relname: 'blocker_updates', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'blockers', relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });
});
