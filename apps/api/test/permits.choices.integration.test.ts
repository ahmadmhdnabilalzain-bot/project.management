/**
 * What a new permit may name (M08-1a), with real sessions: who is offered a request at all, and
 * which places a person limited to some is offered.
 */
import { permitChoicesSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  activity,
  adviser,
  colleague,
  developer,
  get,
  holder,
  newPlace,
  PROJECT,
  refused,
  run,
  TENANT,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

const choices = async (person: Person) => {
  const response = await get(person, '/permit-choices');
  expect(response.statusCode, response.body).toBe(200);
  return permitChoicesSchema.strict().parse(response.json());
};

describe('what a new permit may name', () => {
  it('is offered to who may ask, and nothing to who may only read', async () => {
    const place = await newPlace();
    // The world's only work node is the project itself, which nobody names.
    const { rows } = await run(
      `insert into wbs_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path,
         depth, created_by, updated_by)
       values ($1, $2, $3, 'package', 'P01', 'Steelwork', '/P/P01', 1, $4, $4) returning id`,
      [TENANT, PROJECT, activity, holder.userId],
    );
    const work = (rows[0] as { id: string }).id;
    const asking = await choices(holder);
    expect(asking.canCreate).toBe(true);
    expect(asking.locations.map((one) => one.id)).toContain(place);
    expect(asking.workPackages.map((one) => one.id)).toEqual([work]);
    const none = { canCreate: false, locations: [], workPackages: [] };
    expect(await choices(developer)).toEqual(none);
    expect(await choices(adviser)).toEqual(none);
  });

  it('is only the places a person limited to some may ask in', async () => {
    const theirs = await newPlace();
    const other = await newPlace();
    const limited = await colleague(holder, 'hse_officer');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId, { disciplines: 'all', locations: [theirs] }],
    );
    const offered = (await choices(limited)).locations.map((one) => one.id);
    expect(offered).toContain(theirs);
    expect(offered).not.toContain(other);
  });

  it('is hidden from somebody with no right to permits', async () => {
    const storekeeper = await colleague(holder, 'storekeeper');
    await refused(get(storekeeper, '/permit-choices'), 404);
  });
});
