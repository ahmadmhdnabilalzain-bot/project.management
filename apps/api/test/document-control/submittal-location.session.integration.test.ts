/**
 * The place a submittal is about: named, filtered by, and deciding who may review it. A reviewer
 * limited to places decides the submittals of those places; one that names no place goes only to
 * reviewers without such a limit. Real application and real sessions.
 */
import type { LocationPage, SubmittalListResponse } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  addRequiredFiles,
  call,
  command,
  create,
  decide,
  join,
  openStep,
  read,
  run,
  startStory,
  stopStory,
  TOWER_ONE,
  userOf,
} from './submittal-story.fixture.js';

const place = { plot: randomUUID(), tower: TOWER_ONE, floor: randomUUID(), annex: randomUUID() };

async function seedPlaces(): Promise<void> {
  const rows = [
    [place.plot, null, 'plot', 'PLOT', 'Plot', '/PLOT', 0],
    [place.tower, place.plot, 'building', 'T1', 'Tower one', '/PLOT/T1', 1],
    [place.floor, place.tower, 'floor', 'L1', 'Level one', '/PLOT/T1/L1', 2],
    [place.annex, place.plot, 'building', 'T10', 'Annex', '/PLOT/T10', 1],
  ] as const;
  for (const [id, parentId, type, code, name, path, depth] of rows) {
    await run(
      `insert into location_nodes
         (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth,
          created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [id, IDS.tenantA, IDS.projectA1, parentId, type, code, name, path, depth, userOf('engineer')],
    );
  }
}

beforeAll(async () => {
  await startStory();
  await seedPlaces();
  await join('towerResident');
});
afterAll(stopStory);

/** A complete material submittal of a place, past the contractor's own check. */
async function draftAt(locationNodeId?: string): Promise<string> {
  const id = await create(locationNodeId === undefined ? {} : { locationNodeId });
  await addRequiredFiles(id);
  return id;
}

async function withTheConsultant(locationNodeId?: string): Promise<string> {
  const id = await draftAt(locationNodeId);
  const sent = await command('engineer', id, 'submit');
  expect(sent.statusCode, sent.body).toBe(200);
  const checked = await decide('manager', id, { outcome: 'approved' });
  expect(checked.statusCode, checked.body).toBe(200);
  return id;
}

const choicesOf = async (who: 'resident' | 'towerResident', id: string) =>
  (await read(who, id)).reviewSteps.flatMap((step) => step.choices);

describe('the place of a submittal', () => {
  it('is named with what it is part of, and found by any place above it', async () => {
    const onTheFloor = await draftAt(place.floor);
    const inTheAnnex = await draftAt(place.annex);

    expect((await read('engineer', onTheFloor)).location).toMatchObject({
      code: 'L1',
      nameEn: 'Level one',
      parents: [{ code: 'PLOT' }, { code: 'T1' }],
    });
    const under = async (node: string) => {
      const response = await call('engineer', 'GET', `/submittals?filter[locationNodeId]=${node}`);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<SubmittalListResponse>().data.map((row) => row.id);
    };
    // T10 is not under T1, whatever its code begins with.
    expect(await under(place.tower)).toEqual([onTheFloor]);
    expect((await under(place.plot)).sort()).toEqual([onTheFloor, inTheAnnex].sort());
  });

  it('offers its locations to whoever reads submittals, to filter by', async () => {
    const answer = await call('resident', 'GET', '/locations?limit=10');

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json<LocationPage>().data.map((row) => row.code)).toEqual([
      'PLOT',
      'T1',
      'L1',
      'T10',
    ]);
  });

  it('lets the reviewer of that place decide, and no reviewer of another', async () => {
    const own = await withTheConsultant(place.floor);
    const other = await withTheConsultant(place.annex);
    const none = await withTheConsultant();

    expect(await choicesOf('towerResident', own)).not.toEqual([]);
    for (const id of [other, none]) {
      // Out of their places: not even readable, and the decision is refused.
      const hidden = await call('towerResident', 'GET', `/submittals/${id}`);
      expect(hidden.statusCode, hidden.body).toBe(404);
      expect(await choicesOf('resident', id)).not.toEqual([]);
    }
    // The step is read by somebody who may, and answered by somebody who may not.
    const step = await openStep('resident', other);
    const refused = await decide('towerResident', other, { outcome: 'approved' }, step);
    expect(refused.statusCode, refused.body).toBe(404);
    expect((await read('engineer', other)).state).toBe('in_review');
    const decided = await decide('towerResident', own, { outcome: 'approved' });
    expect(decided.statusCode, decided.body).toBe(200);
  });
});

describe('a round that only a reviewer limited to places could answer', () => {
  beforeAll(async () => {
    // The unlimited reviewer leaves the project.
    await run('update project_members set deleted_at = now() where user_id = $1', [
      userOf('resident'),
    ]);
  });

  it('starts for a submittal of their place', async () => {
    const sent = await command('engineer', await draftAt(place.tower), 'submit');
    expect(sent.statusCode, sent.body).toBe(200);
  });

  it.each([
    ['names no place', undefined, /names no location/i],
    ['names another place', place.annex, /limited to other locations/i],
  ])('does not start for one that %s, and says why', async (_case, node, reason) => {
    const id = await draftAt(node === undefined ? undefined : place.annex);

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toBe('SUBMITTAL_NO_REVIEWER_FOR_LOCATION');
    expect(refused.json<{ detail: string }>().detail).toMatch(reason);
    expect((await read('engineer', id)).state).toBe('draft');
  });
});
