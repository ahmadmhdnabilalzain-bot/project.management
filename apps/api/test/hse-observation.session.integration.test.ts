import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  browserFor,
  CONFLICT,
  consultant,
  CREATED,
  developer,
  FORBIDDEN,
  fixture,
  foreman,
  get,
  INVALID,
  listed,
  NOT_FOUND,
  officer,
  OK,
  ownWorkers,
  people,
  post,
  rival,
  rivalWorker,
  type Seat,
  url,
  useTrainingScene,
} from './support/hse-training-scene.js';
import { createNode, ctxA, PROJECT_A1 } from './support/project-structure-fixture.js';

/** Safety observations, as each party through its signed-in session. */
useTrainingScene();

const PATH = '/observations';
let place: string;
let secondOfficer: Seat;
let enabling: Seat;
let otherEnabling: Seat;
/** A contractor with a login that does not oversee: an enabling contractor (L-061). */
let makeEnabler: () => Promise<Seat>;

beforeAll(async () => {
  place = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'OBS')).id;
  secondOfficer = await browserFor(await people().colleague(PROJECT_A1, officer, 'hse_officer'));
  makeEnabler = async () => {
    const person = await people().seat(PROJECT_A1, { role: 'hse_officer' });
    await fixture.adminExec(
      `update organisations set party_types = '{enabling_contractor}' where id = $1`,
      [person.organisationId],
    );
    await fixture.adminExec(
      `update participants set party_type = 'enabling_contractor' where id = $1`,
      [person.participantId],
    );
    // Its role is limited by location and discipline: this seat is limited by neither.
    await fixture.adminExec(
      `update project_member_roles set abac_conditions = '{"locations": "all", "disciplines": "all"}'
       where role_key = 'hse_officer'`,
    );
    return browserFor(person);
  };
  enabling = await makeEnabler();
  otherEnabling = await makeEnabler();
  await fixture.adminExec(
    `update project_member_roles set abac_conditions = '{"locations": "all", "disciplines": "all"}'
     where role_key = 'hse_officer'`,
  );
});

interface Row {
  readonly id: string;
  readonly ref: string;
  readonly status: string;
  readonly rowVersion: number;
  readonly dueAt: string | null;
  readonly reportedForWorkerId?: string | null;
}

const body = (more: object = {}) => ({
  obsType: 'unsafe_condition',
  category: 'work_at_height',
  riskRating: 'low',
  locationNodeId: place,
  description: 'No guard rail on the east edge.',
  descriptionLanguage: 'en',
  ...more,
});

const raise = async (who: Seat, more: object = {}): Promise<Row> => {
  const response = await post(who, PATH, body(more));
  expect(response.statusCode, response.body).toBe(CREATED);
  return response.json<Row>();
};

const assign = (who: Seat, id: string, to: Seat, more: object = {}) =>
  post(who, `${PATH}/${id}/assign`, {
    assigneeOrgId: to.organisationId,
    actionText: 'Fix the guard rail.',
    ...more,
  });

const patch = (who: Seat, id: string, version: number, change: object) =>
  who.browser.request(
    'PATCH',
    url(`${PATH}/${id}`),
    { 'x-pm-csrf': '1', origin: 'https://app.example.test', 'if-match': `"${String(version)}"` },
    undefined,
    change,
  );

/** A photo as the scanner leaves it; the upload itself is the attachment module's own test. */
const photo = (recordId: string, by: Seat, status = 'clean', type = 'image/jpeg') =>
  fixture.adminExec(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, original_filename,
       declared_content_type, size_bytes, storage_key, uploaded_by, status)
     select $1, tenant_id, id, 'hse_observation', $2, 'rail.jpg', $6, 12, $3, $4, $5
     from projects where id = '${PROJECT_A1}'`,
    [randomUUID(), recordId, randomUUID(), by.userId, status, type],
  );

const refusal = (response: { json: <T>() => T }) => response.json<{ code: string }>().code;

describe('raising and reading', () => {
  it('numbers each observation, and shows it to the overseeing parties only', async () => {
    const raised = await raise(foreman);
    expect(raised.ref).toMatch(/^OBS-/);
    expect(raised.status).toBe('open');

    for (const who of [officer, rival, consultant, developer]) {
      expect((await get(who, `${PATH}/${raised.id}`)).statusCode).toBe(OK);
    }
    expect((await get(enabling, `${PATH}/${raised.id}`)).statusCode).toBe(NOT_FOUND);
    expect(await listed<Row>(enabling, PATH)).toEqual([]);
    expect((await listed<Row>(officer, PATH)).map((row) => row.id)).toContain(raised.id);

    // The client side watches and never writes.
    expect((await post(developer, PATH, body())).statusCode).toBe(FORBIDDEN);
  });

  it('keeps a enabling to what it raised or was given', async () => {
    const own = await raise(enabling);
    expect((await listed<Row>(enabling, PATH)).map((row) => row.id)).toEqual([own.id]);
    expect((await get(otherEnabling, `${PATH}/${own.id}`)).statusCode).toBe(NOT_FOUND);
  });

  it('lets a suspended appointment add no reach to an active one', async () => {
    const other = await raise(officer);
    const both = await makeEnabler();
    expect((await get(both, `${PATH}/${other.id}`)).statusCode).toBe(NOT_FOUND);
    // The same company once held an overseeing part here, and it was suspended.
    await fixture.adminExec(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       select gen_random_uuid(), tenant_id, project_id, organisation_id, 'main_contractor', 'suspended'
       from participants where id = $1`,
      [both.participantId],
    );
    expect((await get(both, `${PATH}/${other.id}`)).statusCode).toBe(NOT_FOUND);
    expect(await listed<Row>(both, PATH)).toEqual([]);
  });

  it('names the labourer reported for to the raising company only', async () => {
    const raised = await raise(foreman, { reportedForWorkerId: ownWorkers[0] });
    const path = `${PATH}/${raised.id}`;
    expect((await get(officer, path)).json<Row>().reportedForWorkerId).toBe(ownWorkers[0]);
    for (const who of [rival, consultant, developer]) {
      expect((await get(who, path)).json<Row>().reportedForWorkerId).toBeNull();
    }
    const foreign = await post(officer, PATH, body({ reportedForWorkerId: rivalWorker }));
    expect(foreign.statusCode, foreign.body).toBe(INVALID);
  });

  it('refuses an unrated unsafe condition, an unknown place and an amount', async () => {
    expect((await post(officer, PATH, body({ riskRating: null }))).statusCode).toBe(400);
    const nowhere = await post(officer, PATH, body({ locationNodeId: randomUUID() }));
    expect(refusal(nowhere)).toBe('REFERENCE_INVALID');
    const priced = await post(officer, PATH, body({ description: 'Costs AED 5,000 to repair.' }));
    expect(refusal(priced)).toBe('MONEY_IN_TEXT');
  });

  it('keeps a role limited to another place out', async () => {
    const elsewhere = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'FAR'))
      .id;
    const limited = await browserFor(await people().colleague(PROJECT_A1, officer, 'foreman'));
    await fixture.adminExec(
      `update project_member_roles set abac_conditions = $1
       where project_member_id in (select id from project_members where user_id = $2)`,
      [JSON.stringify({ locations: [elsewhere] }), limited.userId],
    );
    const here = await raise(officer);
    const there = await raise(officer, { locationNodeId: elsewhere });

    expect((await get(limited, `${PATH}/${here.id}`)).statusCode).toBe(NOT_FOUND);
    expect((await listed<Row>(limited, PATH)).map((row) => row.id)).toEqual([there.id]);
    expect((await post(limited, PATH, body())).statusCode).toBe(FORBIDDEN);
  });
});

describe('correcting an open observation', () => {
  it('is for the raising company, on the version it read, until it is assigned', async () => {
    const raised = await raise(foreman);
    const change = { description: 'No guard rail on the west edge.' };

    expect((await patch(rival, raised.id, 1, change)).statusCode).toBe(FORBIDDEN);
    expect((await patch(officer, raised.id, 7, change)).statusCode).toBe(CONFLICT);
    const unrated = await patch(officer, raised.id, 1, { riskRating: null });
    expect(unrated.statusCode, unrated.body).toBe(INVALID);
    const edited = await patch(officer, raised.id, 1, change);
    expect(edited.statusCode, edited.body).toBe(OK);

    expect((await assign(officer, raised.id, rival)).statusCode).toBe(OK);
    expect(refusal(await patch(officer, raised.id, 3, change))).toBe('OBSERVATION_NOT_OPEN');
  });
});

describe('the corrective action', () => {
  it('is reported with a photo and closed by someone else', async () => {
    const raised = await raise(officer);
    const path = `${PATH}/${raised.id}`;
    expect(refusal(await post(rival, `${path}/done`))).toBe('OBSERVATION_NOT_ASSIGNED');
    expect((await assign(officer, raised.id, rival)).statusCode).toBe(OK);

    // Not the assigned company.
    expect((await post(officer, `${path}/done`)).statusCode).toBe(FORBIDDEN);
    expect(refusal(await post(rival, `${path}/done`))).toBe('OBSERVATION_PHOTO_REQUIRED');
    await photo(raised.id, officer);
    await photo(raised.id, rival, 'quarantined');
    await photo(raised.id, rival, 'clean', 'application/pdf');
    expect(refusal(await post(rival, `${path}/done`))).toBe('OBSERVATION_PHOTO_REQUIRED');
    await photo(raised.id, rival);
    expect(refusal(await post(officer, `${path}/close`))).toBe('OBSERVATION_NOT_DONE');
    expect((await post(rival, `${path}/done`)).statusCode).toBe(OK);

    // Whoever reported it done does not accept it; another company has no say.
    expect((await post(rival, `${path}/close`)).statusCode).toBe(FORBIDDEN);
    expect((await post(enabling, `${path}/close`)).statusCode).toBe(NOT_FOUND);
    const closed = await post(officer, `${path}/close`);
    expect(closed.statusCode, closed.body).toBe(OK);
    expect(closed.json<Row>().status).toBe('closed');
    expect((await assign(officer, raised.id, rival)).statusCode).toBe(INVALID);
  });

  it('goes back with a reason, and asks for a new photo', async () => {
    const raised = await raise(officer);
    const path = `${PATH}/${raised.id}`;
    await assign(officer, raised.id, rival);
    await photo(raised.id, rival);
    await post(rival, `${path}/done`);

    const back = await post(secondOfficer, `${path}/send-back`, { reason: 'The rail is loose.' });
    expect(back.statusCode, back.body).toBe(OK);
    expect(back.json()).toMatchObject({ status: 'assigned', sentBackReason: 'The rail is loose.' });
    expect(refusal(await post(rival, `${path}/done`))).toBe('OBSERVATION_PHOTO_REQUIRED');
  });

  it('refuses the named person as the one who accepts it', async () => {
    const raised = await raise(officer);
    const path = `${PATH}/${raised.id}`;
    const named = { assigneeUserId: secondOfficer.userId };
    expect((await assign(officer, raised.id, officer, named)).statusCode).toBe(OK);
    // Only the named person reports.
    await photo(raised.id, officer);
    expect((await post(officer, `${path}/done`)).statusCode).toBe(FORBIDDEN);
    await photo(raised.id, secondOfficer);
    expect((await post(secondOfficer, `${path}/done`)).statusCode).toBe(OK);
    expect((await post(secondOfficer, `${path}/close`)).statusCode).toBe(FORBIDDEN);
    expect((await post(officer, `${path}/close`)).statusCode).toBe(OK);
  });

  it('gives a high-risk condition a day at most, and never more on a second assignment', async () => {
    const raised = await raise(officer, { riskRating: 'high' });
    const before = Date.now();
    const far = new Date(before + 10 * 86_400_000).toISOString();
    const first = await assign(officer, raised.id, rival, { dueAt: far });
    const due = Date.parse(first.json<Row>().dueAt ?? '');
    expect(due).toBeGreaterThan(before);
    expect(due).toBeLessThanOrEqual(Date.now() + 86_400_000);

    const again = await assign(officer, raised.id, rival, { dueAt: far });
    expect(Date.parse(again.json<Row>().dueAt ?? '')).toBe(due);
  });

  it('goes only to a company and a person working on the project', async () => {
    const raised = await raise(officer);
    const stranger = await post(officer, `${PATH}/${raised.id}/assign`, {
      assigneeOrgId: randomUUID(),
      actionText: 'Fix it.',
    });
    expect(refusal(stranger)).toBe('REFERENCE_INVALID');
    const wrong = await assign(officer, raised.id, rival, { assigneeUserId: officer.userId });
    expect(refusal(wrong)).toBe('REFERENCE_INVALID');
    // A role without the permission to assign.
    expect((await assign(consultant, raised.id, rival)).statusCode).toBe(FORBIDDEN);

    await assign(officer, raised.id, rival);
    // Once assigned, a company that is neither side does not move it.
    expect((await assign(enabling, raised.id, enabling)).statusCode).toBe(NOT_FOUND);
  });

  it('answers a replayed command once', async () => {
    const raised = await raise(officer);
    const key = `"${randomUUID()}"`;
    const send = () =>
      officer.browser.request(
        'POST',
        url(`${PATH}/${raised.id}/assign`),
        { 'x-pm-csrf': '1', origin: 'https://app.example.test', 'idempotency-key': key },
        undefined,
        { assigneeOrgId: rival.organisationId, actionText: 'Fix the guard rail.' },
      );
    const first = await send();
    const second = await send();
    expect([first.statusCode, second.statusCode]).toEqual([OK, OK]);
    expect(second.json<Row>().rowVersion).toBe(first.json<Row>().rowVersion);
    expect(first.statusCode).not.toBe(CONFLICT);
  });
});

describe('who may move it on', () => {
  it('keeps an overseeing company that is neither side from moving or closing it', async () => {
    const raised = await raise(officer);
    const path = `${PATH}/${raised.id}`;
    expect((await assign(officer, raised.id, officer)).statusCode).toBe(OK);
    // It oversees and holds both permissions, but neither raised it nor has to act.
    expect((await assign(rival, raised.id, rival)).statusCode).toBe(FORBIDDEN);
    await photo(raised.id, officer);
    expect((await post(officer, `${path}/done`)).statusCode).toBe(OK);
    expect((await post(rival, `${path}/close`)).statusCode).toBe(FORBIDDEN);
    expect((await post(secondOfficer, `${path}/close`)).statusCode).toBe(OK);
  });

  it('decides a command on the place of the record, not on any place of the person', async () => {
    const elsewhere = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'AWY'))
      .id;
    // Assigns elsewhere only, and reads everywhere as a site engineer.
    const both = await browserFor(await people().colleague(PROJECT_A1, officer, 'hse_officer'));
    await fixture.adminExec(
      `update project_member_roles set abac_conditions = $1
       where project_member_id in (select id from project_members where user_id = $2)`,
      [JSON.stringify({ locations: [elsewhere], disciplines: 'all' }), both.userId],
    );
    await fixture.adminExec(
      `insert into project_member_roles
       select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(),
         'role_key', 'site_engineer',
         'abac_conditions', '{"locations": "all", "disciplines": "all"}'::jsonb))).*
       from project_member_roles r
       where project_member_id in (select id from project_members where user_id = $1)`,
      [both.userId],
    );
    const here = await raise(officer);
    expect((await get(both, `${PATH}/${here.id}`)).statusCode).toBe(OK);
    expect((await assign(both, here.id, rival)).statusCode).toBe(FORBIDDEN);
  });
});

describe('the photos of an observation', () => {
  const FILES = '/attachments';
  const list = (who: Seat, id: string) =>
    get(who, `${FILES}?recordType=hse_observation&recordId=${id}`);

  it('are as private as the observation', async () => {
    const raised = await raise(foreman);
    await photo(raised.id, foreman);
    for (const who of [foreman, officer, rival, consultant]) {
      expect((await list(who, raised.id)).statusCode).toBe(OK);
    }
    expect((await list(enabling, raised.id)).statusCode).toBe(NOT_FOUND);
  });

  it('are no longer taken once it is closed', async () => {
    const raised = await raise(officer);
    const path = `${PATH}/${raised.id}`;
    await assign(officer, raised.id, rival);
    await photo(raised.id, rival);
    await post(rival, `${path}/done`);
    expect((await post(officer, `${path}/close`)).statusCode).toBe(OK);
    const late = await post(officer, FILES, {
      recordType: 'hse_observation',
      recordId: raised.id,
      filename: 'rail.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 12,
    });
    expect(refusal(late)).toBe('ATTACHMENT_RECORD_CLOSED');
  });

  it('are added only by the company that raised it or has to act on it', async () => {
    const raised = await raise(officer);
    const slot = (who: Seat) =>
      post(who, FILES, {
        recordType: 'hse_observation',
        recordId: raised.id,
        filename: 'rail.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 12,
      });
    // It oversees and reads, and holds the permission to edit, but the record is not its own.
    expect((await slot(rival)).statusCode).toBe(FORBIDDEN);
    expect((await slot(officer)).statusCode).toBe(CREATED);
    await assign(officer, raised.id, rival);
    expect((await slot(rival)).statusCode).toBe(CREATED);
  });
});
