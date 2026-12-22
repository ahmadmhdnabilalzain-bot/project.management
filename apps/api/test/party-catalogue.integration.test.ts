import {
  ACCESS_MODES,
  isAccessModeAllowed,
  PARTY_TYPE_CATALOGUE,
  PARTY_TYPES,
  partyClassOf,
  partyTierOf,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type MigrationServer, startMigrationServer } from './support/migration-stepping.js';

/**
 * The party catalogue in the database (spec 01 R-55, R-62), checked against the
 * TypeScript catalogue. The migration that moved the old ids onto it is
 * `party-catalogue-migration.integration.test.ts`.
 */

const TENANT = '7a000000-0000-4000-8000-000000000001';
const PROJECT = '7a000000-0000-4000-8000-000000000002';
const USER = '7a000000-0000-4000-8000-000000000003';
const ORG = (n: number): string => `7a000000-0000-4000-8000-00000001${String(n).padStart(4, '0')}`;

let server: MigrationServer;
let admin: MigrationServer['admin'];

beforeAll(async () => {
  server = await startMigrationServer();
  admin = server.admin;
  const { owner } = await server.fullDatabase(server.defaultDatabase);
  await owner.end();
  await admin.query(`insert into tenants (id, name) values ($1, 'Party tenant')`, [TENANT]);
  await admin.query(`insert into projects (id, tenant_id, name) values ($1, $2, 'Party tower')`, [
    PROJECT,
    TENANT,
  ]);
  await admin.query(`insert into users (id, tenant_id, display_name) values ($1, $2, 'Seat')`, [
    USER,
    TENANT,
  ]);
});

afterAll(async () => {
  await server.stop();
});

async function addOrganisation(n: number, partyType: string): Promise<string> {
  await admin.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, $4)`,
    [ORG(n), TENANT, `Org ${String(n)}`, [partyType]],
  );
  return ORG(n);
}

describe('the database catalogue equals the TypeScript catalogue', () => {
  it('derives party_class and tier from party_type for every type (R-55)', async () => {
    let n = 0;
    for (const type of PARTY_TYPES) {
      n += 1;
      const organisation = await addOrganisation(n, type);
      const { accessModes, defaultAccessMode } = PARTY_TYPE_CATALOGUE[type];
      expect(accessModes).toContain(defaultAccessMode);
      const { rows } = await admin.query<{
        party_class: string;
        tier: string;
        access_mode: string;
      }>(
        `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode)
         values ($1, $2, $3, $4, $5) returning party_class, tier, access_mode`,
        [TENANT, PROJECT, organisation, type, defaultAccessMode],
      );
      expect(rows[0], type).toEqual({
        party_class: partyClassOf(type),
        tier: partyTierOf(type),
        access_mode: defaultAccessMode,
      });
    }
  });

  it('allows each access mode exactly for the types the catalogue allows it for', async () => {
    let n = 100;
    for (const type of PARTY_TYPES) {
      n += 1;
      const organisation = await addOrganisation(n, type);
      for (const mode of ACCESS_MODES) {
        const attempt = admin.query(
          `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
           values ($1, $2, $3, $4, $5, 'removed')`,
          [TENANT, PROJECT, organisation, type, mode],
        );
        if (isAccessModeAllowed(type, mode)) {
          await expect(attempt, `${type} as ${mode}`).resolves.toBeDefined();
        } else {
          await expect(attempt, `${type} as ${mode}`).rejects.toThrow(
            'participants_access_mode_by_type',
          );
        }
      }
    }
  });
});

describe('participant constraints', () => {
  const insert = (organisation: string, columns: string, values: readonly string[]) =>
    admin.query(
      `insert into participants (tenant_id, project_id, organisation_id, status, ${columns})
       values ($1, $2, $3, 'removed', ${values.map((_, i) => `$${String(i + 4)}`).join(', ')})`,
      [TENANT, PROJECT, organisation, ...values],
    );

  it('refuses a retired v1 id', async () => {
    const organisation = await addOrganisation(300, 'developer');
    for (const legacy of ['consultant', 'contractor', 'subcontractor']) {
      // The derived class is NOT NULL and has no entry for a retired id, so the insert stops there
      // (or at the CHECK, whichever the database reaches first). It never gets a default.
      await expect(insert(organisation, 'party_type', [legacy])).rejects.toThrow(
        /participants_party_type_valid|null value in column "party_class"/,
      );
    }
  });

  it('does not let a caller write the derived columns', async () => {
    const organisation = await addOrganisation(301, 'developer');
    await expect(
      insert(organisation, 'party_type, party_class', ['developer', 'consultant']),
    ).rejects.toThrow(/cannot insert a non-DEFAULT value into column/);
    await expect(
      insert(organisation, 'party_type, tier', ['developer', 'execution']),
    ).rejects.toThrow(/cannot insert a non-DEFAULT value into column/);
  });

  it('takes a specialism only on a type that has the list, from that list', async () => {
    const organisation = await addOrganisation(302, 'developer');
    await expect(
      insert(organisation, 'party_type, specialism', ['design_subconsultant', 'bim']),
    ).resolves.toBeDefined();
    await expect(
      insert(organisation, 'party_type, specialism', ['design_subconsultant', 'fit_out']),
    ).rejects.toThrow('participants_specialism_valid');
    await expect(
      insert(organisation, 'party_type, access_mode, specialism', [
        'domestic_subcontractor',
        'record_only',
        'bim',
      ]),
    ).rejects.toThrow('participants_specialism_valid');
    await expect(
      insert(organisation, 'party_type, specialism', ['main_contractor', 'mep']),
    ).rejects.toThrow('participants_specialism_valid');
  });

  it('takes an authority kind only on an authority', async () => {
    const organisation = await addOrganisation(303, 'developer');
    await expect(
      insert(organisation, 'party_type, access_mode, authority_kind', [
        'authority',
        'record_only',
        'utility',
      ]),
    ).resolves.toBeDefined();
    await expect(
      insert(organisation, 'party_type, authority_kind', ['pmc', 'utility']),
    ).rejects.toThrow('participants_authority_kind_valid');
  });

  it('keeps a seated participant from turning record-only, and a record-only one from being seated (R-62)', async () => {
    const organisation = await addOrganisation(304, 'testing_lab');
    const { rows } = await admin.query<{ id: string }>(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'testing_lab', 'user', 'active') returning id`,
      [TENANT, PROJECT, organisation],
    );
    const participant = rows[0]?.id;
    expect(participant).toBeDefined();
    await admin.query(
      `insert into project_members (tenant_id, project_id, user_id, participant_id) values ($1, $2, $3, $4)`,
      [TENANT, PROJECT, USER, participant],
    );
    await expect(
      admin.query(`update participants set access_mode = 'record_only' where id = $1`, [
        participant,
      ]),
    ).rejects.toThrow('project_members_participant_user_mode_fk');
  });
});
