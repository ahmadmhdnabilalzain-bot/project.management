/**
 * Inspection and test plans (ITP-1, design 04-itp), with real sessions: who writes, sends, approves,
 * returns and puts a plan to use, what each company sees, and what the database refuses by itself.
 */
import type { ItpDetail } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeItps } from '../src/modules/quality/itp/itp.describe.js';
import {
  closeStage,
  colleague,
  company,
  contractorQa,
  database,
  fixture,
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
import {
  act,
  decide,
  draft,
  hidden,
  idsSeenBy,
  limit,
  listed,
  plan,
  point,
  read,
  rewrite,
} from './support/itp-plans.js';
import type { Person } from './support/seats.js';

beforeAll(openStage);
afterAll(closeStage);

/** Long enough for a read that does not wait to have answered. */
const READ_MUST_WAIT_MS = 300;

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

describe('a large plan, a repeated request and a read beside a write', () => {
  const long = (length: number) => 'a'.repeat(length);
  const checklist = Array.from({ length: 10 }, (_, index) => ({
    itemKey: `item_${String(index)}`,
    textEn: long(500),
    textAr: long(500),
    mandatory: true,
  }));
  const large = () =>
    plan({ points: Array.from({ length: 12 }, (_, index) => point(index + 1, { checklist })) });

  it('takes ten checklist items at their full length and sends the plan', async () => {
    const id = await draft(large(), manager);
    expect((await read(manager, id)).points).toHaveLength(12);
    await ok(act(manager, id, 'submit'));
  });

  it('answers a repeated request with the plan, as long as the caller may read it', async () => {
    const writer = await colleague(manager, 'qa_qc_engineer');
    const key = randomUUID();
    const again = () => send(writer, 'POST', '/itps', plan(), undefined, key);
    const first = await again();
    const second = await again();
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.headers.etag).toBe(first.headers.etag);
    expect(second.json<ItpDetail>().id).toBe(first.json<ItpDetail>().id);

    await limit(writer, '{"disciplines":["MECH"],"locations":"all"}');
    await refused(again(), 404);
  });

  it('gives a sent-back plan to the consultant who is appointed now', async () => {
    const id = await draft();
    await ok(act(contractorQa, id, 'submit'));
    await ok(decide(resident, id, 'revise_and_resubmit', 'Name the cover.'));
    const former = await company('supervision_consultant', 'inspector');
    await run(`update itp set reviewer_org_id = $2 where id = $1`, [id, former.organisationId]);
    await ok(act(contractorQa, id, 'submit'));
    await ok(decide(resident, id, 'approved'));
  });

  it('shows the plan and its points as one write left them', async () => {
    const id = await draft();
    const writer = await fixture.adminPool.connect();
    try {
      await writer.query('begin');
      await writer.query(`update itp set title = 'Later title' where id = $1`, [id]);
      await writer.query(`update itp_points set title = 'Later point' where itp_id = $1`, [id]);
      const pending = read(manager, id);
      await new Promise((resolve) => setTimeout(resolve, READ_MUST_WAIT_MS));
      await writer.query('commit');
      const seen = await pending;
      expect([seen.title, seen.points[0]?.title]).toEqual(['Later title', 'Later point']);
    } finally {
      writer.release();
    }
  });
});

describe('what the database refuses by itself', () => {
  it('starts a plan as a draft and closes none over a hold point', async () => {
    const id = await draft({ points: [point(1, { pointType: 'hold' })] });
    await expect(
      run(
        `insert into itp (tenant_id, project_id, ref, title, discipline_code, wbs_node_id, lang,
           status, owner_org_id, reviewer_org_id, submitted_at, created_by, updated_by)
         select tenant_id, project_id, 'ITP-FORGED', title, discipline_code, wbs_node_id, lang,
           'submitted', owner_org_id, $2, now(), created_by, updated_by from itp where id = $1`,
        [id, resident.organisationId],
      ),
    ).rejects.toThrow(/starts as a draft/);
    await ok(act(contractorQa, id, 'submit'));
    await ok(decide(resident, id, 'approved'));
    await ok(act(manager, id, 'activate'));
    await expect(run(`update itp set status = 'closed' where id = $1`, [id])).rejects.toThrow(
      /hold point/,
    );
  });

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
