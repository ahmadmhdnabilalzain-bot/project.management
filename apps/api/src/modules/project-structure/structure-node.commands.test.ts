import { PROBLEM_CODES } from '@pm/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeIdempotencyStore, fakeDatabaseOver } from '../../../test/support/fake-idempotency.js';
import {
  ctx,
  OTHER_PROJECT,
  PROJECT,
  setupTree,
} from '../../../test/support/tree-service-fixture.js';
import { IdempotencyService } from '../../platform/idempotency/idempotency.service.js';
import { StructureNodeCommands } from './structure-node.commands.js';

const KEY = '"11111111-1111-4111-8111-111111111111"';
const CREATE_BODY = { parentId: null, nodeType: 'plot', code: 'P', nameEn: 'Plot P' };

let tree: ReturnType<typeof setupTree>;
let store: FakeIdempotencyStore;
let commands: StructureNodeCommands;

beforeEach(() => {
  tree = setupTree('location');
  store = new FakeIdempotencyStore();
  const idempotency = new IdempotencyService(
    fakeDatabaseOver(store),
    { info: vi.fn(), warn: vi.fn() },
    store,
  );
  commands = new StructureNodeCommands('location', tree.service, idempotency, tree.logger);
});

const create = (headers: Record<string, string | undefined>, body: unknown = CREATE_BODY) =>
  commands.create({ ctx, projectId: PROJECT, headers, body });

const rename = (
  nodeId: string,
  headers: Record<string, string | undefined>,
  body: unknown = { nameEn: 'Renamed' },
  projectId = PROJECT,
) => commands.rename({ ctx, projectId, nodeId, headers, body });

describe('StructureNodeCommands.create (POST, Idempotency-Key required)', () => {
  it('answers 201 with Location, a strong ETag of the row version and rowVersion in the body', async () => {
    const response = await create({ 'idempotency-key': KEY });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ code: 'P', rowVersion: 1 });
    expect(response.headers).toMatchObject({
      etag: '"1"',
      location: `/api/v1/projects/${PROJECT}/location-nodes/${response.body.id}`,
    });
    expect(response.headers).not.toHaveProperty('idempotent-replayed');
  });

  it('answers 400 IDEMPOTENCY_KEY_REQUIRED without a key, and creates nothing', async () => {
    await expect(create({})).rejects.toMatchObject({
      code: PROBLEM_CODES.idempotencyKeyRequired,
      status: 400,
    });
    expect(tree.store.nodes.size).toBe(0);
  });

  it('answers 400 for a malformed body before it touches the idempotency store', async () => {
    await expect(create({ 'idempotency-key': KEY }, { code: 'nope' })).rejects.toMatchObject({
      code: PROBLEM_CODES.validationFailed,
    });
    expect(store.calls).not.toContain('claim');
  });

  it('replays the first answer for a retry with the same key and creates one node only', async () => {
    const first = await create({ 'idempotency-key': KEY });
    const retry = await create({ 'idempotency-key': KEY });

    expect(retry.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect(retry.headers).toMatchObject({
      location: first.headers['location'],
      'idempotent-replayed': 'true',
    });
    expect(tree.store.nodes.size).toBe(1);
  });

  it('replays even though the same create would now fail a state check (duplicate code)', async () => {
    await create({ 'idempotency-key': KEY });

    await expect(create({ 'idempotency-key': KEY })).resolves.toMatchObject({ status: 201 });
    await expect(
      create({ 'idempotency-key': '"22222222-2222-4222-8222-222222222222"' }),
    ).rejects.toMatchObject({ reason: 'DUPLICATE_SIBLING_CODE' });
  });

  it('answers 422 IDEMPOTENCY_KEY_REUSED when the key comes back with another body', async () => {
    await create({ 'idempotency-key': KEY });

    await expect(
      create({ 'idempotency-key': KEY }, { ...CREATE_BODY, code: 'Q' }),
    ).rejects.toMatchObject({ code: PROBLEM_CODES.idempotencyKeyReused, status: 422 });
    expect(tree.store.nodes.size).toBe(1);
  });

  it('answers 422 IDEMPOTENCY_KEY_REUSED when the key comes back for another project', async () => {
    await create({ 'idempotency-key': KEY });

    await expect(
      commands.create({
        ctx,
        projectId: OTHER_PROJECT,
        headers: { 'idempotency-key': KEY },
        body: CREATE_BODY,
      }),
    ).rejects.toMatchObject({ code: PROBLEM_CODES.idempotencyKeyReused });
  });

  it('leaves the key free after a failed create, so the corrected retry runs', async () => {
    await expect(
      create({ 'idempotency-key': KEY }, { ...CREATE_BODY, nodeType: 'unit' }),
    ).rejects.toMatchObject({ reason: 'NESTING_NOT_ALLOWED' });

    await expect(create({ 'idempotency-key': KEY })).resolves.toMatchObject({ status: 201 });
  });
});

describe('StructureNodeCommands.rename (PATCH, If-Match required)', () => {
  async function plot() {
    return (await create({ 'idempotency-key': KEY })).body;
  }

  it('answers 200 with the next row version as ETag and in the body', async () => {
    const node = await plot();

    const response = await rename(node.id, { 'if-match': '"1"' });

    expect(response.status).toBe(200);
    expect(response.headers['etag']).toBe('"2"');
    expect(response.body).toMatchObject({ nameEn: 'Renamed', rowVersion: 2 });
  });

  it('answers 428 PRECONDITION_REQUIRED without If-Match and changes nothing', async () => {
    const node = await plot();

    await expect(rename(node.id, {})).rejects.toMatchObject({
      code: PROBLEM_CODES.preconditionRequired,
      status: 428,
    });
    expect(tree.store.nodes.get(node.id)).toMatchObject({ nameEn: 'Plot P', rowVersion: 1 });
  });

  it.each(['*', 'W/"1"', '1', '"1", "2"'])('answers 400 for If-Match %s', async (value) => {
    const node = await plot();

    await expect(rename(node.id, { 'if-match': value })).rejects.toMatchObject({
      code: PROBLEM_CODES.validationFailed,
      status: 400,
    });
  });

  it('answers 409 STALE_VERSION for a version that is no longer current and changes nothing', async () => {
    const node = await plot();
    await rename(node.id, { 'if-match': '"1"' });

    await expect(rename(node.id, { 'if-match': '"1"' }, { nameEn: 'Late' })).rejects.toMatchObject({
      code: PROBLEM_CODES.staleVersion,
      status: 409,
      expectedRowVersion: 1,
      currentRowVersion: 2,
    });
    expect(tree.store.nodes.get(node.id)).toMatchObject({ nameEn: 'Renamed', rowVersion: 2 });
  });

  it('lets exactly one of two writers holding the same version win', async () => {
    const node = await plot();

    const outcomes = await Promise.allSettled([
      rename(node.id, { 'if-match': '"1"' }, { nameEn: 'Writer A' }),
      rename(node.id, { 'if-match': '"1"' }, { nameEn: 'Writer B' }),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(tree.store.nodes.get(node.id)?.rowVersion).toBe(2);
  });

  it('answers 400 for a malformed body before it asks for If-Match', async () => {
    const node = await plot();

    await expect(rename(node.id, {}, {})).rejects.toMatchObject({
      code: PROBLEM_CODES.validationFailed,
    });
  });

  it('reads a node under another project in the path as not found, never as stale', async () => {
    const node = await plot();

    await expect(
      rename(node.id, { 'if-match': '"99"' }, { nameEn: 'x' }, OTHER_PROJECT),
    ).rejects.toMatchObject({ reason: 'NODE_NOT_FOUND', status: 404 });
  });

  it('answers 404 for an unknown node before it compares versions', async () => {
    await expect(
      rename('99999999-9999-4999-8999-999999999999', { 'if-match': '"1"' }),
    ).rejects.toMatchObject({ reason: 'NODE_NOT_FOUND' });
  });
});
