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

interface Notice {
  readonly id: string;
  readonly ruleKey: string;
  readonly step: number;
  readonly mark: string;
  readonly status: string;
  readonly displayState: string;
  readonly referenceNo: string | null;
  readonly rowVersion: number;
}

interface Incident {
  readonly id: string;
  readonly ref: string;
  readonly summary: string | null;
  readonly sharedSummary: string;
  readonly personsInjured: number | null;
  readonly rowVersion: number;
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

  const now = await walk.get('holder', `/incidents/${incident.id}`);
  const { rowVersion, cases } = (await now.json()) as Incident;
  const classification = {
    class: 'lost_time',
    cases: cases.map((one) => ({ caseId: one.id, injuryClass: 'lost_time', lostDays: 2 })),
    emirate: 'dubai',
    authorityArea: 'dda',
  };
  const url = `/incidents/${incident.id}/classification`;
  await expectStatus(
    await walk.send('adviser', 'PUT', url, classification, rowVersion),
    403,
    'adviser classifies',
  );
  await expectStatus(
    await walk.send('holder', 'PUT', url, classification, rowVersion),
    200,
    'holder classifies',
  );
  seen('adviser: classifying refused (403); HSE officer: classified as lost time, 2 days each');

  const notices = async (party: (typeof parties)[number]) => {
    const response = await walk.get(party, `/incidents/${incident.id}/notices`);
    await expectStatus(response, 200, `${party} reads the notices`);
    return ((await response.json()) as { items: Notice[] }).items;
  };
  const listed = await notices('manager');
  for (const one of listed) {
    seen(`notice ${one.ruleKey} step ${String(one.step)}: ${one.displayState}, ${one.mark}`);
  }
  const federal = listed.find((one) => one.ruleKey.endsWith('fed_work_injury') && one.step === 1);
  if (federal === undefined) throw new Error('No federal notice was computed.');
  const sentUrl = `/incidents/${incident.id}/notices/${federal.id}/sent`;
  const sent = { sentAt: new Date().toISOString(), method: 'website', referenceNo: 'TEST-77' };
  await expectStatus(
    await walk.send('holder', 'PUT', sentUrl, sent, federal.rowVersion),
    403,
    'officer records',
  );
  await expectStatus(
    await walk.send('manager', 'PUT', sentUrl, sent, federal.rowVersion),
    200,
    'manager records',
  );
  seen('HSE officer: recording the notice refused (403); HSE manager: recorded as sent');
  for (const party of ['adviser', 'client'] as const) {
    const seenByThem = (await notices(party)).find((one) => one.id === federal.id);
    expect(seenByThem).toMatchObject({ status: 'sent', referenceNo: null });
    seen(`${party}: sees that the authority was told, and no reference number`);
  }
  await expectStatus(
    await walk.get('rival', `/incidents/${incident.id}/notices`),
    200,
    'an employer of an injured person reads',
  );

  await investigate(walk, incident.id);

  const list = await walk.get('client', '/incidents');
  await expectStatus(list, 200, 'client lists');
  expect(await list.text()).not.toMatch(/wet stair|Invented/);
  seen('client: the list carries no description and no name');
});

/** From the classified incident to a closed one, and what the other companies read of it. */
async function investigate(walker: typeof walk, id: string): Promise<void> {
  const base = `/incidents/${id}`;
  const current = async (path = '') => {
    const response = await walker.get('manager', `${base}${path}`);
    await expectStatus(response, 200, `manager reads ${path}`);
    return (await response.json()) as {
      rowVersion: number;
      status: string;
      investigation: { rowVersion: number } | null;
      items: { id: string; status: string; rowVersion: number }[];
    };
  };
  const put = async (
    party: (typeof parties)[number],
    path: string,
    data: object,
    version: number,
    status = 200,
  ) =>
    expectStatus(
      await walker.send(party, 'PUT', `${base}${path}`, data, version),
      status,
      `${party} ${path}`,
    );
  const reviewVersion = async () =>
    (await current('/investigation')).investigation?.rowVersion ?? 0;

  await put('holder', '/investigation', {}, (await current()).rowVersion);
  const causes = {
    method: 'five_whys',
    causes: [
      { kind: 'root', category: 'management_system', statement: 'Invented root cause.' },
      { kind: 'contributing', category: 'site_conditions', statement: 'Invented other cause.' },
    ],
  };
  await put('holder', '/investigation/causes', causes, await reviewVersion());
  await put('holder', '/investigation/submission', {}, await reviewVersion());
  await expectStatus(
    await walker.get('client', `${base}/investigation`),
    403,
    'client reads the investigation',
  );
  const accept = { decision: 'accepted' };
  await put('holder', '/investigation/review', accept, await reviewVersion(), 403);
  await put('manager', '/investigation/review', accept, await reviewVersion());
  seen('officer investigated and submitted; accepting their own refused (403); manager accepted');
  seen('client: reading the investigation and its causes refused (403)');

  const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const added = await walker.send('holder', 'POST', `${base}/actions`, {
    type: 'corrective',
    description: 'Invented full instruction.',
    sharedDescription: 'Invented shared instruction.',
    language: 'en',
    ownerOrgId: CONTRACTOR,
    dueOn: day,
  });
  await expectStatus(added, 201, 'officer adds an action');
  for (const party of ['adviser', 'client', 'rival'] as const) {
    const response = await walker.get(party, `${base}/actions`);
    await expectStatus(response, 200, `${party} reads the actions`);
    expect(await response.json()).toMatchObject({
      items: [{ description: null, sharedDescription: 'Invented shared instruction.' }],
    });
    seen(`${party}: reads the shared words of the action only`);
  }

  await put('manager', '/closure', {}, (await current()).rowVersion, 409);
  seen('manager: closing with open notices, work and actions refused (409)');
  const notices = (await current('/notices')).items.filter((one) => one.status === 'pending');
  for (const one of notices) {
    const reason = { reason: 'Invented reason.' };
    await put('manager', `/notices/${one.id}/not-required`, reason, one.rowVersion);
  }
  const resumed = { resumedAt: new Date().toISOString(), note: 'Invented note.' };
  await put('manager', '/work-resumed', resumed, (await current()).rowVersion);
  const [action] = (await current('/actions')).items;
  if (action === undefined) throw new Error('The action is gone.');
  await put('manager', `/actions/${action.id}/done`, {}, action.rowVersion);
  const [done] = (await current('/actions')).items;
  const verified = { decision: 'verified' };
  await put('manager', `/actions/${action.id}/verification`, verified, done?.rowVersion ?? 0, 403);
  await put('holder', `/actions/${action.id}/verification`, verified, done?.rowVersion ?? 0);
  seen('manager did the action; verifying it themselves refused (403); officer verified it');
  await put('holder', '/closure', {}, (await current()).rowVersion, 403);
  await put('manager', '/closure', {}, (await current()).rowVersion);
  seen('investigator: closing refused (403); HSE manager: closed');

  const closed = await walker.get('client', base);
  expect(await closed.json()).toMatchObject({ status: 'closed', summary: null });
  seen('client: sees the incident closed, and still no description');
}
