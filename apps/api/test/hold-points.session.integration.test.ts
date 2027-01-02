/**
 * A work inspection on a plan point, and the release of a hold point (ITP-2, design 04-itp §4, §5),
 * with real sessions, a fresh sign-in and the product's own signature. Only the identity provider
 * stands in.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activity,
  closeStage,
  contractorQa,
  manager,
  ok,
  openStageWith,
  refused,
  resident,
  rival,
  run,
  send,
  SLOT,
} from './support/ncr-stage.js';
import { act as planAct, draft as planDraft } from './support/itp-plans.js';
import {
  activePlan,
  under,
  request,
  read,
  act,
  draftOn,
  readyToDecide,
  decide,
  release,
  releasesOf,
  inHours,
} from './support/hold-points.js';

beforeAll(() =>
  openStageWith({
    CRYPTO_KEY_PROVIDER: 'development',
    CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
  }),
);
afterAll(closeStage);

describe('a request on a plan point', () => {
  it('copies the checklist of the point and names it', async () => {
    const plan = await activePlan();
    const id = await draftOn(plan.first);
    const made = await read(contractorQa, id);
    expect(made.noItpReason).toBeNull();
    expect(made.itpPoint).toMatchObject({
      itpId: plan.id,
      pointId: plan.first,
      stepNo: 1,
      pointType: 'hold',
      releasedAt: null,
    });
    expect(made.checklist.map((item) => item.itemKey)).toEqual(['cover']);
  });

  it('takes a point or a reason, never both or neither, and only a usable point', async () => {
    const plan = await activePlan();
    const bad = [request({}), request({ itpPointId: plan.first, noItpReason: 'Both.' })];
    for (const body of bad) {
      await refused(send(contractorQa, 'POST', '/inspection-requests', body), 400);
    }
    const unusable = [
      request({ itpPointId: randomUUID() }),
      request({ itpPointId: plan.first, disciplineCode: 'MECH' }),
    ];
    for (const body of unusable) {
      await refused(send(contractorQa, 'POST', '/inspection-requests', body), 422);
    }
    // Another contractor does not book against this contractor's plan.
    await refused(
      send(rival, 'POST', '/inspection-requests', request({ itpPointId: plan.first })),
      422,
    );
    // A plan that is not in use yet.
    const idle = await planDraft();
    const { rows } = await run(`select id from itp_points where itp_id = $1 limit 1`, [idle]);
    const idlePoint = (rows[0] as { id: string }).id;
    await refused(
      send(contractorQa, 'POST', '/inspection-requests', request({ itpPointId: idlePoint })),
      422,
    );
    const id = await draftOn(plan.first);
    await refused(
      send(
        contractorQa,
        'PATCH' as 'PUT',
        `/inspection-requests/${id}`,
        { noItpReason: 'Instead of the point.' },
        (await read(contractorQa, id)).rowVersion,
      ),
      422,
    );
  });

  // The screens spell a usual trade in lower case; the plan holds it in capitals.
  it('takes the point however the trade of the request is spelled', async () => {
    const plan = await activePlan();
    const body = request({ itpPointId: plan.first, disciplineCode: 'civil' });
    await ok(send(contractorQa, 'POST', '/inspection-requests', body), 201);
  });

  it('is not sent before the notice time of the point', async () => {
    const plan = await activePlan();
    const id = await draftOn(plan.first);
    await refused(act(contractorQa, id, '/submit', inHours(2)), 422, 'NOTICE_PERIOD_NOT_MET');
    await ok(act(contractorQa, id, '/submit', inHours(25)));
    await ok(act(resident, id, '/slots', { action: 'propose', ...inHours(3) }));
    await refused(
      act(contractorQa, id, '/slots', { action: 'request', ...inHours(2) }),
      422,
      'NOTICE_PERIOD_NOT_MET',
    );
  });
});

describe('the work package of a plan', () => {
  it('takes requests for itself and what lies under it, and for no other package', async () => {
    const planned = await under(activity, 'COL');
    const other = await under(activity, 'COLD');
    const inside = await under(planned, 'L1');
    const plan = await activePlan({ pointType: 'hold' }, planned);
    const elsewhere = request({ itpPointId: plan.first, wbsNodeId: other });
    await refused(send(contractorQa, 'POST', '/inspection-requests', elsewhere), 422);

    const id = await draftOn(plan.first, planned);
    const moveTo = async (wbsNodeId: string) =>
      send(
        contractorQa,
        'PATCH' as 'PUT',
        `/inspection-requests/${id}`,
        { wbsNodeId },
        (await read(contractorQa, id)).rowVersion,
      );
    await refused(moveTo(other), 422);
    await refused(moveTo(activity), 422);
    await ok(moveTo(inside));

    // The tree moves the package away while the request waits.
    await run(`update inspection_requests set wbs_node_id = $2 where id = $1`, [id, other]);
    await refused(act(contractorQa, id, '/submit', SLOT), 422);
  });

  it('is what the database asks of a release', async () => {
    const planned = await under(activity, 'WALL');
    const other = await under(activity, 'ROOF');
    const plan = await activePlan({ pointType: 'hold' }, planned);
    const id = await readyToDecide(plan.first, planned);
    await release(id);
    const [row] = await releasesOf(plan.first);
    await run(`delete from hold_point_releases where itp_point_id = $1`, [plan.first]);
    await run(`update inspection_requests set wbs_node_id = $2 where id = $1`, [id, other]);
    await expect(
      run(
        `insert into hold_point_releases (tenant_id, project_id, request_id, attempt_id,
           itp_point_id, wbs_node_id, released_by, released_at, signature_event_id)
         values ($1, $2, $3, $4, $5, $6, $7, now(), $8)`,
        [
          row?.tenant_id,
          row?.project_id,
          id,
          row?.attempt_id,
          row?.itp_point_id,
          other,
          resident.userId,
          row?.signature_event_id,
        ],
      ),
    ).rejects.toThrow(/does not follow/);
  });
});

describe('a hold point', () => {
  it('blocks the next point until the consultant releases it with a signature', async () => {
    const plan = await activePlan();
    const held = await readyToDecide(plan.first);
    const next = await draftOn(plan.second);
    await refused(
      act(contractorQa, next, '/submit', SLOT),
      422,
      'HOLD_POINT_PREDECESSOR_UNRELEASED',
    );

    await refused(decide(held, 'approved'), 422, 'SIGNATURE_REQUIRED');
    expect(await releasesOf(plan.first)).toEqual([]);
    await release(held);

    const [row] = await releasesOf(plan.first);
    expect(row).toMatchObject({ released_by: resident.userId, request_id: held });
    expect(row?.signature_event_id).not.toBeNull();
    expect((await read(contractorQa, held)).itpPoint?.releasedAt).not.toBeNull();
    const events = await run(
      `select payload from outbox_event where event_type = 'hold_point.released.v1'
         and aggregate_id = $1`,
      [held],
    );
    expect(events.rows).toHaveLength(1);
    await ok(act(contractorQa, next, '/submit', SLOT));

    // Written once: the application role cannot change or remove it.
    const { rows } = await run(
      `select has_table_privilege('pm_app', 'hold_point_releases', 'UPDATE') as u,
              has_table_privilege('pm_app', 'hold_point_releases', 'DELETE') as d`,
    );
    expect(rows[0]).toEqual({ u: false, d: false });
  });

  it('is never released by whoever asked, whatever writes the row', async () => {
    const plan = await activePlan();
    const id = await readyToDecide(plan.first);
    await release(id);
    const [row] = await releasesOf(plan.first);
    await run(`delete from hold_point_releases where itp_point_id = $1`, [plan.first]);
    const insert = (releasedBy: string) =>
      run(
        `insert into hold_point_releases (tenant_id, project_id, request_id, attempt_id,
           itp_point_id, wbs_node_id, released_by, released_at, signature_event_id)
         values ($1, $2, $3, $4, $5, $6, $7, now(), $8)`,
        [
          row?.tenant_id,
          row?.project_id,
          row?.request_id,
          row?.attempt_id,
          row?.itp_point_id,
          row?.wbs_node_id,
          releasedBy,
          row?.signature_event_id,
        ],
      );
    await expect(insert(contractorQa.userId)).rejects.toThrow(/does not follow/);
    await insert(resident.userId);
    expect(await releasesOf(plan.first)).toHaveLength(1);
  });

  it('keeps its plan open until it is released', async () => {
    const plan = await activePlan();
    await refused(planAct(manager, plan.id, 'close'), 422, 'ITP_HOLD_POINT_UNRELEASED');
    await release(await readyToDecide(plan.first));
    await ok(planAct(manager, plan.id, 'close'));
    // A closed plan takes no new inspection.
    await refused(
      send(contractorQa, 'POST', '/inspection-requests', request({ itpPointId: plan.second })),
      422,
    );
  });

  it('is not needed for a witness point, whose rejection still stops the next', async () => {
    const plan = await activePlan({ pointType: 'witness' });
    const first = await readyToDecide(plan.first);
    await ok(decide(first, 'rejected', { comment: 'The cover is short.' }));
    expect(await releasesOf(plan.first)).toEqual([]);
    const next = await draftOn(plan.second);
    await refused(
      act(contractorQa, next, '/submit', SLOT),
      422,
      'HOLD_POINT_PREDECESSOR_UNRELEASED',
    );
    const again = await readyToDecide(plan.first);
    await ok(decide(again, 'approved'));
    await ok(act(contractorQa, next, '/submit', SLOT));
  });
});
