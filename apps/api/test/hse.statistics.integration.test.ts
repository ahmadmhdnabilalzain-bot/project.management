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
import { addParty, insertHeader } from './support/contract-fixtures.js';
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

const hoursRow = (month: string, organisationId: string, isConfirmed: boolean) =>
  run(
    `insert into man_hours (id, tenant_id, project_id, organisation_id, period_start, hours_worked,
       source_note, entered_by, entered_at, status, confirmed_by, confirmed_at)
     values (gen_random_uuid(), $1, $2, $3, $4, 1000, 'Gate records.', $5, now(),
       case when $6::boolean then 'confirmed' else 'provisional' end,
       case when $6::boolean then $7::uuid end, case when $6::boolean then now() end)`,
    [TENANT, PROJECT, organisationId, `${month}-01`, manager.userId, isConfirmed, second.userId],
  );

async function confirmedHours(month: string, companies: readonly { organisationId: string }[]) {
  for (const { organisationId } of companies) await hoursRow(month, organisationId, true);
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
      hoursWorked: null,
      nearMisses: 1,
      ltifr: null,
      trir: null,
      provisional: true,
    });
    expect(forDeveloper.organisations.map((one) => one.organisationId).sort()).toEqual(
      [holder.organisationId, otherContractor.organisationId].sort(),
    );
    expect((await figures(adviser)).organisations).toHaveLength(2);
    // Two companies reported: to one of them the total would be the other's figures.
    for (const person of [manager, otherContractor]) {
      const seen = await figures(person);
      expect(seen.project).toBeNull();
      expect(seen.organisations.map((one) => one.organisationId)).toEqual([person.organisationId]);
    }
    await refused(get(rival, '/safety-statistics?from=2025-01&to=2028-12'), 422, 'from');
    await refused(get(representative, '/safety-statistics?from=2020-01&to=2026-12'), 422, 'from');
  });

  it('give the project no rate until every company with people on site has confirmed', async () => {
    const month = '2025-07';
    await confirmedHours(month, [holder, otherContractor, { organisationId: subcontractor }]);
    const empty = { hoursWorked: null, ltifr: null, trir: null, provisional: true };
    expect((await figures(representative, month)).project).toMatchObject(empty);
    await hoursRow(month, rival.organisationId, false);
    expect((await figures(representative, month)).project).toMatchObject(empty);
    await run(
      `update man_hours set status = 'confirmed', confirmed_by = $2, confirmed_at = now()
       where organisation_id = $1 and period_start = '2025-07-01'`,
      [rival.organisationId, second.userId],
    );
    // The consultant and the client enter no hours, and none are asked of them.
    expect((await figures(representative, month)).project).toMatchObject({
      hoursWorked: 4000,
      ltifr: 0,
      provisional: false,
    });
  });

  it('show a contractor the total only where nobody can be worked out from it', async () => {
    const total = async (person: Person, month: string) => (await figures(person, month)).project;
    await confirmedHours('2025-08', [holder, otherContractor]);
    expect(await total(manager, '2025-08')).toBeNull();
    expect(await total(representative, '2025-08')).not.toBeNull();
    // Two companies, both unseen: still too few.
    expect(await total(rival, '2025-08')).toBeNull();
    // The main contractor reads itself and its subcontractor, so the third would be left over.
    await confirmedHours('2025-09', [holder, otherContractor, { organisationId: subcontractor }]);
    expect(await total(manager, '2025-09')).toBeNull();
    expect(await total(otherContractor, '2025-09')).not.toBeNull();
    // A longer period is no way round: every month of it has to pass.
    const both = await get(manager, '/safety-statistics?from=2025-07&to=2025-08');
    expect(safetyStatisticsSchema.parse(both.json()).project).toBeNull();
    const july = await figures(manager, '2025-07');
    expect(july.project).not.toBeNull();
    expect(july.organisations.map((one) => one.organisationId).sort()).toEqual(
      [holder.organisationId, subcontractor].sort(),
    );
  });

  it('are confirmed by the project manager, who enters none', async () => {
    const projectManager = await colleague(holder, 'project_manager');
    await refused(
      send(projectManager, 'POST', '/man-hours', entry(holder.organisationId, '2025-10')),
      403,
    );
    const own = await entered(manager, entry(holder.organisationId, '2025-10'));
    const url = `/man-hours/${own.id}/confirmation`;
    const answer = await send(projectManager, 'PUT', url, {}, own.rowVersion);
    expect(manHoursSchema.parse(answer.json()).status).toBe('confirmed');
  });
});

async function contract(
  kind: 'main' | 'subcontract',
  employer: Person,
  contractorId: string,
  parent?: string,
): Promise<string> {
  const id = randomUUID();
  const scope = { tenantId: TENANT, projectId: PROJECT, participantId: employer.participantId };
  await appDatabase().withScope(scope, async (tx) => {
    await insertHeader(tx, id, { kind, ...(parent === undefined ? {} : { parent }) });
    await addParty(tx, id, employer.participantId, 'employer');
    await addParty(tx, id, contractorId, 'contractor');
  });
  return id;
}

describe('a project with two main contractors', () => {
  it('lets each enter for the companies it employs, and for no other', async () => {
    const other = await company('main_contractor', 'hse_manager');
    const unemployed = randomUUID();
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, 'Unemployed sub', array['domestic_subcontractor'])`,
      [unemployed, TENANT],
    );
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $1, 'domestic_subcontractor', 'record_only', 'active')`,
      [unemployed, TENANT, PROJECT],
    );
    const main = await contract('main', developer, holder.participantId);
    await contract('subcontract', holder, subcontractor, main);

    await entered(manager, entry(subcontractor, '2025-11'));
    const theirs = await colleague(other, 'hse_manager');
    await refused(
      send(theirs, 'POST', '/man-hours', entry(subcontractor, '2025-12')),
      422,
      'organisationId',
    );
    await refused(
      send(manager, 'POST', '/man-hours', entry(unemployed, '2025-11')),
      422,
      'organisationId',
    );
  });
});
