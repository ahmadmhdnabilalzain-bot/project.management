/**
 * Authority visits (M12-3a, design `authority-approvals-and-inspections.md` §2.6 and §3.2,
 * AC-AA-15 to 20), with real sessions: the main contractor requests and runs a visit, the whole
 * project reads it, the authority's comments become actions that two people close, and the item
 * of the register follows.
 */
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { Outbox } from '../src/platform/events/outbox.js';
import {
  listOpenAs,
  visitNoticeRun,
} from '../src/modules/authority-approvals/inspections/visit-notice.job.js';
import { authorityVisitNotifications } from '../src/modules/authority-approvals/inspections/visit.notifications.js';
import { recordingLogger } from './events/support.js';
import {
  type AuthorityAction,
  authorityActionSchema,
  authorityChoicesSchema,
  authorityRequirementListSchema,
  type AuthorityVisitDetail,
  authorityVisitDetailSchema,
  authorityVisitListSchema,
  workItemListSchema,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';
import { type Person, seatsOn } from './support/seats.js';
import { AuthorityVisitRepository } from '../src/modules/authority-approvals/inspections/inspection.repository.js';

type Delivery = Parameters<ReturnType<typeof authorityVisitNotifications>[number]['recipients']>[0];

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const PLACE = randomUUID();
const OTHER_PLACE = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const ITEM = 'demo_third_party_inspection_record';

let fixture: Awaited<ReturnType<typeof startWorkflowPostgres>>;
let database: Database;
let app: StartedAuthApp;
/** The developer's project director: sets the facts of the project. */
let host: Person;
/** The main contractor's permits liaison: requests and runs visits. */
let liaison: Person;
/** A second person of the main contractor: sees the work, and confirms none of it. */
let manager: Person;
/** The resident engineer and a colleague: they confirm work. */
let consultant: Person;
let engineer: Person;
/** A second main contractor on the project, who hosts none of these visits. */
let rival: Person;
/** Another contractor on the project, whom comments may be for. */
let sub: Person;
/** On another project only. */
let stranger: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function as(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

async function seatAs(person: Person, role: string): Promise<void> {
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
}

async function company(partyType: string, role: string, project = PROJECT): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(project);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await seatAs(person, role);
  return person;
}

const headers = (version?: number, key: string = randomUUID()) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

type Method = 'POST' | 'PUT';

async function send(
  person: Person,
  url: string,
  body?: object,
  version?: number,
  { method = 'POST', key }: { method?: Method; key?: string } = {},
) {
  const browser = await as(person);
  return browser.request(method, `${BASE}${url}`, headers(version, key), undefined, body);
}

const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

interface Reply {
  readonly statusCode: number;
  readonly body: string;
}
type Response = Reply | Promise<Reply>;

async function ok(response: Response, status = 200): Promise<string> {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return got.body;
}

const code = async (response: Response) => {
  const got = await response;
  return [got.statusCode, (JSON.parse(got.body) as { code?: string }).code];
};

const visitOf = async (response: Response, status = 200): Promise<AuthorityVisitDetail> =>
  authorityVisitDetailSchema.strict().parse(JSON.parse(await ok(response, status)));

const actionOf = async (response: Response): Promise<AuthorityAction> =>
  authorityActionSchema.strict().parse(JSON.parse(await ok(response)));

const read = (person: Person, id: string) => visitOf(get(person, `/authority-inspections/${id}`));

async function list(person: Person, query = '') {
  const body = await ok(get(person, `/authority-inspections${query}`));
  return authorityVisitListSchema.parse(JSON.parse(body));
}

async function requirement(slug: string) {
  const body = await ok(get(liaison, '/authority-requirements'));
  const found = authorityRequirementListSchema
    .parse(JSON.parse(body))
    .items.find((one) => one.requirementKey === slug);
  if (found === undefined) throw new Error(`No requirement "${slug}".`);
  return found;
}

const REQUEST = {
  authorityKey: 'demo.civil_protection',
  authorityKind: 'civil_defence',
  inspectionType: 'fire_systems_installation',
  locationNodeId: PLACE,
};

/** A visit the main contractor requested, booked and saw happen. */
async function heldVisit(extra: object = {}): Promise<AuthorityVisitDetail> {
  const requested = await visitOf(
    send(liaison, '/authority-inspections', { ...REQUEST, ...extra }),
    201,
  );
  return held(requested);
}

async function held(visit: AuthorityVisitDetail): Promise<AuthorityVisitDetail> {
  const url = `/authority-inspections/${visit.id}`;
  const booked = await visitOf(
    send(
      liaison,
      `${url}/schedule`,
      { scheduledStart: '2026-03-02T06:00:00.000Z' },
      visit.rowVersion,
    ),
  );
  return visitOf(send(liaison, `${url}/mark-held`, undefined, booked.rowVersion));
}

async function report(person: Person, visitId: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key, scanned_at)
     values ($1, $2, $3, 'authority_inspection', $4, $5, 'report.pdf', 'application/pdf',
       100, 'clean', $6, now())`,
    [id, TENANT, PROJECT, visitId, person.userId, `${TENANT}/${id}`],
  );
  return id;
}

const comment = (assignedOrgId: string, text = 'Seal the penetrations.') => ({
  text,
  language: 'en',
  severity: 'major',
  assignedOrgId,
  dueOn: '2026-03-20',
});

function resultOf(visit: AuthorityVisitDetail, body: object, person = liaison) {
  return send(person, `/authority-inspections/${visit.id}/record-result`, body, visit.rowVersion);
}

const act = (person: Person, action: AuthorityAction, verb: string, body?: object) =>
  send(person, `/authority-inspection-actions/${action.id}/${verb}`, body, action.rowVersion);

beforeAll(async () => {
  fixture = await startWorkflowPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  for (const [id, codeName] of [
    [PROJECT, 'TWR'],
    [OTHER_PROJECT, 'OTH'],
  ]) {
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', $3)`, [
      id,
      TENANT,
      codeName,
    ]);
  }
  const representative = await company('developer', 'developer_representative');
  await run(`update organisations set tenant_owned = true where id = $1`, [
    representative.organisationId,
  ]);
  host = await seatsOn(run, TENANT).colleague(PROJECT, representative, 'project_director');
  await seatAs(host, 'project_director');
  liaison = await company('main_contractor', 'permits_liaison');
  manager = await seatsOn(run, TENANT).colleague(PROJECT, liaison, 'project_manager');
  await seatAs(manager, 'project_manager');
  consultant = await company('lead_consultant', 'resident_engineer');
  sub = await company('enabling_contractor', 'permits_liaison');
  engineer = await seatsOn(run, TENANT).colleague(PROJECT, consultant, 'resident_engineer');
  await seatAs(engineer, 'resident_engineer');
  rival = await company('main_contractor', 'permits_liaison');
  stranger = await company('main_contractor', 'permits_liaison', OTHER_PROJECT);
  for (const [id, codeName] of [
    [PLACE, 'TA'],
    [OTHER_PLACE, 'TB'],
  ]) {
    await run(
      `insert into location_nodes
         (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, $3, 'plot', $4, 'Tower', '/' || $4, 0, $5, $5)`,
      [id, TENANT, PROJECT, codeName, liaison.userId],
    );
  }
  app = await startAuthApp({}, undefined, database);
  await ok(
    send(
      host,
      '/authority-profile',
      {
        jurisdiction: { level: 'emirate', emirate: 'dubai' },
        attributes: { buildingClass: 'non_villa', storeysAboveGround: 8, basementLevels: 1 },
      },
      undefined,
      { method: 'PUT' },
    ),
  );
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('requesting a visit (AC-AA-15)', () => {
  it('is the main contractor’s, who becomes the visit host', async () => {
    const key = randomUUID();
    const first = await visitOf(
      send(liaison, '/authority-inspections', REQUEST, undefined, { key }),
      201,
    );
    expect(first).toMatchObject({
      status: 'requested',
      hostOrgId: liaison.organisationId,
      attemptNo: 1,
      chainRootId: first.id,
    });
    expect(first.ref).toMatch(/^AIN-/);
    const again = await visitOf(
      send(liaison, '/authority-inspections', REQUEST, undefined, { key }),
      201,
    );
    expect(again.id).toBe(first.id);
    expect((await list(liaison)).mayCreate).toBe(true);
  });

  it('is refused to every other party, and hidden from another project', async () => {
    for (const person of [host, consultant, sub]) {
      expect(await code(send(person, '/authority-inspections', REQUEST))).toEqual([
        403,
        'FORBIDDEN',
      ]);
      const seen = await list(person);
      expect(seen.mayCreate).toBe(false);
      expect(seen.items.length).toBeGreaterThan(0);
    }
    await ok(send(stranger, '/authority-inspections', REQUEST), 404);
    await ok(get(stranger, '/authority-inspections'), 404);
  });

  it('refuses a place or an item that no visit can be about', async () => {
    const elsewhere = { ...REQUEST, locationNodeId: randomUUID() };
    expect(await code(send(liaison, '/authority-inspections', elsewhere))).toEqual([
      422,
      'REFERENCE_INVALID',
    ]);
    const paper = await requirement('demo_site_registration');
    const wrong = { ...REQUEST, requirementId: paper.id };
    expect(await code(send(liaison, '/authority-inspections', wrong))).toEqual([
      422,
      'REFERENCE_INVALID',
    ]);
  });

  it('refuses a price in the words of a visit', async () => {
    const priced = {
      ...REQUEST,
      inspectionType: 'other',
      inspectionTypeNote: 'Costs AED 5,000',
    };
    expect(await code(send(liaison, '/authority-inspections', priced))).toEqual([
      422,
      'MONEY_IN_TEXT',
    ]);
  });
});

describe('running a visit', () => {
  it('moves only as the visit host says, in order, and under its version', async () => {
    const visit = await visitOf(send(liaison, '/authority-inspections', REQUEST), 201);
    const url = `/authority-inspections/${visit.id}`;
    const slot = {
      scheduledStart: '2026-03-02T06:00:00.000Z',
      scheduledEnd: '2026-03-02T08:00:00.000Z',
    };
    for (const person of [consultant, host, sub]) {
      await ok(send(person, `${url}/schedule`, slot, visit.rowVersion), 403);
      await ok(send(person, `${url}/cancel`, { reason: 'No' }, visit.rowVersion), 403);
    }
    await ok(send(liaison, `${url}/schedule`, slot), 428);
    await ok(send(liaison, `${url}/schedule`, slot, visit.rowVersion + 5), 409);
    expect(await code(send(liaison, `${url}/mark-held`, undefined, visit.rowVersion))).toEqual([
      422,
      'AUTHORITY_INSPECTION_NOT_OPEN',
    ]);

    const booked = await visitOf(send(liaison, `${url}/schedule`, slot, visit.rowVersion));
    expect(booked).toMatchObject({ status: 'scheduled', scheduledEnd: slot.scheduledEnd });
    const off = await visitOf(
      send(liaison, `${url}/cancel`, { reason: 'The crane is down.' }, booked.rowVersion),
    );
    expect(off).toMatchObject({ status: 'cancelled', cancelReason: 'The crane is down.' });
    expect(Object.values(off.may).every((allowed) => !allowed)).toBe(true);
  });

  it('records who attended, and no person of the authority', async () => {
    const visit = await visitOf(send(liaison, '/authority-inspections', REQUEST), 201);
    const url = `/authority-inspections/${visit.id}/attendees`;
    const listed = await visitOf(
      send(liaison, url, { side: 'consultant', orgId: consultant.organisationId }),
      201,
    );
    expect(listed.attendees).toHaveLength(1);
    await ok(
      send(liaison, url, { side: 'authority', roleLabel: 'Officer', userId: host.userId }),
      400,
    );
    expect(await code(send(liaison, url, { side: 'other', orgId: randomUUID() }))).toEqual([
      422,
      'REFERENCE_INVALID',
    ]);
    await ok(send(consultant, url, { side: 'consultant', roleLabel: 'RE' }), 403);
  });
});

describe('the authority’s answer (AC-AA-16)', () => {
  it('needs the report unless the visit did not happen', async () => {
    const visit = await heldVisit();
    for (const result of ['passed', 'failed', 'violation_recorded']) {
      expect(await code(resultOf(visit, { result }))).toEqual([422, 'AUTHORITY_REPORT_REQUIRED']);
    }
    const elsewhere = await report(liaison, randomUUID());
    expect(
      await code(resultOf(visit, { result: 'passed', reportAttachmentId: elsewhere })),
    ).toEqual([422, 'REFERENCE_INVALID']);

    const booked = await visitOf(send(liaison, '/authority-inspections', REQUEST), 201);
    const url = `/authority-inspections/${booked.id}`;
    const slot = { scheduledStart: '2026-03-03T06:00:00.000Z' };
    const scheduled = await visitOf(send(liaison, `${url}/schedule`, slot, booked.rowVersion));
    const missed = await visitOf(
      resultOf(scheduled, { result: 'not_held', reason: 'The officer did not come.' }),
    );
    expect(missed).toMatchObject({ status: 'result_recorded', result: 'not_held' });
  });

  it('is recorded by the visit host only', async () => {
    const visit = await heldVisit();
    const body = { result: 'passed', reportAttachmentId: await report(liaison, visit.id) };
    for (const person of [consultant, host, sub]) {
      await ok(resultOf(visit, body, person), 403);
    }
    const passed = await visitOf(resultOf(visit, body));
    expect(passed).toMatchObject({ result: 'passed', openActionCount: 0 });
    // A clean pass gives no reason for a second visit (AC-AA-20).
    expect(
      await code(send(liaison, `/authority-inspections/${visit.id}/request-reinspection`)),
    ).toEqual([422, 'REINSPECTION_NOT_ALLOWED']);
    expect(await code(resultOf(passed, body))).toEqual([422, 'AUTHORITY_INSPECTION_NOT_OPEN']);
  });
});

describe('files on a visit', () => {
  /** A slot for a file, which is where the record is asked whether it takes one. */
  const slot = (person: Person, visitId: string) =>
    send(person, '/attachments', {
      recordType: 'authority_inspection',
      recordId: visitId,
      filename: 'report.pdf',
      contentType: 'application/pdf',
      sizeBytes: 10,
    });

  it('are added by the visit host only, until the result is in', async () => {
    const visit = await heldVisit();
    expect((await slot(rival, visit.id)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await slot(liaison, visit.id)).statusCode).toBe(201);
    const recorded = await visitOf(
      resultOf(visit, { result: 'passed', reportAttachmentId: await report(liaison, visit.id) }),
    );
    expect((await slot(liaison, recorded.id)).statusCode).toBeGreaterThanOrEqual(400);
  });
});

describe('comments, their actions and the register (AC-AA-17, 18, 20)', () => {
  let visit: AuthorityVisitDetail;
  let first: AuthorityAction;
  let second: AuthorityAction;

  it('turns each comment into an action and holds the item open', async () => {
    const item = await requirement(ITEM);
    expect(item.state).toBe('missing');
    const heldOne = await heldVisit({
      locationNodeId: OTHER_PLACE,
      inspectionType: 'structural_pour',
      requirementId: item.id,
    });
    expect((await requirement(ITEM)).state).toBe('in_progress');
    const reportAttachmentId = await report(liaison, heldOne.id);
    const priced = { ...comment(sub.organisationId), text: 'Repair costs AED 900' };
    expect(
      await code(
        resultOf(heldOne, {
          result: 'passed_with_comments',
          reportAttachmentId,
          actions: [priced],
        }),
      ),
    ).toEqual([422, 'MONEY_IN_TEXT']);
    expect(
      await code(
        resultOf(heldOne, {
          result: 'passed_with_comments',
          reportAttachmentId,
          actions: [comment(randomUUID())],
        }),
      ),
    ).toEqual([422, 'REFERENCE_INVALID']);

    visit = await visitOf(
      resultOf(heldOne, {
        result: 'passed_with_comments',
        reportAttachmentId,
        actions: [
          comment(sub.organisationId),
          { ...comment(liaison.organisationId, 'Label the riser.'), dueOn: '2026-03-25' },
        ],
      }),
    );
    expect(visit.openActionCount).toBe(2);
    [first, second] = visit.actions as [AuthorityAction, AuthorityAction];
    expect(first).toMatchObject({ assignedOrgId: sub.organisationId, status: 'open' });
    expect((await requirement(ITEM)).state).toBe('open_actions');
    expect((await list(consultant, '?hasOpenActions=true')).items.map((one) => one.id)).toEqual([
      visit.id,
    ]);
  });

  it('refuses a new chain at the same place, and takes a re-inspection', async () => {
    const fresh = { ...REQUEST, inspectionType: 'structural_pour', locationNodeId: OTHER_PLACE };
    expect(await code(send(liaison, '/authority-inspections', fresh))).toEqual([
      422,
      'AUTHORITY_ACTIONS_OPEN',
    ]);
    const url = `/authority-inspections/${visit.id}/request-reinspection`;
    await ok(send(consultant, url), 403);
    // Another main contractor may request visits, and follows none of this one's.
    await ok(send(rival, url), 403);
    expect((await read(rival, visit.id)).may.reinspect).toBe(false);
    const next = await visitOf(send(liaison, url), 201);
    expect(next).toMatchObject({
      attemptNo: 2,
      chainRootId: visit.id,
      originalInspectionId: visit.id,
      requirementId: visit.requirementId,
      status: 'requested',
    });
    // Only the latest attempt is followed by another.
    expect(await code(send(liaison, url))).toEqual([422, 'REINSPECTION_NOT_ALLOWED']);
    await ok(
      send(
        liaison,
        `/authority-inspections/${next.id}/cancel`,
        { reason: 'Booked later.' },
        next.rowVersion,
      ),
    );
  });

  it('is marked done by the company it is for, and confirmed by the resident engineer', async () => {
    await ok(act(consultant, first, 'done'), 403);
    // The other company's action is not this one's to finish.
    await ok(act(sub, second, 'done'), 403);
    expect((await read(sub, visit.id)).actions.map((one) => one.may.done)).toEqual([true, false]);

    const done = await actionOf(act(sub, first, 'done'));
    expect(done.status).toBe('done');
    // No contractor confirms, not even the visit host.
    for (const person of [sub, liaison, manager]) await ok(act(person, done, 'close'), 403);

    const own = await actionOf(act(liaison, second, 'done'));
    await ok(act(liaison, own, 'close'), 403);
    // Nor does a confirmer the record names as the one who did the work (AC-AA-18).
    const marker = (userId: string) =>
      run(
        'update authority_inspection_actions set done_by = $1, done_user_ids = array[$1::uuid] where id = $2',
        [userId, own.id],
      );
    await marker(consultant.userId);
    await ok(act(consultant, own, 'close'), 403);
    await marker(liaison.userId);
    // Both writes moved the version on.
    const fresh = (await read(liaison, visit.id)).actions.find((one) => one.id === own.id);
    const closed = await actionOf(act(consultant, fresh ?? own, 'close'));
    expect(closed).toMatchObject({ status: 'closed', may: { close: false, reopen: false } });
    expect((await requirement(ITEM)).state).toBe('open_actions');
    first = done;
  });

  it('can be sent back, done again and closed, and then the item is met', async () => {
    await ok(act(consultant, first, 'reopen', {}), 400);
    const back = await actionOf(act(consultant, first, 'reopen', { reason: 'Still leaking.' }));
    expect(back).toMatchObject({ status: 'open', doneAt: null });
    await ok(act(consultant, first, 'close'), 409);

    const again = await actionOf(act(sub, back, 'done'));
    // Whoever once marked it done never confirms it, also after it was sent back.
    await run(
      'update authority_inspection_actions set done_user_ids = done_user_ids || $1::uuid where id = $2',
      [consultant.userId, again.id],
    );
    const marked = (await read(consultant, visit.id)).actions.find((one) => one.id === again.id);
    expect(marked?.may.close).toBe(false);
    await ok(act(consultant, marked ?? again, 'close'), 403);
    await run('update authority_inspection_actions set done_user_ids = $1 where id = $2', [
      [sub.userId],
      again.id,
    ]);
    const fresh = (await read(consultant, visit.id)).actions.find((one) => one.id === again.id);
    await actionOf(act(consultant, fresh ?? again, 'close'));
    expect((await requirement(ITEM)).state).toBe('met');
    expect((await list(host, '?hasOpenActions=true')).items).toEqual([]);
  });
});

describe('the work items of an action (design §4)', () => {
  /** What waits for this person about actions, as My Work shows it. */
  async function waiting(person: Person) {
    const browser = await as(person);
    const response = await browser.request('GET', '/api/v1/me/work-items');
    expect(response.statusCode, response.body).toBe(200);
    return workItemListSchema
      .parse(response.json())
      .data.filter((one) => one.record.reference === ref);
  }

  /** An answer given from My Work: the generic route of the engine, not the module's own. */
  async function answerStep(person: Person, actionId: string, stepKey: string, body: object) {
    const { rows } = await run(
      `select s.id, s.row_version from workflow_step s
         join authority_inspection_actions a on a.workflow_instance_id = s.instance_id
        where a.id = $1 and s.step_key = $2 and s.status = 'open'`,
      [actionId, stepKey],
    );
    const [step] = rows as { id: string; row_version: number }[];
    if (step === undefined) throw new Error(`No open step "${stepKey}".`);
    return send(person, `/workflow/steps/${step.id}/decisions`, body, step.row_version);
  }

  let ref: string;
  let visitId: string;
  let actionId: string;
  const action = async () =>
    (await read(liaison, visitId)).actions.find((one) => one.id === actionId);

  it('reaches whoever can fix it, then the resident engineers', async () => {
    const visit = await heldVisit({ inspectionType: 'hse_site' });
    const recorded = await visitOf(
      resultOf(visit, {
        result: 'passed_with_comments',
        reportAttachmentId: await report(liaison, visit.id),
        actions: [comment(sub.organisationId)],
      }),
    );
    ref = recorded.ref;
    visitId = recorded.id;
    actionId = recorded.actions[0]?.id ?? '';

    for (const person of [sub, liaison, manager]) {
      expect(await waiting(person), person.subject).toHaveLength(1);
    }
    for (const person of [consultant, host]) expect(await waiting(person)).toEqual([]);

    await ok(await answerStep(liaison, actionId, 'fix', { outcome: 'approved' }));
    expect((await action())?.status).toBe('done');
    // The second step is not the contractor's.
    expect(await waiting(consultant)).toHaveLength(1);
    expect(await waiting(engineer)).toHaveLength(1);
    expect(await waiting(manager)).toEqual([]);
    expect(await waiting(liaison)).toEqual([]);
    expect(await waiting(sub)).toEqual([]);
  });

  it('takes work sent back from My Work, and offers it again once it is marked done', async () => {
    await ok(
      await answerStep(consultant, actionId, 'confirm', {
        outcome: 'rejected',
        comment: 'Not sealed.',
      }),
    );
    expect((await action())?.status).toBe('open');
    const back = await action();
    if (back === undefined) throw new Error('The action is gone.');
    await actionOf(act(sub, back, 'done'));
    expect(await waiting(consultant)).toHaveLength(1);
    expect((await action())?.status).toBe('done');
  });

  it('refuses from My Work the confirmation of whoever once marked it done', async () => {
    await run(
      'update authority_inspection_actions set done_user_ids = done_user_ids || $1::uuid where id = $2',
      [consultant.userId, actionId],
    );
    const answer = await answerStep(consultant, actionId, 'confirm', { outcome: 'approved' });
    expect(answer.statusCode, answer.body).toBe(403);
    expect((await action())?.status).toBe('done');
  });
});

describe('a visit booked for a period (AC-AA-44 and 45, L-061)', () => {
  /** A day this many days from today, as the UAE's calendar reads it. */
  const day = (offset: number) => addDays(dubaiDateOf(new Date()), offset);
  const sent = async (visitId: string) => {
    const { rows } = await run(
      `select payload->>'notice' as notice from outbox_event
        where event_type = 'authority_inspection.visit_notice_due.v1'
          and payload->>'inspection_id' = $1 order by 1`,
      [visitId],
    );
    return (rows as { notice: string }[]).map((row) => row.notice);
  };
  /** The job as the worker runs it, on a day this many days from today. */
  const noticesOn = async (offset: number, batch?: number) => {
    const logger = recordingLogger();
    const summary = await visitNoticeRun({
      logger,
      database,
      outbox: new Outbox(),
      clock: { now: () => new Date(Date.now() + offset * 86_400_000) },
      listOpen: listOpenAs(fixture.timerPool),
      ...(batch === undefined ? {} : { batch }),
    })({ signal: new AbortController().signal, state: {} as never });
    expect(summary['failed'], logger.lines.join('\n')).toBe(0);
  };
  const book = async (extra: object) =>
    visitOf(send(liaison, '/authority-inspections', { ...REQUEST, ...extra }), 201);

  it('takes a period instead of a time, and refuses a booking with neither', async () => {
    const requested = await book({});
    const url = `/authority-inspections/${requested.id}/schedule`;
    for (const body of [
      {},
      { windowStart: day(5) },
      { windowStart: day(9), windowEnd: day(5) },
      { scheduledStart: new Date().toISOString(), windowEnd: day(5) },
    ]) {
      await ok(send(liaison, url, body, requested.rowVersion), 400);
    }
    const period = { windowStart: day(5), windowEnd: day(15) };
    const booked = await visitOf(send(liaison, url, period, requested.rowVersion));
    expect(booked).toMatchObject({ status: 'scheduled', scheduledStart: null, ...period });
    expect(await sent(booked.id)).toEqual(['booked']);
    const found = async (query: string) =>
      (await list(consultant, query)).items.map((one) => one.id);
    expect(await found(`?from=${day(14)}&to=${day(20)}`)).toContain(booked.id);
    expect(await found(`?from=${day(16)}`)).not.toContain(booked.id);
    expect(await found(`?to=${day(4)}`)).not.toContain(booked.id);
  });

  it('refuses a period that has already passed, and books one that ends today', async () => {
    const past = { windowStart: day(-5), windowEnd: day(-1) };
    const refused = [422, 'AUTHORITY_INSPECTION_NOT_OPEN'];
    const create = (body: object) =>
      send(liaison, '/authority-inspections', { ...REQUEST, ...body });
    expect(await code(create(past))).toEqual(refused);
    const requested = await book({});
    const url = `/authority-inspections/${requested.id}/schedule`;
    expect(await code(send(liaison, url, past, requested.rowVersion))).toEqual(refused);
    const today = { windowStart: day(-5), windowEnd: day(0) };
    await ok(send(liaison, url, today, requested.rowVersion));
    // An unannounced visit is written down after it happened.
    await ok(
      create({ ...past, initiator: 'unannounced', scheduledStart: new Date().toISOString() }),
      201,
    );
  });

  it('tells of the opening and, the set number of days before, of the end, once each', async () => {
    const visit = await book({ windowStart: day(5), windowEnd: day(15) });
    await noticesOn(4);
    expect(await sent(visit.id)).toEqual(['booked']);
    await noticesOn(5);
    await noticesOn(5);
    expect(await sent(visit.id)).toEqual(['booked', 'window_open']);
    await noticesOn(11);
    expect(await sent(visit.id)).toEqual(['booked', 'window_open']);
    await noticesOn(12, 1);
    await noticesOn(13);
    expect(await sent(visit.id)).toEqual(['booked', 'window_ending', 'window_open']);
  });

  it('follows the project’s own number of days', async () => {
    const url = '/authority-profile';
    const view = JSON.parse(await ok(get(host, url))) as { rowVersion: number; profile: object };
    const save = { ...view.profile, visitNoticeDays: 7 };
    await ok(send(host, url, save, view.rowVersion, { method: 'PUT' }));
    const visit = await book({ windowStart: day(20), windowEnd: day(40) });
    await noticesOn(33);
    expect(await sent(visit.id)).toContain('window_ending');
  });

  it('says nothing more of a visit with an exact time, or one called off', async () => {
    const timed = await book({
      scheduledStart: new Date().toISOString(),
      windowStart: day(0),
      windowEnd: day(2),
    });
    const off = await book({ windowStart: day(0), windowEnd: day(2) });
    const url = `/authority-inspections/${off.id}/cancel`;
    await ok(send(liaison, url, { reason: 'No longer needed.' }, off.rowVersion));
    await noticesOn(1);
    expect(await sent(timed.id)).toEqual(['booked']);
    expect(await sent(off.id)).toEqual(['booked']);
  });

  it('goes on past its first page to every open period', async () => {
    const both = [
      await book({ windowStart: day(50), windowEnd: day(60) }),
      await book({ windowStart: day(50), windowEnd: day(60) }),
    ];
    await noticesOn(50, 1);
    for (const visit of both) expect(await sent(visit.id)).toContain('window_open');
  });

  it('judges the visit again before it writes, whatever the list said', async () => {
    const off = await book({ windowStart: day(0), windowEnd: day(2) });
    const url = `/authority-inspections/${off.id}/cancel`;
    await ok(send(liaison, url, { reason: 'No longer needed.' }, off.rowVersion));
    const listed = {
      id: off.id,
      tenant_id: TENANT,
      project_id: PROJECT,
      host_org_id: off.hostOrgId,
      window_end: day(2),
    };
    // Called off between the listing and the write.
    await visitNoticeRun({
      logger: recordingLogger(),
      database,
      outbox: new Outbox(),
      clock: { now: () => new Date() },
      listOpen: () => Promise.resolve([listed]),
    })({ signal: new AbortController().signal, state: {} as never });
    expect(await sent(off.id)).toEqual(['booked']);
  });

  it('sends no booking notice for a visit recorded after it happened', async () => {
    const visit = await book({
      initiator: 'unannounced',
      scheduledStart: new Date().toISOString(),
      inspectionType: 'utility_connection',
    });
    expect(await sent(visit.id)).toEqual([]);
  });

  it('tells the client side, the consultant and the hosting contractor, not the others', async () => {
    const visit = await book({ windowStart: day(5), windowEnd: day(15) });
    const [booked, opened] = authorityVisitNotifications({ warn: () => undefined });
    const told = async (type: typeof booked) =>
      database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) =>
        type?.recipients({
          tx,
          event: {
            envelope: { tenantId: TENANT, projectId: PROJECT, actor: { id: liaison.userId } },
            payload: { inspection_id: visit.id, notice: 'booked' },
          } as unknown as Delivery['event'],
        }),
      );
    const ids = ((await told(booked)) ?? []).map((one) => one.userId);
    for (const person of [host, consultant, engineer, manager])
      expect(ids).toContain(person.userId);
    // Not whoever booked it, another contractor, or somebody of another project.
    for (const person of [liaison, sub, rival, stranger]) expect(ids).not.toContain(person.userId);
    expect(await told(opened)).toEqual([]);
  });

  it('gives the timer login the dates of a booked period and no word of the visit', async () => {
    for (const sql of [
      'select inspection_type from authority_inspections',
      'select cancel_reason from authority_inspections',
      'select id from authority_inspection_actions',
    ]) {
      await expect(fixture.timerPool.query(sql)).rejects.toThrow(/permission denied/);
    }
    // A visit with an exact time is no period's, so its row is not the role's to read.
    const { rows } = await fixture.timerPool.query(
      'select id from authority_inspections where scheduled_start is not null',
    );
    expect(rows).toEqual([]);
  });

  it('shows a held visit as overdue until the report is in', async () => {
    const visit = await heldVisit({ inspectionType: 'completion' });
    expect(visit.reportOverdue).toBe(true);
    const overdue = async () => (await list(host, '?reportOverdue=true')).items.map((v) => v.id);
    expect(await overdue()).toContain(visit.id);
    const done = await visitOf(
      resultOf(visit, { result: 'passed', reportAttachmentId: await report(liaison, visit.id) }),
    );
    expect(done.reportOverdue).toBe(false);
    expect(await overdue()).not.toContain(visit.id);
  });
});

describe('the names for the screens', () => {
  const choices = async (person: Person) =>
    authorityChoicesSchema.strict().parse(JSON.parse(await ok(get(person, '/authority-choices'))));

  it('names the companies, places and authorities to every party', async () => {
    for (const person of [liaison, host, rival, sub]) {
      const got = await choices(person);
      expect(got.companies.map((one) => one.id)).toContain(liaison.organisationId);
      expect(got.locations.map((one) => one.id)).toContain(PLACE);
      expect(got.authorityKeys).toContain(REQUEST.authorityKey);
    }
  });

  it('names every place, past the first five hundred', async () => {
    await run(
      `insert into location_nodes
         (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       select gen_random_uuid(), $1, $2, 'plot', 'Z' || n, 'Plot', '/Z' || n, 0, $3, $3
         from generate_series(1, 600) n`,
      [TENANT, PROJECT, liaison.userId],
    );
    const { locations } = await choices(liaison);
    expect(locations.map((one) => one.code)).toContain('Z600');
    expect(locations.length).toBeGreaterThan(600);
    await run(`delete from location_nodes where code like 'Z%'`);
  });

  it('names one that took part and left a record, and never one that was only invited', async () => {
    const found = async () =>
      (await choices(liaison)).companies.find((one) => one.id === rival.organisationId);
    const seat = (status: string) =>
      run(`update participants set status = $1 where project_id = $2 and organisation_id = $3`, [
        status,
        PROJECT,
        rival.organisationId,
      ]);
    expect(await found()).toMatchObject({ isActive: true });
    await seat('invited');
    expect(await found()).toBeUndefined();
    await seat('suspended');
    expect(await found()).toMatchObject({ isActive: false });
    // Withdrawn before it was answered, or gone without leaving anything behind.
    await seat('removed');
    expect(await found()).toBeUndefined();
    await seat('active');
    await ok(send(rival, '/authority-inspections', REQUEST), 201);
    await seat('removed');
    expect(await found()).toMatchObject({ isActive: false });
    await seat('active');
  });

  it('answers nothing to somebody of another project', async () => {
    expect(await code(get(stranger, '/authority-choices'))).toEqual([404, 'NOT_FOUND']);
  });
});

/** The rules a review asked for: each starts from a project with no visit. */
describe('a chain, its report and who accepts it', () => {
  beforeEach(async () => {
    await run('delete from authority_inspection_attendees');
    await run('delete from authority_inspection_actions');
    await run('delete from authority_visit_notices');
    await run('delete from authority_inspections');
  });

  const url = (visit: AuthorityVisitDetail) => `/authority-inspections/${visit.id}`;
  const state = async () => (await requirement(ITEM)).state;

  async function judged(
    result: 'passed' | 'failed',
    visit?: AuthorityVisitDetail,
  ): Promise<AuthorityVisitDetail> {
    const on = visit ?? (await heldVisit({ requirementId: (await requirement(ITEM)).id }));
    const reportAttachmentId = await report(liaison, on.id);
    return visitOf(await resultOf(on, { result, reportAttachmentId, actions: [] }));
  }

  const again = async (visit: AuthorityVisitDetail) =>
    visitOf(await send(liaison, `${url(visit)}/request-reinspection`), 201);

  it('goes on after the further attempt was cancelled', async () => {
    const failed = await judged('failed');
    const second = await again(failed);
    await ok(send(liaison, `${url(second)}/cancel`, { reason: 'Wrong day.' }, second.rowVersion));
    expect((await read(liaison, failed.id)).may.reinspect).toBe(true);
    expect((await again(failed)).attemptNo).toBe(3);
  });

  it('goes on after the further attempt was not held', async () => {
    const failed = await judged('failed');
    const second = await visitOf(
      send(
        liaison,
        `${url(await again(failed))}/schedule`,
        { scheduledStart: '2026-03-09T06:00:00.000Z' },
        1,
      ),
    );
    await ok(await resultOf(second, { result: 'not_held', reason: 'Nobody came.', actions: [] }));
    expect((await again(failed)).attemptNo).toBe(3);
    expect(await state()).toBe('failed');
  });

  it('counts a pass only once its report is clean, and reopens a refused one', async () => {
    const passed = await judged('passed');
    const scan = (status: string) =>
      run('update attachments set status = $1 where record_id = $2', [status, passed.id]);

    await scan('quarantined');
    expect(await state()).toBe('in_progress');
    expect((await read(liaison, passed.id)).may.reinspect).toBe(false);
    await scan('infected');
    expect(await state()).toBe('in_progress');
    expect((await again(passed)).attemptNo).toBe(2);
    await run('delete from authority_visit_notices');
    await run('delete from authority_inspections where attempt_no = 2');
    await scan('clean');
    expect(await state()).toBe('met');
  });

  it('ends a request to waive the item when the authority judges it', async () => {
    // Only a developer approver who has signed in is counted.
    await as(host);
    await run(
      'update authority_requirements set obtained_by_org_id = $1 where requirement_key = $2 and project_id = $3',
      [liaison.organisationId, ITEM, PROJECT],
    );
    const item = await requirement(ITEM);
    await ok(
      send(
        liaison,
        `/authority-requirements/${item.id}/request-waiver`,
        { reason: 'Not asked for on this building.' },
        item.rowVersion,
      ),
    );
    expect((await requirement(ITEM)).waiverPending).toBe(true);
    await judged('failed');
    const after = await requirement(ITEM);
    expect([after.state, after.waiverPending]).toEqual(['failed', false]);
    expect(after.rowVersion).toBeGreaterThan(item.rowVersion + 1);
  });

  /** The liaison asks to waive the item and the developer's director grants it. */
  async function waive() {
    await as(host);
    await run(
      'update authority_requirements set obtained_by_org_id = $1 where requirement_key = $2 and project_id = $3',
      [liaison.organisationId, ITEM, PROJECT],
    );
    const item = await requirement(ITEM);
    const reason = { reason: 'Not asked for on this building.' };
    const path = `/authority-requirements/${item.id}/request-waiver`;
    await ok(send(liaison, path, reason, item.rowVersion));
    const { rows } = await run(
      `select s.id, s.row_version from workflow_step s
         join authority_requirements r on r.waiver_instance_id = s.instance_id
        where r.id = $1 and s.status = 'open'`,
      [item.id],
    );
    const [step] = rows as { id: string; row_version: number }[];
    if (step === undefined) throw new Error('No open step for the director.');
    const url = `/workflow/steps/${step.id}/decisions`;
    await ok(send(host, url, { outcome: 'approved' }, step.row_version));
    expect(await state()).toBe('waived');
  }

  it('ends a granted waiver when a later visit fails, and takes a new request', async () => {
    await waive();
    await judged('passed');
    expect(await state()).toBe('waived');
    await run('delete from authority_visit_notices');
    await run('delete from authority_inspections');
    await judged('failed');
    expect(await state()).toBe('failed');
    await waive();
    await run(
      `update authority_requirements set decision = 'open', waiver_reason = null,
         waiver_requested_by = null, waiver_requested_by_org_id = null,
         waived_at = null, waived_by = null where project_id = $1`,
      [PROJECT],
    );
  });

  it('has the report of a pass accepted by a second person, where the item needs it', async () => {
    await run(
      `update authority_requirements set needs_acceptance = true
        where requirement_key = $1 and project_id = $2`,
      [ITEM, PROJECT],
    );
    const passed = await judged('passed');
    const item = await requirement(ITEM);
    expect(item.state).toBe('awaiting_acceptance');
    const accept = (version: number) =>
      send(host, `/authority-requirements/${item.id}/accept`, undefined, version);
    const recorder = (userId: string) =>
      run('update authority_inspections set result_recorded_by = $1 where id = $2', [
        userId,
        passed.id,
      ]);

    await recorder(host.userId);
    await ok(accept(item.rowVersion), 403);
    await recorder(liaison.userId);
    await ok(accept(item.rowVersion));
    expect(await state()).toBe('met');
    await run(
      `update authority_requirements set needs_acceptance = false
        where requirement_key = $1 and project_id = $2`,
      [ITEM, PROJECT],
    );
  });

  it('pages the list, and filters before it cuts the page', async () => {
    const item = (await requirement(ITEM)).id;
    const first = await heldVisit({ requirementId: item });
    const reportAttachmentId = await report(liaison, first.id);
    await ok(
      await resultOf(first, {
        result: 'passed_with_comments',
        reportAttachmentId,
        actions: [comment(sub.organisationId)],
      }),
    );
    const second = await visitOf(
      send(liaison, '/authority-inspections', { ...REQUEST, locationNodeId: OTHER_PLACE }),
      201,
    );

    const page = await list(liaison, '?limit=1');
    expect(page.items.map((one) => one.id)).toEqual([second.id]);
    const next = await list(liaison, `?limit=1&cursor=${String(page.nextCursor)}`);
    expect([next.items.map((one) => one.id), next.nextCursor]).toEqual([[first.id], null]);
    const open = await list(liaison, '?limit=1&hasOpenActions=true');
    expect([open.items.map((one) => one.id), open.nextCursor]).toEqual([[first.id], null]);
    const none = await list(liaison, '?hasOpenActions=false');
    expect(none.items.map((one) => one.id)).toEqual([second.id]);
    await ok(
      get(liaison, `/authority-inspections?limit=1&status=held&cursor=${page.nextCursor}`),
      400,
    );
  });
});

/** Ruling on M12-3a: a chain whose host left the project is taken over, not left stuck. */
describe('a chain whose host left the project', () => {
  const seat = (person: Person, status: 'active' | 'removed') =>
    run('update participants set status = $1 where id = $2', [status, person.participantId]);

  beforeEach(async () => {
    await run('delete from authority_inspection_attendees');
    await run('delete from authority_inspection_actions');
    await run('delete from authority_visit_notices');
    await run('delete from authority_inspections');
    await seat(liaison, 'active');
  });
  afterAll(async () => {
    await seat(liaison, 'active');
  });

  async function failedWithComments(): Promise<AuthorityVisitDetail> {
    const visit = await heldVisit();
    const actions = [comment(liaison.organisationId), comment(sub.organisationId, 'Label it.')];
    const reportAttachmentId = await report(liaison, visit.id);
    return visitOf(await resultOf(visit, { result: 'failed', reportAttachmentId, actions }));
  }

  const takeOver = (person: Person, visit: AuthorityVisitDetail, orgId: string) =>
    send(person, `/authority-inspections/${visit.id}/take-over`, { orgId });

  it('is taken by the only other main contractor, with its comments', async () => {
    const failed = await failedWithComments();
    const own = rival.organisationId;
    expect(await code(takeOver(host, failed, own))).toEqual([422, 'AUTHORITY_INSPECTION_NOT_OPEN']);
    await seat(liaison, 'removed');
    expect((await read(rival, failed.id)).takeOverOrgIds).toEqual([own]);
    for (const person of [consultant, sub, manager]) {
      await ok(takeOver(person, failed, own), person === manager ? 404 : 403);
    }

    const taken = await visitOf(takeOver(rival, failed, own));

    expect([taken.hostOrgId, taken.takeOverOrgIds]).toEqual([own, []]);
    expect(taken.actions.map((one) => one.assignedOrgId).sort()).toEqual(
      [own, sub.organisationId].sort(),
    );
    // Both comments can now be finished, the subcontractor's by its new host, and the chain goes on.
    for (const action of taken.actions) {
      expect(action.may.done).toBe(true);
      const done = await actionOf(act(rival, action, 'done'));
      await actionOf(act(consultant, done, 'close'));
    }
    const next = await send(rival, `/authority-inspections/${failed.id}/request-reinspection`);
    expect((await visitOf(next, 201)).attemptNo).toBe(2);
  });

  it('is named by the client side or the host where more contractors could take it', async () => {
    const third = await company('main_contractor', 'permits_liaison');
    const failed = await failedWithComments();
    await seat(liaison, 'removed');
    expect((await read(rival, failed.id)).takeOverOrgIds).toEqual([]);
    await ok(takeOver(rival, failed, rival.organisationId), 403);
    const offered = (await read(host, failed.id)).takeOverOrgIds;
    expect([...offered].sort()).toEqual([rival.organisationId, third.organisationId].sort());
    expect(await code(takeOver(host, failed, sub.organisationId))).toEqual([
      422,
      'REFERENCE_INVALID',
    ]);

    const taken = await visitOf(takeOver(host, failed, third.organisationId));

    expect(taken.hostOrgId).toBe(third.organisationId);
    await seat(third, 'removed');
  });

  it('stays with a host that is only suspended', async () => {
    const failed = await failedWithComments();
    await run(`update participants set status = 'suspended' where id = $1`, [
      liaison.participantId,
    ]);

    expect((await read(host, failed.id)).takeOverOrgIds).toEqual([]);
    expect(await code(takeOver(host, failed, rival.organisationId))).toEqual([
      422,
      'AUTHORITY_INSPECTION_NOT_OPEN',
    ]);

    const after = await read(host, failed.id);
    expect(after.hostOrgId).toBe(liaison.organisationId);
    expect(after.actions.map((one) => one.assignedOrgId).sort()).toEqual(
      [liaison.organisationId, sub.organisationId].sort(),
    );
  });

  it('can only be offered to main contractors that sign in, as all of them do', async () => {
    await expect(
      run(`update participants set access_mode = 'record_only' where id = $1`, [
        rival.participantId,
      ]),
    ).rejects.toThrow('participants_access_mode_by_type');
  });

  it('is taken once when asked from two of its visits at once', async () => {
    const failed = await failedWithComments();
    const again = await visitOf(
      send(liaison, `/authority-inspections/${failed.id}/request-reinspection`),
      201,
    );
    await seat(liaison, 'removed');
    // Holds each take-over after its locks until both are there, or the other is kept out by one.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called on its own instance below
    const situationOf = AuthorityVisitRepository.prototype.situationOf;
    let arrived = 0;
    let release = (): void => undefined;
    const both = new Promise<void>((resolve) => (release = resolve));
    const spy = vi
      .spyOn(AuthorityVisitRepository.prototype, 'situationOf')
      .mockImplementation(async function (this: AuthorityVisitRepository, ...args) {
        arrived += 1;
        if (arrived === 2) release();
        await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 1_500))]);
        return situationOf.apply(this, args);
      });
    try {
      const answers = await Promise.all(
        [failed, again].map((visit) => code(takeOver(host, visit, rival.organisationId))),
      );
      expect(answers.map(([status]) => status).sort()).toEqual([200, 422]);
    } finally {
      spy.mockRestore();
    }
    for (const visit of [failed, again]) {
      expect((await read(host, visit.id)).hostOrgId).toBe(rival.organisationId);
    }
  });
});
