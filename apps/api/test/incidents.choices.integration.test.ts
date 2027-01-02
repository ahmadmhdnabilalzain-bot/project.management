/**
 * What a new incident report may name, with real sessions: who is offered it, which places a person
 * limited to some is offered, and the company names an incident is read with.
 */
import { incidentChoicesSchema, incidentDetailSchema, incidentListSchema } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  adviser,
  colleague,
  company,
  developer,
  get,
  holder,
  newPlace,
  refused,
  run,
  send,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

const OK = 200;
const CREATED = 201;
const FORBIDDEN = 403;
const ONE_MINUTE_MS = 60_000;

let sub: Person;
beforeAll(async () => {
  sub = await company('enabling_contractor', 'hse_officer');
});

const choices = async (person: Person) => {
  const response = await get(person, '/incident-choices');
  expect(response.statusCode, response.body).toBe(OK);
  return incidentChoicesSchema.strict().parse(response.json());
};

const englishNameOf = async (organisationId: string) => {
  const { rows } = await run(`select legal_name_en as name from organisations where id = $1`, [
    organisationId,
  ]);
  return (rows[0] as { name: string }).name;
};

describe('what a new incident report may name', () => {
  it('is offered to a person who reports and cannot read the incidents', async () => {
    const place = await newPlace();
    const foreman = await colleague(holder, 'foreman');
    const offered = await choices(foreman);
    expect(offered.locations.map((one) => one.id)).toContain(place);
    // The injured person's employer is any company on the project, by name.
    expect(offered.companies).toContainEqual({
      organisationId: sub.organisationId,
      name: { en: await englishNameOf(sub.organisationId), ar: null },
    });
  });

  it('is hidden from who may not report', async () => {
    await refused(get(developer, '/incident-choices'), FORBIDDEN);
    await refused(get(adviser, '/incident-choices'), FORBIDDEN);
  });

  it('leaves out a company that was removed from the project', async () => {
    const gone = await company('enabling_contractor', 'hse_officer');
    await run(`update participants set status = 'removed' where organisation_id = $1`, [
      gone.organisationId,
    ]);
    const named = (await choices(holder)).companies.map((one) => one.organisationId);
    expect(named).toContain(holder.organisationId);
    expect(named).not.toContain(gone.organisationId);
  });

  it('is only the places a person limited to some may report in', async () => {
    const theirs = await newPlace();
    const other = await newPlace();
    const limited = await colleague(holder, 'foreman');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId, { disciplines: 'all', locations: [theirs] }],
    );
    const offered = (await choices(limited)).locations.map((one) => one.id);
    expect(offered).toContain(theirs);
    expect(offered).not.toContain(other);
  });
});

describe('the company names an incident is read with', () => {
  it('names the reporting company in the list and each employer on the incident', async () => {
    const response = await send(holder, 'POST', '/incidents', {
      reportedKind: 'injury',
      occurredAt: new Date(Date.now() - ONE_MINUTE_MS).toISOString(),
      locationNodeId: await newPlace(),
      summary: 'A worker cut a hand on a steel offcut.',
      sharedSummary: 'A minor cut on the steel area.',
      summaryLanguage: 'en',
      workStopped: false,
      injured: [{ employerOrgId: sub.organisationId }],
    });
    expect(response.statusCode, response.body).toBe(CREATED);
    const written = incidentDetailSchema.strict().parse(response.json());
    const holderName = { en: await englishNameOf(holder.organisationId), ar: null };
    const subName = { en: await englishNameOf(sub.organisationId), ar: null };
    expect(written.ownerName).toEqual(holderName);
    expect(written.cases.map((one) => one.employerName)).toEqual([subName]);
    expect(written.location.id).toBe(written.locationNodeId);

    const listed = incidentListSchema.parse((await get(developer, '/incidents?limit=100')).json());
    expect(listed.items.find((item) => item.id === written.id)?.ownerName).toEqual(holderName);
  });
});
