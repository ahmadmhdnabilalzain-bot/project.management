import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoleAssignment } from '@pm/policy';
import { BlockerAccess } from '../src/modules/blockers/blocker.access.js';
import type { BlockerStep } from '../src/modules/blockers/blocker.lifecycle.rules.js';
import type { StepInput } from '../src/modules/blockers/blocker.lifecycle.service.js';
import { BlockerRepository } from '../src/modules/blockers/blocker.repository.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { createNode, ctxA, PROJECT_A1 } from './support/project-structure-fixture.js';

/** The guards of a life cycle step, each with a test that fails when it is removed. */
let f: BlockerFixture;
let main: Company;
let blocked: Company;
let blocking: Company;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  blocked = await f.company('enabling_contractor');
  blocking = await f.company('enabling_contractor');
});

afterAll(async () => {
  await f.db.postgres.stop();
});

const step = (who: Company, name: BlockerStep, input: StepInput, roles?: RoleAssignment[]) =>
  f.as(
    who,
    (tx, viewer) => f.lifecycle.apply(tx, viewer, name, input),
    roles === undefined ? {} : { roles },
  );

async function raised(overrides: Record<string, unknown> = {}, against = blocking) {
  const input = f.raiseInput(blocked, against, overrides);
  const { blockerId } = await f.as(blocked, (tx, viewer) => f.service.raise(tx, viewer, input));
  return blockerId;
}

describe('two writes at once', () => {
  it('lets one of four concurrent resolutions through', async () => {
    const blockerId = await raised();

    const results = await Promise.allSettled(
      [1, 2, 3, 4].map(() => step(blocking, 'resolve', { blockerId, expectedRowVersion: 1 })),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(
      results.flatMap((result) =>
        result.status === 'rejected' ? [(result.reason as { code: string }).code] : [],
      ),
    ).toEqual(['STALE_VERSION', 'STALE_VERSION', 'STALE_VERSION']);
  });

  it('holds the row it has read for a step', async () => {
    const blockerId = await raised();
    const repository = new BlockerRepository();

    await f.as(blocking, async (tx, viewer) => {
      const { visibility } = await new BlockerAccess(repository).authorise(tx, viewer);
      await repository.lockVisible(tx, PROJECT_A1, visibility, blockerId);

      await expect(
        f.db.postgres.adminPool.query('select id from blockers where id = $1 for update nowait', [
          blockerId,
        ]),
      ).rejects.toMatchObject({ code: '55P03' });
    });
  });

  it('writes no change over a version the caller did not read', async () => {
    const blockerId = await raised();
    const repository = new BlockerRepository();

    await expect(
      f.as(blocking, (tx) =>
        repository.change(
          tx,
          PROJECT_A1,
          { id: blockerId, rowVersion: 7 },
          { updatedBy: blocking.userId, updatedAt: new Date() },
        ),
      ),
    ).rejects.toMatchObject({ code: 'STALE_VERSION' });
  });
});

describe('seeing through one role, acting through another', () => {
  const reads = role('quantity_surveyor');
  const acts = (limit: Partial<RoleAssignment>) => [reads, role('project_manager', limit)];

  it.each([
    ['discipline', () => ({ disciplines: ['CIVIL'] }), () => ({ disciplines: ['MEP'] })],
    [
      'place',
      () => ({ locationPrefixes: ['/elsewhere'] }),
      () => ({ locationPrefixes: [f.towerAPath] }),
    ],
  ])('refuses a step outside the acting role %s', async (_name, outside, inside) => {
    const blockerId = await raised({ discipline: 'MEP' });
    const input = { blockerId, expectedRowVersion: 1 };

    await expect(step(blocking, 'resolve', input, acts(outside()))).rejects.toMatchObject({
      status: 403,
    });
    await expect(step(blocking, 'resolve', input, acts(inside()))).resolves.toMatchObject({
      status: 'resolved',
    });
  });

  it('asks for blocker:close to confirm', async () => {
    const blockerId = await raised();
    await step(blocking, 'resolve', { blockerId, expectedRowVersion: 1 });
    const input = { blockerId, expectedRowVersion: 2 };

    // A planner may edit a blocker and may not close one.
    await expect(step(blocked, 'confirm', input, [role('planner')])).rejects.toMatchObject({
      status: 403,
    });
    await expect(step(blocked, 'confirm', input)).resolves.toMatchObject({ status: 'closed' });
  });
});

describe('who and when', () => {
  it('lets the raiser escalate for a record-only blocked company', async () => {
    const supplier = await f.company('supplier');
    const input = f.raiseInput(supplier, blocking);
    const { blockerId } = await f.as(main, (tx, viewer) => f.service.raise(tx, viewer, input));

    await expect(
      step(main, 'escalate', { blockerId, expectedRowVersion: 1 }),
    ).resolves.toMatchObject({ escalationLevel: 1 });
  });

  it('refuses an expected clearing date in the past', async () => {
    const blockerId = await raised();

    await expect(
      step(blocking, 'acknowledge', {
        blockerId,
        expectedRowVersion: 1,
        expectedClearDate: '2026-12-21',
      }),
    ).rejects.toMatchObject({ fieldErrors: [{ path: 'expectedClearDate' }] });
  });

  it('lets those who see a blocker on a removed location still move it', async () => {
    const building = await createNode(f.db.locations, ctxA, PROJECT_A1, f.towerA, 'building', 'B9');
    const blockerId = await raised({ locationId: building.id });
    await f.db.adminExec(`update location_nodes set deleted_at = now() where id = $1`, [
      building.id,
    ]);
    const towerOnly = [role('project_manager', { locationPrefixes: [f.towerAPath] })];

    await expect(
      step(blocking, 'resolve', { blockerId, expectedRowVersion: 1 }, towerOnly),
    ).resolves.toMatchObject({ status: 'resolved' });
  });
});
