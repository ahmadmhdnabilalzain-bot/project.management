import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PATH,
  secondOfficer,
  enabling,
  type Row,
  raise,
  assign,
  photo,
  refusal,
  useObservationScene,
} from './support/hse-observation-scene.js';
import {
  browserFor,
  CONFLICT,
  consultant,
  CREATED,
  FORBIDDEN,
  fixture,
  foreman,
  get,
  INVALID,
  NOT_FOUND,
  officer,
  OK,
  people,
  post,
  rival,
  url,
  type Seat,
} from './support/hse-training-scene.js';
import { createNode, ctxA, PROJECT_A1 } from './support/project-structure-fixture.js';

/** The corrective action of an observation and its photos, as each party. */
useObservationScene();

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
