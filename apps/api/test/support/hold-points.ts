/** Plans, requests, decisions and the signed release, for the hold point tests (ITP-2). */
import {
  type InspectionDetail,
  inspectionDetailSchema,
  type SignatureChallengeResponse,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import {
  activity,
  app,
  as,
  contractorQa,
  get,
  headersOf,
  manager,
  ok,
  place,
  BASE,
  resident,
  run,
  send,
  SLOT,
} from './ncr-stage.js';
import { act as planAct, decide as planDecide, draft as planDraft, point } from './itp-plans.js';
import type { Person } from './seats.js';

/** A plan in use: a hold point first, a witness point after it. */
export async function activePlan(first: object = { pointType: 'hold' }, on: string = activity) {
  const id = await planDraft({
    wbsNodeId: on,
    points: [point(1, first), point(2, { title: 'Cover before the pour' })],
  });
  await ok(planAct(contractorQa, id, 'submit'));
  await ok(planDecide(resident, id, 'approved'));
  await ok(planAct(manager, id, 'activate'));
  const { rows } = await run(`select id from itp_points where itp_id = $1 order by step_no`, [id]);
  const [one, two] = (rows as { id: string }[]).map((row) => row.id) as [string, string];
  return { id, first: one, second: two };
}

/** A work package under another one, as the tree writes its path. */
export async function under(parentId: string, code: string): Promise<string> {
  const { rows } = await run(
    `insert into wbs_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       parent_id, created_by, updated_by)
     select tenant_id, project_id, 'activity', $2, $2, path || '/' || $2, depth + 1, id,
       created_by, updated_by from wbs_nodes where id = $1 returning id`,
    [parentId, code],
  );
  return (rows[0] as { id: string }).id;
}

export const request = (extra: object) => ({
  disciplineCode: 'CIVIL',
  wbsNodeId: activity,
  locationNodeId: place,
  lang: 'en',
  ...extra,
});

export async function read(person: Person, id: string): Promise<InspectionDetail> {
  const response = await ok(get(person, `/inspection-requests/${id}`));
  return inspectionDetailSchema.strict().parse(response.json());
}

export const act = async (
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

export const ANSWERS = { items: [{ itemKey: 'cover', answer: 'yes' }] };

export async function draftOn(pointId: string, on: string = activity): Promise<string> {
  const response = await ok(
    send(
      contractorQa,
      'POST',
      '/inspection-requests',
      request({ itpPointId: pointId, wbsNodeId: on }),
    ),
    201,
  );
  const id = (response.json() as InspectionDetail).id;
  await ok(act(contractorQa, id, '/checklist', ANSWERS, 'PUT'));
  return id;
}

/** Sent, its time agreed and the inspector's own answers written. */
export async function readyToDecide(pointId: string, on: string = activity): Promise<string> {
  const id = await draftOn(pointId, on);
  await ok(act(contractorQa, id, '/submit', SLOT));
  await ok(act(resident, id, '/slots', { action: 'accept' }));
  await ok(act(resident, id, '/checklist', ANSWERS, 'PUT'));
  return id;
}

export async function openStep(id: string) {
  const { openStep: step } = await read(resident, id);
  if (step === null) throw new Error('No open step for the inspector.');
  return step;
}

export async function decide(id: string, outcome: string, body: object = {}) {
  const step = await openStep(id);
  return send(
    resident,
    'POST',
    `/workflow/steps/${step.stepId}/decisions`,
    { outcome, ...body },
    step.rowVersion,
  );
}

export async function stepUp(person: Person): Promise<void> {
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
export async function release(id: string): Promise<void> {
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

export type ReleaseRow = Record<
  | 'tenant_id'
  | 'project_id'
  | 'request_id'
  | 'attempt_id'
  | 'itp_point_id'
  | 'wbs_node_id'
  | 'released_by'
  | 'signature_event_id',
  string
>;

export const releasesOf = async (pointId: string) => {
  const { rows } = await run(`select * from hold_point_releases where itp_point_id = $1`, [
    pointId,
  ]);
  return rows as ReleaseRow[];
};

export const inHours = (hours: number) => {
  const at = (offset: number) => new Date(Date.now() + offset * 3_600_000).toISOString();
  return { startsAt: at(hours), endsAt: at(hours + 1) };
};
