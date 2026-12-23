/** AC-CON-19: the demo contract tree, written through the register and read through the routes. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEMO_CLAIMS } from '../src/modules/payment-claims/demo-claims.js';
import { seedDemoPaymentClaims } from '../src/modules/payment-claims/demo-seed.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { CalendarService } from '../src/platform/calendar/calendar.service.js';
import { DrizzleCalendarSettings } from '../src/platform/calendar/drizzle-calendar-settings.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { MoneyGuard } from '../src/platform/money-guard/index.js';
import { DEMO_CONTRACTS } from '../src/modules/contracts/demo-contracts.js';
import {
  ContractRecords,
  ContractRegisterService,
  seedDemoContracts,
} from '../src/modules/contracts/index.js';
import { BASE, type Seat, startContractApp, USER } from './support/contract-app.js';
import { PARTY, type PartyKey, PROJECT, TENANT } from './support/contract-fixtures.js';

/** Demo companies that have a participant in the fixtures already. */
const FIXTURE: Readonly<Record<string, PartyKey>> = {
  'dev-cedar-plateau': 'developer',
  'pmc-northgate': 'pmc',
  'qs-brasswell': 'costConsultant',
  'lead-alder-finch': 'leadConsultant',
  'struct-ridgeline': 'subConsultant',
  'sup-keystone': 'supervision',
  'gc-ironbark': 'mainContractor',
  'mep-palmcool': 'mepContractor',
  'nsc-skyhollow-lifts': 'nominated',
  'dom-meadowlark-ceilings': 'domestic',
  'dom-glasswing-facade': 'otherDomestic',
  'sup-tidewater-electrical': 'supplier',
};
const EXTRA = [
  ['mepc-cobalt-grove', 'mep_consultant', 'user'],
  ['nsc-sentinel-vision', 'nominated_subcontractor', 'record_only'],
  ['dom-tidemark-wp', 'domestic_subcontractor', 'record_only'],
  ['dom-emberline-fire', 'domestic_subcontractor', 'record_only'],
  ['dom-quillon-hvac', 'domestic_subcontractor', 'record_only'],
  ['dom-bluewren-plumbing', 'domestic_subcontractor', 'record_only'],
  ['dom-amberfield-boards', 'domestic_subcontractor', 'record_only'],
] as const;

interface SeedContract {
  id: string;
  title: string;
  amount_aed: number;
  parties: string[];
  contract_roles: { company: string; role: string }[];
}

let world: Awaited<ReturnType<typeof startContractApp>>;
let seed: () => Promise<void>;

beforeAll(async () => {
  world = await startContractApp();
  await world.setStage('construction');
  const organisationIds = new Map(
    Object.entries(FIXTURE).map(([reference, key]) => [reference, PARTY[key]]),
  );
  for (const [index, [reference, partyType, accessMode]] of EXTRA.entries()) {
    const id = `c0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    organisationIds.set(reference, id);
    await world.rows(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, $3, array[$4])`,
      [id, TENANT, reference, partyType],
    );
    await world.rows(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $1, $4, $5, 'active')`,
      [id, TENANT, PROJECT, partyType, accessMode],
    );
  }
  seed = () =>
    seedDemoContracts(
      {
        database: world.database,
        register: world.app.get(ContractRegisterService),
        records: world.app.get(ContractRecords),
      },
      { tenantId: TENANT, projectId: PROJECT, actorId: USER.developer, organisationIds },
    );
  await seed();
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const idOf = async (seedId: string): Promise<string> => {
  const [row] = await world.rows<{ id: string }>('select id from contract where reference = $1', [
    seedId.toUpperCase(),
  ]);
  if (row === undefined) throw new Error(`No demo contract ${seedId}`);
  return row.id;
};

const value = async (seat: Seat, seedId: string) =>
  world.call(seat, 'GET', `${BASE}/${await idOf(seedId)}/commercial`);

describe('the demo contracts', () => {
  it('are the seed file, plus the structural agreement the design adds', () => {
    const file = parse(
      readFileSync(
        new URL('../../../docs/design/demo-seed/05-money-and-permits.yaml', import.meta.url),
        'utf8',
      ),
    ) as { contracts: SeedContract[] };
    const written = DEMO_CONTRACTS.filter(({ id }) => id !== 'con-ridgeline');

    expect(DEMO_CONTRACTS).toHaveLength(15);
    expect(written).toHaveLength(file.contracts.length);
    for (const expected of file.contracts) {
      const actual = written.find(({ id }) => id === expected.id);
      expect(
        [actual?.title, actual?.amountAed, actual?.employer, actual?.contractor],
        expected.id,
      ).toEqual([expected.title, expected.amount_aed, ...expected.parties]);
      expect(actual?.roles ?? [], expected.id).toEqual(
        expected.contract_roles.map(({ company, role }) => [company, role]),
      );
    }
  });

  it('are all in the register, with one primary contract', async () => {
    const list = await world.call('developer', 'GET', `${BASE}?limit=100`);
    const { items } = list.json<{ items: { reference: string; isPrimary: boolean }[] }>();

    expect(items.map(({ reference }) => reference).sort()).toEqual(
      DEMO_CONTRACTS.map(({ id }) => id.toUpperCase()).sort(),
    );
    expect(items.filter(({ isPrimary }) => isPrimary).map(({ reference }) => reference)).toEqual([
      'CON-MAIN',
    ]);
  });

  it('show each value to its own parties and to no consultant of a subcontract', async () => {
    const main = await value('developer', 'con-main');
    expect(main.json()).toMatchObject({ currency: 'AED', contractSumMinor: 8_400_000_000 });
    const own = await value('mainContractor', 'con-meadowlark');
    expect(own.json()).toMatchObject({ contractSumMinor: 520_000_000 });
    for (const seat of ['developer', 'pmc', 'leadConsultant', 'mepContractor'] as const) {
      const refused = await value(seat, 'con-meadowlark');
      expect([refused.statusCode, refused.json<{ code: string }>().code], seat).toEqual([
        403,
        'CONTRACT_VALUE_NOT_SHOWN',
      ]);
      expect(refused.body, seat).not.toContain('520000000');
    }
  });

  it('are written once however often the seed runs', async () => {
    const count = async () =>
      world.rows(`select (select count(*) from contract)::int as contracts,
                         (select count(*) from contract_party)::int as parties,
                         (select count(*) from contract_commercial)::int as values,
                         (select count(*) from outbox_event)::int as events`);
    const before = await count();
    await seed();
    expect(await count()).toEqual(before);
    expect(before[0]).toMatchObject({ contracts: 15, values: 15 });
  });
});

describe('the demo payment claims', () => {
  it('are seeded once on the demo contracts, and the late one is late', async () => {
    const audit = new AuditWriter();
    const calendars = new CalendarService(new DrizzleCalendarSettings());
    const seedClaims = () =>
      seedDemoPaymentClaims(
        {
          database: world.database,
          grants: new RecordGrantService(audit),
          audit,
          outbox: new Outbox(),
          moneyGuard: new MoneyGuard({ warn: () => undefined }),
          calendar: (tx) => calendars.forTenant(tx),
        },
        { tenantId: TENANT, projectId: PROJECT, actorId: USER.developer, today: new Date() },
      );

    await seedClaims();
    await seedClaims();

    const claims = await world.rows<{ claim_no: number; stage: string; late: boolean }>(
      `select claim_no, stage, (due_on < current_date and stage <> 'paid') as late
         from payment_claim order by contract_id, claim_no`,
    );
    expect(claims).toHaveLength(DEMO_CLAIMS.length);
    expect(claims.filter((claim) => claim.stage === 'submitted')).toEqual([
      { claim_no: 13, stage: 'submitted', late: true },
    ]);
    const [amounts] = await world.rows<{ n: number }>(
      'select count(*)::int as n from payment_claim_amount',
    );
    expect(amounts?.n).toBe(DEMO_CLAIMS.length);
  });
});
