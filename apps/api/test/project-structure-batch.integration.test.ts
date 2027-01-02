/** Creating and renaming many nodes at once (the file import): the rules are those of one node. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlannedNode, TreeService } from '../src/modules/project-structure/tree.service.js';
import {
  createNode,
  ctxA,
  PROJECT_A1,
  PROJECT_A2,
  provisionProjectStructureFixture,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

let fixture: ProjectStructureFixture;
let locations: TreeService;

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  ({ locations } = fixture);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const planned = (nodeType: string, code: string, parentId: string | null = null): PlannedNode => ({
  id: randomUUID(),
  parentId,
  nodeType,
  code,
  nameEn: `Name ${code}`,
  nameAr: null,
  sortOrder: 0,
  costCodeId: null,
});

const createMany = (project: string, nodes: readonly PlannedNode[]) =>
  fixture.database.withTenant(ctxA.tenantId, (tx) =>
    locations.createManyIn(tx, ctxA, project, nodes),
  );

const paths = async (project: string) =>
  (await locations.listRoots(ctxA, project)).length === 0
    ? []
    : (
        await fixture.postgres.adminPool.query<{ path: string }>(
          'select path from location_nodes where project_id = $1 order by path',
          [project],
        )
      ).rows.map((row) => row.path);

describe('createManyIn', () => {
  it('creates parents and children together, under new and existing nodes', async () => {
    const existing = await createNode(locations, ctxA, PROJECT_A1, null, 'plot', 'OLD');
    const plot = planned('plot', 'P');
    const building = planned('building', 'B1', plot.id);

    const made = await createMany(PROJECT_A1, [
      plot,
      building,
      planned('floor', 'L1', building.id),
      planned('building', 'B2', existing.id),
    ]);

    expect(made.map((node) => node.path)).toEqual(['/P', '/P/B1', '/P/B1/L1', '/OLD/B2']);
    expect(await paths(PROJECT_A1)).toEqual(['/OLD', '/OLD/B2', '/P', '/P/B1', '/P/B1/L1']);
  });

  it.each([
    [
      'a code a sibling has',
      () => [planned('plot', 'X'), planned('plot', 'X')],
      'DUPLICATE_SIBLING_CODE',
    ],
    [
      'a type under a parent that does not take it',
      () => {
        const floor = planned('floor', 'F');
        return [floor, planned('plot', 'P', floor.id)];
      },
      'NESTING_NOT_ALLOWED',
    ],
    [
      'a parent that does not exist',
      () => [planned('zone', 'Z', randomUUID())],
      'REFERENCE_INVALID',
    ],
    [
      'a child given before its parent',
      () => {
        const plot = planned('plot', 'P');
        return [planned('zone', 'Z', plot.id), plot];
      },
      'REFERENCE_INVALID',
    ],
    ['a type of the other tree', () => [planned('package', 'K')], 'INVALID_INPUT'],
  ])('refuses %s, and writes none', async (_, nodes, reason) => {
    await expect(createMany(PROJECT_A2, nodes())).rejects.toMatchObject({ reason });

    expect(await paths(PROJECT_A2)).toEqual([]);
  });
});

describe('renameManyIn', () => {
  const renameMany = (renames: Parameters<TreeService['renameManyIn']>[3]) =>
    fixture.database.withTenant(ctxA.tenantId, (tx) =>
      locations.renameManyIn(tx, ctxA, PROJECT_A2, renames),
    );
  const names = async () =>
    (await locations.listRoots(ctxA, PROJECT_A2)).map((node) => [node.nameEn, node.nameAr]).sort();

  it('renames each node read at its version, and refuses all of them on a stale one', async () => {
    const one = await createNode(locations, ctxA, PROJECT_A2, null, 'plot', 'R1');
    const two = await createNode(locations, ctxA, PROJECT_A2, null, 'plot', 'R2');
    const rename = (node: typeof one, nameEn: string) => ({
      id: node.id,
      nameEn,
      nameAr: 'اسم',
      expectedRowVersion: node.rowVersion,
    });

    await renameMany([rename(one, 'First'), rename(two, 'Second')]);

    expect(await names()).toEqual([
      ['First', 'اسم'],
      ['Second', 'اسم'],
    ]);
    // The versions moved on: the same rename is now stale, and nothing of it stays.
    const fresh = (await locations.listRoots(ctxA, PROJECT_A2)).find((node) => node.id === one.id);
    await expect(
      renameMany([rename(fresh ?? one, 'Third'), rename(two, 'Fourth')]),
    ).rejects.toMatchObject({ status: 409 });
    expect(await names()).toEqual([
      ['First', 'اسم'],
      ['Second', 'اسم'],
    ]);
  });
});
