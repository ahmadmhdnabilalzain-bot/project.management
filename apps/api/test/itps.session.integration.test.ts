/**
 * Inspection and test plans (ITP-1, design 04-itp), with real sessions: who writes, sends, approves,
 * returns and puts a plan to use, what each company sees, and what the database refuses by itself.
 */
import { type ItpDetail, itpDetailSchema, type ItpList } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeItps } from '../src/modules/quality/itp/itp.describe.js';
import {
  activity,
  closeStage,
  colleague,
  company,
  contractorQa,
  database,
  developer as representative,
  get,
  manager,
  ok,
  openStage,
  place,
  PROJECT,
  refused,
  resident,
  rival,
  run,
  send,
  TENANT,
} from './support/ncr-stage.js';
import type { Person } from './support/seats.js';

beforeAll(openStage);
afterAll(closeStage);

const point = (stepNo: number, extra: object = {}) => ({
  stepNo,
  pointType: 'witness',
  title: 'Reinforcement before the pour',
  criteria: 'Bar size and cover as the approved drawing.',
  noticeHours: 24,
  checklist: [
    { itemKey: 'cover', textEn: 'Cover is right', textAr: 'الغطاء صحيح', mandatory: true },
  ],
  ...extra,
});

const plan = (extra: object = {}) => ({
  title: 'Concrete of the columns',
  disciplineCode: 'CIVIL',
  wbsNodeId: activity,
  lang: 'en',
  points: [point(1), point(2, { pointType: 'surveillance' })],
  ...extra,
});

async function draft(extra: object = {}, writer: Person = contractorQa): Promise<string> {
  const response = await ok(send(writer, 'POST', '/itps', plan(extra)), 201);
  return (response.json() as ItpDetail).id;
}

async function read(person: Person, id: string): Promise<ItpDetail> {
  const response = await ok(get(person, `/itps/${id}`));
  return itpDetailSchema.strict().parse(response.json());
}

const listed = async (person: Person, query = '?limit=100') =>
  (await ok(get(person, `/itps${query}`))).json() as ItpList;

const idsSeenBy = async (person: Person) => (await listed(person)).items.map((item) => item.id);

const versionOf = async (id: string) => {
  const { rows } = await run(`select row_version from itp where id = $1`, [id]);
  return (rows[0] as { row_version: number }).row_version;
};

const act = async (person: Person, id: string, action: string) =>
  send(person, 'POST', `/itps/${id}/${action}`, {}, await versionOf(id));

const rewrite = async (person: Person, id: string, body: object, version?: number) =>
  send(person, 'PUT', `/itps/${id}`, body, version ?? (await versionOf(id)));

async function decide(person: Person, id: string, outcome: string, comment?: string) {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error('No open step for this person.');
  return send(
    person,
    'POST',
    `/workflow/steps/${openStep.stepId}/decisions`,
    { outcome, ...(comment === undefined ? {} : { comment }) },
    openStep.rowVersion,
  );
}

const hidden = async (person: Person, id: string) => {
  await refused(get(person, `/itps/${id}`), 404);
  expect(await idsSeenBy(person)).not.toContain(id);
};

describe('a plan from draft to use', () => {
  it('is read by each side only from its stage, and never by another contractor', async () => {
    const id = await draft();
    expect(await read(manager, id)).toMatchObject({
      status: 'draft',
      ownerOrgId: manager.organisationId,
      submittedAt: null,
      openStep: null,
    });
    for (const person of [resident, rival]) await hidden(person, id);

    await ok(act(contractorQa, id, 'submit'));
    const sent = await read(resident, id);
    expect(sent.status).toBe('submitted');
    expect(sent.ref).toContain('ITP');
    expect(sent.points.map((one) => one.stepNo)).toEqual([1, 2]);
    // The sender's company never approves its own plan.
    expect((await read(manager, id)).openStep).toBeNull();
    await hidden(rival, id);

    await ok(decide(resident, id, 'approved'));
    expect(await read(resident, id)).toMatchObject({ status: 'approved', returnReason: null });
    // No role of the client side holds `itp:view` yet; the rule for that side is a unit test.
    await refused(get(representative, '/itps'), 404);
    await hidden(rival, id);

    await refused(act(resident, id, 'activate'), 403);
    await refused(act(contractorQa, id, 'close'), 422, 'ITP_NOT_ACTIVE');
    await ok(act(manager, id, 'activate'));
    await refused(act(manager, id, 'activate'), 422, 'ITP_NOT_APPROVED');
    await refused(act(manager, id, 'submit'), 422, 'ITP_NOT_DRAFT');
    await refused(rewrite(manager, id, plan()), 422, 'ITP_NOT_DRAFT');
    await ok(act(manager, id, 'close'));
    expect((await read(resident, id)).status).toBe('closed');

    const { rows } = await run(
      `select action from audit_event where record_id = $1 and action like 'itp.%' order by action`,
      [id],
    );
    expect(rows.map((row: { action: string }) => row.action)).toEqual([
      'itp.activated',
      'itp.closed',
      'itp.created',
      'itp.submitted',
    ]);
  });

  it('comes back with a reason, is rewritten and sent again', async () => {
    const id = await draft();
    await ok(act(contractorQa, id, 'submit'));
    await refused(decide(resident, id, 'revise_and_resubmit'), 422);
    expect((await read(resident, id)).status).toBe('submitted');

    await ok(decide(resident, id, 'revise_and_resubmit', 'Name the cover.'));
    expect(await read(manager, id)).toMatchObject({
      status: 'draft',
      returnReason: 'Name the cover.',
    });
    // Once sent, the consultants go on reading it.
    expect((await read(resident, id)).status).toBe('draft');

    const changed = plan({ title: 'Columns, revised', points: [point(1, { title: 'Cover' })] });
    await refused(rewrite(manager, id, changed, 1), 409);
    await refused(rewrite(resident, id, changed), 403);
    await ok(rewrite(manager, id, changed));
    expect((await read(manager, id)).points).toHaveLength(1);
    await ok(act(manager, id, 'submit'));
    expect(await read(resident, id)).toMatchObject({ status: 'submitted', returnReason: null });
    await ok(decide(resident, id, 'approved'));
    expect((await read(manager, id)).title).toBe('Columns, revised');
  });

  it('is not sent without points or criteria, and not closed over a hold point', async () => {
    const empty = await draft({ points: [] });
    await refused(act(contractorQa, empty, 'submit'), 422, 'ITP_INCOMPLETE');
    const unjudged = await draft({ points: [point(1, { criteria: undefined })] });
    await refused(act(contractorQa, unjudged, 'submit'), 422, 'ITP_INCOMPLETE');

    const held = await draft({ points: [point(1, { pointType: 'hold' })] });
    await ok(act(contractorQa, held, 'submit'));
    await ok(decide(resident, held, 'approved'));
    await ok(act(manager, held, 'activate'));
    await refused(act(manager, held, 'close'), 422, 'ITP_HOLD_POINT_UNRELEASED');
  });
});

describe('what a plan may hold and who may write it', () => {
  it('is written by a contractor only, about its own project, without money', async () => {
    await refused(send(resident, 'POST', '/itps', plan()), 403);
    await refused(send(representative, 'POST', '/itps', plan()), 404);
    await refused(send(manager, 'POST', '/itps', plan({ wbsNodeId: randomUUID() })), 422);
    await refused(send(manager, 'POST', '/itps', plan({ title: 'Columns, AED 5000' })), 422);
    const priced = point(1, { criteria: 'Rework costs AED 500.' });
    await refused(send(manager, 'POST', '/itps', plan({ points: [priced] })), 422);
    await refused(send(manager, 'POST', '/itps', plan({ points: [point(1), point(1)] })), 400);
  });

  it('follows the trade limit, and a person limited to places only reads', async () => {
    const id = await draft();
    const mechanical = await colleague(manager, 'qa_qc_engineer');
    const limit = (person: Person, conditions: string) =>
      run(
        `update project_member_roles set abac_conditions = $2::jsonb where project_member_id in
           (select id from project_members where user_id = $1)`,
        [person.userId, conditions],
      );
    await limit(mechanical, '{"disciplines":["MECH"],"locations":"all"}');
    await hidden(mechanical, id);
    await refused(send(mechanical, 'POST', '/itps', plan()), 403);

    const placed = await colleague(manager, 'qa_qc_engineer');
    await limit(placed, JSON.stringify({ disciplines: 'all', locations: [place] }));
    expect((await read(placed, id)).id).toBe(id);
    expect(await idsSeenBy(placed)).toContain(id);
    await refused(send(placed, 'POST', '/itps', plan()), 403);
    await refused(rewrite(placed, id, plan()), 403);
    await refused(act(placed, id, 'submit'), 403);
  });

  it('pages the list without losing or repeating a plan, and filters by state', async () => {
    const all = await idsSeenBy(manager);
    const first = await listed(manager, '?limit=2');
    const second = await listed(manager, `?limit=100&cursor=${first.nextCursor ?? ''}`);
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(all);
    const drafts = await listed(manager, '?limit=100&status=draft');
    expect(new Set(drafts.items.map((item) => item.status))).toEqual(new Set(['draft']));
    const others = await company('supervision_consultant', 'resident_engineer');
    const theirs = await listed(others);
    expect(theirs.items.length).toBeGreaterThan(0);
    expect(theirs.items.length).toBeLessThan(all.length);
  });

  it('is described to a reader only when their seat shows it', async () => {
    const id = await draft();
    const describeFor = (person: Person) =>
      describeItps(database, { warn: () => undefined })(
        {
          tenantId: TENANT,
          userId: person.userId,
          organisationId: person.organisationId,
          locale: 'en',
        },
        [{ id, projectId: PROJECT, type: 'itp' }],
      );
    expect((await describeFor(manager)).get(id)).toMatchObject({
      title: 'Concrete of the columns',
    });
    expect((await describeFor(rival)).size).toBe(0);
    expect((await describeFor(resident)).size).toBe(0);
  });
});

describe('what the database refuses by itself', () => {
  it('keeps a sent plan and its points as they were sent', async () => {
    const id = await draft();
    await ok(act(contractorQa, id, 'submit'));
    const rejects = (text: string, message: RegExp) =>
      expect(run(text, [id])).rejects.toThrow(message);
    await rejects(`update itp set title = 'Other' where id = $1`, /cannot change/);
    await rejects(`update itp set status = 'active' where id = $1`, /does not go from/);
    await rejects(`update itp_points set criteria = 'Other' where itp_id = $1`, /only while/);
    await rejects(`delete from itp_points where itp_id = $1`, /only while/);
    await rejects(
      `insert into itp_points (tenant_id, project_id, itp_id, step_no, point_type, title,
         notice_hours, checklist)
       select tenant_id, project_id, id, 9, 'hold', 'Late', 0, '[]' from itp where id = $1`,
      /only while/,
    );
    const bare = await draft({ points: [point(1, { criteria: undefined })] });
    await expect(
      run(
        `update itp set status = 'submitted', submitted_at = now(), reviewer_org_id = $2
         where id = $1`,
        [bare, resident.organisationId],
      ),
    ).rejects.toThrow(/each with criteria/);
  });
});
