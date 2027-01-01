/**
 * Non-conformance reports (M07-4a, design 04 §3.3), with real sessions: who writes, issues,
 * answers, accepts and closes, what each company sees, and what stops a close.
 */
import {
  inspectionDetailSchema,
  type InspectionDetail,
  ncrDetailSchema,
  type NcrDetail,
  type NcrList,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const SLOT = { startsAt: '2099-01-05T06:00:00.000Z', endsAt: '2099-01-05T07:00:00.000Z' };
const ITEMS = ['approved_drawings', 'approved_materials', 'area_ready'];

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
/** The main contractor: a project manager and a QA/QC engineer. */
let manager: Person;
let contractorQa: Person;
/** The lead consultant: two resident engineers. */
let resident: Person;
let secondResident: Person;
let developer: Person;
let rival: Person;
/** A subcontractor on record, without a sign-in (L-061). */
let subcontractorOrg: string;
let activity: string;
let place: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const unlimited = (userId: string) =>
  run(
    `update project_member_roles set
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [userId],
  );

async function company(partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2 where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  await unlimited(person.userId);
  return person;
}

async function colleague(of: Person, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).colleague(PROJECT, of, role);
  await unlimited(person.userId);
  return person;
}

async function recordOnly(partyType: string): Promise<string> {
  const organisationId = await seatsOn(run, TENANT).organisation('Sub');
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, $5, 'active', 'record_only')`,
    [randomUUID(), TENANT, PROJECT, organisationId, partyType],
  );
  return organisationId;
}

async function node(
  table: 'wbs_nodes' | 'location_nodes',
  type: string,
  code: string,
  parentId: string | null = null,
) {
  const { rows } = await run(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       parent_id, created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, $6::int, $7, $5, $5) returning id`,
    [TENANT, PROJECT, type, code, manager.userId, parentId === null ? 0 : 1, parentId],
  );
  return (rows[0] as { id: string }).id;
}

const headersOf = (version: number | undefined, key: string) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

/** One session per person: signing in again for every request runs into the sign-in limit. */
const sessions = new Map<string, Browser>();

async function as(person: Person): Promise<Browser> {
  const known = sessions.get(person.subject);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  sessions.set(person.subject, browser);
  return browser;
}

async function send(
  person: Person,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const browser = await as(person);
  return browser.request(method, `${BASE}${url}`, headersOf(version, key), undefined, body);
}

const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

async function read(person: Person, id: string): Promise<NcrDetail> {
  const response = await get(person, `/ncrs/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return ncrDetailSchema.strict().parse(response.json());
}

const listed = async (person: Person, query = '?limit=100') =>
  (await get(person, `/ncrs${query}`)).json<NcrList>().items.map((item) => item.id);

/** An action on a report at the version its writer side reads. */
async function act(person: Person, id: string, action: string, body: object = {}) {
  const { rows } = await run(`select row_version from ncrs where id = $1`, [id]);
  const version = (rows[0] as { row_version: number }).row_version;
  return send(person, 'POST', `/ncrs/${id}/${action}`, body, version);
}

interface Answer {
  statusCode: number;
  body: string;
  json: () => unknown;
}

async function ok(response: Promise<Answer>, status = 200): Promise<Answer> {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return got;
}

async function refused(response: Promise<Answer>, status: number, code?: string): Promise<void> {
  const got = await ok(response, status);
  if (code !== undefined) expect((got.json() as { code: string }).code).toBe(code);
}

const fields = (extra: object = {}) => ({
  sourceKind: 'observation',
  disciplineCode: 'CIVIL',
  category: 'Concrete',
  severity: 'major',
  description: 'Honeycombing on the column face.',
  lang: 'en',
  locationNodeId: place,
  responsibleOrgId: manager.organisationId,
  causesDelay: false,
  ...extra,
});

async function draft(writer: Person = resident, extra: object = {}): Promise<string> {
  const response = await ok(send(writer, 'POST', '/ncrs', fields(extra)), 201);
  return (response.json() as NcrDetail).id;
}

async function issued(extra: object = {}): Promise<string> {
  const id = await draft(resident, extra);
  await ok(act(resident, id, 'issue'));
  return id;
}

const ANSWER = {
  rootCauseCategory: 'workmanship',
  rootCauseNarrative: 'The concrete was not vibrated enough.',
  proposedDisposition: 'repair',
  correctiveAction: 'Break out and make good with approved mortar.',
  preventiveAction: 'Brief the pouring gang and watch the next pour.',
  actionDueOn: '2099-01-31',
  lang: 'en',
};

async function proposed(extra: object = {}): Promise<string> {
  const id = await issued(extra);
  await ok(act(manager, id, 'acknowledge'));
  await ok(act(manager, id, 'response', ANSWER));
  return id;
}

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

async function rectified(extra: object = {}): Promise<string> {
  const id = await proposed(extra);
  await ok(decide(resident, id, 'approved'));
  await ok(act(manager, id, 'rectified', { note: 'Repaired and cured.' }));
  return id;
}

/** A work inspection of the contractor, sent and scheduled. */
async function inspection(
  locationNodeId: string = place,
  { disciplineCode = 'CIVIL', wbsNodeId = activity } = {},
): Promise<string> {
  const response = await ok(
    send(manager, 'POST', '/inspection-requests', {
      disciplineCode,
      wbsNodeId,
      locationNodeId,
      noItpReason: 'Check of the repair.',
      lang: 'en',
    }),
    201,
  );
  const { id } = response.json() as InspectionDetail;
  await ok(onInspection(manager, id, 'PUT', '/checklist', yes()));
  await ok(onInspection(manager, id, 'POST', '/submit', SLOT));
  await ok(onInspection(resident, id, 'POST', '/slots', { action: 'accept' }));
  return id;
}

const yes = () => ({ items: ITEMS.map((itemKey) => ({ itemKey, answer: 'yes' })) });

async function readInspection(person: Person, id: string): Promise<InspectionDetail> {
  const response = await ok(get(person, `/inspection-requests/${id}`));
  return inspectionDetailSchema.parse(response.json());
}

async function onInspection(
  person: Person,
  id: string,
  method: 'POST' | 'PUT',
  path: string,
  body: object,
) {
  const { rowVersion } = await readInspection(person, id);
  return send(person, method, `/inspection-requests/${id}${path}`, body, rowVersion);
}

type Outcome = 'approved' | 'approved_with_comments' | 'rejected';

async function result(id: string, outcome: Outcome): Promise<void> {
  await ok(onInspection(resident, id, 'PUT', '/checklist', yes()));
  const { openStep } = await readInspection(resident, id);
  if (openStep === null) throw new Error('No open step on the inspection.');
  await ok(
    send(
      resident,
      'POST',
      `/workflow/steps/${openStep.stepId}/decisions`,
      { outcome, ...(outcome === 'approved' ? {} : { comment: 'The cover is short.' }) },
      openStep.rowVersion,
    ),
  );
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  manager = await company('main_contractor', 'project_manager');
  contractorQa = await colleague(manager, 'qa_qc_engineer');
  resident = await company('lead_consultant', 'resident_engineer');
  secondResident = await colleague(resident, 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  subcontractorOrg = await recordOnly('domestic_subcontractor');
  app = await startAuthApp({}, undefined, database);
  activity = await node('wbs_nodes', 'project', 'P');
  place = await node('location_nodes', 'building', 'B1');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a non-conformance report, from a rejected inspection to its effectiveness', () => {
  it('runs through both companies and closes only after a passed re-inspection', async () => {
    const source = await inspection();
    await refused(
      send(resident, 'POST', '/ncrs', fields({ sourceKind: 'wir', sourceRequestId: source })),
      422,
      'WIR_NOT_REJECTED',
    );
    await result(source, 'rejected');
    const id = await draft(resident, { sourceKind: 'wir', sourceRequestId: source });
    expect(await read(resident, id)).toMatchObject({ status: 'draft', respondingOrgId: null });

    await ok(act(resident, id, 'issue'));
    const sent = await read(manager, id);
    expect(sent).toMatchObject({
      status: 'issued',
      respondingOrgId: manager.organisationId,
      costState: 'none',
      hasCost: false,
    });
    expect(sent.ref).toContain('NCR');
    expect(sent.dueAt).not.toBeNull();

    await refused(act(manager, id, 'response', ANSWER), 422, 'NCR_NOT_ACKNOWLEDGED');
    await refused(act(resident, id, 'acknowledge'), 403);
    await ok(act(manager, id, 'acknowledge'));
    await refused(
      act(manager, id, 'response', { ...ANSWER, rootCauseNarrative: 'Rushed.' }),
      422,
      'NCR_RCA_INCOMPLETE',
    );
    await refused(
      act(manager, id, 'response', { ...ANSWER, correctiveAction: 'Redo for AED 500.' }),
      422,
    );
    await ok(act(contractorQa, id, 'response', ANSWER));

    // The contractor never accepts its own action, whatever the roles of its people.
    expect((await read(contractorQa, id)).openStep).toBeNull();
    expect((await read(manager, id)).openStep).toBeNull();
    await ok(decide(secondResident, id, 'revise_and_resubmit', 'Name the mortar.'));
    const returned = await read(manager, id);
    expect(returned.status).toBe('acknowledged');
    expect(returned.responses).toMatchObject([
      { cycleNo: 1, decision: 'rejected', decisionComment: 'Name the mortar.' },
    ]);

    await refused(act(manager, id, 'rectified', { note: 'Done.' }), 422, 'NCR_NOT_ACCEPTED');
    await ok(act(manager, id, 'response', ANSWER));
    await ok(decide(resident, id, 'approved'));
    const accepted = await read(manager, id);
    expect(accepted).toMatchObject({ status: 'accepted', disposition: 'repair' });
    expect(accepted.responses.map((round) => round.decision)).toEqual(['rejected', 'accepted']);
    await expect(
      run(`update ncr_responses set decision = 'rejected' where ncr_id = $1`, [id]),
    ).rejects.toThrow(/cannot change/);

    // A request sent before the repair does not check it.
    const early = await inspection();
    await ok(act(manager, id, 'rectified', { note: 'Repaired and cured.' }));
    await refused(act(secondResident, id, 'close'), 422, 'NCR_REINSPECTION_REQUIRED');
    await refused(act(manager, id, 'reinspection', { inspectionRequestId: early }), 422);
    const elsewhere = await inspection(await node('location_nodes', 'building', 'B9'));
    await refused(act(manager, id, 'reinspection', { inspectionRequestId: elsewhere }), 422);

    const again = await inspection();
    await ok(act(manager, id, 'reinspection', { inspectionRequestId: again }));
    await refused(act(secondResident, id, 'close'), 422, 'NCR_REINSPECTION_REQUIRED');
    await result(again, 'approved');
    await refused(act(manager, id, 'close'), 403);
    // R-54: the resident engineer raised it, so somebody else closes it.
    await refused(act(resident, id, 'close'), 403);
    await refused(
      act(resident, id, 'effectiveness', { note: 'Too early.' }),
      422,
      'NCR_NOT_CLOSED',
    );
    await ok(act(secondResident, id, 'close'));
    await refused(act(manager, id, 'acknowledge'), 422, 'NCR_NOT_OPEN');
    await ok(act(resident, id, 'effectiveness', { note: 'No defect on the next pours.' }));
    expect((await read(developer, id)).status).toBe('effectiveness_checked');
    await expect(run(`update ncrs set status = 'issued' where id = $1`, [id])).rejects.toThrow(
      /cannot change/,
    );

    const events = await run(
      `select event_type from outbox_event where aggregate_id = $1 order by 1`,
      [id],
    );
    expect(events.rows).toEqual([{ event_type: 'ncr.closed.v1' }, { event_type: 'ncr.issued.v1' }]);
  });

  it('bars whoever proposed the action from closing it', async () => {
    const id = await proposed();
    // A person who sits in both companies: recorded as the proposer.
    await run(`update ncr_responses set submitted_by = $2 where ncr_id = $1`, [
      id,
      secondResident.userId,
    ]);
    await ok(decide(resident, id, 'approved'));
    await ok(act(manager, id, 'rectified', { note: 'Repaired.' }));
    const again = await inspection();
    await ok(act(manager, id, 'reinspection', { inspectionRequestId: again }));
    await result(again, 'approved');
    await refused(act(secondResident, id, 'close'), 403);
  });
});

describe('what stops a close', () => {
  it('waits for the cost decision on the work of a subcontractor', async () => {
    const id = await rectified({ responsibleOrgId: subcontractorOrg });
    // The subcontractor has no sign-in: the main contractor answers for it (L-061).
    expect(await read(manager, id)).toMatchObject({
      respondingOrgId: manager.organisationId,
      responsibleOrgId: subcontractorOrg,
      costState: 'pending_decision',
    });
    const again = await inspection();
    await ok(act(manager, id, 'reinspection', { inspectionRequestId: again }));
    await result(again, 'approved');
    // Holding the right is not enough: the consultant's company closes.
    await refused(act(contractorQa, id, 'close'), 403);
    await refused(act(secondResident, id, 'close'), 422, 'NCR_BACKCHARGE_DECISION_REQUIRED');
    // A direct write cannot either.
    await expect(
      run(`update ncrs set status = 'closed', closed_by = $2, closed_at = now() where id = $1`, [
        id,
        secondResident.userId,
      ]),
    ).rejects.toThrow(/ncrs_closed_decided/);
  });
});

describe('who sees and writes a report', () => {
  it('keeps a draft between its writer and the consultant', async () => {
    const id = await draft(contractorQa);
    expect((await read(manager, id)).status).toBe('draft');
    expect((await read(resident, id)).status).toBe('draft');
    for (const person of [developer, rival]) {
      await refused(get(person, `/ncrs/${id}`), 404);
      expect(await listed(person)).not.toContain(id);
    }
    // The consultant issues a contractor's draft; the contractor cannot.
    await refused(act(contractorQa, id, 'issue'), 403);
    await ok(act(resident, id, 'issue'));
    expect((await read(developer, id)).status).toBe('issued');
    expect(await listed(developer)).toContain(id);
    await refused(get(rival, `/ncrs/${id}`), 404);
    expect(await listed(rival)).toEqual([]);
    await refused(send(rival, 'POST', `/ncrs/${id}/acknowledge`, {}, 2), 404);
    // The client reads and changes nothing.
    await refused(send(developer, 'POST', '/ncrs', fields()), 403);
    await refused(act(developer, id, 'void', { reason: 'No.' }), 403);
  });

  it('keeps the draft of the consultant from the contractor', async () => {
    const id = await draft();
    await refused(get(manager, `/ncrs/${id}`), 404);
    expect(await listed(manager)).not.toContain(id);
    await refused(act(manager, id, 'acknowledge'), 404);
  });

  it('is rewritten whole while a draft, and withdrawn once issued', async () => {
    const id = await draft(resident, { delayDaysEstimate: 4 });
    const edit = async (person: Person, body: object) =>
      send(person, 'PUT', `/ncrs/${id}`, body, (await read(person, id)).rowVersion);
    const { sourceKind: _, ...changed } = fields({ severity: 'critical' });
    await refused(edit(secondResident, { ...changed, description: 'Costs AED 20.' }), 422);
    await ok(edit(secondResident, changed));
    expect(await read(resident, id)).toMatchObject({
      severity: 'critical',
      delayDaysEstimate: null,
    });
    await refused(send(resident, 'PUT', `/ncrs/${id}`, changed, 1), 409);
    await refused(act(resident, id, 'void', { reason: 'Wrong.' }), 422, 'NCR_NOT_ISSUED');
    await ok(act(resident, id, 'issue'));
    await refused(edit(resident, changed), 422, 'NCR_NOT_DRAFT');
    await refused(act(resident, id, 'issue'), 422, 'NCR_NOT_DRAFT');
    await ok(act(resident, id, 'void', { reason: 'Raised twice.' }));
    expect(await read(manager, id)).toMatchObject({ status: 'void', voidReason: 'Raised twice.' });
    await refused(act(manager, id, 'acknowledge'), 422, 'NCR_NOT_OPEN');
  });

  it('takes only what the project holds', async () => {
    const write = (extra: object) => send(resident, 'POST', '/ncrs', fields(extra));
    await refused(write({ responsibleOrgId: developer.organisationId }), 422);
    await refused(write({ responsibleOrgId: randomUUID() }), 422);
    await refused(write({ locationNodeId: randomUUID() }), 422);
    await refused(write({ wbsNodeId: randomUUID() }), 422);
    await refused(write({ category: 'AED 40 of mortar' }), 422);
    await refused(write({ causesDelay: true }), 400);
    await refused(write({ sourceKind: 'wir', sourceRequestId: randomUUID() }), 422);
  });

  it('refuses a price in every other text, and a place or activity of nowhere', async () => {
    const affected = {
      causesDelay: true,
      affectedWbsNodeId: activity,
      affectedLocationNodeId: place,
    };
    const write = (extra: object) => send(resident, 'POST', '/ncrs', fields(extra));
    await ok(write(affected), 201);
    await refused(write({ ...affected, affectedLocationNodeId: randomUUID() }), 422);
    await refused(write({ ...affected, affectedWbsNodeId: randomUUID() }), 422);

    const id = await issued();
    await refused(act(resident, id, 'void', { reason: 'Costs AED 10.' }), 422);
    const done = await rectified();
    await refused(act(manager, done, 'rectified', { note: 'Again.' }), 422, 'NCR_NOT_ACCEPTED');
    const again = await inspection();
    await ok(act(manager, done, 'reinspection', { inspectionRequestId: again }));
    await result(again, 'approved');
    await ok(act(secondResident, done, 'close'));
    await refused(act(resident, done, 'effectiveness', { note: 'Saved AED 10.' }), 422);

    const fresh = await proposed();
    await ok(decide(resident, fresh, 'approved'));
    await refused(act(manager, fresh, 'rectified', { note: 'Done for AED 10.' }), 422);
  });

  it('takes as a check only a request of the answering company that was sent', async () => {
    const id = await rectified();
    const link = (requestId: string) =>
      act(manager, id, 'reinspection', { inspectionRequestId: requestId });
    const unsent = await ok(
      send(manager, 'POST', '/inspection-requests', {
        disciplineCode: 'CIVIL',
        wbsNodeId: activity,
        locationNodeId: place,
        noItpReason: 'Check of the repair.',
        lang: 'en',
      }),
      201,
    );
    const { id: draftId } = unsent.json() as InspectionDetail;
    await refused(link(draftId), 422);
    // A draft of the contractor is hidden from the consultant: it answers like a missing one.
    await refused(
      send(resident, 'POST', '/ncrs', fields({ sourceKind: 'wir', sourceRequestId: draftId })),
      422,
      'REFERENCE_INVALID',
    );
    const theirs = await inspection();
    await run(`update inspection_requests set owner_org_id = $2 where id = $1`, [
      theirs,
      rival.organisationId,
    ]);
    await refused(link(theirs), 422);
  });

  it('does not close on a check that still has actions open', async () => {
    const id = await rectified();
    const again = await inspection();
    await ok(act(manager, id, 'reinspection', { inspectionRequestId: again }));
    await ok(onInspection(resident, again, 'PUT', '/checklist', yes()));
    await ok(
      onInspection(resident, again, 'PUT', '/comment-actions', {
        actions: [{ text: 'Seal the joint.', lang: 'en', dueOn: '2099-02-01' }],
      }),
    );
    await result(again, 'approved_with_comments');
    await refused(act(secondResident, id, 'close'), 422, 'NCR_REINSPECTION_REQUIRED');

    const [action] = (await readInspection(manager, again)).commentActions;
    const path = `/comment-actions/${action?.id ?? ''}`;
    await ok(onInspection(manager, again, 'POST', `${path}/done`, {}));
    await ok(onInspection(resident, again, 'POST', `${path}/accept`, {}));
    await ok(act(secondResident, id, 'close'));
  });

  it('takes as a check only a request of the same trade and activity', async () => {
    const other = await node('wbs_nodes', 'package', 'Q', activity);
    const id = await rectified({ wbsNodeId: activity });
    for (const wrong of [{ disciplineCode: 'MEP' }, { wbsNodeId: other }]) {
      const requestId = await inspection(place, wrong);
      await refused(act(manager, id, 'reinspection', { inspectionRequestId: requestId }), 422);
    }
    await ok(act(manager, id, 'reinspection', { inspectionRequestId: await inspection() }));
  });

  it('replays a key, filters and pages the list', async () => {
    const key = randomUUID();
    const first = await send(resident, 'POST', '/ncrs', fields(), undefined, key);
    const again = await send(resident, 'POST', '/ncrs', fields(), undefined, key);
    expect(again.json<NcrDetail>().id).toBe(first.json<NcrDetail>().id);

    const one = (await get(resident, '/ncrs?limit=2')).json<NcrList>();
    expect(one.items).toHaveLength(2);
    const two = (
      await get(resident, `/ncrs?limit=2&cursor=${one.nextCursor ?? ''}`)
    ).json<NcrList>();
    expect(two.items.map((item) => item.id)).not.toContain(one.items[1]?.id);
    const drafts = (await get(resident, '/ncrs?status=draft&limit=100')).json<NcrList>();
    expect(drafts.items.every((item) => item.status === 'draft')).toBe(true);
    expect(await listed(resident, '?severity=minor')).toEqual([]);
  });

  it('keeps a person to the trades of their seat', async () => {
    const id = await issued();
    const limited = await colleague(manager, 'project_manager');
    await run(
      `update project_member_roles set
         abac_conditions = '{"disciplines":["MEP"],"locations":"all"}' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId],
    );
    await refused(get(limited, `/ncrs/${id}`), 404);
    expect(await listed(limited)).not.toContain(id);

    const engineer = await colleague(manager, 'qa_qc_engineer');
    await run(
      `update project_member_roles set
         abac_conditions = '{"disciplines":["MEP"],"locations":"all"}' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [engineer.userId],
    );
    await ok(send(engineer, 'POST', '/ncrs', fields({ disciplineCode: 'MEP' })), 201);
    await refused(send(engineer, 'POST', '/ncrs', fields()), 403);
  });

  it('writes a trade one way, however it is typed', async () => {
    const id = await issued({ disciplineCode: 'mep' });
    const limited = await colleague(manager, 'project_manager');
    await run(
      `update project_member_roles set
         abac_conditions = '{"disciplines":["MEP"],"locations":"all"}' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId],
    );
    expect(await read(limited, id)).toMatchObject({ disciplineCode: 'MEP' });
    expect(await listed(limited)).toContain(id);
  });

  it('takes no further round once it is closed', async () => {
    const id = await rectified();
    const again = await inspection();
    await ok(act(manager, id, 'reinspection', { inspectionRequestId: again }));
    await result(again, 'approved');
    await ok(act(secondResident, id, 'close'));
    await expect(
      run(
        `insert into ncr_responses
         select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(),
           'cycle_no', r.cycle_no + 1, 'capa_ref', r.capa_ref || '-late'))).*
           from ncr_responses r where r.ncr_id = $1`,
        [id],
      ),
    ).rejects.toThrow('takes no further round');
  });

  it('lets the writer choose which of two main contractors answers for a subcontractor', async () => {
    const other = await company('main_contractor', 'project_manager');
    const unnamed = await draft(resident, { responsibleOrgId: subcontractorOrg });
    await refused(act(resident, unnamed, 'issue'), 422, 'REFERENCE_INVALID');
    const named = await issued({
      responsibleOrgId: subcontractorOrg,
      respondingOrgId: other.organisationId,
    });
    expect(await read(resident, named)).toMatchObject({
      respondingOrgId: other.organisationId,
    });
    const own = await ok(
      send(contractorQa, 'POST', '/ncrs', fields({ responsibleOrgId: subcontractorOrg })),
      201,
    );
    await ok(act(resident, (own.json() as NcrDetail).id, 'issue'));
    expect(await read(resident, (own.json() as NcrDetail).id)).toMatchObject({
      respondingOrgId: manager.organisationId,
    });
    // A company that signs in answers for itself, and only a main contractor can be named.
    await refused(
      send(resident, 'POST', '/ncrs', fields({ respondingOrgId: other.organisationId })),
      422,
    );
    await refused(
      send(
        resident,
        'POST',
        '/ncrs',
        fields({ responsibleOrgId: subcontractorOrg, respondingOrgId: rival.organisationId }),
      ),
      422,
    );
  });
});

describe('a withdrawn report', () => {
  it('takes no further round and no change, by a direct write either', async () => {
    const id = await issued();
    await ok(act(resident, id, 'void', { reason: 'Raised twice.' }));

    await expect(
      run(
        `insert into ncr_responses (tenant_id, project_id, ncr_id, cycle_no, capa_ref,
           root_cause_category, root_cause_narrative, proposed_disposition, corrective_action,
           preventive_action, action_due_on, lang, submitted_by, submitted_at)
         values ($1, $2, $3, 1, 'CAPA-V', 'workmanship', 'Written past the application.',
           'repair', 'Repair.', 'Brief.', '2099-01-01', 'en', $4, now())`,
        [TENANT, PROJECT, id, manager.userId],
      ),
    ).rejects.toThrow('takes no further round');
    await expect(run(`update ncrs set status = 'issued' where id = $1`, [id])).rejects.toThrow(
      /cannot change/,
    );
  });
});

// Last in the file: it fills the register.
describe('a long register', () => {
  const COPIES = 5_000;
  /** Generous: a guard against a scan per row, not a benchmark of this machine. */
  const LIMIT_MS = 2_000;

  it('answers a page of 100 in time with 5,000 reports', async () => {
    const id = await issued();
    await run(
      `insert into ncrs select (jsonb_populate_record(r, jsonb_build_object(
         'id', gen_random_uuid(), 'ref', 'LOAD-' || n, 'workflow_instance_id', null,
         'created_at', r.created_at - n * interval '1 second'))).*
       from ncrs r, generate_series(1, ${String(COPIES)}) n where r.id = $1`,
      [id],
    );
    await run('analyze ncrs');
    // Signed in before the clock starts.
    await as(manager);

    const timings: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      const from = performance.now();
      const page = await ok(get(manager, '/ncrs?limit=100'));
      timings.push(Math.round(performance.now() - from));
      expect((page.json() as NcrList).items).toHaveLength(100);
    }
    expect(Math.min(...timings), `milliseconds: ${timings.join(', ')}`).toBeLessThan(LIMIT_MS);
  });
});
