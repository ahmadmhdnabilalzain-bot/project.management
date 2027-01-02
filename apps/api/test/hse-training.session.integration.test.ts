import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  browserFor,
  type Counted,
  CONFLICT,
  consultant,
  CREATED,
  developer,
  FORBIDDEN,
  fixture,
  foreman,
  get,
  HELD,
  INVALID,
  listed,
  NOT_FOUND,
  officer,
  OK,
  ownWorkers,
  people,
  planTalk,
  post,
  rival,
  rivalWorker,
  type Seat,
  useTrainingScene,
  VALID_DAYS,
} from './support/hse-training-scene.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

/** Toolbox talks and their topics, as each party through its signed-in session. */
useTrainingScene();

describe('toolbox talks', () => {
  it('records the holder’s own workers, and closes the talk once', async () => {
    const talk = await planTalk(officer, foreman.userId);
    expect(talk.ref).toMatch(/^TBT-/);
    const path = `/tbt-sessions/${talk.id}`;

    expect((await post(officer, `${path}/close`)).statusCode).toBe(INVALID);
    const workerIds = ownWorkers.slice(0, 2);
    const recorded = await post(foreman, `${path}/attendance`, { workerIds });
    expect(recorded.statusCode, recorded.body).toBe(OK);
    expect((await post(foreman, `${path}/attendance`, { workerIds })).statusCode).toBe(CONFLICT);
    expect((await post(officer, `${path}/close`)).statusCode).toBe(OK);
    // Somebody not yet recorded: only the closing can refuse them.
    const late = await post(officer, `${path}/attendance`, { workerIds: [ownWorkers[2]] });
    expect(late.json()).toMatchObject({ detail: 'The talk is closed.' });

    const rows = await listed<{ workerId: string }>(officer, `${path}/attendance`);
    expect(rows.map((row) => row.workerId).sort()).toEqual([...workerIds].sort());
  });

  it('refuses another company’s worker, a stranger as presenter and a foreman’s own plan', async () => {
    const talk = await planTalk(officer);
    const path = `/tbt-sessions/${talk.id}/attendance`;

    const foreign = await post(officer, path, { workerIds: [rivalWorker] });
    expect(foreign.statusCode, foreign.body).toBe(INVALID);
    expect(foreign.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    // The foreman records only the talk they present.
    expect((await post(foreman, path, { workerIds: ownWorkers })).statusCode).toBe(FORBIDDEN);
    const stranger = await post(officer, '/induction-sessions', {
      language: 'en',
      heldOn: HELD,
      contentVersion: 1,
      validForDays: VALID_DAYS,
      presenterUserId: rival.userId,
    });
    expect(stranger.statusCode).toBe(INVALID);

    // A colleague whose seat was removed is no presenter either.
    const gone = await people().colleague(PROJECT_A1, officer, 'foreman');
    await fixture.adminExec(`update project_members set deleted_at = now() where user_id = $1`, [
      gone.userId,
    ]);
    const removed = await post(officer, '/induction-sessions', {
      language: 'en',
      heldOn: HELD,
      contentVersion: 1,
      validForDays: VALID_DAYS,
      presenterUserId: gone.userId,
    });
    expect(removed.statusCode, removed.body).toBe(INVALID);
  });

  it('shows another company no row, and no count under five', async () => {
    const talk = await planTalk(officer);
    await post(officer, `/tbt-sessions/${talk.id}/attendance`, { workerIds: ownWorkers });
    const seen = async (who: Seat) =>
      (await listed<Counted>(who, '/tbt-sessions')).find((row) => row.id === talk.id)?.peopleCount;

    expect(await seen(officer)).toBe(ownWorkers.length);
    expect(await seen(consultant)).toBeNull();
    expect(await seen(rival)).toBeNull();
    const path = `/tbt-sessions/${talk.id}/attendance`;
    expect(await listed(rival, path)).toEqual([]);
    // The resident engineer sees that talks happened, and not who attended.
    expect((await get(consultant, path)).statusCode).toBe(FORBIDDEN);
    // The client side holds no talk permission at all, so the routes are not there for it.
    expect((await get(developer, path)).statusCode).toBe(NOT_FOUND);
    expect((await get(developer, '/tbt-sessions')).statusCode).toBe(NOT_FOUND);
    const other = await post(rival, `/tbt-sessions/${talk.id}/close`);
    expect([FORBIDDEN, NOT_FOUND]).toContain(other.statusCode);
  });
});

describe('a session that has not been held', () => {
  it('takes no attendance and no result', async () => {
    const topic = await post(officer, '/tbt-topics', {
      title: `Tomorrow ${randomUUID()}`,
      language: 'en',
      contentVersion: 1,
    });
    const ahead = { language: 'en', heldOn: '2099-01-01' };
    const talk = await post(officer, '/tbt-sessions', {
      ...ahead,
      topicId: topic.json<{ id: string }>().id,
    });
    const induction = await post(officer, '/induction-sessions', {
      ...ahead,
      contentVersion: 1,
      validForDays: VALID_DAYS,
    });
    const attendance = await post(
      officer,
      `/tbt-sessions/${talk.json<{ id: string }>().id}/attendance`,
      { workerIds: [ownWorkers[0]] },
    );
    const result = await post(
      officer,
      `/induction-sessions/${induction.json<{ id: string }>().id}/results`,
      { results: [{ workerId: ownWorkers[0], result: 'passed' }] },
    );
    expect([attendance.statusCode, result.statusCode]).toEqual([INVALID, INVALID]);
  });
});

describe('the topic library', () => {
  const titles = async (who: Seat) =>
    (await listed<{ title: string }>(who, '/tbt-topics?limit=100')).map((row) => row.title);
  const add = (who: Seat, title: string) =>
    post(who, '/tbt-topics', { title, language: 'en', contentVersion: 1 });

  it('shows a company’s topic to it and to the one main contractor it works for', async () => {
    const enabler = await browserFor(
      await people().seat(PROJECT_A1, {
        partyType: 'enabling_contractor',
        role: 'hse_officer',
      }),
    );
    await fixture.adminExec(
      `update project_member_roles set abac_conditions = '{"locations": "all", "disciplines": "all"}'
       where role_key = 'hse_officer'`,
    );
    await fixture.adminExec(
      `insert into tbt_topics (id, tenant_id, title, language, content_version, created_by)
       values ($1, $2, 'Shipped', 'en', 1, $3)`,
      [randomUUID(), TENANT_A, officer.userId],
    );
    const mine = await add(enabler, 'Lifting at Bay 2');
    expect(mine.statusCode, mine.body).toBe(CREATED);

    // Two main contractors on the project, and no record of which one it works for.
    expect(await titles(officer)).not.toContain('Lifting at Bay 2');
    expect(await titles(rival)).toContain('Shipped');
    const theirs = await post(officer, '/tbt-sessions', {
      topicId: mine.json<{ id: string }>().id,
      language: 'en',
      heldOn: HELD,
    });
    expect(theirs.statusCode).toBe(INVALID);
    // The same words from another company are no clash, and tell nobody anything.
    expect((await add(officer, 'Lifting at Bay 2')).statusCode).toBe(CREATED);

    // The other main contractors leave: the officer's company is now the only one.
    await fixture.adminExec(
      `update participants set status = 'removed'
       where party_type = 'main_contractor' and organisation_id <> $1`,
      [officer.organisationId],
    );
    const seen = await titles(officer);
    expect(seen.filter((title) => title === 'Lifting at Bay 2')).toHaveLength(2);
    expect(await titles(enabler)).toEqual(expect.arrayContaining(['Shipped', 'Lifting at Bay 2']));
    expect((await titles(enabler)).filter((t) => t === 'Lifting at Bay 2')).toHaveLength(1);
  });
});
