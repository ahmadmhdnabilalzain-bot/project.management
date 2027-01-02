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
  company,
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
    const none = { canCreate: false, locations: [], workPackages: [], people: [] };
    expect(await choices(developer)).toEqual(none);
    expect(await choices(adviser)).toEqual(none);
  });

  it('names the people of the caller’s company, and nobody else’s', async () => {
    const mate = await colleague(holder, 'hse_officer');
    const other = await company('enabling_contractor', 'hse_officer');
    const named = (await choices(holder)).people;
    const users = named.map((one) => one.userId);
    expect(users).toEqual(expect.arrayContaining([holder.userId, mate.userId]));
    expect(users).not.toContain(other.userId);
    expect(new Set(named.map((one) => one.employerOrgId))).toEqual(
      new Set([holder.organisationId]),
    );
  });

  it('names the caller’s own workers on the site, and no other company’s', async () => {
    const other = await company('enabling_contractor', 'hse_officer');
    await run(
      `insert into trade (tenant_id, code, name_en, name_ar, created_by, updated_by)
       values ($1, 'welder', 'Welder', 'لحام', $2, $2) on conflict do nothing`,
      [TENANT, holder.userId],
    );
    const onSite = async (of: Person) => {
      const holding = [TENANT, of.organisationId, of.userId];
      const { rows } = await run(
        `insert into worker (tenant_id, owner_org_id, employer_org_id, full_name, created_by,
           updated_by) values ($1, $2, $2, 'Crew member', $3, $3) returning id`,
        holding,
      );
      const workerId = (rows[0] as { id: string }).id;
      const added = await run(
        `insert into project_person (tenant_id, owner_org_id, employer_org_id, project_id,
           worker_id, trade_id, from_date, status, created_by, updated_by)
         select $1, $2, $2, $4, $5, id, '2026-01-01', 'active', $3, $3 from trade limit 1`,
        [...holding, PROJECT, workerId],
      );
      expect(added.rowCount).toBe(1);
      return workerId;
    };
    const mine = await onSite(holder);
    await onSite(other);
    const workers = (await choices(holder)).people.flatMap((one) => one.workerId ?? []);
    expect(workers).toEqual([mine]);

    // A role that asks for permits but may not read the roster learns no worker's name from here.
    const manager = await colleague(holder, 'project_manager');
    const offered = await choices(manager);
    expect(offered.canCreate).toBe(true);
    expect(offered.people.filter((one) => one.workerId !== null)).toEqual([]);

    // Limited to one trade: the roster's routes decide with no trade, and so does this.
    const limited = await colleague(holder, 'hse_officer');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId, { disciplines: ['civil'], locations: 'all' }],
    );
    const roster = await get(limited, '/people');
    const asLimited = await choices(limited);
    expect(asLimited.canCreate).toBe(true);
    expect(asLimited.people.some((one) => one.workerId !== null)).toBe(roster.statusCode === 200);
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
