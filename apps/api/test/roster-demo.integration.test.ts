import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  DEMO_WORKERS,
  SEED_TRADES,
  readDeployedHeadcount,
  seedDemoRoster,
  seedTrades,
} from '../src/modules/roster/index.js';
import type { Database } from '../src/platform/database/database.js';
import {
  organisations,
  participants,
  projects,
  tenants,
} from '../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TENANT = uuid(1);
const PROJECT = uuid(4);

let postgres: MigratedPostgres;
let database: Database;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  database = postgres.createAppDatabase(2);
  const admin = drizzle(postgres.adminPool);
  await admin.insert(tenants).values({ id: TENANT, name: 'T' });
  await admin.transaction((transaction) =>
    seedTrades(transaction as unknown as TenantTransaction, TENANT),
  );
});

afterAll(async () => {
  await postgres.stop();
});

const appointment = (
  organisationId: string,
  partyType: string,
  accessMode: 'user' | 'record_only',
  projectId: string,
) => ({ tenantId: TENANT, projectId, organisationId, partyType, accessMode, status: 'active' });

describe('the demo roster', () => {
  const yaml = parse(
    readFileSync(
      new URL('../../../docs/design/demo-seed/06-provisional-organisation.yaml', import.meta.url),
      'utf8',
    ),
  ) as {
    provisional_organisation: { workers: { company: string; trade: string; person: string }[] };
  };

  it('is the 40 workers of the seed file, each in a known trade', () => {
    const tradeNames = new Map<string, string>(SEED_TRADES.map((t) => [t.code, t.nameEn]));

    expect(
      DEMO_WORKERS.map(([company, trade, person]) => ({
        company,
        trade: tradeNames.get(trade),
        person,
      })),
    ).toEqual(
      yaml.provisional_organisation.workers.map(({ company, trade, person }) => ({
        company,
        trade,
        person,
      })),
    );
    expect(DEMO_WORKERS).toHaveLength(40);
  });

  it('is written once, by the application role, with the right holder for each company', async () => {
    const admin = drizzle(postgres.adminPool);
    await admin
      .insert(projects)
      .values({ id: PROJECT, tenantId: TENANT, code: 'DEMO1', name: 'Demo' });
    const references = [...new Set(DEMO_WORKERS.map(([company]) => company))];
    const ids = new Map(references.map((reference, index) => [reference, uuid(100 + index)]));
    await admin.insert(organisations).values(
      [...ids].map(([reference, id]) => ({
        id,
        tenantId: TENANT,
        legalNameEn: reference,
        partyTypes: ['main_contractor'],
      })),
    );
    await admin.insert(participants).values(
      [...ids].map(([reference, id]) => {
        const subcontracted = /^(dom|nsc)-/.test(reference);
        return appointment(
          id,
          reference === 'gc-ironbark'
            ? 'main_contractor'
            : subcontracted
              ? 'domestic_subcontractor'
              : 'enabling_contractor',
          subcontracted ? 'record_only' : 'user',
          PROJECT,
        );
      }),
    );
    const contractor = ids.get('gc-ironbark') ?? '';
    const seed = () =>
      seedDemoRoster(database, {
        tenantId: TENANT,
        projectId: PROJECT,
        mainContractorOrgId: contractor,
        organisationIds: ids,
        fromDate: '2026-01-05',
      });

    await seed();
    await seed();

    const { rows } = await postgres.adminPool.query<{ owner: string; people: number }>(
      `select o.legal_name_en as owner, count(*)::int as people
       from project_person p join organisations o on o.id = p.owner_org_id
       where p.project_id = $1 group by 1 order by 1`,
      [PROJECT],
    );
    expect(rows).toEqual([
      { owner: 'gc-ironbark', people: 34 },
      { owner: 'mep-palmcool', people: 6 },
    ]);
  });

  // Design 06 section 13.2, step 5, expects an "other employers" row of 24. All eight small
  // companies are record-only, so one holder put them all in the pool, and the approved rule
  // (named-people-privacy.md section 5) leaves the pool out. Change this with that rule.
  it('gives a party without names Ironbark and Palmcool, and leaves the eight others out', async () => {
    const counts = await readDeployedHeadcount(database, TENANT, PROJECT);

    expect(counts.companies.map((company) => company.deployed).sort((a, b) => a - b)).toEqual([
      6, 10,
    ]);
    expect(counts).toMatchObject({ others: null, total: { deployed: 16 }, incomplete: true });
  });
});
