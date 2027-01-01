import type { WorkflowDelegations } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  decide,
  joinLater,
  openStep,
  read,
  run,
  sentForReview,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

/** A reviewer on leave hands their steps to a colleague, through real sessions (ADR-0014 D2). */

// The deputies join after the submission, so the open step does not name them as reviewers.
const APPROVE = { outcome: 'approved' };
const day = (offset: number): string =>
  new Date(Date.now() + 4 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

let submittal: string;

beforeAll(async () => {
  await startStory();
  submittal = await sentForReview();
  expect((await decide('checker', submittal, APPROVE)).statusCode).toBe(200);
  await joinLater('deputy', 'lead_consultant_design_manager');
  await joinLater('secondDeputy', 'lead_consultant_design_manager');
});

afterAll(stopStory);

const delegate = (who: 'resident' | 'developer' | 'manager', to: string, body: object = {}) =>
  call(who, 'POST', '/workflow/delegations', {
    body: { delegateUserId: to, startsOn: day(0), endsOn: day(5), ...body },
  });

const itemsOf = async (userId: string): Promise<number> =>
  (await run(`select 1 from work_item where owner_user_id = $1 and status = 'open'`, [userId])).rows
    .length;

const audited = async (action: string): Promise<number> =>
  (await run(`select 1 from audit_event where action = $1`, [action])).rows.length;

/** What the record offers this person to decide, which is what the screen shows. */
const offered = async (who: 'deputy' | 'resident'): Promise<number> =>
  (await read(who, submittal)).reviewSteps.flatMap((step) => step.choices).length;

describe('handing your review to a colleague', () => {
  it('is refused for a person of another company, for yourself and for an unknown person', async () => {
    for (const who of ['engineer', 'resident'] as const) {
      const refused = await delegate('resident', userOf(who));
      expect(refused.statusCode, refused.body).toBe(422);
      expect(refused.json()).toMatchObject({ code: 'DELEGATION_NOT_ELIGIBLE' });
    }
    const unknown = await delegate('resident', '00000000-0000-4000-8000-000000000009');
    expect(unknown.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('lists the colleagues one may hand to, and nobody of another company', async () => {
    const listed = await call('resident', 'GET', '/workflow/delegations');
    expect(listed.statusCode, listed.body).toBe(200);
    const ids = listed.json<{ colleagues: { userId: string }[] }>().colleagues.map((c) => c.userId);
    expect(ids).toContain(userOf('deputy'));
    for (const who of ['resident', 'engineer', 'developer', 'stranger'] as const) {
      expect(ids).not.toContain(userOf(who));
    }
    expect((await call('developer', 'GET', '/workflow/delegations')).statusCode).toBe(403);
    const contractor = await call('manager', 'GET', '/workflow/delegations');
    expect(contractor.statusCode, contractor.body).toBe(200);
    expect(contractor.body).not.toContain(userOf('deputy'));
  });

  it('is refused with dates that are over or the wrong way round', async () => {
    const over = await delegate('resident', userOf('deputy'), {
      startsOn: day(-3),
      endsOn: day(-1),
    });
    expect(over.statusCode, over.body).toBe(422);
    const backwards = await delegate('resident', userOf('deputy'), {
      startsOn: day(3),
      endsOn: day(1),
    });
    expect(backwards.statusCode).toBe(400);
  });

  it('is refused for a person whose role may not delegate', async () => {
    const refused = await delegate('developer', userOf('deputy'));
    expect(refused.statusCode, refused.body).toBe(403);
  });

  it('gives the colleague nothing before it is granted, or before it starts', async () => {
    expect(
      (await decide('deputy', submittal, APPROVE, await openStep('resident', submittal)))
        .statusCode,
    ).toBe(403);

    const later = await delegate('resident', userOf('deputy'), { startsOn: day(2) });
    expect(later.statusCode, later.body).toBe(201);
    expect(await itemsOf(userOf('deputy'))).toBe(0);
    expect(
      (await decide('deputy', submittal, APPROVE, await openStep('resident', submittal)))
        .statusCode,
    ).toBe(403);
  });

  it('shows the colleague what waits, and takes it back when it is ended', async () => {
    const granted = await delegate('resident', userOf('deputy'));
    expect(granted.statusCode, granted.body).toBe(201);
    expect(await itemsOf(userOf('deputy'))).toBe(1);
    expect(await audited('workflow.delegated')).toBeGreaterThan(0);
    expect(await offered('deputy')).toBeGreaterThan(0);
    const { id } = granted.json<{ id: string }>();

    const notTheirs = await call('manager', 'DELETE', `/workflow/delegations/${id}`);
    expect(notTheirs.statusCode, notTheirs.body).toBe(404);

    // Row security hides it from another company; within the company only the delegator ends it.
    const colleague = await call('deputy', 'DELETE', `/workflow/delegations/${id}`);
    expect(colleague.statusCode, colleague.body).toBe(404);

    const ended = await call('resident', 'DELETE', `/workflow/delegations/${id}`);
    expect(ended.statusCode, ended.body).toBe(204);
    expect(await itemsOf(userOf('deputy'))).toBe(0);
    expect(await offered('deputy')).toBe(0);
    expect(await audited('workflow.delegation_revoked')).toBe(1);
    expect(
      (await decide('deputy', submittal, APPROVE, await openStep('resident', submittal)))
        .statusCode,
    ).toBe(403);
  });

  it('passes the waiting step on with an onward delegation, and takes both back', async () => {
    const granted = await delegate('resident', userOf('deputy'));
    const onward = await call('deputy', 'POST', '/workflow/delegations', {
      body: { delegateUserId: userOf('secondDeputy'), startsOn: day(0), endsOn: day(5) },
    });
    expect(onward.statusCode, onward.body).toBe(201);
    expect(await itemsOf(userOf('secondDeputy'))).toBe(1);

    const { id } = granted.json<{ id: string }>();
    expect((await call('resident', 'DELETE', `/workflow/delegations/${id}`)).statusCode).toBe(204);

    expect(await itemsOf(userOf('deputy'))).toBe(0);
    expect(await itemsOf(userOf('secondDeputy'))).toBe(0);
    expect(await itemsOf(userOf('resident'))).toBe(1);
    const onwardId = onward.json<{ id: string }>().id;
    expect((await call('deputy', 'DELETE', `/workflow/delegations/${onwardId}`)).statusCode).toBe(
      204,
    );
  });

  it('lets the colleague decide, and records whom the decision was for', async () => {
    expect((await delegate('resident', userOf('deputy'))).statusCode).toBe(201);
    const step = await openStep('resident', submittal);

    const decided = await decide('deputy', submittal, APPROVE, step);

    expect(decided.statusCode, decided.body).toBe(200);
    expect((await read('resident', submittal)).state).toBe('approved');
    const { rows } = await run(
      `select actor_id, acting_for_user_id from grt_workflow_decision where step_id = $1`,
      [step.stepId],
    );
    expect(rows).toEqual([{ actor_id: userOf('deputy'), acting_for_user_id: userOf('resident') }]);
    expect(await itemsOf(userOf('deputy'))).toBe(0);
    expect(await itemsOf(userOf('resident'))).toBe(0);
  });

  it('shows both sides what is running, by name, until it is ended', async () => {
    const granted = await delegate('resident', userOf('deputy'), { startsOn: day(1) });
    const { id } = granted.json<{ id: string }>();
    const listOf = async (who: 'resident' | 'deputy') =>
      (await call(who, 'GET', '/workflow/delegations')).json<WorkflowDelegations>();
    const [ofResident, ofDeputy] = [await listOf('resident'), await listOf('deputy')];
    const mine = { id, otherUserId: userOf('deputy'), otherName: 'deputy', startsOn: day(1) };
    const theirs = { id, otherUserId: userOf('resident'), otherName: 'resident' };
    expect(ofResident.given).toContainEqual(expect.objectContaining(mine));
    expect(ofResident.received).toEqual([]);
    expect(ofDeputy.received).toContainEqual(expect.objectContaining(theirs));
    expect(ofDeputy.given).not.toContainEqual(expect.objectContaining({ id }));
    expect((await call('resident', 'DELETE', `/workflow/delegations/${id}`)).statusCode).toBe(204);
    expect((await listOf('resident')).given).not.toContainEqual(expect.objectContaining({ id }));
  });
});
