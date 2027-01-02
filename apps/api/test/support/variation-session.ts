/**
 * The people of each party, a main contract between them and the requests they make, over the real
 * application, sessions, tables and row-level security. Only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type { VariationDetail } from '@pm/contracts';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { afterAll, beforeAll, expect } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { type Person, seatsOn } from './seats.js';
import { startWorkflowPostgres } from './workflow-postgres.js';

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
export const BASE = `/api/v1/projects/${PROJECT}`;
export const VARIATIONS = `${BASE}/variations`;
/** Digits that occur nowhere else, so that a search of the whole database can find them. */
export const AMOUNT = 987_654_321_377;
export const AUTHORITY = 555_444_333_222;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
export let fixture: Fixture;
export let app: StartedAuthApp;
export let database: Database;

export type Who =
  | 'director'
  | 'finance'
  | 'representative'
  | 'certifier'
  | 'consultantQs'
  | 'resident'
  | 'designManager'
  | 'costConsultant'
  | 'surveyor'
  | 'manager'
  | 'rival';
export const who = {} as Record<Who, Person>;
/** The parties that must never learn an amount. */
export const WALLED: readonly Who[] = [
  'certifier',
  'consultantQs',
  'costConsultant',
  'representative',
  'rival',
];
const browsers = new Map<Person, Browser>();
export const logLines: string[] = [];
export let contractId: string;

export const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** Signs the person in again with a second factor, as a signature asks. */
export async function stepUp(person: Person): Promise<void> {
  const browser = await browserOf(person);
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/sign');
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = app.idp.issueCode({
    sub: person.subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}

/**
 * Signs a person in with a second factor from the start, for a test that needs more of them than
 * the limit on signing in again allows in a minute.
 */
export async function signInWithSecondFactor(person: Person): Promise<void> {
  const browser = new Browser(app);
  await browser.signIn(person.subject, '/', undefined, { acr: 'pm-mfa' });
  browsers.set(person, browser);
}

export async function browserOf(person: Person): Promise<Browser> {
  const known = browsers.get(person);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  browsers.set(person, browser);
  return browser;
}

export interface Sent {
  readonly body?: object;
  readonly version?: number;
  readonly key?: string;
}

export async function call(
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

export const nameOf = (person: Person) =>
  Object.entries(who).find(([, known]) => known === person)?.[0] ?? 'unknown';

export const draftBody = (extra: object = {}) => ({
  contractId,
  titleEn: 'Relocate the substation',
  lang: 'en',
  cause: 'site_condition',
  ...extra,
});

export async function draft(extra: object = {}): Promise<VariationDetail> {
  const response = await call(who.surveyor, 'POST', VARIATIONS, { body: draftBody(extra) });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<VariationDetail>();
}

export async function read(person: Person, id: string): Promise<VariationDetail> {
  const response = await call(person, 'GET', `${VARIATIONS}/${id}`);
  expect(response.statusCode, `${nameOf(person)} ${response.body}`).toBe(200);
  return response.json<VariationDetail>();
}

export const priceUrl = (id: string, contract = contractId) =>
  `${BASE}/contracts/${contract}/variations/${id}/commercial`;

export const priceBody = (quotedMinor: number | null = AMOUNT) => ({
  currency: 'AED',
  estimatedMinor: null,
  quotedMinor,
  valuationBasis: 'lump_sum',
  justification: 'Extra cable and a new base.',
});

export async function price(id: string, quotedMinor: number | null = AMOUNT, version?: number) {
  const response = await call(who.surveyor, 'PUT', priceUrl(id), {
    body: priceBody(quotedMinor),
    ...(version === undefined ? {} : { version }),
  });
  expect(response.statusCode, response.body).toBe(200);
}

export const command = async (person: Person, id: string, action: string, body?: object) => {
  const { rowVersion } = await read(who.surveyor, id);
  return call(person, 'POST', `${VARIATIONS}/${id}/${action}`, {
    ...(body === undefined ? {} : { body }),
    version: rowVersion,
  });
};

export async function submitted(
  extra: object = {},
  quotedMinor = AMOUNT,
): Promise<VariationDetail> {
  const { id } = await draft(extra);
  await price(id, quotedMinor);
  const response = await command(who.surveyor, id, 'submit');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<VariationDetail>();
}

export const policyUrl = () => `${BASE}/contracts/${contractId}/approval-policy`;

export async function company(person: Person, partyType: string, role: string, name: string) {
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

export async function mainContract(contractor: Person, reference: string): Promise<string> {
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

/** Starts the world in `beforeAll` and stops it afterwards. `override` stands in for providers. */
export function useVariationWorld(
  override?: (builder: TestingModuleBuilder) => void,
  env: Readonly<Record<string, string>> = {},
): void {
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
    who.resident = await colleague(who.certifier, 'resident_engineer');
    who.designManager = await colleague(who.certifier, 'lead_consultant_design_manager');

    database = fixture.createAppDatabase(6);
    app = await startAuthApp(
      { LOG_LEVEL: 'trace', ...env },
      { write: (line) => logLines.push(line) },
      database,
      [],
      override,
    );
    contractId = await mainContract(who.surveyor, 'ORD-1');
  }, 240_000);

  afterAll(async () => {
    await closeAuthApps();
    await fixture.stop();
  });
}
