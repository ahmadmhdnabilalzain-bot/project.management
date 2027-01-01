/**
 * The variation register as signed-in people of each party use it. The money wall (L-086, L-090):
 * the client's own people and the raising contractor read a price; consultants, the cost consultant
 * included, learn only that there is one, in no answer, error, count, log, event or table read.
 * Real application, sessions, tables and row-level security; only the identity provider is a
 * stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { Variation, VariationDetail, VariationList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type Person, seatsOn } from './support/seats.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const VARIATIONS = `${BASE}/variations`;
/** Digits that occur nowhere else, so that a search of the whole database can find them. */
const AMOUNT = 987_654_321_377;
const AUTHORITY = 555_444_333_222;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
let fixture: Fixture;
let app: StartedAuthApp;
let database: Database;

type Who =
  | 'director'
  | 'finance'
  | 'representative'
  | 'certifier'
  | 'consultantQs'
  | 'costConsultant'
  | 'surveyor'
  | 'manager'
  | 'rival';
const who = {} as Record<Who, Person>;
/** The parties that must never learn an amount. */
const WALLED: readonly Who[] = [
  'certifier',
  'consultantQs',
  'costConsultant',
  'representative',
  'rival',
];
const browsers = new Map<Person, Browser>();
const logLines: string[] = [];
let contractId: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function browserOf(person: Person): Promise<Browser> {
  const known = browsers.get(person);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  browsers.set(person, browser);
  return browser;
}

interface Sent {
  readonly body?: object;
  readonly version?: number;
  readonly key?: string;
}

async function call(
  person: Person,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  options: Sent = {},
) {
  const browser = await browserOf(person);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
}

const nameOf = (person: Person) =>
  Object.entries(who).find(([, known]) => known === person)?.[0] ?? 'unknown';

const draftBody = (extra: object = {}) => ({
  contractId,
  titleEn: 'Relocate the substation',
  lang: 'en',
  cause: 'site_condition',
  ...extra,
});

async function draft(extra: object = {}): Promise<VariationDetail> {
  const response = await call(who.surveyor, 'POST', VARIATIONS, { body: draftBody(extra) });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<VariationDetail>();
}

async function read(person: Person, id: string): Promise<VariationDetail> {
  const response = await call(person, 'GET', `${VARIATIONS}/${id}`);
  expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(200);
  return response.json<VariationDetail>();
}

const priceUrl = (id: string, contract = contractId) =>
  `${BASE}/contracts/${contract}/variations/${id}/commercial`;

const priceBody = (quotedMinor: number | null = AMOUNT) => ({
  currency: 'AED',
  estimatedMinor: null,
  quotedMinor,
  valuationBasis: 'lump_sum',
  justification: 'Extra cable and a new base.',
});

async function price(id: string, quotedMinor: number | null = AMOUNT, version?: number) {
  const response = await call(who.surveyor, 'PUT', priceUrl(id), {
    body: priceBody(quotedMinor),
    ...(version === undefined ? {} : { version }),
  });
  expect(response.statusCode, response.body).toBe(200);
}

const command = async (person: Person, id: string, action: string, body?: object) => {
  const { rowVersion } = await read(who.surveyor, id);
  return call(person, 'POST', `${VARIATIONS}/${id}/${action}`, {
    ...(body === undefined ? {} : { body }),
    version: rowVersion,
  });
};

async function submitted(extra: object = {}, quotedMinor = AMOUNT): Promise<VariationDetail> {
  const { id } = await draft(extra);
  await price(id, quotedMinor);
  const response = await command(who.surveyor, id, 'submit');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<VariationDetail>();
}

const policyUrl = () => `${BASE}/contracts/${contractId}/approval-policy`;

async function company(person: Person, partyType: string, role: string, name: string) {
  await run(`update organisations set party_types = array[$2], legal_name_en = $3 where id = $1`, [
    person.organisationId,
    partyType,
    name,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
}

async function mainContract(contractor: Person, reference: string): Promise<string> {
  const response = await call(who.finance, 'POST', `${BASE}/contracts`, {
    body: {
      kind: 'main',
      reference,
      parties: [
        { participantId: who.finance.participantId, role: 'employer' },
        { participantId: contractor.participantId, role: 'contractor' },
        { participantId: who.certifier.participantId, role: 'engineer' },
        { participantId: who.costConsultant.participantId, role: 'pqs' },
      ],
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

beforeAll(async () => {
  fixture = await startWorkflowPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  for (const name of ['finance', 'certifier', 'costConsultant', 'surveyor', 'rival'] as const) {
    who[name] = await people.seat(PROJECT);
  }
  await company(who.finance, 'developer', 'developer_finance', 'Cedar Developments');
  await company(who.certifier, 'lead_consultant', 'certifier', 'Keystone');
  await company(who.costConsultant, 'cost_consultant', 'developer_representative', 'Tally');
  await company(who.surveyor, 'main_contractor', 'quantity_surveyor', 'Ironbark');
  await company(who.rival, 'enabling_contractor', 'quantity_surveyor', 'Rival');
  const colleague = async (of: Person, role: string) => {
    const person = await people.colleague(PROJECT, of, role);
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
        where project_member_id = (select id from project_members where user_id = $1)`,
      [person.userId],
    );
    return person;
  };
  who.director = await colleague(who.finance, 'project_director');
  who.representative = await colleague(who.finance, 'developer_representative');
  who.consultantQs = await colleague(who.certifier, 'consultant_quantity_surveyor');
  who.manager = await colleague(who.surveyor, 'project_manager');

  database = fixture.createAppDatabase(6);
  app = await startAuthApp(
    { LOG_LEVEL: 'trace' },
    { write: (line) => logLines.push(line) },
    database,
  );
  contractId = await mainContract(who.surveyor, 'ORD-1');
}, 240_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a draft', () => {
  it('is the raising company’s alone until it is served or submitted', async () => {
    const created = await draft();
    expect(created).toMatchObject({
      status: 'draft',
      ref: null,
      hasCost: false,
      ownerApprovalRequired: null,
      actions: ['edit', 'serve_early_warning', 'submit', 'withdraw'],
    });
    await price(created.id);

    expect((await read(who.manager, created.id)).hasCost).toBe(true);
    for (const person of [who.director, ...WALLED.map((name) => who[name])]) {
      const hidden = await call(person, 'GET', `${VARIATIONS}/${created.id}`);
      expect(hidden.statusCode, `${nameOf(person)} ${hidden.body}`).toBe(404);
      const list = await call(person, 'GET', VARIATIONS);
      expect(list.json<VariationList>().items.map((item) => item.id)).not.toContain(created.id);
      const asked = await call(person, 'GET', priceUrl(created.id));
      expect(asked.statusCode, asked.body).toBe(404);
    }
  });

  it('is changed by its company with If-Match, and by nobody else', async () => {
    const { id, rowVersion } = await draft();
    const edit = (person: Person, version: number) =>
      call(person, 'PATCH', `${VARIATIONS}/${id}`, { body: { titleEn: 'Move it' }, version });

    expect((await edit(who.rival, rowVersion)).statusCode).toBe(404);
    const changed = await edit(who.surveyor, rowVersion);
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<Variation>().titleEn).toBe('Move it');
    expect((await edit(who.surveyor, rowVersion)).statusCode).toBe(409);
  });

  it('once shown to every party, is still changed by its company alone', async () => {
    const { id } = await submitted();
    const open = await draft();
    const served = await command(who.surveyor, open.id, 'serve-early-warning', {
      awarenessDate: '2026-12-18',
      servedOn: '2026-12-20',
      servedTo: 'both',
    });
    expect(served.statusCode, served.body).toBe(200);
    const { rowVersion } = await read(who.surveyor, open.id);

    for (const person of [who.rival, who.director, who.certifier]) {
      const edited = await call(person, 'PATCH', `${VARIATIONS}/${open.id}`, {
        body: { titleEn: 'Theirs' },
        version: rowVersion,
      });
      expect(edited.statusCode, `${nameOf(person)} ${edited.body}`).toBe(403);
      for (const action of ['submit', 'withdraw']) {
        const done = await command(person, open.id, action);
        expect(done.statusCode, `${nameOf(person)} ${action} ${done.body}`).toBe(403);
      }
      const priced = await call(person, 'PUT', priceUrl(id), { body: priceBody(1) });
      expect(priced.statusCode, `${nameOf(person)} ${priced.body}`).toBe(403);
    }
  });

  it('refuses a price in its words, and a creator who is not the contractor', async () => {
    const priced = await call(who.surveyor, 'POST', VARIATIONS, {
      body: draftBody({ titleEn: 'Extra for AED 4,500' }),
    });
    expect(priced.statusCode, priced.body).toBe(422);
    for (const person of [who.director, who.certifier, who.costConsultant, who.representative]) {
      const response = await call(person, 'POST', VARIATIONS, { body: draftBody() });
      expect(response.statusCode, response.body).toBe(403);
    }
    // A contractor that is not the contractor of this contract.
    const rival = await call(who.rival, 'POST', VARIATIONS, { body: draftBody() });
    expect(rival.statusCode, rival.body).toBe(403);
  });

  it('is created once per idempotency key', async () => {
    const key = randomUUID();
    const first = await call(who.surveyor, 'POST', VARIATIONS, { body: draftBody(), key });
    const again = await call(who.surveyor, 'POST', VARIATIONS, { body: draftBody(), key });
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
  });
});

describe('submitting', () => {
  it('needs a price when there is cost, and a statement of time when there is none', async () => {
    const bare = await draft();
    const early = await command(who.surveyor, bare.id, 'submit');
    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'PROPOSAL_INCOMPLETE' });

    await price(bare.id, null);
    const unpriced = await command(who.surveyor, bare.id, 'submit');
    expect(unpriced.json()).toMatchObject({ code: 'PROPOSAL_INCOMPLETE' });

    const timeOnly = await draft({ timeEffectDaysClaimed: 12 });
    const sent = await command(who.surveyor, timeOnly.id, 'submit');
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json<Variation>()).toMatchObject({ status: 'proposal_submitted', hasCost: false });
  });

  it('numbers the variation and shows it, without an amount, to every party', async () => {
    const sent = await submitted();
    expect(sent.ref).toMatch(/^VAR-/);
    expect(sent.ownerApprovalRequired).toBe(true);
    for (const person of [who.director, ...WALLED.map((name) => who[name])]) {
      const seen = await read(person, sent.id);
      expect(seen).toMatchObject({ status: 'proposal_submitted', hasCost: true, actions: [] });
      const list = await call(person, 'GET', `${VARIATIONS}?limit=100`);
      expect(list.statusCode, list.body).toBe(200);
      const text = `${JSON.stringify(seen)}${list.body}`;
      expect(text).not.toContain(String(AMOUNT));
      expect(text).not.toMatch(/Minor|currency|justification|Extra cable/);
    }
  });

  it('freezes the price and the text', async () => {
    const { id, rowVersion } = await submitted();
    const edit = await call(who.surveyor, 'PATCH', `${VARIATIONS}/${id}`, {
      body: { titleEn: 'Later' },
      version: rowVersion,
    });
    expect(edit.json()).toMatchObject({ code: 'VARIATION_NOT_EDITABLE' });
    const repriced = await call(who.surveyor, 'PUT', priceUrl(id), {
      body: priceBody(1),
      version: 1,
    });
    expect(repriced.statusCode, repriced.body).toBe(422);
    expect(repriced.json()).toMatchObject({ code: 'VARIATION_NOT_EDITABLE' });
    const entries = await call(
      who.director,
      'GET',
      priceUrl(id).replace('commercial', 'cost-entries'),
    );
    expect(entries.json()).toMatchObject({
      items: [{ cycleNo: 1, kind: 'quotation', amountMinor: AMOUNT, currency: 'AED' }],
    });
  });
});

describe('the price', () => {
  let id: string;

  beforeAll(async () => {
    ({ id } = await submitted());
  });

  it('is read by the client’s director and by the raising contractor', async () => {
    for (const person of [who.director, who.surveyor, who.manager]) {
      const response = await call(person, 'GET', priceUrl(id));
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toMatchObject({ quotedMinor: AMOUNT, currency: 'AED' });
    }
  });

  it('is refused to every other party, on record, with nothing of it in the answer', async () => {
    const unpriced = await submitted({ timeEffectDaysClaimed: 1 }, AMOUNT);
    const before = await run(
      `select count(*)::int as n from audit_event where action = 'variation.price_refused'`,
    );
    for (const name of WALLED) {
      const person = who[name];
      for (const url of [
        priceUrl(id),
        priceUrl(unpriced.id),
        priceUrl(id).replace('commercial', 'cost-entries'),
      ]) {
        const response = await call(person, 'GET', url);
        expect(response.statusCode, `${name} ${response.body}`).toBe(403);
        expect(response.json()).toMatchObject({ code: 'CONTRACT_VALUE_NOT_SHOWN' });
        expect(response.body).not.toContain(String(AMOUNT));
      }
      const write = await call(person, 'PUT', priceUrl(id), { body: priceBody(1), version: 1 });
      expect(write.statusCode, `${name} ${write.body}`).toBe(403);
    }
    // The client's finance officer holds no `variation:view`.
    expect((await call(who.finance, 'GET', priceUrl(id))).statusCode).toBe(403);
    const after = await run(
      `select count(*)::int as n from audit_event where action = 'variation.price_refused'`,
    );
    const rows = [before.rows[0], after.rows[0]] as { n: number }[];
    expect((rows[1]?.n ?? 0) - (rows[0]?.n ?? 0)).toBeGreaterThanOrEqual(WALLED.length * 3);
  });

  it('is never entered by the client, and never through another contract’s address', async () => {
    const own = await draft();
    const director = await call(who.director, 'PUT', priceUrl(own.id), { body: priceBody() });
    expect(director.statusCode, director.body).toBe(404);
    const other = await mainContract(who.rival, 'ORD-2');
    expect((await call(who.director, 'GET', priceUrl(id, other))).statusCode).toBe(404);
    expect((await call(who.rival, 'GET', priceUrl(id, other))).statusCode).toBe(404);
  });

  it('is in no row of any table but its own two, and row security gives those to no other', async () => {
    const { rows: tables } = await run(
      `select format('%I.%I', schemaname, tablename) as name from pg_tables
        where schemaname not in ('pg_catalog', 'information_schema')`,
    );
    const holding: string[] = [];
    for (const { name } of tables as { name: string }[]) {
      const { rows } = await run(
        `select 1 from ${name} t where t::text like '%' || $1 || '%' limit 1`,
        [String(AMOUNT)],
      );
      if (rows.length > 0) holding.push(name);
    }
    expect(holding.sort()).toEqual([
      'public.variation_commercial',
      'public.variation_cost_entries',
    ]);
    expect(logLines.join('\n')).not.toContain(String(AMOUNT));

    for (const name of ['certifier', 'costConsultant', 'rival'] as const) {
      const person = who[name];
      const scope = {
        tenantId: TENANT,
        projectId: PROJECT,
        partyOrgId: person.organisationId,
        participantId: person.participantId,
      };
      for (const table of ['variation_commercial', 'variation_cost_entries']) {
        const seen = await database.withScope(scope, (tx) => tx.execute(`select * from ${table}`));
        expect(seen.rows, `${name} ${table}`).toEqual([]);
      }
    }
  });
});

describe('when the owner must approve', () => {
  const set = (person: Person, body: object, version?: number) =>
    call(person, 'PUT', policyUrl(), { body, ...(version === undefined ? {} : { version }) });
  const policy = {
    currency: 'AED',
    engineerAuthorityMinor: AUTHORITY,
    ownerReservedCauses: ['statutory_change'],
    ownerApprovalAlways: false,
  };

  it('is the employer’s to set and the two parties’ to read', async () => {
    for (const person of [who.surveyor, who.certifier, who.costConsultant, who.director]) {
      expect((await set(person, policy)).statusCode).toBe(403);
    }
    const stored = await set(who.finance, policy);
    expect(stored.statusCode, stored.body).toBe(200);
    expect((await set(who.finance, policy)).statusCode).toBe(409);
    const theirs = await call(who.surveyor, 'GET', policyUrl());
    expect(theirs.json()).toMatchObject({ engineerAuthorityMinor: AUTHORITY, rowVersion: 1 });
    for (const name of WALLED) {
      const response = await call(who[name], 'GET', policyUrl());
      expect(response.statusCode, response.body).toBe(403);
      expect(response.body).not.toContain(String(AUTHORITY));
    }
  });

  it('is never set by the contractor or a consultant', async () => {
    const before = await call(who.director, 'GET', policyUrl());
    for (const person of [who.manager, who.surveyor, who.certifier, who.costConsultant]) {
      const response = await call(person, 'PUT', policyUrl(), {
        body: {
          currency: 'AED',
          engineerAuthorityMinor: null,
          ownerReservedCauses: [],
          ownerApprovalAlways: false,
        },
      });
      expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(403);
    }
    expect((await call(who.director, 'GET', policyUrl())).body).toBe(before.body);
  });

  it('then follows the cause and the price', async () => {
    const within = await submitted({}, AUTHORITY);
    expect(within.ownerApprovalRequired).toBe(false);
    const above = await submitted({}, AUTHORITY + 1);
    expect(above.ownerApprovalRequired).toBe(true);
    const omission = await submitted({}, -(AUTHORITY + 1));
    expect(omission.ownerApprovalRequired).toBe(true);
    const reserved = await submitted({ cause: 'statutory_change' }, 1);
    expect(reserved.ownerApprovalRequired).toBe(true);
    // The contract states no measured basis, so a changed design is the owner's (Art. 829).
    const design = await submitted({ cause: 'design_change' }, 1);
    expect(design.ownerApprovalRequired).toBe(true);
  });
});

describe('the early warning and withdrawal', () => {
  it('shows the register row from the day it is served', async () => {
    const { id } = await draft();
    const served = await command(who.surveyor, id, 'serve-early-warning', {
      awarenessDate: '2026-12-01',
      servedOn: '2026-12-02',
      servedTo: 'both',
    });
    expect(served.statusCode, served.body).toBe(200);
    expect(served.json<Variation>().status).toBe('notified');
    expect((await read(who.certifier, id)).earlyWarning).toEqual({
      awarenessDate: '2026-12-01',
      servedOn: '2026-12-02',
      servedTo: 'both',
    });
  });

  it('ends with the company’s withdrawal, and only its own', async () => {
    const { id } = await submitted();
    for (const person of [who.director, who.certifier]) {
      expect((await command(person, id, 'withdraw')).statusCode).toBe(403);
    }
    const withdrawn = await command(who.surveyor, id, 'withdraw');
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    expect(withdrawn.json<VariationDetail>()).toMatchObject({ status: 'withdrawn', actions: [] });
    const again = await command(who.surveyor, id, 'withdraw');
    expect(again.json()).toMatchObject({ code: 'VARIATION_ALREADY_DECIDED' });
  });
});

describe('the register', () => {
  it('pages in order, filters, and says nothing of money', async () => {
    const seen: string[] = [];
    let cursor = '';
    do {
      const response = await call(who.certifier, 'GET', `${VARIATIONS}?limit=2${cursor}`);
      expect(response.statusCode, response.body).toBe(200);
      const page = response.json<VariationList>();
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor === null ? '' : `&cursor=${page.nextCursor}`;
    } while (cursor !== '');
    expect(new Set(seen).size).toBe(seen.length);
    const all = await call(who.certifier, 'GET', `${VARIATIONS}?limit=100`);
    expect(all.json<VariationList>().items.map((item) => item.id)).toEqual(seen);

    const filtered = await call(
      who.certifier,
      'GET',
      `${VARIATIONS}?status=withdrawn&hasCost=true&limit=100`,
    );
    const items = filtered.json<VariationList>().items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.status === 'withdrawn' && item.hasCost)).toBe(true);
    expect((await call(who.certifier, 'GET', `${VARIATIONS}?sort=amount`)).statusCode).toBe(400);
    // A cursor is bound to the filters it was made for.
    const first = await call(who.certifier, 'GET', `${VARIATIONS}?limit=1`);
    const next = first.json<VariationList>().nextCursor ?? '';
    const moved = await call(who.certifier, 'GET', `${VARIATIONS}?status=withdrawn&cursor=${next}`);
    expect(moved.statusCode).toBe(400);
  });
});
