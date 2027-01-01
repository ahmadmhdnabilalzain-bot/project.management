/**
 * Reporting and reading incidents (M08-3a), with real sessions, one company of each kind: who
 * reports, who reads which, what is refused, and what never goes into the free text.
 */
import { incidentDetailSchema, incidentListSchema, type IncidentDetail } from '@pm/contracts';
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
  refused,
  rival,
  run,
  send,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

/** Two contractors beside the main one: the companies that read only what involves them. */
let firstSub: Person;
let secondSub: Person;
beforeAll(async () => {
  firstSub = await company('enabling_contractor', 'hse_officer');
  secondSub = await company('enabling_contractor', 'hse_officer');
});

const report = async (changes: object = {}) => ({
  reportedKind: 'injury',
  occurredAt: new Date(Date.now() - 60_000).toISOString(),
  locationNodeId: await newPlace(),
  summary: 'A worker cut a hand on a steel offcut.',
  sharedSummary: 'A minor cut on the steel area.',
  summaryLanguage: 'en',
  workStopped: false,
  injured: [{ employerOrgId: firstSub.organisationId }],
  ...changes,
});

async function reported(by: Person, changes: object = {}): Promise<IncidentDetail> {
  const response = await send(by, 'POST', '/incidents', await report(changes));
  expect(response.statusCode, response.body).toBe(201);
  return incidentDetailSchema.strict().parse(response.json());
}

const ids = async (person: Person) => {
  const response = await get(person, '/incidents?limit=100');
  expect(response.statusCode, response.body).toBe(200);
  return incidentListSchema.parse(response.json()).items.map((item) => item.id);
};

describe('reporting an incident', () => {
  it('numbers it and writes one anonymous case per injured person', async () => {
    const detail = await reported(holder, {
      injured: [
        { employerOrgId: firstSub.organisationId },
        { employerOrgId: holder.organisationId },
      ],
    });
    expect(detail.ref).toMatch(/INC/);
    expect(detail).toMatchObject({ status: 'reported', class: null, personsInjured: 2 });
    expect(detail.cases.map((one) => [one.caseNo, one.employerOrgId])).toEqual([
      [1, firstSub.organisationId],
      [2, holder.organisationId],
    ]);
  });

  it('answers a repeated request with the same report', async () => {
    const [body, key] = [await report(), randomUUID()];
    const first = await send(holder, 'POST', '/incidents', body, undefined, key);
    const again = await send(holder, 'POST', '/incidents', body, undefined, key);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json<{ id: string }>().id).toBe(first.json<{ id: string }>().id);
  });

  it('keeps identity numbers, passport numbers and prices out of the words', async () => {
    for (const changes of [
      { summary: 'Emirates ID 784-1990-1234567-1 slipped on the stair.' },
      { reportedOnBehalfOf: 'Passport N1234567 crew' },
    ]) {
      await refused(
        send(holder, 'POST', '/incidents', await report(changes)),
        422,
        'PERSONAL_IDENTIFIER_IN_TEXT',
      );
    }
    const priced = await report({ summary: 'The repair will cost AED 5,000.' });
    await refused(send(holder, 'POST', '/incidents', priced), 422, 'MONEY_IN_TEXT');
  });

  it('refuses a time to come and names the project does not have', async () => {
    const future = await report({ occurredAt: new Date(Date.now() + 3_600_000).toISOString() });
    await refused(send(holder, 'POST', '/incidents', future), 422, 'INCIDENT_OCCURRED_IN_FUTURE');
    for (const changes of [
      { locationNodeId: randomUUID() },
      { wbsNodeId: randomUUID() },
      { injured: [{ employerOrgId: randomUUID() }] },
    ]) {
      const body = await report(changes);
      await refused(send(holder, 'POST', '/incidents', body), 422, 'REFERENCE_INVALID');
    }
  });
});

describe('who reads which incident', () => {
  it('shows the main contractor and the consultant every one, and another contractor none of it', async () => {
    const { id } = await reported(firstSub);
    for (const person of [holder, adviser]) expect(await ids(person)).toContain(id);
    expect(await ids(rival)).not.toContain(id);
  });

  it('shows another contractor those it reported or whose injured it employs, and no other', async () => {
    const theirs = await reported(holder);
    const own = await reported(secondSub, { injured: [] });
    const other = await reported(holder, { injured: [] });

    expect(await ids(firstSub)).toContain(theirs.id);
    expect(await ids(firstSub)).not.toContain(own.id);
    expect(await ids(secondSub)).toContain(own.id);
    for (const hidden of [theirs, other]) {
      expect(await ids(secondSub)).not.toContain(hidden.id);
      await refused(get(secondSub, `/incidents/${hidden.id}`), 404);
    }
    expect((await get(firstSub, `/incidents/${theirs.id}`)).statusCode).toBe(200);
    await refused(get(secondSub, `/incidents/${randomUUID()}`), 404);
  });

  it('is refused to a role that may report and not read', async () => {
    const foreman = await colleague(holder, 'foreman');
    const { id } = await reported(foreman);
    await refused(get(foreman, `/incidents/${id}`), 404);
    await refused(get(foreman, '/incidents'), 404);
  });

  it('keeps a person limited to one place to that place', async () => {
    const here = await reported(holder);
    const there = await reported(holder);
    const narrowed = await colleague(holder, 'hse_officer');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [narrowed.userId, { disciplines: 'all', locations: [here.locationNodeId] }],
    );
    expect(await ids(narrowed)).toContain(here.id);
    expect(await ids(narrowed)).not.toContain(there.id);
    await refused(get(narrowed, `/incidents/${there.id}`), 404);
  });

  it('pages newest first', async () => {
    const first = await reported(holder);
    const second = await reported(holder);
    const page = incidentListSchema.parse((await get(holder, '/incidents?limit=1')).json());
    expect(page.items.map((item) => item.id)).toEqual([second.id]);
    const next = await get(holder, `/incidents?limit=1&cursor=${page.nextCursor ?? ''}`);
    expect(incidentListSchema.parse(next.json()).items.map((item) => item.id)).toEqual([first.id]);
  });
});

describe('what each company reads', () => {
  const read = async (person: Person, id: string): Promise<IncidentDetail> => {
    const response = await get(person, `/incidents/${id}`);
    expect(response.statusCode, response.body).toBe(200);
    return incidentDetailSchema.strict().parse(response.json());
  };
  const injuredOfTwo = () => ({
    reportedOnBehalfOf: 'Steel crew Qzx',
    injured: [{ employerOrgId: firstSub.organisationId }, { employerOrgId: holder.organisationId }],
  });

  it('gives the reporting company the whole of its report', async () => {
    const { id } = await reported(holder, injuredOfTwo());
    const own = await read(holder, id);
    expect(own).toMatchObject({
      summary: 'A worker cut a hand on a steel offcut.',
      reportedOnBehalfOf: 'Steel crew Qzx',
      reportedBy: holder.userId,
      personsInjured: 2,
    });
    expect(own.cases).toHaveLength(2);
  });

  it('gives the client side and the consultants the shared words and no person', async () => {
    const pmc = await company('pmc', 'developer_representative');
    const { id } = await reported(holder, injuredOfTwo());
    for (const [who, person] of Object.entries({ developer, pmc, adviser })) {
      const seen = await read(person, id);
      expect(seen, who).toMatchObject({
        sharedSummary: 'A minor cut on the steel area.',
        summary: null,
        reportedOnBehalfOf: null,
        reportedBy: null,
        personsInjured: null,
        lostDaysTotal: 0,
        cases: [],
      });
      const list = await get(person, '/incidents?limit=100');
      expect(list.statusCode, `${who}: ${list.body}`).toBe(200);
      expect(list.body, who).not.toMatch(/offcut|Qzx/);
      const item = incidentListSchema.parse(list.json()).items.find((one) => one.id === id);
      expect(item?.personsInjured, who).toBeNull();
    }
  });

  it('gives an employer of an injured person its own case and no other', async () => {
    const { id } = await reported(holder, injuredOfTwo());
    const seen = await read(firstSub, id);
    expect(seen).toMatchObject({ summary: null, reportedBy: null, personsInjured: null });
    expect(seen.cases.map((one) => one.employerOrgId)).toEqual([firstSub.organisationId]);
  });

  it('refuses the client side a report of its own', async () => {
    const response = await send(developer, 'POST', '/incidents', await report());
    expect([403, 404], response.body).toContain(response.statusCode);
  });
});
