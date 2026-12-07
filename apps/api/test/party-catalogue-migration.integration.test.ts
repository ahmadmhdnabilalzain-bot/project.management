import { LEGACY_PARTY_TYPE_MAP, partyClassOf, partyTierOf } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyMigration,
  type MigrationServer,
  migrationIndex,
  startMigrationServer,
} from './support/migration-stepping.js';

/**
 * Spec 01 R-55: the old party ids (`consultant`, `contractor`, `subcontractor`
 * became class ids) move to the default type of their class. Every old row is
 * mapped by `LEGACY_PARTY_TYPE_MAP`, and any other value stops the migration.
 */

const PARTY_MIGRATION = migrationIndex('party_catalogue_v2');

let server: MigrationServer;

beforeAll(async () => {
  server = await startMigrationServer();
});

afterAll(async () => {
  await server.stop();
});

const byTypeAndStatus = (a: { party_type: string; status: string }, b: typeof a): number =>
  `${a.party_type}/${a.status}`.localeCompare(`${b.party_type}/${b.status}`);

describe('the party catalogue migration maps the old ids onto the v2 catalogue', () => {
  const OLD_TENANT = '7b000000-0000-4000-8000-000000000001';
  const OLD_PROJECT = '7b000000-0000-4000-8000-000000000002';

  it('moves every old row to the default type of its class and keeps the rest', async () => {
    const { owner, superuser } = await server.database('pm_legacy_ok', PARTY_MIGRATION);
    await superuser.query(`insert into tenants (id, name) values ($1, 'Old tenant')`, [OLD_TENANT]);
    await superuser.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'Old')`, [
      OLD_PROJECT,
      OLD_TENANT,
    ]);
    const organisations: Record<string, string[]> = {
      '7b000000-0000-4000-8000-0000000000a1': ['consultant', 'contractor'],
      '7b000000-0000-4000-8000-0000000000a2': ['developer'],
      '7b000000-0000-4000-8000-0000000000a3': ['supplier', 'subcontractor', 'developer'],
    };
    for (const [id, types] of Object.entries(organisations)) {
      await superuser.query(
        `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, $4)`,
        [id, OLD_TENANT, `Old ${id.slice(-2)}`, types],
      );
    }
    const oldParticipants: [string, string, string][] = [
      ['7b000000-0000-4000-8000-0000000000a1', 'consultant', 'active'],
      ['7b000000-0000-4000-8000-0000000000a1', 'contractor', 'removed'],
      ['7b000000-0000-4000-8000-0000000000a2', 'developer', 'invited'],
      ['7b000000-0000-4000-8000-0000000000a3', 'subcontractor', 'active'],
      ['7b000000-0000-4000-8000-0000000000a3', 'supplier', 'suspended'],
    ];
    for (const [organisation, type, status] of oldParticipants) {
      await superuser.query(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
         values ($1, $2, $3, $4, $5)`,
        [OLD_TENANT, OLD_PROJECT, organisation, type, status],
      );
    }

    await applyMigration(owner, PARTY_MIGRATION);

    const rows = await superuser.query<{
      party_type: string;
      party_class: string;
      tier: string;
      access_mode: string;
      status: string;
    }>(
      `select party_type, party_class, tier, access_mode, status from participants order by created_at, party_type`,
    );
    const expected = oldParticipants.map(([, oldType, status]) => {
      const type = LEGACY_PARTY_TYPE_MAP[oldType as keyof typeof LEGACY_PARTY_TYPE_MAP];
      return {
        party_type: type,
        party_class: partyClassOf(type),
        tier: partyTierOf(type),
        access_mode: 'user',
        status,
      };
    });
    expect(rows.rows.map((r) => ({ ...r })).sort(byTypeAndStatus)).toEqual(
      expected.sort(byTypeAndStatus),
    );

    const orgs = await superuser.query<{ id: string; party_types: string[] }>(
      `select id, party_types from organisations`,
    );
    for (const row of orgs.rows) {
      const before = organisations[row.id];
      expect(before, row.id).toBeDefined();
      expect(row.party_types).toEqual(
        (before ?? []).map((t) => LEGACY_PARTY_TYPE_MAP[t as keyof typeof LEGACY_PARTY_TYPE_MAP]),
      );
    }

    // FORCE ROW LEVEL SECURITY was lifted for the data fix and must be back.
    const force = await superuser.query<{ relname: string; relforcerowsecurity: boolean }>(
      `select relname, relforcerowsecurity from pg_class where relname in ('participants', 'organisations')`,
    );
    expect(force.rows.map((r) => r.relforcerowsecurity)).toEqual([true, true]);
    await owner.end();
    await superuser.end();
  });

  it('stops on a value it cannot map instead of defaulting, and changes nothing', async () => {
    const { owner, superuser } = await server.database('pm_legacy_bad', PARTY_MIGRATION);
    await superuser.query(`insert into tenants (id, name) values ($1, 'Odd tenant')`, [OLD_TENANT]);
    await superuser.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'Odd')`, [
      OLD_PROJECT,
      OLD_TENANT,
    ]);
    const organisation = '7b000000-0000-4000-8000-0000000000b1';
    await superuser.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Odd', '{developer}')`,
      [organisation, OLD_TENANT],
    );
    // The old CHECK would refuse this value, so the test lifts it to get a row the mapping does not know.
    await superuser.query('alter table participants drop constraint participants_party_type_valid');
    await superuser.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type) values ($1, $2, $3, 'landlord')`,
      [OLD_TENANT, OLD_PROJECT, organisation],
    );
    await superuser.query(
      `alter table participants add constraint participants_party_type_valid check (true)`,
    );

    await expect(applyMigration(owner, PARTY_MIGRATION)).rejects.toThrow(
      /no mapping for party type value\(s\): landlord/,
    );
    const left = await superuser.query<{ party_type: string }>(
      `select party_type from participants`,
    );
    expect(left.rows).toEqual([{ party_type: 'landlord' }]);
    await owner.end();
    await superuser.end();
  });
});
