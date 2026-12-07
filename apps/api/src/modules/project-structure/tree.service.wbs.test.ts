import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ctx,
  OTHER_PROJECT,
  pathsOf as paths,
  PROJECT,
  setupTree,
} from '../../../test/support/tree-service-fixture.js';
import { uniqueViolation } from '../../../test/support/tenancy-fakes.js';

/** Depth of `/PRJ/3/3.2/3.2.1`. */
const ACTIVITY_DEPTH = 3;

describe('wbs tree', () => {
  let t: ReturnType<typeof setupTree>;
  beforeEach(() => {
    t = setupTree('wbs');
  });

  it('builds project > package > package > activity and keeps the cost code', async () => {
    const costCodeId = randomUUID();
    const root = await t.create(null, 'project', 'PRJ');
    const pkg = await t.create(root.id, 'package', '3');
    const sub = await t.create(pkg.id, 'package', '3.2');
    const activity = await t.create(sub.id, 'activity', '3.2.1', PROJECT, { costCodeId });

    expect(activity).toMatchObject({
      path: '/PRJ/3/3.2/3.2.1',
      depth: ACTIVITY_DEPTH,
      costCodeId,
      kind: 'wbs',
    });
  });

  it('allows only one root per project, and it must be the project node', async () => {
    await t.create(null, 'project', 'PRJ');

    await expect(t.create(null, 'project', 'PRJ2')).rejects.toMatchObject({
      reason: 'ROOT_EXISTS',
    });
    await expect(t.create(null, 'package', 'P')).rejects.toMatchObject({
      reason: 'NESTING_NOT_ALLOWED',
    });
    await expect(t.create(null, 'project', 'PRJ', OTHER_PROJECT)).resolves.toBeDefined();
  });

  it('maps a second live root caught by the database (wbs_nodes_project_root_live_uq) to ROOT_EXISTS (409)', async () => {
    vi.spyOn(t.store, 'insert').mockRejectedValueOnce(
      uniqueViolation('wbs_nodes_project_root_live_uq'),
    );

    await expect(t.create(null, 'project', 'PRJ')).rejects.toMatchObject({
      reason: 'ROOT_EXISTS',
      status: 409,
    });
  });

  it('refuses an activity directly under the project, and a package under an activity', async () => {
    const root = await t.create(null, 'project', 'PRJ');
    const pkg = await t.create(root.id, 'package', 'A');
    const activity = await t.create(pkg.id, 'activity', 'A.1');

    await expect(t.create(root.id, 'activity', 'X')).rejects.toMatchObject({
      reason: 'NESTING_NOT_ALLOWED',
    });
    await expect(t.create(activity.id, 'package', 'Y')).rejects.toMatchObject({
      reason: 'NESTING_NOT_ALLOWED',
    });
  });

  it('refuses to make a package a root, and to move the project node', async () => {
    const root = await t.create(null, 'project', 'PRJ');
    const pkg = await t.create(root.id, 'package', 'A');

    await expect(t.service.moveNode(ctx, pkg.id, { newParentId: null })).rejects.toMatchObject({
      reason: 'NESTING_NOT_ALLOWED',
    });
    await expect(t.service.moveNode(ctx, root.id, { newParentId: pkg.id })).rejects.toMatchObject({
      reason: 'CYCLE',
    });
  });

  it('moves a package with its activities between packages', async () => {
    const root = await t.create(null, 'project', 'PRJ');
    const a = await t.create(root.id, 'package', 'A');
    const b = await t.create(root.id, 'package', 'B');
    const sub = await t.create(a.id, 'package', 'A1');
    await t.create(sub.id, 'activity', 'A1.1');

    await t.service.moveNode(ctx, sub.id, { newParentId: b.id });

    expect(paths(await t.service.getSubtree(ctx, PROJECT, '/PRJ/B'))).toEqual([
      '/PRJ/B',
      '/PRJ/B/A1',
      '/PRJ/B/A1/A1.1',
    ]);
  });
});
