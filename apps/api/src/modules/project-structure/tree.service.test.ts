import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ctx,
  OTHER_PROJECT,
  pathsOf as paths,
  PROJECT,
  setupTree,
  versionOf,
} from '../../../test/support/tree-service-fixture.js';
import { foreignKeyViolation, uniqueViolation } from '../../../test/support/tenancy-fakes.js';

/** Depth of the unit in the five-level fixture site. */
const UNIT_DEPTH = 4;
const WRITES_IN_FIXTURE = 5;
const REORDERED_TO = 7;
const CHILD_DEPTHS = [1, 2, 3, 4];

describe('location tree', () => {
  let t: ReturnType<typeof setupTree>;
  beforeEach(() => {
    t = setupTree('location');
  });

  /** plot P > zone Z1 > building B1 > floor L1 > unit U1 */
  async function buildSite() {
    const plot = await t.create(null, 'plot', 'P');
    const zone = await t.create(plot.id, 'zone', 'Z1');
    const building = await t.create(zone.id, 'building', 'B1');
    const floor = await t.create(building.id, 'floor', 'L1');
    const unit = await t.create(floor.id, 'unit', 'U1');
    return { plot, zone, building, floor, unit };
  }

  it('creates nodes with materialised paths and depths', async () => {
    const { plot, unit } = await buildSite();

    expect(plot).toMatchObject({ path: '/P', depth: 0, parentId: null, kind: 'location' });
    expect(unit).toMatchObject({ path: '/P/Z1/B1/L1/U1', depth: UNIT_DEPTH });
  });

  it('rejects a node type the nesting rules forbid under its parent', async () => {
    const { plot } = await buildSite();

    await expect(t.create(plot.id, 'unit', 'U9')).rejects.toMatchObject({
      reason: 'NESTING_NOT_ALLOWED',
    });
    await expect(t.create(null, 'floor', 'L9')).rejects.toMatchObject({
      reason: 'NESTING_NOT_ALLOWED',
    });
  });

  it('rejects a WBS node type in the location tree', async () => {
    await expect(t.create(null, 'package', 'X')).rejects.toMatchObject({ reason: 'INVALID_INPUT' });
  });

  it('rejects a cost code on a location node', async () => {
    await expect(
      t.create(null, 'plot', 'P', PROJECT, { costCodeId: randomUUID() }),
    ).rejects.toMatchObject({ reason: 'INVALID_INPUT' });
  });

  it('rejects a duplicate code among siblings but allows it under another parent', async () => {
    const { zone, building } = await buildSite();

    await expect(t.create(zone.id, 'building', 'B1')).rejects.toMatchObject({
      reason: 'DUPLICATE_SIBLING_CODE',
    });
    const secondZone = await t.create(null, 'zone', 'Z2');
    await expect(t.create(secondZone.id, 'building', 'B1')).resolves.toMatchObject({
      path: '/Z2/B1',
    });
    await expect(t.create(building.id, 'floor', 'L1')).rejects.toMatchObject({
      reason: 'DUPLICATE_SIBLING_CODE',
    });
  });

  it('allows two roots of different codes (several plots)', async () => {
    await t.create(null, 'plot', 'P1');

    await expect(t.create(null, 'plot', 'P2')).resolves.toMatchObject({ depth: 0 });
  });

  it('rejects a parent from another project as not found', async () => {
    const foreign = await t.create(null, 'plot', 'P', OTHER_PROJECT);

    await expect(t.create(foreign.id, 'zone', 'Z1')).rejects.toMatchObject({
      reason: 'REFERENCE_INVALID',
    });
  });

  it('rejects an unknown project', async () => {
    await expect(t.create(null, 'plot', 'P', randomUUID())).rejects.toMatchObject({
      reason: 'PROJECT_NOT_FOUND',
    });
  });

  it('takes the per-project lock before every write', async () => {
    await buildSite();

    expect(t.store.lockCalls).toBe(WRITES_IN_FIXTURE);
  });

  describe('moveNode', () => {
    it('recomputes the path and depth of a 3-level subtree', async () => {
      const { plot, zone } = await buildSite();
      const otherPlot = await t.create(null, 'plot', 'Q');

      await t.service.moveNode(ctx, zone.id, { newParentId: otherPlot.id });

      expect(paths(await t.service.getSubtree(ctx, PROJECT, '/Q'))).toEqual([
        '/Q',
        '/Q/Z1',
        '/Q/Z1/B1',
        '/Q/Z1/B1/L1',
        '/Q/Z1/B1/L1/U1',
      ]);
      const moved = await t.service.getSubtree(ctx, PROJECT, '/Q/Z1');
      expect(moved.map((node) => node.depth)).toEqual(CHILD_DEPTHS);
      expect(await t.service.getSubtree(ctx, PROJECT, '/P/Z1')).toEqual([]);
      expect(paths(await t.service.getSubtree(ctx, PROJECT, plot.path))).toEqual(['/P']);
    });

    it('moves a subtree to the root level and shifts depth up', async () => {
      const { building } = await buildSite();

      await t.service.moveNode(ctx, building.id, { newParentId: null });

      const moved = await t.service.getSubtree(ctx, PROJECT, '/B1');
      expect(moved.map((node) => [node.path, node.depth])).toEqual([
        ['/B1', 0],
        ['/B1/L1', 1],
        ['/B1/L1/U1', 2],
      ]);
    });

    it('refuses a move under itself or a descendant', async () => {
      const { zone, building, floor } = await buildSite();

      await expect(
        t.service.moveNode(ctx, zone.id, { newParentId: zone.id }),
      ).rejects.toMatchObject({
        reason: 'CYCLE',
      });
      await expect(
        t.service.moveNode(ctx, zone.id, { newParentId: building.id }),
      ).rejects.toMatchObject({ reason: 'CYCLE' });
      await expect(
        t.service.moveNode(ctx, zone.id, { newParentId: floor.id }),
      ).rejects.toMatchObject({
        reason: 'CYCLE',
      });
    });

    it('refuses a move that breaks the nesting rules', async () => {
      const { plot, floor } = await buildSite();

      await expect(
        t.service.moveNode(ctx, floor.id, { newParentId: plot.id }),
      ).rejects.toMatchObject({
        reason: 'NESTING_NOT_ALLOWED',
      });
    });

    it('refuses a move onto a path a sibling already holds', async () => {
      const { zone } = await buildSite();
      const otherZone = await t.create(null, 'zone', 'Z2');
      await t.create(otherZone.id, 'building', 'B1');
      const building = (await t.service.listChildren(ctx, zone.id))[0];

      await expect(
        t.service.moveNode(ctx, building?.id ?? '', { newParentId: otherZone.id }),
      ).rejects.toMatchObject({ reason: 'DUPLICATE_SIBLING_CODE' });
    });

    it('refuses a parent from another project', async () => {
      const { zone } = await buildSite();
      const foreign = await t.create(null, 'plot', 'P', OTHER_PROJECT);

      await expect(
        t.service.moveNode(ctx, zone.id, { newParentId: foreign.id }),
      ).rejects.toMatchObject({
        reason: 'REFERENCE_INVALID',
      });
    });

    it('only reorders when the parent stays the same', async () => {
      const { zone } = await buildSite();

      const moved = await t.service.moveNode(ctx, zone.id, {
        newParentId: zone.parentId,
        sortOrder: REORDERED_TO,
      });

      expect(moved).toMatchObject({ path: '/P/Z1', sortOrder: REORDERED_TO });
    });
  });

  describe('renameNode', () => {
    it('rewrites the path of the node and its whole subtree when the code changes', async () => {
      const { zone } = await buildSite();

      const renamed = await t.service.renameNode(ctx, zone.id, { code: 'ZA' }, versionOf(zone));

      expect(renamed.path).toBe('/P/ZA');
      expect(paths(await t.service.getSubtree(ctx, PROJECT, '/P/ZA'))).toEqual([
        '/P/ZA',
        '/P/ZA/B1',
        '/P/ZA/B1/L1',
        '/P/ZA/B1/L1/U1',
      ]);
    });

    it('changes names without touching paths', async () => {
      const { zone, unit } = await buildSite();

      const renamed = await t.service.renameNode(
        ctx,
        zone.id,
        { nameEn: 'Zone One', nameAr: 'المنطقة 1' },
        versionOf(zone),
      );

      expect(renamed).toMatchObject({ path: '/P/Z1', nameEn: 'Zone One', nameAr: 'المنطقة 1' });
      const [leaf] = await t.service.getSubtree(ctx, PROJECT, unit.path);
      expect(leaf?.path).toBe('/P/Z1/B1/L1/U1');
    });

    it('refuses a code a sibling already uses', async () => {
      const { plot } = await buildSite();
      const sibling = await t.create(plot.id, 'zone', 'Z2');

      await expect(
        t.service.renameNode(ctx, sibling.id, { code: 'Z1' }, versionOf(sibling)),
      ).rejects.toMatchObject({
        reason: 'DUPLICATE_SIBLING_CODE',
      });
    });

    it('refuses an empty rename', async () => {
      const { zone } = await buildSite();

      await expect(t.service.renameNode(ctx, zone.id, {}, versionOf(zone))).rejects.toMatchObject({
        reason: 'INVALID_INPUT',
      });
    });
  });

  describe('archiveNode', () => {
    it('refuses to archive a node that still has children, and says so', async () => {
      const { zone } = await buildSite();

      await expect(t.service.archiveNode(ctx, zone.id)).rejects.toMatchObject({
        reason: 'HAS_CHILDREN',
      });
    });

    it('archives a leaf, which then disappears from reads and frees its code', async () => {
      const { floor, unit } = await buildSite();

      await t.service.archiveNode(ctx, unit.id);

      expect(await t.service.listChildren(ctx, floor.id)).toEqual([]);
      await expect(t.create(floor.id, 'unit', 'U1')).resolves.toMatchObject({ path: unit.path });
    });
  });

  describe('reads', () => {
    it('returns ancestors root first, excluding the node', async () => {
      const { unit } = await buildSite();

      expect(paths(await t.service.getAncestors(ctx, unit.id))).toEqual([
        '/P',
        '/P/Z1',
        '/P/Z1/B1',
        '/P/Z1/B1/L1',
      ]);
    });

    it('lists children and roots', async () => {
      const { plot } = await buildSite();

      expect(paths(await t.service.listChildren(ctx, plot.id))).toEqual(['/P/Z1']);
      expect(paths(await t.service.listRoots(ctx, PROJECT))).toEqual(['/P']);
    });

    it('rejects a malformed path', async () => {
      await expect(t.service.getSubtree(ctx, PROJECT, 'P/Z1')).rejects.toMatchObject({
        reason: 'INVALID_INPUT',
      });
    });

    it('reports an unknown node as not found', async () => {
      await expect(t.service.getAncestors(ctx, randomUUID())).rejects.toMatchObject({
        reason: 'NODE_NOT_FOUND',
      });
    });

    it('reports an unknown project as 404 NOT_FOUND instead of an empty subtree', async () => {
      await buildSite();

      await expect(t.service.getSubtree(ctx, randomUUID(), '/P')).rejects.toMatchObject({
        reason: 'PROJECT_NOT_FOUND',
        status: 404,
        code: 'NOT_FOUND',
      });
      await expect(t.service.getSubtree(ctx, PROJECT, '/NOPE')).resolves.toEqual([]);
    });
  });

  describe('database integrity errors the checks normally prevent', () => {
    it.each([
      ['location_nodes_project_path_live_uq', 'DUPLICATE_SIBLING_CODE', 409],
      ['location_nodes_project_fk', 'PROJECT_NOT_FOUND', 404],
    ])('maps %s to %s (%i) by constraint name', async (constraint, reason, status) => {
      const failure = constraint.endsWith('_fk')
        ? foreignKeyViolation(constraint)
        : uniqueViolation(constraint);
      vi.spyOn(t.store, 'insert').mockRejectedValueOnce(failure);

      await expect(t.create(null, 'plot', 'P')).rejects.toMatchObject({
        reason,
        status,
        cause: failure,
      });
    });

    it('lets a violation of any other constraint propagate untouched', async () => {
      const other = uniqueViolation('location_nodes_pkey');
      vi.spyOn(t.store, 'insert').mockRejectedValueOnce(other);

      await expect(t.create(null, 'plot', 'P')).rejects.toBe(other);
    });
  });

  it('logs structure changes with the actor', async () => {
    await t.create(null, 'plot', 'P');

    expect(t.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'location', path: '/P', actorUserId: ctx.actorUserId }),
      'Structure node created',
    );
  });
});
