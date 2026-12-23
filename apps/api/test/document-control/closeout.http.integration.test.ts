/**
 * Closing out review comments and marks before a new revision (U-46), with real sessions: who
 * answers, who judges, what stops a submission, and what nobody can change afterwards.
 */
import {
  pointsSchema,
  type PointsResponse,
  type ReviewCommentsResponse,
  type SubmittalDetail,
} from '@pm/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../grants/grants-fixture.js';
import {
  BASE,
  call,
  join,
  read,
  run,
  sent,
  startWorld,
  stopWorld,
  completeAndSend,
  upload,
  asCompany,
  userOf,
  type Person,
} from '../support/submittal-world.js';

beforeAll(async () => {
  await startWorld();
  await join('manager');
  await join('successor');
});
afterAll(stopWorld);

const at = (id: string, no: number) => `${BASE}/submittals/${id}/revisions/${String(no)}`;
const points = async (who: Person, id: string, no: number) => {
  const response = await call(who, 'GET', `${at(id, no)}/points`);
  expect(response.statusCode, response.body).toBe(200);
  // The answer is what the contract says, which is what the screens read.
  return pointsSchema.strict().parse(response.json());
};
const put = (who: Person, url: string, body: object, version?: number) =>
  call(who, 'PUT', url, { body, ...(version === undefined ? {} : { version }) });
const done = { response: 'done', body: 'Done, on sheet 2.' };
const answer = (who: Person, id: string, no: number, point: string, body: object, v?: number) =>
  put(who, `${at(id, no)}/points/${point}/answer`, body, v);
const judge = (who: Person, id: string, no: number, point: string, body: object, v?: number) =>
  put(who, `${at(id, no)}/points/${point}/verdict`, body, v);

/** As the screen does it: reads what is unfinished, and sends that back with the decision. */
async function decision(who: Person, id: string, no: number, body: object) {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step to decide.');
  const response = await call(who, 'GET', `${at(id, no)}/comments`);
  const { stepDrafts } = response.json<ReviewCommentsResponse>();
  return call(who, 'POST', `${BASE}/workflow/steps/${open.stepId}/decisions`, {
    body: { ...body, ...(stepDrafts === null ? {} : { reviewDrafts: stepDrafts }) },
    version: open.rowVersion,
  });
}
async function decided(who: Person, id: string, no: number, body: object) {
  const response = await decision(who, id, no, body);
  expect(response.statusCode, response.body).toBe(200);
}
const approve = { outcome: 'approved' };
const sendBack = { outcome: 'revise_and_resubmit', comment: 'Resubmit.' };

const submit = async (id: string) =>
  call('engineer', 'POST', `${BASE}/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });

async function revised(id: string): Promise<string> {
  const started = await call('engineer', 'POST', `${BASE}/submittals/${id}/revisions`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(started.statusCode, started.body).toBe(201);
  return started.json<SubmittalDetail>().revisionId;
}

/** Sent, past the contractor's check, marked up by the consultant and sent back. */
async function returned() {
  const id = await sent();
  await decided('checker', id, 1, approve);
  const [file] = (await read('resident', id)).files;
  const fileId = file?.attachmentId ?? '';
  const mark = await put('resident', `${at(id, 1)}/files/${fileId}/layers/me`, {
    schema: 1,
    annotations: [{ page: 1, kind: 'cloud', geometry: { rect: [1000, 2000, 5000, 4000] } }],
  });
  expect(mark.statusCode, mark.body).toBe(200);
  for (const body of [
    { body: 'Show the movement joint.', lang: 'en' },
    { body: 'For your information: the lobby is heated.', lang: 'en', requiresAction: false },
  ]) {
    const made = await call('resident', 'POST', `${at(id, 1)}/comments`, { body });
    expect(made.statusCode, made.body).toBe(201);
  }
  await decided('resident', id, 1, sendBack);
  const listed = await points('engineer', id, 1);
  expect(listed.data.length).toBeGreaterThan(0);
  const idOf = (kind: string) => listed.data.find((p) => p.kind === kind)?.pointId ?? '';
  return { id, comment: idOf('comment'), mark: idOf('mark'), listed };
}

describe('closing out a review before a new revision, in real sessions', () => {
  it('makes a point of each mark and of each comment that asks for action', async () => {
    const s = await returned();

    expect(s.listed.data.map((p) => [p.kind, p.state, p.needsAnswer])).toEqual([
      ['comment', 'open', false],
      ['mark', 'open', false],
    ]);
    expect(s.listed).toMatchObject({ canAnswer: false, canJudge: false, unanswered: 0 });
    // Nothing is answered on the revision that was returned.
    expect((await answer('engineer', s.id, 1, s.comment, done)).statusCode).toBe(422);

    await revised(s.id);
    const draft = await points('engineer', s.id, 2);
    expect(draft).toMatchObject({ canAnswer: true, unanswered: 2 });
    expect(draft.data.every((p) => p.needsAnswer)).toBe(true);

    // The draft is the contractor's; another contractor never sees any of it.
    for (const who of ['resident', 'developer', 'rival'] as const) {
      expect((await call(who, 'GET', `${at(s.id, 2)}/points`)).statusCode, who).toBe(404);
    }
    expect((await call('rival', 'GET', `${at(s.id, 1)}/points`)).statusCode).toBe(404);
  });

  it('takes an answer once, one change at a time, and refuses what does not fit', async () => {
    const s = await returned();
    await revised(s.id);
    const refused = async (body: object, status: number) => {
      const response = await answer('engineer', s.id, 2, s.comment, body);
      expect(response.statusCode, response.body).toBe(status);
    };

    await refused({ response: 'done', body: ' ' }, 400);
    await refused({ response: 'done', body: 'It costs AED 900.' }, 422);
    await refused({ ...done, page: 2 }, 422);
    await refused({ ...done, fileId: s.comment }, 422);

    const both = await Promise.all([
      answer('engineer', s.id, 2, s.comment, done),
      answer('manager', s.id, 2, s.comment, { response: 'not_done', body: 'Not possible.' }),
    ]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 428]);

    const one = (await points('engineer', s.id, 2)).data.find((p) => p.pointId === s.comment);
    expect(one?.answers).toHaveLength(1);
    const version = one?.answers[0]?.rowVersion ?? 0;
    expect((await answer('manager', s.id, 2, s.comment, done, version)).statusCode).toBe(200);
    expect((await answer('engineer', s.id, 2, s.comment, done, version)).statusCode).toBe(409);
    const url = `${at(s.id, 2)}/points/${s.comment}/answer`;
    expect((await call('engineer', 'DELETE', url, { version })).statusCode).toBe(409);
    expect((await call('engineer', 'DELETE', url, { version: version + 1 })).statusCode).toBe(200);
    expect((await points('engineer', s.id, 2)).unanswered).toBe(2);
  });

  it('holds the revision back until every open point has an answer, and keeps it after a recall', async () => {
    const s = await returned();
    const revisionId = await revised(s.id);
    await expect(completeAndSend(s.id, revisionId)).rejects.toThrow();
    const early = await submit(s.id);
    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({
      code: 'RESUBMISSION_ACTIONS_OPEN',
      params: { openCount: 2 },
    });

    expect((await answer('manager', s.id, 2, s.comment, done)).statusCode).toBe(200);
    expect((await submit(s.id)).json()).toMatchObject({ params: { openCount: 1 } });
    // The person who answered leaves; the answer and the name stay.
    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      userOf('manager'),
    ]);
    const many = await put('engineer', `${at(s.id, 2)}/point-answers`, {
      response: 'done',
      body: 'Done.',
      pointIds: [s.comment, s.mark],
    });
    expect(many.statusCode, many.body).toBe(200);
    const answered = many.json<PointsResponse>();
    expect(answered.unanswered).toBe(0);
    expect(
      answered.data.find((p) => p.pointId === s.comment)?.answers.map((a) => a.authorName),
    ).toEqual(['manager']);
    expect((await submit(s.id)).statusCode).toBe(200);

    // Sent: nothing changes it, not even the database's owner.
    expect((await answer('engineer', s.id, 2, s.mark, done, 1)).statusCode).toBe(422);
    await expect(run(`update submittal_point_answers set body = 'x'`)).rejects.toThrow(
      /cannot change/,
    );

    const recalled = await call('engineer', 'POST', `${BASE}/submittals/${s.id}/recall`, {
      version: (await read('engineer', s.id)).rowVersion,
    });
    expect(recalled.statusCode, recalled.body).toBe(200);
    const again = await points('engineer', s.id, 2);
    expect(again).toMatchObject({ canAnswer: true, unanswered: 0 });
    const version = again.data.find((p) => p.pointId === s.mark)?.answers[0]?.rowVersion ?? 0;
    expect((await answer('engineer', s.id, 2, s.mark, done, version)).statusCode).toBe(200);
  });

  it("keeps the consultant's verdicts to itself until the decision seals them", async () => {
    const s = await returned();
    await revised(s.id);
    await put('engineer', `${at(s.id, 2)}/point-answers`, {
      ...done,
      pointIds: [s.comment, s.mark],
    });
    await upload(s.id);
    expect((await submit(s.id)).statusCode).toBe(200);

    // The contractor's own check judges nothing.
    expect((await points('checker', s.id, 2)).canJudge).toBe(false);
    expect((await judge('checker', s.id, 2, s.mark, { verdict: 'close' })).statusCode).toBe(403);
    await decided('checker', s.id, 2, approve);

    const seen = await points('resident', s.id, 2);
    expect(seen.canJudge).toBe(true);
    expect(seen.data.map((p) => p.state)).toEqual(['answered', 'answered']);
    expect((await judge('resident', s.id, 2, s.mark, { verdict: 'reopen' })).statusCode).toBe(400);
    const reopen = { verdict: 'reopen', note: 'The joint is still missing.' };
    expect((await judge('resident', s.id, 2, s.mark, reopen)).statusCode).toBe(200);
    const shown = await call('resident', 'GET', `${at(s.id, 2)}/comments`);
    const { stepDrafts: before } = shown.json<ReviewCommentsResponse>();
    expect((await judge('successor', s.id, 2, s.comment, { verdict: 'close' })).statusCode).toBe(
      200,
    );
    // A colleague changes what another wrote: the draft is the step's.
    expect((await judge('successor', s.id, 2, s.mark, reopen)).statusCode).toBe(428);
    expect((await judge('successor', s.id, 2, s.mark, reopen, 1)).statusCode).toBe(200);

    const draftsSeenBy = async (org: string) =>
      (await asCompany(org, (tx) => tx.execute(sql`select * from submittal_point_verdict_drafts`)))
        .rows.length;
    expect(await draftsSeenBy(IDS.consultant)).toBe(2);
    expect(await draftsSeenBy(IDS.contractor)).toBe(0);
    const theirs = await points('engineer', s.id, 2);
    expect(theirs.data.map((p) => [p.verdicts, p.draftVerdict, p.state])).toEqual([
      [[], null, 'answered'],
      [[], null, 'answered'],
    ]);

    const approval = await decision('resident', s.id, 2, approve);
    expect(approval.statusCode, approval.body).toBe(422);
    const blind = (await read('resident', s.id)).reviewSteps.find((x) => x.status === 'open');
    const unseen = await call(
      'resident',
      'POST',
      `${BASE}/workflow/steps/${blind?.stepId ?? ''}/decisions`,
      {
        body: sendBack,
        version: blind?.rowVersion ?? 0,
      },
    );
    expect(unseen.statusCode, unseen.body).toBe(409);
    // A decision made on a screen that did not show a colleague's verdict is refused.
    const stale = await call(
      'resident',
      'POST',
      `${BASE}/workflow/steps/${blind?.stepId ?? ''}/decisions`,
      {
        body: { ...sendBack, reviewDrafts: before },
        version: blind?.rowVersion ?? 0,
      },
    );
    expect(stale.statusCode, stale.body).toBe(409);
    await decided('resident', s.id, 2, sendBack);

    const told = await points('engineer', s.id, 2);
    expect(told.data.map((p) => [p.state, p.verdicts.map((v) => v.verdict)])).toEqual([
      ['closed', ['close']],
      ['open', ['reopen']],
    ]);
    await expect(run(`delete from submittal_point_verdicts`)).rejects.toThrow(/cannot be changed/);

    await revised(s.id);
    const third = await points('engineer', s.id, 3);
    expect(third.data.map((p) => p.needsAnswer)).toEqual([false, true]);
    expect((await answer('engineer', s.id, 3, s.comment, done)).statusCode).toBe(422);
    expect((await answer('engineer', s.id, 3, s.mark, done)).statusCode).toBe(200);
    await upload(s.id);
    expect((await submit(s.id)).statusCode).toBe(200);
    await decided('checker', s.id, 3, approve);
    await decided('resident', s.id, 3, approve);

    const closed = await points('developer', s.id, 3);
    expect(closed.data.map((p) => p.state)).toEqual(['closed', 'closed']);
  });

  it('asks again when the answers never reached a reviewer, and shows them then', async () => {
    const s = await returned();
    await revised(s.id);
    await put('engineer', `${at(s.id, 2)}/point-answers`, {
      ...done,
      pointIds: [s.comment, s.mark],
    });
    await upload(s.id);
    expect((await submit(s.id)).statusCode).toBe(200);
    // The contractor's own check sends it back: the consultant has seen nothing of revision 2.
    await decided('checker', s.id, 2, sendBack);
    const revisionId = await revised(s.id);

    const third = await points('engineer', s.id, 3);
    expect(third).toMatchObject({ unanswered: 2 });
    expect(third.data.map((p) => [p.state, p.needsAnswer])).toEqual([
      ['open', true],
      ['open', true],
    ]);
    // The earlier words are still there to start from.
    expect(third.data.map((p) => p.answers.map((a) => a.revisionNo))).toEqual([[2], [2]]);
    await upload(s.id, revisionId);
    expect((await submit(s.id)).json()).toMatchObject({ params: { openCount: 2 } });

    await put('engineer', `${at(s.id, 3)}/point-answers`, {
      ...done,
      pointIds: [s.comment, s.mark],
    });
    expect((await submit(s.id)).statusCode).toBe(200);
    await decided('checker', s.id, 3, approve);

    // Only what was sent on, and by the company: a person's name stays inside their own.
    const seen = await points('resident', s.id, 3);
    expect(seen.data.map((p) => p.state)).toEqual(['answered', 'answered']);
    const answers = seen.data.flatMap((p) => p.answers);
    expect(answers.map((a) => [a.revisionNo, a.authorName])).toEqual([
      [3, null],
      [3, null],
    ]);
    const own = (await points('engineer', s.id, 3)).data.flatMap((p) => p.answers);
    expect(new Set(own.map((a) => a.authorName))).toEqual(new Set(['engineer']));
    expect(new Set(answers.map((a) => a.organisationName))).toEqual(
      new Set(own.map((a) => a.organisationName)),
    );

    await decided('resident', s.id, 3, approve);
    for (const who of ['developer', 'engineer'] as const) {
      const closed = await points(who, s.id, 3);
      expect(closed.data.map((p) => p.state)).toEqual(['closed', 'closed']);
    }
  });

  it('asks again after a withdrawal that came before any reviewer', async () => {
    // An earlier test took the manager's seat.
    await run(`update project_members set deleted_at = null where user_id = $1`, [
      userOf('manager'),
    ]);
    const s = await returned();
    await revised(s.id);
    await put('engineer', `${at(s.id, 2)}/point-answers`, {
      ...done,
      pointIds: [s.comment, s.mark],
    });
    await upload(s.id);
    expect((await submit(s.id)).statusCode).toBe(200);
    const withdrawn = await call('manager', 'POST', `${BASE}/submittals/${s.id}/withdraw`, {
      version: (await read('manager', s.id)).rowVersion,
    });
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    await revised(s.id);

    expect(await points('engineer', s.id, 3)).toMatchObject({ unanswered: 2 });
  });

  it.each([
    ['approved', 422],
    ['approved_with_comments', 422],
    ['revise_and_resubmit', 200],
    ['rejected', 200],
  ])('a decision of %s with a reopened point answers %i', async (outcome, status) => {
    const s = await returned();
    await revised(s.id);
    await put('engineer', `${at(s.id, 2)}/point-answers`, {
      ...done,
      pointIds: [s.comment, s.mark],
    });
    await upload(s.id);
    expect((await submit(s.id)).statusCode).toBe(200);
    await decided('checker', s.id, 2, approve);
    const reopen = { verdict: 'reopen', note: 'Still missing.' };
    expect((await judge('resident', s.id, 2, s.mark, reopen)).statusCode).toBe(200);

    const answer = await decision('resident', s.id, 2, {
      outcome,
      ...(outcome === 'approved' ? {} : { comment: 'See the points.' }),
    });

    expect(answer.statusCode, answer.body).toBe(status);
    if (status === 422) expect(answer.body).toContain('A point is reopened');
  });

  it("makes no point of the contractor's own check", async () => {
    const id = await sent();
    const comment = await call('checker', 'POST', `${at(id, 1)}/comments`, {
      body: { body: 'Fix the title before it goes out.', lang: 'en', requiresAction: true },
    });
    expect(comment.statusCode, comment.body).toBe(201);
    await decided('checker', id, 1, sendBack);

    expect((await points('engineer', id, 1)).data).toEqual([]);
    const revisionId = await revised(id);
    await completeAndSend(id, revisionId);
  });

  it('forgets a file that leaves the draft, and keeps the words', async () => {
    const s = await returned();
    const revisionId = await revised(s.id);
    await upload(s.id, revisionId);
    const [file] = (await read('engineer', s.id)).files;
    const fileId = file?.attachmentId ?? '';
    expect(
      (await answer('engineer', s.id, 2, s.comment, { ...done, fileId, page: 2 })).statusCode,
    ).toBe(200);
    const { rowVersion } = await read('engineer', s.id);
    const removed = await call('engineer', 'DELETE', `${BASE}/submittals/${s.id}/files/${fileId}`, {
      version: rowVersion,
    });
    expect(removed.statusCode, removed.body).toBe(200);

    const [point] = (await points('engineer', s.id, 2)).data;
    expect(point?.answers[0]).toMatchObject({ fileId: null, page: null, body: done.body });
  });

  it('refuses in the database what no route would do', async () => {
    const s = await returned();
    const other = await returned();
    const revisionId = await revised(s.id);
    const org = IDS.contractor;
    const refused = (query: SQL, reason: RegExp, who: string = org) =>
      expect(
        asCompany(who, (tx) => tx.execute(query)).catch((error: unknown) => {
          throw (error as { cause?: unknown }).cause ?? error;
        }),
      ).rejects.toThrow(reason);
    const insert = (values: {
      comment: string;
      author?: string;
      file?: string | null;
      revision?: string;
    }) => sql`insert into submittal_point_answers
        (tenant_id, project_id, submittal_revision_id, comment_id, author_org_id,
         author_user_id, response, body, attachment_id)
      values (${IDS.tenantA}, ${IDS.projectA1}, ${values.revision ?? revisionId},
        ${values.comment}, ${values.author ?? org}, ${userOf('engineer')}, 'done', 'x',
        ${values.file ?? null})`;

    await refused(insert({ comment: s.comment, author: IDS.consultant }), /row-level|only the/);
    await refused(insert({ comment: s.comment }), /row-level|cannot change/, IDS.consultant);
    await refused(insert({ comment: other.comment }), /earlier revision/);
    await refused(insert({ comment: s.comment, file: randomUUID() }), /file of its own/);

    // A verdict is sealed by its decision only, and drafted only on a step that is still open. The
    // consultant holds the reviewed revision, so only the triggers stand in the way.
    const decidedStep = (
      await run<{ workflow_step_id: string; submittal_revision_id: string }>(
        `select workflow_step_id, submittal_revision_id from submittal_review_steps
          where organisation_id = $1 and submittal_revision_id =
            (select submittal_revision_id from review_comments where id = $2)`,
        [IDS.consultant, s.comment],
      )
    ).rows[0];
    const verdict = (table: string, orgColumn: string) => sql`insert into ${sql.raw(table)}
        (tenant_id, project_id, submittal_revision_id, comment_id, workflow_step_id,
         ${sql.raw(orgColumn)}, author_user_id, verdict)
      values (${IDS.tenantA}, ${IDS.projectA1}, ${decidedStep?.submittal_revision_id},
        ${s.comment}, ${decidedStep?.workflow_step_id}, ${IDS.consultant}, ${userOf('resident')},
        'close')`;
    await refused(
      verdict('submittal_point_verdicts', 'author_org_id'),
      /sealed only/,
      IDS.consultant,
    );
    await refused(
      verdict('submittal_point_verdict_drafts', 'owner_org_id'),
      /has been decided/,
      IDS.consultant,
    );

    // A company that was given the draft still cannot answer it: it is not the submitter.
    await run(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id) values ($1, $2, 'submittal_revision', $3, $4, 'reviewer', $5)`,
      [IDS.tenantA, IDS.projectA1, revisionId, IDS.consultant, IDS.contractor],
    );
    await refused(
      insert({ comment: s.comment, author: IDS.consultant }),
      /only the submitting/,
      IDS.consultant,
    );
  });
});
