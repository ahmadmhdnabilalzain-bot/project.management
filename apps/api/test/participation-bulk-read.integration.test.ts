import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ParticipationRepository } from '../src/modules/auth-session/repositories/participation.repository.js';
import type { Database } from '../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** Every seat of one company, read with a fixed number of queries. */
let fixture: MigratedPostgres;
let database: Database;
let who: Person;

const TENANT = randomUUID();
const ACTOR = randomUUID();
const TOWER = randomUUID();
const MALL = randomUUID();
const TOWER_FLOOR = randomUUID();
const MALL_FLOOR = randomUUID();

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

const floor = (id: string, projectId: string, path: string) =>
  run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', $4, $4, '/' || $4, 0, $5, $5)`,
    [id, TENANT, projectId, path, ACTOR],
  );

const nameLocations = (projectId: string, ids: readonly string[]) =>
  run(
    `update project_member_roles set abac_conditions = $3 where project_member_id in
       (select id from project_members where user_id = $1 and project_id = $2)`,
    [who.userId, projectId, JSON.stringify({ locations: ids })],
  );

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(2);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name) values ($1, $3, 'Tower'), ($2, $3, 'Mall')`,
    [TOWER, MALL, TENANT],
  );
  await run(`insert into users (id, tenant_id, display_name) values ($1, $2, 'Actor')`, [
    ACTOR,
    TENANT,
  ]);
  await floor(TOWER_FLOOR, TOWER, 'T1');
  await floor(MALL_FLOOR, MALL, 'M1');
  const people = seatsOn(run, TENANT);
  who = await people.seat(TOWER);
  await people.alsoSeat(who, MALL);
  // The tower seat also names a floor of the other project, which must not resolve there.
  await nameLocations(TOWER, [TOWER_FLOOR, MALL_FLOOR]);
  await nameLocations(MALL, [MALL_FLOOR]);
});

afterAll(async () => {
  await fixture.stop();
});

describe('listParticipations', () => {
  it('gives each seat its own roles and paths, with one query for each kind', async () => {
    const query = vi.spyOn(Client.prototype, 'query');

    const found = await database.withTenant(TENANT, (tx) =>
      new ParticipationRepository().listParticipations(tx, TENANT, who.userId, who.organisationId),
    );

    const statements = query.mock.calls.map(([first]: unknown[]) =>
      typeof first === 'string' ? first : (first as { text: string }).text,
    );
    query.mockRestore();
    expect(
      found.map((seat) => [
        seat.projectId,
        seat.roles.map((role) => role.roleKey),
        [...seat.locationPaths.values()],
      ]),
    ).toEqual([
      [MALL, ['project_manager'], ['/M1']],
      [TOWER, ['project_manager'], ['/T1']],
    ]);
    const reading = (table: string) =>
      statements.filter((text) => text.includes(`from "${table}"`)).length;
    expect([reading('project_member_roles'), reading('location_nodes')]).toEqual([1, 1]);
  });
});
