import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RaiseBlocker } from '../src/modules/blockers/blocker.model.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';

/** Replay by `clientId`, the rules of an offline queue (conventions section 4.5). */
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

/** A foreman holds `blocker:create` without `blocker:view`, and is limited to a location. */
const foreman = () => ({ roles: [role('foreman', { locationPrefixes: [f.towerAPath] })] });
const raise = (input: RaiseBlocker, options?: { roles: ReturnType<typeof role>[] }) =>
  f.as(main, (tx, viewer) => f.service.raise(tx, viewer, input), options);

describe('a repeated clientId', () => {
  it('returns the foreman their own blocker, although they may not view it', async () => {
    const input = f.raiseInput(main, other, { clientId: randomUUID() });

    const first = await raise(input, foreman());
    const again = await raise(input, foreman());

    expect(again).toEqual({ blockerId: first.blockerId, ref: first.ref, created: false });
    await expect(
      f.as(main, (tx, viewer) => f.service.get(tx, viewer, first.blockerId), foreman()),
    ).rejects.toMatchObject({ status: 404 });
  });

  it.each<[string, Partial<RaiseBlocker>]>([
    ['title', { titleEn: 'Another title' }],
    ['Arabic title', { titleAr: '\u0639\u0646\u0648\u0627\u0646' }],
    ['description', { description: 'More' }],
    ['date', { neededBy: '2027-02-01' }],
    ['impact', { impactLevel: 'low' }],
    ['idle crew', { crewIdleCount: 3 }],
    ['delay', { estimatedDelayDays: 2 }],
    ['cost flag', { hasCost: true }],
    ['reason', { reasonCategory: 'material' }],
    ['source', { source: { kind: 'meeting' } }],
  ])('refuses the same id with another %s', async (_field, change) => {
    const input = f.raiseInput(main, other, { clientId: randomUUID() });
    await raise(input);

    await expect(raise({ ...input, ...change })).rejects.toMatchObject({
      status: 422,
      code: 'CLIENT_ID_REUSED',
    });
  });

  it('still replays after the location was removed', async () => {
    const input = f.raiseInput(main, other, { clientId: randomUUID(), locationId: f.towerB });
    const first = await raise(input);
    await f.db.adminExec(`update location_nodes set deleted_at = now() where id = $1`, [f.towerB]);

    await expect(raise(input)).resolves.toMatchObject({ blockerId: first.blockerId });
  });

  it('gives nothing to another company that guesses the id', async () => {
    const input = f.raiseInput(main, other, { clientId: randomUUID() });
    await raise(input);

    await expect(
      f.as(other, (tx, viewer) =>
        f.service.raise(tx, viewer, f.raiseInput(other, main, { clientId: input.clientId })),
      ),
    ).rejects.toMatchObject({ status: 422, code: 'REFERENCE_INVALID' });
  });
});
