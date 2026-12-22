import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PartyShortCodes } from '../src/platform/numbering/index.js';
import type { Database } from '../src/platform/database/database.js';
import { PROJECT_A1, seedTenantsAndProjects, TENANT_A } from './support/authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// The short code a company is known by in document numbers, as the database keeps it.

let postgres: MigratedPostgres;
let database: Database;

const COMPANIES: Record<string, string> = {
  ironbark: 'Ironbark Contracting LLC',
  iron: 'Ivory Contractors',
  oneWord: 'Palmcool',
  arabic: '----',
  other: 'Keystone Site Supervision',
  accented: 'Société Générale',
  racerOne: 'Quartz Works',
  racerTwo: 'Quarry Wardens',
};
const id = (key: string): string =>
  `bbbbbbbb-0000-4000-8000-${String(Object.keys(COMPANIES).indexOf(key)).padStart(12, '0')}`;

const appoint = async (key: string, partyType: string, shortCode?: string): Promise<string> => {
  const { rows } = await postgres.adminPool.query<{ short_code: string }>(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status, short_code)
     values ($1, $2, $3, $4, 'user', 'active', coalesce($5, '')) returning short_code`,
    [TENANT_A, PROJECT_A1, id(key), partyType, shortCode ?? null],
  );
  return rows[0]?.short_code ?? '';
};
const codesOf = async (key: string): Promise<string[]> => {
  const { rows } = await postgres.adminPool.query<{ short_code: string }>(
    `select short_code from participants where organisation_id = $1`,
    [id(key)],
  );
  return rows.map((row) => row.short_code);
};
/** Changes one appointment only, so the other one has to be brought along by the database. */
const rename = (key: string, code: string) =>
  postgres.adminPool.query(
    `update participants set short_code = $2
     where organisation_id = $1 and party_type = 'main_contractor'`,
    [id(key), code],
  );
const issue = (key: string) =>
  database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: id(key) }, (tx) =>
    new PartyShortCodes().issue(tx, { projectId: PROJECT_A1, organisationId: id(key) }),
  );

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
  for (const [key, name] of Object.entries(COMPANIES)) {
    await postgres.adminPool.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, '{main_contractor}')`,
      [id(key), TENANT_A, name],
    );
  }
  database = postgres.createAppDatabase(3);
});

afterAll(async () => {
  await postgres.stop();
});

describe('a company short code on a project', () => {
  it('is_proposed_from_the_name_and_numbered_on_a_clash', async () => {
    expect(await appoint('ironbark', 'main_contractor')).toBe('IC');
    expect(await appoint('iron', 'main_contractor')).toBe('IC2');
    expect(await appoint('oneWord', 'main_contractor')).toBe('PAL');
    expect(await appoint('arabic', 'main_contractor')).toBe('CO');
  });

  it('folds_accents_before_taking_the_letters', async () => {
    expect(await appoint('accented', 'main_contractor')).toBe('SG');
  });

  it('gives_two_companies_appointed_at_once_different_codes', async () => {
    const insert = `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, 'main_contractor', 'user', 'active') returning short_code`;
    const first = await postgres.adminPool.connect();
    try {
      await first.query('begin');
      const one = await first.query<{ short_code: string }>(insert, [
        TENANT_A,
        PROJECT_A1,
        id('racerOne'),
      ]);
      const second = postgres.adminPool.query<{ short_code: string }>(insert, [
        TENANT_A,
        PROJECT_A1,
        id('racerTwo'),
      ]);
      // Long enough for the second insert to reach the lock, or to finish without one.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await first.query('commit');
      expect([one.rows[0]?.short_code, (await second).rows[0]?.short_code]).toEqual(['QW', 'QW2']);
    } finally {
      first.release();
    }
  });

  it('is_one_for_the_organisation_across_its_appointments', async () => {
    expect(await appoint('ironbark', 'enabling_contractor')).toBe('IC');
    await expect(appoint('ironbark', 'pmc', 'ZZ')).rejects.toMatchObject({
      constraint: 'participants_short_code_uq',
    });
  });

  it('is_unique_in_the_project_and_two_to_six_capitals_or_digits', async () => {
    await expect(appoint('other', 'main_contractor', 'IC')).rejects.toMatchObject({
      constraint: 'participants_short_code_uq',
    });
    for (const bad of ['a1', 'A', 'ABCDEFG', 'A-B']) {
      await expect(appoint('other', 'main_contractor', bad)).rejects.toMatchObject({
        constraint: 'participants_short_code_shape',
      });
    }
  });

  it('can_change_until_the_first_number_prints_it_and_never_after', async () => {
    await rename('ironbark', 'IBK');
    expect(await codesOf('ironbark')).toEqual(['IBK', 'IBK']);
    expect(await issue('ironbark')).toBe('IBK');
    expect(await issue('ironbark')).toBe('IBK');
    await expect(rename('ironbark', 'NEW')).rejects.toMatchObject({
      constraint: 'participants_short_code_frozen',
    });
  });
});
