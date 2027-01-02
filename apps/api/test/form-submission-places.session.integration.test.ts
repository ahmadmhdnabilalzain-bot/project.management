/**
 * The places of a location field on a large site (M18-3a): what comes with the form, what a
 * search finds, and who may ask.
 */
import { formPlaceListSchema, formSubmissionDetailSchema, type FormPlaceList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PROJECT,
  TENANT,
  answers,
  consultant,
  draft,
  filler,
  get,
  place,
  read,
  rival,
  run,
  send,
  startFormWorld,
  stopFormWorld,
  submit,
} from './support/form-filling-world.js';
import { limit } from './support/form-sharing-world.js';
import type { Person } from './support/seats.js';

/** More than one read of the repository, so that a search must go on to a second. */
const FLOORS = 620;
const floor = (number: number) => `Floor ${String(number).padStart(4, '0')}`;
let last = '';

beforeAll(async () => {
  await startFormWorld();
  await run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     select $1, $2, 'building', 'F' || lpad(n::text, 4, '0'), 'Floor ' || lpad(n::text, 4, '0'),
       '/F' || lpad(n::text, 4, '0'), 0, $3, $3
     from generate_series(1, $4::int) n`,
    [TENANT, PROJECT, filler.userId, FLOORS],
  );
  const { rows } = await run(`select id from location_nodes where project_id = $1 and code = $2`, [
    PROJECT,
    `F0${String(FLOORS)}`,
  ]);
  last = (rows[0] as { id: string }).id;
});
afterAll(stopFormWorld);

const asked = (person: Person, id: string, query = '') =>
  get(person, `/form-submissions/${id}/places${query}`);

async function search(person: Person, id: string, query = ''): Promise<FormPlaceList> {
  const response = await asked(person, id, query);
  expect(response.statusCode, response.body).toBe(200);
  return formPlaceListSchema.parse(response.json());
}
const names = (list: FormPlaceList) => list.items.map((one) => one.nameEn);

describe('the places that come with a form', () => {
  it('are_the_first_of_the_site_and_always_those_the_form_names', async () => {
    const plain = await draft(answers());
    expect(plain.morePlaces).toBe(true);
    expect(plain.places.length).toBeLessThanOrEqual(101);
    expect(plain.places.map((one) => one.id)).not.toContain(last);

    const far = await draft({ ...answers(), area: { lbsNodeId: last } });
    expect(far.places.map((one) => one.id)).toContain(last);
    const done = await submit(far.id);
    expect(done.morePlaces).toBe(false);
    expect(done.places.map((one) => one.id)).toEqual([last]);
  });
});

describe('searching the places of an open form', () => {
  it('finds_any_place_by_code_or_name_and_says_when_there_are_others', async () => {
    const { id } = await draft(answers());
    expect(names(await search(filler, id, '?q=f0620'))).toEqual([floor(FLOORS)]);
    expect(names(await search(filler, id, '?q=floor%200619'))).toEqual([floor(619)]);
    const many = await search(filler, id, '?q=floor');
    expect([many.items.length, many.more]).toEqual([50, true]);
    // Signs of a pattern are letters like any other.
    expect(names(await search(filler, id, '?q=%25'))).toEqual([]);
    const withChoice = await search(filler, id, `?q=f0619&selected=${last}`);
    expect([names(withChoice), withChoice.selected?.nameEn]).toEqual([[floor(619)], floor(FLOORS)]);
    const noMatch = await search(filler, id, `?q=nothing&selected=${last}`);
    expect([names(noMatch), noMatch.selected?.id]).toEqual([[], last]);
  });

  it('gives_a_person_limited_to_places_only_those', async () => {
    const { id, places } = await draft(answers());
    await limit(filler, 'all', [place, last]);
    try {
      expect((await search(filler, id)).items.map((one) => one.id)).toEqual([place, last]);
      expect((await search(filler, id, '?q=f0001')).items).toEqual([]);
      const barred = places.find((one) => one.code === 'F0001')?.id ?? '';
      expect((await search(filler, id, `?selected=${barred}`)).selected).toBeNull();
      const other = (await read(filler, id)).places;
      expect(other.map((one) => one.id)).toEqual([place]);
    } finally {
      await limit(filler, 'all', 'all');
    }
  });

  it('is_for_the_company_that_fills_it_in_while_it_is_open', async () => {
    const open = await draft(answers());
    // A consultant fills in forms of its own: another company's draft does not exist for it.
    expect((await asked(consultant, open.id)).statusCode).toBe(404);
    expect((await asked(rival, open.id)).statusCode).toBe(404);
    const done = await submit(open.id);
    expect((await asked(filler, done.id)).statusCode).toBe(422);
    const copied = await asked(consultant, done.id);
    expect(copied.statusCode, copied.body).toBe(403);
    expect((await asked(rival, done.id)).statusCode).toBe(404);
    const opened = await send(
      filler,
      'POST',
      `/form-submissions/${done.id}/correct`,
      { reason: 'Wrong place.' },
      done.rowVersion,
    );
    expect(formSubmissionDetailSchema.parse(opened.json()).morePlaces).toBe(true);
    expect((await search(filler, done.id, '?q=f0003')).items).toHaveLength(1);
  });
});
