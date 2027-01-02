/**
 * Man-hours and the safety figures (M08-4a), with real sessions: who enters and confirms hours,
 * what each company reads, and that the figures hold no name.
 */
import {
  manHoursListSchema,
  manHoursSchema,
  safetyStatisticsSchema,
  incidentDetailSchema,
  type ManHours,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  adviser,
  colleague,
  company,
  developer,
  get,
  holder,
  newPlace,
  PROJECT,
  refused,
  rival,
  run,
  send,
  TENANT,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

let manager: Person;
let second: Person;
let otherContractor: Person;
let representative: Person;
/** A subcontractor with no login. */
let subcontractor: string;

beforeAll(async () => {
  manager = await colleague(holder, 'hse_manager');
  second = await colleague(holder, 'hse_manager');
  const enabling = await company('enabling_contractor', 'hse_manager');
  otherContractor = await colleague(enabling, 'hse_manager');
  representative = await colleague(developer, 'developer_representative');
  subcontractor = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Record-only sub', array['domestic_subcontractor'])`,
    [subcontractor, TENANT],
  );
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $1, 'domestic_subcontractor', 'record_only', 'active')`,
    [subcontractor, TENANT, PROJECT],
  );
});

const thisMonth = () => new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 7);

const entry = (organisationId: string, month = thisMonth(), hoursWorked = 200_000) => ({
  organisationId,
  month,
  hoursWorked,
  headcountAverage: null,
  sourceNote: 'Gate records, summed by hand.',
});

async function entered(person: Person, body: object): Promise<ManHours> {
  const response = await send(person, 'POST', '/man-hours', body);
  expect(response.statusCode, response.body).toBe(201);
  return manHoursSchema.parse(response.json());
}

const figures = async (person: Person, month = thisMonth()) => {
  const response = await get(person, `/safety-statistics?from=${month}&to=${month}`);
  expect(response.statusCode, response.body).toBe(200);
  return safetyStatisticsSchema.parse(response.json());
};

describe('man-hours', () => {
  it('are entered by a company for itself, and by the main contractor for a company without a login', async () => {
    const own = await entered(manager, entry(holder.organisationId, '2026-01'));
    expect(own.status).toBe('provisional');
    await entered(manager, entry(subcontractor, '2026-01'));
    await refused(
      send(manager, 'POST', '/man-hours', entry(otherContractor.organisationId, '2026-01')),
      422,
      'organisationId',
    );
    await refused(
      send(otherContractor, 'POST', '/man-hours', entry(subcontractor, '2026-02')),
      422,
      'organisationId',
    );
    await refused(
      send(adviser, 'POST', '/man-hours', entry(adviser.organisationId, '2026-01')),
      404,
    );
    await refused(
      send(manager, 'POST', '/man-hours', entry(holder.organisationId, '2026-01')),
      409,
      'MAN_HOURS_PERIOD_DUPLICATE',
    );
    await refused(
      send(manager, 'POST', '/man-hours', entry(holder.organisationId, '2099-01')),
      422,
      'month',
    );
  });

  it('are not entered for a company with a login, whatever else it is appointed as', async () => {
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values (gen_random_uuid(), $1, $2, $3, 'supplier', 'record_only', 'active')`,
      [TENANT, PROJECT, otherContractor.organisationId],
    );
    const theirs = entry(otherContractor.organisationId, '2026-04');
    await refused(send(manager, 'POST', '/man-hours', theirs), 422, 'organisationId');
    // The other tests judge that company as a contractor and nothing else.
    await run(`delete from participants where organisation_id = $1 and party_type = 'supplier'`, [
      otherContractor.organisationId,
    ]);
  });

  it('are confirmed by another person, and again after a correction', async () => {
    const own = await entered(manager, entry(holder.organisationId, '2026-03'));
    const url = `/man-hours/${own.id}`;
    await refused(
      send(manager, 'PUT', `${url}/confirmation`, {}, own.rowVersion),
      403,
      'MAN_HOURS_OWN_CONFIRMATION',
    );
    await refused(send(otherContractor, 'PUT', `${url}/confirmation`, {}, own.rowVersion), 404);
    const confirmed = manHoursSchema.parse(
      (await send(second, 'PUT', `${url}/confirmation`, {}, own.rowVersion)).json(),
    );
    expect(confirmed.status).toBe('confirmed');
    const correction = {
      hoursWorked: 150_000.5,
      headcountAverage: 80,
      sourceNote: 'Recounted from the gate records.',
    };
    await refused(send(second, 'PUT', url, correction, own.rowVersion), 409, 'STALE_VERSION');
    const corrected = manHoursSchema.parse(
      (await send(second, 'PUT', url, correction, confirmed.rowVersion)).json(),
    );
    expect(corrected).toMatchObject({ status: 'provisional', hoursWorked: 150_000.5 });
    // Whoever corrected it does not confirm it.
    await refused(send(second, 'PUT', `${url}/confirmation`, {}, corrected.rowVersion), 403);
    const again = await send(manager, 'PUT', `${url}/confirmation`, {}, corrected.rowVersion);
    expect(manHoursSchema.parse(again.json()).status).toBe('confirmed');
  });

  it('are listed to their own company only', async () => {
    const listed = async (person: Person) =>
      manHoursListSchema
        .parse((await get(person, '/man-hours')).json())
        .items.map((item) => item.organisationId);
    expect(new Set(await listed(manager))).toEqual(new Set([holder.organisationId, subcontractor]));
    expect(await listed(otherContractor)).toEqual([]);
    await refused(get(adviser, '/man-hours'), 404);
  });
});

describe('the safety figures', () => {
  it('count the project for all, and each company for who may see it', async () => {
    const reported = await send(holder, 'POST', '/incidents', {
      reportedKind: 'near_miss',
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
      locationNodeId: await newPlace(),
      summary: 'A load swung close to the scaffold.',
      sharedSummary: 'A near miss at the crane.',
      summaryLanguage: 'en',
      workStopped: false,
      injured: [],
    });
    const incident = incidentDetailSchema.parse(reported.json());
    await send(
      holder,
      'PUT',
      `/incidents/${incident.id}/classification`,
      { class: 'near_miss', cases: [], emirate: 'dubai' },
      incident.rowVersion,
    );
    await entered(manager, entry(holder.organisationId));
    await entered(otherContractor, entry(otherContractor.organisationId, thisMonth(), 1000));

    const forDeveloper = await figures(representative);
    expect(forDeveloper.project).toMatchObject({
      hoursWorked: 201_000,
      nearMisses: 1,
      ltifr: 0,
      trir: 0,
      provisional: true,
    });
    expect(forDeveloper.organisations.map((one) => one.organisationId).sort()).toEqual(
      [holder.organisationId, otherContractor.organisationId].sort(),
    );
    expect((await figures(adviser)).organisations).toHaveLength(2);
    // Another contractor sees the project and itself.
    const forOther = await figures(otherContractor);
    expect(forOther.project.hoursWorked).toBe(201_000);
    expect(forOther.organisations.map((one) => one.organisationId)).toEqual([
      otherContractor.organisationId,
    ]);
    // A month nobody entered: the counts stay and no rate is shown.
    expect((await figures(representative, '2025-05')).project).toMatchObject({
      hoursWorked: null,
      ltifr: null,
    });
    await refused(get(rival, '/safety-statistics?from=2025-01&to=2028-12'), 422, 'from');
    await refused(get(representative, '/safety-statistics?from=2020-01&to=2026-12'), 422, 'from');
  });
});
