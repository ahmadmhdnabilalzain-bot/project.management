import type { WorkflowDelegations } from '@pm/contracts';
import { type DocumentTheme, reviewSheetV1, reviewStampV1 } from '@pm/doc-templates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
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
  type Person,
  waitingFor,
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

/** Stored items only: a delegation copies none, so a copy can never outlive it or hold a step. */
const storedItemsOf = async (userId: string): Promise<number> =>
  (await run(`select 1 from work_item where owner_user_id = $1 and status = 'open'`, [userId])).rows
    .length;

const listed = async (who: Person): Promise<number> => (await waitingFor(who)).length;

const moveDelegation = (id: string, startsOn: string, endsOn: string) =>
  run(`update workflow_delegation set starts_on = $2, ends_on = $3 where id = $1`, [
    id,
    startsOn,
    endsOn,
  ]);

const seatOf = (userId: string, roleKey: string, disciplines: string) =>
  run(
    `update project_member_roles r set role_key = $2, abac_conditions = $3
       from project_members m where m.id = r.project_member_id and m.user_id = $1`,
    [userId, roleKey, `{"disciplines": ${disciplines}, "locations": "all"}`],
  );

const roleOf = async (userId: string): Promise<string> => {
  const { rows } = await run(
    `select r.role_key from project_member_roles r
       join project_members m on m.id = r.project_member_id where m.user_id = $1`,
    [userId],
  );
  return (rows[0] as { role_key: string }).role_key;
};

const audited = async (action: string): Promise<number> =>
  (await run(`select 1 from audit_event where action = $1`, [action])).rows.length;

/** What the record offers this person to decide, which is what the screen shows. */
const offered = async (who: 'deputy' | 'resident'): Promise<number> =>
  (await read(who, submittal)).reviewSteps.flatMap((step) => step.choices).length;

const nameOf = async (who: 'deputy' | 'resident'): Promise<string> => {
  const { rows } = await run(`select display_name from users where id = $1`, [userOf(who)]);
  return (rows[0] as { display_name: string }).display_name;
};

const rename = (who: 'deputy' | 'resident', name: string) =>
  run(`update users set display_name = $2 where id = $1`, [userOf(who), name]);

/** The file is drawn later: what is kept for it must already fit its template. */
const expectDrawable = async (causeStepId: string): Promise<void> => {
  const { rows } = await run(
    `select j.template, s.content -> 'data' as data, s.content -> 'theme' as theme
       from grt_document_render_jobs j
       join grt_document_render_snapshots s on s.job_id = j.id
      where j.cause_step_id = $1`,
    [causeStepId],
  );
  const kept = rows as { template: string; data: unknown; theme: DocumentTheme }[];
  expect(kept.map((row) => row.template).sort()).toEqual(['review-sheet', 'review-stamp']);
  for (const row of kept) {
    const template = [reviewSheetV1, reviewStampV1].find((one) => one.manifest.id === row.template);
    expect(JSON.stringify(row.data)).toContain(' for R');
    expect(
      () => template?.compose({ data: row.data, theme: row.theme, locale: 'en' }),
      row.template,
    ).not.toThrow();
  }
};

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

  it('is refused for a workflow that does not exist, and stores nothing', async () => {
    const stored = async () => (await run(`select 1 from workflow_delegation`, [])).rows.length;
    const before = await stored();
    const refused = await delegate('resident', userOf('deputy'), {
      templateKey: '02.submital_review',
    });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    expect(await stored()).toBe(before);
  });

  it('is taken for a workflow of a module before its first use', async () => {
    const granted = await delegate('resident', userOf('deputy'), {
      templateKey: '04.wir_inspection',
    });
    expect(granted.statusCode, granted.body).toBe(201);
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
    expect(await listed('deputy')).toBe(0);
    expect(
      (await decide('deputy', submittal, APPROVE, await openStep('resident', submittal)))
        .statusCode,
    ).toBe(403);
  });

  it('shows the colleague what waits, and takes it back when it is ended', async () => {
    const granted = await delegate('resident', userOf('deputy'));
    expect(granted.statusCode, granted.body).toBe(201);
    expect(await listed('deputy')).toBe(1);
    expect(await storedItemsOf(userOf('deputy'))).toBe(0);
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
    expect(await listed('deputy')).toBe(0);
    expect(await offered('deputy')).toBe(0);
    expect(await audited('workflow.delegation_revoked')).toBe(1);
    expect(
      (await decide('deputy', submittal, APPROVE, await openStep('resident', submittal)))
        .statusCode,
    ).toBe(403);
  });

  it('follows the dates of the delegation with nothing else to happen', async () => {
    const granted = await delegate('resident', userOf('deputy'), { startsOn: day(2) });
    const { id } = granted.json<{ id: string }>();
    expect(await listed('deputy')).toBe(0);

    await moveDelegation(id, day(0), day(5));
    expect(await listed('deputy')).toBe(1);

    await moveDelegation(id, day(-3), day(-1));
    expect(await listed('deputy')).toBe(0);
    expect(await offered('deputy')).toBe(0);
  });

  it.each([
    ['role', 'lead_consultant_document_controller', '"all"'],
    ['discipline', 'resident_engineer', '["ZZ"]'],
  ])(
    'gives the colleague nothing once the %s of the person acted for no longer allows it',
    async (_what, roleKey, disciplines) => {
      const granted = await delegate('resident', userOf('deputy'));
      expect(granted.statusCode, granted.body).toBe(201);
      const step = await openStep('resident', submittal);
      await seatOf(userOf('resident'), roleKey, disciplines);
      try {
        expect(await listed('deputy')).toBe(0);
        expect(await offered('deputy')).toBe(0);
        const refused = await decide('deputy', submittal, APPROVE, step);
        expect(refused.statusCode, refused.body).toBe(403);
      } finally {
        await seatOf(userOf('resident'), 'resident_engineer', '"all"');
      }
      expect(await listed('deputy')).toBe(1);
      const { id } = granted.json<{ id: string }>();
      expect((await call('resident', 'DELETE', `/workflow/delegations/${id}`)).statusCode).toBe(
        204,
      );
    },
  );

  it('passes the waiting step on with an onward delegation, and takes both back', async () => {
    const granted = await delegate('resident', userOf('deputy'));
    const onward = await call('deputy', 'POST', '/workflow/delegations', {
      body: { delegateUserId: userOf('secondDeputy'), startsOn: day(0), endsOn: day(5) },
    });
    expect(onward.statusCode, onward.body).toBe(201);
    expect(await listed('secondDeputy')).toBe(1);

    const { id } = granted.json<{ id: string }>();
    expect((await call('resident', 'DELETE', `/workflow/delegations/${id}`)).statusCode).toBe(204);

    expect(await listed('deputy')).toBe(0);
    expect(await listed('secondDeputy')).toBe(0);
    expect(await listed('resident')).toBe(1);
    const onwardId = onward.json<{ id: string }>().id;
    expect((await call('deputy', 'DELETE', `/workflow/delegations/${onwardId}`)).statusCode).toBe(
      204,
    );
  });

  it('gives the colleague nothing while their company is suspended', async () => {
    const granted = await delegate('resident', userOf('deputy'));
    expect(granted.statusCode, granted.body).toBe(201);
    const step = await openStep('resident', submittal);
    const setStatus = (status: string) =>
      run(`update participants set status = $2 where organisation_id = $1`, [
        IDS.consultant,
        status,
      ]);
    await setStatus('suspended');
    try {
      const refused = await decide('deputy', submittal, APPROVE, step);
      expect([403, 404], refused.body).toContain(refused.statusCode);
    } finally {
      await setStatus('active');
    }
    expect(await listed('deputy')).toBe(1);
    const { id } = granted.json<{ id: string }>();
    expect((await call('resident', 'DELETE', `/workflow/delegations/${id}`)).statusCode).toBe(204);
  });

  it('lists nothing for a colleague whose own role may not decide', async () => {
    const granted = await delegate('resident', userOf('deputy'));
    expect(granted.statusCode, granted.body).toBe(201);
    const role = await roleOf(userOf('deputy'));
    await seatOf(userOf('deputy'), 'consultant_document_controller', '"all"');
    try {
      // Still a reader of the record: it is the decision they may not make.
      expect((await read('deputy', submittal)).state).not.toBeNull();
      expect(await listed('deputy')).toBe(0);
    } finally {
      await seatOf(userOf('deputy'), role, '"all"');
    }
    expect(await listed('deputy')).toBe(1);
    const { id } = granted.json<{ id: string }>();
    expect((await call('resident', 'DELETE', `/workflow/delegations/${id}`)).statusCode).toBe(204);
  });

  it('lets the colleague decide, and records whom the decision was for', async () => {
    expect((await delegate('resident', userOf('deputy'))).statusCode).toBe(201);
    const step = await openStep('resident', submittal);
    // Both names as long as a name may be, so that "one for the other" does not fit as it stands.
    const names = { deputy: await nameOf('deputy'), resident: await nameOf('resident') };
    await rename('deputy', 'D'.repeat(120));
    await rename('resident', 'R'.repeat(120));

    const decided = await decide('deputy', submittal, APPROVE, step);
    await rename('deputy', names.deputy);
    await rename('resident', names.resident);

    expect(decided.statusCode, decided.body).toBe(200);
    expect((await read('resident', submittal)).state).toBe('approved');
    const { rows } = await run(
      `select actor_id, acting_for_user_id from grt_workflow_decision where step_id = $1`,
      [step.stepId],
    );
    expect(rows).toEqual([{ actor_id: userOf('deputy'), acting_for_user_id: userOf('resident') }]);
    await expectDrawable(step.stepId);
    expect(await listed('deputy')).toBe(0);
    expect(await listed('resident')).toBe(0);
  });

  it('records one decision when the colleague and the person act at the same moment', async () => {
    const other = await sentForReview();
    // Out of reach while the step opens, so that the delegation alone gives them a part in it.
    const role = await roleOf(userOf('deputy'));
    await seatOf(userOf('deputy'), role, '["ZZ"]');
    expect((await decide('checker', other, APPROVE)).statusCode).toBe(200);
    await seatOf(userOf('deputy'), role, '"all"');
    const step = await openStep('resident', other);
    const named = await run(
      `select 1 from grt_workflow_step where id = $1 and candidates @> $2::jsonb`,
      [step.stepId, JSON.stringify([{ userId: userOf('deputy') }])],
    );
    expect(named.rows).toEqual([]);
    const both = await Promise.all([
      decide('resident', other, APPROVE, step),
      decide('deputy', other, APPROVE, step),
    ]);
    expect(both.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    const { rows } = await run(`select 1 from grt_workflow_decision where step_id = $1`, [
      step.stepId,
    ]);
    expect(rows).toHaveLength(1);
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
