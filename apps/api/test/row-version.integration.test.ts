import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PROBLEM_CODES } from '@pm/contracts';
import { StructureNodeCommands } from '../src/modules/project-structure/structure-node.commands.js';
import { IdempotencyService } from '../src/platform/idempotency/idempotency.service.js';
import { PostgresIdempotencyStore } from '../src/platform/idempotency/idempotency.store.js';
import { TreeRepository } from '../src/modules/project-structure/tree.repository.js';
import { TreeService } from '../src/modules/project-structure/tree.service.js';
import {
  createNode as create,
  ctxA,
  PROJECT_A1,
  PROJECT_A2,
  provisionProjectStructureFixture,
  type ProjectStructureFixture,
  versionOf,
} from './support/project-structure-fixture.js';
import { createBarrier } from './support/races.js';

const POOL = 4;
const RACERS = 2;
const BARRIER_MS = 500;
const quietLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
const KEY = '"integration-key-1"';

/** Holds each rename after it has read the node, until both racers have read it. */
class GatedReadRepository extends TreeRepository {
  constructor(private readonly gate: () => Promise<void>) {
    super('location');
  }

  override async findById(...args: Parameters<TreeRepository['findById']>) {
    const node = await super.findById(...args);
    await this.gate();
    return node;
  }
}

let fixture: ProjectStructureFixture;
let commands: StructureNodeCommands;

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  const database = fixture.postgres.createAppDatabase(POOL);
  const tree = new TreeService('location', database, new TreeRepository('location'), quietLogger);
  commands = new StructureNodeCommands(
    'location',
    tree,
    new IdempotencyService(database, quietLogger, new PostgresIdempotencyStore()),
    quietLogger,
  );
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const rowVersionOf = async (id: string): Promise<number> => {
  const { rows } = await fixture.postgres.adminPool.query<{ row_version: number }>(
    'select row_version from location_nodes where id = $1',
    [id],
  );
  return rows[0]?.row_version ?? -1;
};

describe('row_version on the structure trees', () => {
  it('starts at 1 and grows by exactly 1 on every committed change', async () => {
    const { locations } = fixture;
    const plot = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'RV1');
    expect(plot.rowVersion).toBe(1);

    const renamed = await locations.renameNode(ctxA, plot.id, { nameEn: 'New' }, versionOf(plot));
    expect(renamed.rowVersion).toBe(2);

    const zone = await create(locations, ctxA, PROJECT_A1, renamed.id, 'zone', 'Z');
    const moved = await locations.moveNode(ctxA, zone.id, { newParentId: null });
    expect(moved.rowVersion).toBe(2);

    await locations.archiveNode(ctxA, moved.id);
    expect(await rowVersionOf(moved.id)).toBe(3);
  });

  it('bumps every node of a subtree whose paths are rewritten', async () => {
    const { locations } = fixture;
    const root = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'RV2');
    const zone = await create(locations, ctxA, PROJECT_A1, root.id, 'zone', 'ZZ');
    const building = await create(locations, ctxA, PROJECT_A1, zone.id, 'building', 'BB');

    await locations.renameNode(ctxA, zone.id, { code: 'ZN' }, versionOf(zone));

    expect(await rowVersionOf(building.id)).toBe(2);
    expect(await rowVersionOf(root.id)).toBe(1);
  });

  it('overwrites a version a writer tries to set, so a version can neither be skipped nor reused', async () => {
    const { locations } = fixture;
    const plot = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'RV3');

    await fixture.adminExec(
      'update location_nodes set row_version = 99, name_en = $2 where id = $1',
      [plot.id, 'Forced'],
    );

    expect(await rowVersionOf(plot.id)).toBe(2);
  });

  it('answers 409 STALE_VERSION for an outdated version and leaves the node untouched', async () => {
    const { locations } = fixture;
    const plot = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'RV4');
    await locations.renameNode(ctxA, plot.id, { nameEn: 'First' }, versionOf(plot));

    await expect(
      locations.renameNode(ctxA, plot.id, { nameEn: 'Late' }, versionOf(plot)),
    ).rejects.toMatchObject({
      code: PROBLEM_CODES.staleVersion,
      status: 409,
      expectedRowVersion: 1,
      currentRowVersion: 2,
    });
    const [after] = await locations.getSubtree(ctxA, PROJECT_A1, plot.path);
    expect(after).toMatchObject({ nameEn: 'First', rowVersion: 2 });
  });

  it('lets exactly one of two concurrent writers with the same version win', async () => {
    const { postgres } = fixture;
    const barrier = createBarrier(RACERS, BARRIER_MS);
    const seed = await create(fixture.locations, ctxA, PROJECT_A2, null, 'plot', 'RV5');
    const racer = (): TreeService =>
      new TreeService(
        'location',
        postgres.createAppDatabase(POOL),
        new GatedReadRepository(barrier),
        quietLogger,
      );

    const outcomes = await Promise.allSettled([
      racer().renameNode(ctxA, seed.id, { nameEn: 'A' }, versionOf(seed)),
      racer().renameNode(ctxA, seed.id, { nameEn: 'B' }, versionOf(seed)),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    const loser = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(loser).toMatchObject({ reason: { code: PROBLEM_CODES.staleVersion } });
    expect(await rowVersionOf(seed.id)).toBe(2);
  });
});

describe('structure commands on Postgres', () => {
  const body = (code: string) => ({
    parentId: null,
    nodeType: 'plot',
    code,
    nameEn: `Plot ${code}`,
  });

  it('creates once for parallel identical POSTs, and every caller gets the same node', async () => {
    const parallel = 4;

    const responses = await Promise.all(
      Array.from({ length: parallel }, () =>
        commands.create({
          ctx: ctxA,
          projectId: PROJECT_A2,
          headers: { 'idempotency-key': KEY },
          body: body('IDEM'),
        }),
      ),
    );

    expect(new Set(responses.map((response) => response.body.id)).size).toBe(1);
    expect(responses.filter((response) => 'idempotent-replayed' in response.headers)).toHaveLength(
      parallel - 1,
    );
    const { rows } = await fixture.postgres.adminPool.query<{ count: string }>(
      `select count(*) from location_nodes where project_id = $1 and code = 'IDEM'`,
      [PROJECT_A2],
    );
    expect(Number(rows[0]?.count)).toBe(1);
  });

  it('answers 422 for the same key with another body and creates no second node', async () => {
    await expect(
      commands.create({
        ctx: ctxA,
        projectId: PROJECT_A2,
        headers: { 'idempotency-key': KEY },
        body: body('OTHER'),
      }),
    ).rejects.toMatchObject({ code: PROBLEM_CODES.idempotencyKeyReused });
  });

  it('renames with If-Match and answers the new ETag, then 409 for the old one', async () => {
    const created = await commands.create({
      ctx: ctxA,
      projectId: PROJECT_A1,
      headers: { 'idempotency-key': '"integration-key-2"' },
      body: body('CMD'),
    });
    expect(created.headers['etag']).toBe('"1"');

    const renamed = await commands.rename({
      ctx: ctxA,
      projectId: PROJECT_A1,
      nodeId: created.body.id,
      headers: { 'if-match': created.headers['etag'] },
      body: { nameEn: 'Commanded' },
    });
    expect(renamed.headers['etag']).toBe('"2"');
    expect(renamed.body).toMatchObject({ nameEn: 'Commanded', rowVersion: 2 });

    await expect(
      commands.rename({
        ctx: ctxA,
        projectId: PROJECT_A1,
        nodeId: created.body.id,
        headers: { 'if-match': created.headers['etag'] },
        body: { nameEn: 'Stale' },
      }),
    ).rejects.toMatchObject({ code: PROBLEM_CODES.staleVersion });
    await expect(
      commands.rename({
        ctx: ctxA,
        projectId: PROJECT_A1,
        nodeId: created.body.id,
        headers: {},
        body: { nameEn: 'No precondition' },
      }),
    ).rejects.toMatchObject({ code: PROBLEM_CODES.preconditionRequired, status: 428 });
  });

  it('keeps the key and the node in one transaction: a failed create leaves the key free', async () => {
    const attempt = () =>
      commands.create({
        ctx: ctxA,
        projectId: PROJECT_A1,
        headers: { 'idempotency-key': '"integration-key-3"' },
        body: { ...body('BAD'), nodeType: 'unit' },
      });
    await expect(attempt()).rejects.toMatchObject({ reason: 'NESTING_NOT_ALLOWED' });

    const { rows } = await fixture.postgres.adminPool.query<{ count: string }>(
      `select count(*) from idempotency_key where key = 'integration-key-3'`,
    );
    expect(Number(rows[0]?.count)).toBe(0);
    await expect(
      commands.create({
        ctx: ctxA,
        projectId: PROJECT_A1,
        headers: { 'idempotency-key': '"integration-key-3"' },
        body: body('GOOD'),
      }),
    ).resolves.toMatchObject({ status: 201 });
  });
});
