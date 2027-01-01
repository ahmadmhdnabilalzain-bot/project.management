import { expect, test } from '@playwright/test';
import { BLOCK, expectStatus, seats, seen } from './api-seats.js';

// Incidents on the real stack (M08-3a): real sign-ins, the real API, database and key. Nothing is
// simulated and no incident is written into the database. There are no screens for incidents yet,
// so each party's acts go through its own signed-in browser to the routes. All data is invented.

const CONTRACTOR = '30000000-0000-4000-8000-000000000001';
const OTHER_CONTRACTOR = '30000000-0000-4000-8000-000000000004';
const DESCRIPTION = 'A worker slipped on the wet stair of the second floor.';
const SHARED = 'Work on the stair was stopped for an hour.';

const parties = ['holder', 'manager', 'adviser', 'client', 'rival'] as const;
const walk = seats(parties);

interface Incident {
  readonly id: string;
  readonly ref: string;
  readonly summary: string | null;
  readonly sharedSummary: string;
  readonly personsInjured: number | null;
  readonly cases: readonly { readonly id: string; readonly employerOrgId: string }[];
}

test('an incident, as every party reads it', async ({ browser }) => {
  await walk.signInAll(browser);

  const report = {
    reportedKind: 'injury',
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    locationNodeId: BLOCK(1),
    summary: DESCRIPTION,
    sharedSummary: SHARED,
    summaryLanguage: 'en',
    workStopped: true,
    injured: [{ employerOrgId: CONTRACTOR }, { employerOrgId: OTHER_CONTRACTOR }],
  };
  const withNumber = { ...report, summary: 'ID 784-1990-1234567-1 slipped.' };
  await expectStatus(
    await walk.send('holder', 'POST', '/incidents', withNumber),
    422,
    'an identity number',
  );
  seen('holder: a description with an Emirates ID number is refused (422)');

  const answer = await walk.send('holder', 'POST', '/incidents', report);
  await expectStatus(answer, 201, 'holder reports');
  const incident = (await answer.json()) as Incident;
  expect(incident).toMatchObject({ summary: DESCRIPTION, personsInjured: 2 });
  const caseOf = (employer: string) =>
    `/incidents/${incident.id}/cases/${
      incident.cases.find((one) => one.employerOrgId === employer)?.id ?? 'none'
    }`;
  const [own, other] = [caseOf(CONTRACTOR), caseOf(OTHER_CONTRACTOR)];
  seen(`holder: reported ${incident.ref} with two injured persons of two companies`);

  const person = { fullName: 'Invented Worker One' };
  await expectStatus(
    await walk.send('holder', 'PUT', `${other}/person`, person),
    404,
    'not theirs',
  );
  await expectStatus(await walk.send('holder', 'PUT', `${own}/person`, person), 200, 'own');
  await expectStatus(
    await walk.send('rival', 'PUT', `${other}/person`, { fullName: 'Invented Worker Two' }),
    200,
    'the other contractor records its own',
  );
  seen('holder: records its own employee (200), not the other company’s (404)');
  seen('other contractor: records its own employee (200)');

  const medical = { injuryNature: 'Bruised forearm, invented', treatmentLevel: 'first_aid' };
  await expectStatus(await walk.send('holder', 'PUT', `${own}/medical`, medical), 403, 'officer');
  await expectStatus(await walk.send('manager', 'PUT', `${own}/medical`, medical), 200, 'manager');
  const read = await walk.get('manager', `${own}/medical`);
  expect(await read.json()).toEqual(medical);
  seen('HSE officer: medical record refused (403); HSE manager: records and reads it (200)');

  for (const party of ['adviser', 'client'] as const) {
    const response = await walk.get(party, `/incidents/${incident.id}`);
    await expectStatus(response, 200, `${party} reads`);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      sharedSummary: SHARED,
      summary: null,
      personsInjured: null,
      cases: [],
    });
    expect(text).not.toMatch(/wet stair|Invented/);
    for (const address of [`${own}/person`, `${own}/medical`, `${other}/person`]) {
      expect([403, 404]).toContain((await walk.get(party, address)).status());
    }
    seen(`${party}: reads the shared words only; no person, no medical record, no case`);
  }

  const theirs = await walk.get('rival', `/incidents/${incident.id}`);
  await expectStatus(theirs, 200, 'the other contractor reads');
  const view = (await theirs.json()) as Incident;
  expect(view.summary).toBeNull();
  expect(view.cases.map((one) => one.employerOrgId)).toEqual([OTHER_CONTRACTOR]);
  await expectStatus(await walk.get('rival', `${own}/person`), 404, 'another’s person');
  expect((await walk.get('rival', `${other}/person`)).status()).toBe(200);
  seen('other contractor: its own case and person only; ours is 404');

  const list = await walk.get('client', '/incidents');
  await expectStatus(list, 200, 'client lists');
  expect(await list.text()).not.toMatch(/wet stair|Invented/);
  seen('client: the list carries no description and no name');
});
