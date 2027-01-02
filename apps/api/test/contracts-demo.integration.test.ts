/** AC-CON-19: the demo contract tree, written through the register and read through the routes. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEMO_CLAIMS } from '../src/modules/payment-claims/demo-claims.js';
import { seedDemoBoq } from '../src/modules/boq/demo-seed.js';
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
import {
  DEMO_EVENTS,
  DEMO_MONEY_TERMS,
  DEMO_NOTICES,
  DEMO_TERMS,
} from '../src/modules/commercial-terms/demo-terms.js';
import { seedDemoCommercialTerms } from '../src/modules/commercial-terms/index.js';
import { systemClock } from '../src/platform/events/clock.js';
import { DEMO_SUBCONTRACTS } from '../src/modules/subcontracts/demo-records.js';
import { seedDemoSubcontracts } from '../src/modules/subcontracts/demo-seed.js';
import { NumberingService } from '../src/platform/numbering/index.js';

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

/**
 * `docs/design/contracts-minimal.md` section 9, transcribed here and not read from the seed: kind,
 * form, pricing basis, parent, then the company in each role. The seed file has none of the first
 * four, so this is what holds them.
 */
const MAIN_ROLES = { pmc: 'pmc-northgate', pqs: 'qs-brasswell' };
const under = (parent: string, employer: string, contractor: string, kind = 'subcontract') =>
  [kind, null, null, parent, { employer, contractor }] as const;
const DESIGN = {
  'con-lead': [
    'consultancy',
    null,
    null,
    null,
    { employer: 'dev-cedar-plateau', contractor: 'lead-alder-finch', pmc: 'pmc-northgate' },
  ],
  'con-mepc': [
    'consultancy',
    null,
    null,
    null,
    { employer: 'dev-cedar-plateau', contractor: 'mepc-cobalt-grove' },
  ],
  'con-main': [
    'main',
    'fidic_red',
    'measured',
    null,
    {
      employer: 'dev-cedar-plateau',
      contractor: 'gc-ironbark',
      ...MAIN_ROLES,
      engineer: 'sup-keystone',
    },
  ],
  'con-mep': [
    'main',
    'fidic_red',
    'measured',
    null,
    {
      employer: 'dev-cedar-plateau',
      contractor: 'mep-palmcool',
      ...MAIN_ROLES,
      engineer: 'mepc-cobalt-grove',
    },
  ],
  'con-ridgeline': under('con-lead', 'lead-alder-finch', 'struct-ridgeline', 'consultancy'),
  'con-skyhollow': under('con-main', 'gc-ironbark', 'nsc-skyhollow-lifts'),
  'con-meadowlark': under('con-main', 'gc-ironbark', 'dom-meadowlark-ceilings'),
  'con-glasswing': under('con-main', 'gc-ironbark', 'dom-glasswing-facade'),
  'con-tidemark': under('con-main', 'gc-ironbark', 'dom-tidemark-wp'),
  'con-sentinel': under('con-mep', 'mep-palmcool', 'nsc-sentinel-vision'),
  'con-emberline': under('con-mep', 'mep-palmcool', 'dom-emberline-fire'),
  'con-quillon': under('con-mep', 'mep-palmcool', 'dom-quillon-hvac'),
  'con-bluewren': under('con-mep', 'mep-palmcool', 'dom-bluewren-plumbing'),
  'con-amberfield': under('con-mep', 'mep-palmcool', 'dom-amberfield-boards'),
  'con-tidewater': under('con-mep', 'mep-palmcool', 'sup-tidewater-electrical', 'supply'),
} as const;

interface SeedCompany {
  id: string;
  party_type: string;
  access_mode: 'user' | 'record';
}

interface SeedContract {
  id: string;
  title: string;
  amount_aed: number;
  parties: string[];
  contract_roles: { company: string; role: string }[];
}

let world: Awaited<ReturnType<typeof startContractApp>>;
let seed: () => Promise<void>;
let companyOfParticipant: ReadonlyMap<string, string>;
let organisations: ReadonlyMap<string, string>;

/** The numbers the register would have given them in this order, on the project's code. */
const referenceOf = (seedId: string): string => {
  const position = DEMO_CONTRACTS.findIndex(({ id }) => id === seedId) + 1;
  return `CTR-LHT-${String(position).padStart(4, '0')}`;
};
const seedIdOf = (reference: string): string =>
  DEMO_CONTRACTS.find(({ id }) => referenceOf(id) === reference)?.id ?? reference;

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
  organisations = organisationIds;
  companyOfParticipant = new Map([...organisationIds].map(([reference, id]) => [id, reference]));
  seed = () =>
    seedDemoContracts(
      {
        database: world.database,
        register: world.app.get(ContractRegisterService),
        records: world.app.get(ContractRecords),
      },
      {
        tenantId: TENANT,
        projectId: PROJECT,
        actorId: USER.developer,
        organisationIds,
        today: '2027-01-01',
      },
    );
  await seed();
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const idOf = async (seedId: string): Promise<string> => {
  const [row] = await world.rows<{ id: string }>('select id from contract where reference = $1', [
    referenceOf(seedId),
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

  it('are stored with the kind, form, pricing basis, parent and parties of the design', async () => {
    const rows = await world.rows<{
      reference: string;
      kind: string;
      contract_form: string | null;
      pricing_basis: string | null;
      parent: string | null;
      role: string;
      participant_id: string;
    }>(
      `select c.reference, c.kind, c.contract_form, c.pricing_basis, p.reference as parent,
              cp.role, cp.participant_id
         from contract c
         left join contract p on p.id = c.parent_contract_id
         join contract_party cp on cp.contract_id = c.id`,
    );
    const stored: Record<string, unknown[]> = {};
    for (const row of rows) {
      const id = seedIdOf(row.reference);
      stored[id] ??= [
        row.kind,
        row.contract_form,
        row.pricing_basis,
        row.parent === null ? null : seedIdOf(row.parent),
        {},
      ];
      (stored[id][4] as Record<string, unknown>)[row.role] = companyOfParticipant.get(
        row.participant_id,
      );
    }

    expect(stored).toEqual(DESIGN);
    // One company per role: a second one would have been overwritten above.
    expect(rows).toHaveLength(
      Object.values(DESIGN).reduce((sum, [, , , , roles]) => sum + Object.keys(roles).length, 0),
    );
  });

  it('are written between companies of the types and access the seed gives them', async () => {
    const { companies } = parse(
      readFileSync(
        new URL('../../../docs/design/demo-seed/02-parties.yaml', import.meta.url),
        'utf8',
      ),
    ) as { companies: SeedCompany[] };
    const rows = await world.rows<{
      participant_id: string;
      party_type: string;
      access_mode: string;
    }>(
      `select distinct p.id as participant_id, p.party_type, p.access_mode
         from contract_party cp join participants p on p.id = cp.participant_id`,
    );

    for (const row of rows) {
      const reference = companyOfParticipant.get(row.participant_id);
      const company = companies.find(({ id }) => id === reference);
      expect([row.party_type, row.access_mode], reference).toEqual([
        company?.party_type,
        company?.access_mode === 'record' ? 'record_only' : 'user',
      ]);
    }
  });

  it('are all in the register, with one primary contract', async () => {
    const list = await world.call('developer', 'GET', `${BASE}?limit=100`);
    const { items } = list.json<{ items: { reference: string; isPrimary: boolean }[] }>();

    expect(items.map(({ reference }) => reference).sort()).toEqual(
      DEMO_CONTRACTS.map(({ id }) => referenceOf(id)).sort(),
    );
    expect(items.filter(({ isPrimary }) => isPrimary).map(({ reference }) => reference)).toEqual([
      referenceOf('con-main'),
    ]);
  });

  // The design gives no completion date: these are invented for the demo, counted from the day
  // the demo is made. 290 days is the project's handover.
  it('record_a_completion_date_on_each_main_contract', async () => {
    for (const [seedId, completion] of [
      ['con-main', '2027-10-18'],
      ['con-mep', '2027-10-03'],
    ] as const) {
      const dates = await world.call('developer', 'GET', `${BASE}/${await idOf(seedId)}/dates`);
      expect(dates.json(), seedId).toMatchObject({
        lastSeq: 1,
        initialCompletionDate: completion,
        currentCompletionDate: completion,
      });
    }
    expect(await world.rows('select 1 from contract_date_entries')).toHaveLength(2);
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
                         (select count(*) from contract_date_entries)::int as dates,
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
        {
          tenantId: TENANT,
          projectId: PROJECT,
          actorId: USER.developer,
          signers: new Map([[PARTY.mainContractor, USER.mainContractor]]),
          today: new Date(),
        },
      );

    await seedClaims();
    await seedClaims();

    const claims = await world.rows<{ claim_no: number; stage: string; late: boolean }>(
      `select claim_no, stage, (due_on < (now() at time zone 'Asia/Dubai')::date and stage <> 'paid') as late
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

    // A company reads the names on its own steps: they must be its own people's.
    const signed = await world.rows<{ actor_user_id: string }>(
      'select distinct actor_user_id from payment_claim_step where actor_org_id = $1',
      [PARTY.mainContractor],
    );
    expect(signed).toEqual([{ actor_user_id: USER.mainContractor }]);
  });
});

describe('the demo bill of quantities', () => {
  it('is seeded once for the main contractor, every item priced', async () => {
    const audit = new AuditWriter();
    const seedBill = () =>
      seedDemoBoq(
        { database: world.database, grants: new RecordGrantService(audit), audit },
        {
          tenantId: TENANT,
          projectId: PROJECT,
          actorId: USER.developer,
          organisationId: PARTY.mainContractor,
        },
      );

    await seedBill();
    await seedBill();

    const [count] = await world.rows(
      `select (select count(*) from boq_bill)::int as bills,
              (select count(*) from boq_section)::int as sections,
              (select count(*) from boq_item)::int as items,
              (select count(*) from boq_item_price)::int as prices`,
    );
    expect(count).toEqual({ bills: 1, sections: 2, items: 6, prices: 6 });
  });
});

describe('the demo contract terms', () => {
  it('are seeded once, with their rates, events and notices', async () => {
    const seedTerms = () =>
      seedDemoCommercialTerms(
        {
          database: world.database,
          audit: new AuditWriter(),
          moneyGuard: new MoneyGuard({ warn: () => undefined }),
          calendars: new CalendarService(new DrizzleCalendarSettings()),
          clock: systemClock,
        },
        {
          tenantId: TENANT,
          projectId: PROJECT,
          actorId: USER.developer,
          organisationIds: organisations,
        },
      );

    await seedTerms();
    await seedTerms();

    const [counts] = await world.rows<Record<string, number>>(
      `select (select count(*) from contract_term)::int as terms,
              (select count(*) from contract_money_term)::int as money,
              (select count(*) from contract_event)::int as events,
              (select count(*) from contract_notice where reply_due_on is not null)::int as notices`,
    );
    expect(counts).toEqual({
      terms: DEMO_TERMS.length,
      money: DEMO_MONEY_TERMS.length,
      events: DEMO_EVENTS.length,
      notices: DEMO_NOTICES.length,
    });
  });
});

describe('the demo subcontract records', () => {
  it('are seeded once, by the main contractor, with notice where it was given', async () => {
    const seedRecords = () =>
      seedDemoSubcontracts(
        {
          database: world.database,
          audit: new AuditWriter(),
          numbering: new NumberingService({ debug: () => undefined }),
          clock: systemClock,
        },
        {
          tenantId: TENANT,
          projectId: PROJECT,
          actorId: USER.developer,
          organisationIds: organisations,
        },
      );

    await seedRecords();
    await seedRecords();

    const [counts] = await world.rows<Record<string, number>>(
      `select (select count(*) from subcontract_term)::int as terms,
              (select count(*) from back_charge)::int as charges,
              (select count(*) from back_charge where status = 'notified')::int as notified`,
    );
    const charged = DEMO_SUBCONTRACTS.flatMap((one) => one.charge ?? []);
    expect(counts).toEqual({
      terms: DEMO_SUBCONTRACTS.length,
      charges: charged.length,
      notified: charged.filter((one) => one.notifiedDaysAgo !== undefined).length,
    });
  });
});
