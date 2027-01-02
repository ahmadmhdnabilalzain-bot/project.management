/** What the cost tests share: the parties, their contracts and the requests. */
import {
  incidentCostListSchema,
  incidentCostSchema,
  incidentDetailSchema,
  type IncidentCost,
  type IncidentDetail,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { beforeAll, expect } from 'vitest';
import { addParty, insertHeader } from './contract-fixtures.js';
import {
  adviser,
  appDatabase,
  colleague,
  company,
  developer,
  get,
  holder,
  newPlace,
  PROJECT,
  rival,
  run,
  send,
  TENANT,
  usePermitWorld,
} from './permit-world.js';
import type { Person } from './seats.js';

/** Invented, and unlike any other number in the database. */
export const AMOUNT = 918_273_645;

export let manager: Person;
export let director: Person;
/** A second contractor under the developer, with its own contract. */
export let enablingManager: Person;
/** A subcontractor of the main contractor, with no login. */
export let subcontractor: string;
export let rivalManager: Person;
export let adviserAsManager: Person;
export let mainContract: string;
export let subContract: string;

export const scope = (person: Person) => ({
  tenantId: TENANT,
  projectId: PROJECT,
  participantId: person.participantId,
});

export async function contract(
  kind: 'main' | 'subcontract',
  employer: Person,
  contractor: Pick<Person, 'participantId'>,
  more: readonly [Person, 'pmc'][] = [],
): Promise<string> {
  const id = randomUUID();
  await appDatabase().withScope(scope(employer), async (tx) => {
    await insertHeader(tx, id, {
      kind,
      ...(kind === 'main' ? {} : { parent: mainContract }),
    });
    await addParty(tx, id, employer.participantId, 'employer');
    await addParty(tx, id, contractor.participantId, 'contractor');
    for (const [person, role] of more) await addParty(tx, id, person.participantId, role);
  });
  return id;
}

/** A company with no login on the project; its organisation and participant share an id. */
export async function recordOnly(): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, array['domestic_subcontractor'])`,
    [id, TENANT, `Sub ${id}`],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $1, 'domestic_subcontractor', 'record_only', 'active')`,
    [id, TENANT, PROJECT],
  );
  return id;
}

/** The people and contracts of every cost test, on top of the permit world. */
export function useCostWorld(): void {
  usePermitWorld();
  beforeAll(async () => {
    manager = await colleague(holder, 'hse_manager');
    director = await colleague(developer, 'project_director');
    const enabling = await company('enabling_contractor', 'hse_manager');
    enablingManager = await colleague(enabling, 'project_manager');
    rivalManager = await colleague(rival, 'hse_manager');
    adviserAsManager = await colleague(adviser, 'hse_manager');
    mainContract = await contract('main', developer, holder, [[adviser, 'pmc']]);
    await contract('main', developer, enabling);
    subcontractor = await recordOnly();
    subContract = await contract('subcontract', holder, { participantId: subcontractor });
  });
}

export const today = () => new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10);

export async function reported(): Promise<IncidentDetail> {
  const response = await send(holder, 'POST', '/incidents', {
    reportedKind: 'property_damage',
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    locationNodeId: await newPlace(),
    summary: 'A hoist hit the edge of a slab.',
    sharedSummary: 'Damage on the second floor.',
    summaryLanguage: 'en',
    workStopped: false,
    injured: [],
  });
  expect(response.statusCode, response.body).toBe(201);
  return incidentDetailSchema.parse(response.json());
}

export const costs = (incident: IncidentDetail, entry = '') =>
  `/incidents/${incident.id}/cost-entries${entry}`;

export const fields = (over: object = {}) => ({
  kind: 'property_damage_repair',
  amountMinor: AMOUNT,
  currency: 'AED',
  incurredOn: today(),
  note: 'Repair of the slab edge.',
  language: 'en',
  claimStatus: 'none',
  ...over,
});

export async function record(
  person: Person,
  incident: IncidentDetail,
  bearingOrgId: string,
  over = {},
) {
  const response = await send(person, 'POST', costs(incident), {
    ...fields(over),
    bearingOrgId,
  });
  expect(response.statusCode, response.body).toBe(201);
  return incidentCostSchema.parse(response.json());
}

export async function listed(person: Person, incident: IncidentDetail): Promise<IncidentCost[]> {
  const response = await get(person, costs(incident));
  expect(response.statusCode, response.body).toBe(200);
  return incidentCostListSchema.parse(response.json()).items;
}
