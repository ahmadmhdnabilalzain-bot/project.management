/**
 * A work inspection on a plan point, and the release of a hold point (ITP-2, design 04-itp §4, §5),
 * with real sessions, a fresh sign-in and the product's own signature. Only the identity provider
 * stands in.
 */
import {
  type InspectionDetail,
  inspectionDetailSchema,
  type SignatureChallengeResponse,
} from '@pm/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activity,
  app,
  as,
  closeStage,
  contractorQa,
  get,
  headersOf,
  manager,
  ok,
  openStage,
  place,
  BASE,
  refused,
  resident,
  rival,
  run,
  send,
  SLOT,
} from './support/ncr-stage.js';
import {
  act as planAct,
  decide as planDecide,
  draft as planDraft,
  point,
} from './support/itp-plans.js';
import type { Person } from './support/seats.js';

beforeAll(() =>
  openStage({
    CRYPTO_KEY_PROVIDER: 'development',
    CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
  }),
);
afterAll(closeStage);

/** A plan in use: a hold point first, a witness point after it. */
async function activePlan(first: object = { pointType: 'hold' }) {
  const id = await planDraft({
    points: [point(1, first), point(2, { title: 'Cover before the pour' })],
  });
  await ok(planAct(contractorQa, id, 'submit'));
  await ok(planDecide(resident, id, 'approved'));
  await ok(planAct(manager, id, 'activate'));
  const { rows } = await run(`select id from itp_points where itp_id = $1 order by step_no`, [id]);
  const [one, two] = (rows as { id: string }[]).map((row) => row.id) as [string, string];
  return { id, first: one, second: two };
}

const request = (extra: object) => ({
  disciplineCode: 'CIVIL',
  wbsNodeId: activity,
  locationNodeId: place,
  lang: 'en',
  ...extra,
});

async function read(person: Person, id: string): Promise<InspectionDetail> {
  const response = await ok(get(person, `/inspection-requests/${id}`));
  return inspectionDetailSchema.strict().parse(response.json());
}

const act = async (
  person: Person,
  id: string,
  path: string,
  body: object,
  method: 'POST' | 'PUT' = 'POST',
) =>
  send(
    person,
    method,
    `/inspection-requests/${id}${path}`,
    body,
    (await read(person, id)).rowVersion,
  );

const ANSWERS = { items: [{ itemKey: 'cover', answer: 'yes' }] };

async function draftOn(pointId: string): Promise<string> {
  const response = await ok(
    send(contractorQa, 'POST', '/inspection-requests', request({ itpPointId: pointId })),
    201,
  );
  const id = (response.json() as InspectionDetail).id;
  await ok(act(contractorQa, id, '/checklist', ANSWERS, 'PUT'));
  return id;
}

/** Sent, its time agreed and the inspector's own answers written. */
async function readyToDecide(pointId: string): Promise<string> {
  const id = await draftOn(pointId);
  await ok(act(contractorQa, id, '/submit', SLOT));
  await ok(act(resident, id, '/slots', { action: 'accept' }));
  await ok(act(resident, id, '/checklist', ANSWERS, 'PUT'));
  return id;
}

async function openStep(id: string) {
  const { openStep: step } = await read(resident, id);
  if (step === null) throw new Error('No open step for the inspector.');
  return step;
}

async function decide(id: string, outcome: string, body: object = {}) {
  const step = await openStep(id);
  return send(
    resident,
    'POST',
    `/workflow/steps/${step.stepId}/decisions`,
    { outcome, ...body },
    step.rowVersion,
  );
}

async function stepUp(person: Person): Promise<void> {
  const browser = await as(person);
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/sign');
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = app.idp.issueCode({
    sub: person.subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}

/** The inspector signs in again, asks for the challenge and releases with the signature. */
async function release(id: string): Promise<void> {
  const step = await openStep(id);
  await stepUp(resident);
  const browser = await as(resident);
  const issued = await browser.request(
    'POST',
    `${BASE}/signatures/challenges`,
    headersOf((await read(resident, id)).rowVersion, randomUUID()),
    undefined,
    {
      recordType: 'wir',
      recordId: id,
      stepId: step.stepId,
      intentCode: 'approve_record',
      outcome: 'approved',
    },
  );
  expect(issued.statusCode, issued.body).toBe(201);
  const { challengeId } = issued.json<SignatureChallengeResponse>();
  await ok(
    decide(id, 'approved', {
      signature: {
        challengeId,
        localeShown: 'en',
        mark: { kind: 'none', sha256: null },
        client: {
          appVersion: '1.0.0',
          platformClass: 'desktop',
          browserFamily: 'chromium',
          osFamily: 'linux',
          installId: 'install-1',
          deviceTime: new Date().toISOString(),
        },
      },
    }),
  );
}

const releasesOf = async (pointId: string) => {
  const { rows } = await run(`select * from hold_point_releases where itp_point_id = $1`, [
    pointId,
  ]);
  return rows as Record<string, unknown>[];
};

const inHours = (hours: number) => {
  const at = (offset: number) => new Date(Date.now() + offset * 3_600_000).toISOString();
  return { startsAt: at(hours), endsAt: at(hours + 1) };
};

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
