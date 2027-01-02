/**
 * Light fines (L61-FINE, design `authority-approvals-and-inspections.md` §2.6.4, AC-AA-27 to 29),
 * with real sessions: the visit host types a penalty from its notice, the whole project reads it,
 * and its amount answers only the client, the host and the penalised company.
 */
import {
  authorityChargeListSchema,
  type AuthorityChargeList,
  authorityPenaltyAmountSchema,
  authorityPenaltyListSchema,
  type AuthorityPenalty,
  authorityPenaltySchema,
  authorityVisitDetailSchema,
  participantActivatedV1,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { penaltyAmountReadersConsumer } from '../src/modules/authority-approvals/penalties/amount-readers.consumer.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { signedEnvelopeFor } from './events/support.js';
import { recordingLogger } from './events/support.js';
import { authorityPenaltyNotification } from '../src/modules/authority-approvals/penalties/penalty.notifications.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type Person, seatsOn } from './support/seats.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

type Delivery = Parameters<ReturnType<typeof authorityPenaltyNotification>['recipients']>[0];

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const PLACE = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
/** Fils. Distinctive, so that a search of what was written cannot find it by chance. */
const AMOUNT = 73_519_113;

let fixture: Awaited<ReturnType<typeof startWorkflowPostgres>>;
let database: Database;
let app: StartedAuthApp;
let client: Person;
let pmc: Person;
let costConsultant: Person;
let consultant: Person;
/** The host of every visit. */
let liaison: Person;
/** A second person of the host. */
let manager: Person;
/** A second main contractor, who hosts no visit here. */
let rival: Person;
/** A contractor with a login, penalised in these tests. */
let enabling: Person;
/** A subcontractor on record, without a login. */
let recordOnly: string;
/** On another project only. */
let stranger: Person;

/** Which party a failed assertion is about. */
const nameOf = (person: Person): string =>
  Object.entries({
    client,
    pmc,
    costConsultant,
    consultant,
    liaison,
    manager,
    rival,
    enabling,
  }).find(([, one]) => one.userId === person.userId)?.[0] ?? 'another';

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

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

/** A company on the project's register that signs in nowhere. */
async function subcontractorOnRecord(): Promise<string> {
  const organisationId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Scaffolders', array['domestic_subcontractor'])`,
    [organisationId, TENANT],
  );
  await run(
    `insert into participants
       (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, 'domestic_subcontractor', 'record_only', 'active')`,
    [randomUUID(), TENANT, PROJECT, organisationId],
  );
  return organisationId;
}

async function seatAs(person: Person, role: string): Promise<void> {
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
}

const headers = (version?: number) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${randomUUID()}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

async function send(
  person: Person,
  method: 'POST' | 'PUT' | 'GET',
  url: string,
  body?: object,
  version?: number,
) {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return method === 'GET'
    ? browser.request('GET', `${BASE}${url}`)
    : browser.request(method, `${BASE}${url}`, headers(version), undefined, body);
}

interface Reply {
  readonly statusCode: number;
  readonly body: string;
}

async function ok(response: Promise<Reply>, status = 200): Promise<unknown> {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return JSON.parse(got.body);
}

const status = async (response: Promise<Reply>) => (await response).statusCode;

const code = async (response: Promise<Reply>) => {
  const got = await response;
  return [got.statusCode, (JSON.parse(got.body) as { code?: string }).code];
};

async function visit(): Promise<{ id: string; rowVersion: number }> {
  const body = await ok(
    send(liaison, 'POST', '/authority-inspections', {
      authorityKey: 'demo.civil_protection',
      authorityKind: 'civil_defence',
      inspectionType: 'fire_systems_installation',
      locationNodeId: PLACE,
    }),
    201,
  );
  return authorityVisitDetailSchema.parse(body);
}

async function file(
  recordType: string,
  recordId: string,
  person: Person,
  state = 'clean',
): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key, scanned_at)
     values ($1, $2, $3, $4, $5, $6, 'notice-of-the-fine.pdf', 'application/pdf',
       100, $7, $8, now())`,
    [
      id,
      TENANT,
      PROJECT,
      recordType,
      recordId,
      person.userId,
      state,
      `t/${TENANT}/${PROJECT}/stored/${id}`,
    ],
  );
  return id;
}

/** A visit that took place and has a failing result on record. */
async function decidedVisit(): Promise<string> {
  const requested = await visit();
  const url = `/authority-inspections/${requested.id}`;
  const booked = authorityVisitDetailSchema.parse(
    await ok(
      send(
        liaison,
        'POST',
        `${url}/schedule`,
        { scheduledStart: '2026-03-02T06:00:00.000Z' },
        requested.rowVersion,
      ),
    ),
  );
  const held = authorityVisitDetailSchema.parse(
    await ok(send(liaison, 'POST', `${url}/mark-held`, undefined, booked.rowVersion)),
  );
  await ok(
    send(
      liaison,
      'POST',
      `${url}/record-result`,
      {
        result: 'violation_recorded',
        reportAttachmentId: await file('authority_inspection', requested.id, liaison),
      },
      held.rowVersion,
    ),
  );
  return requested.id;
}

const noticeFor = (visitId: string, state?: string) =>
  file('authority_penalty_notice', visitId, liaison, state);

const input = (notice: string, extra: object = {}) => ({
  kind: 'fine',
  issuedOn: '2026-03-03',
  issuedToOrgId: enabling.organisationId,
  responsibleOrgId: recordOnly,
  cause: 'No edge protection on level 3.',
  noticeAttachmentId: notice,
  ...extra,
});

const penaltiesOf = (person: Person, visitId: string) =>
  send(person, 'GET', `/authority-inspections/${visitId}/penalties`);

const create = (person: Person, visitId: string, body: object) =>
  send(person, 'POST', `/authority-inspections/${visitId}/penalties`, body);

const amountOf = (person: Person, penaltyId: string) =>
  send(person, 'GET', `/authority-penalties/${penaltyId}/amount`);

const record = (person: Person, penaltyId: string, amountMinor = AMOUNT, extra: object = {}) =>
  send(person, 'PUT', `/authority-penalties/${penaltyId}/amount`, {
    amountMinor,
    currency: 'AED',
    ...extra,
  });

const penaltyOf = async (response: Promise<Reply>, expected = 201): Promise<AuthorityPenalty> =>
  authorityPenaltySchema.strict().parse(await ok(response, expected));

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
  client = await company('developer', 'project_director');
  await run(`update organisations set tenant_owned = true where id = $1`, [client.organisationId]);
  pmc = await company('pmc', 'project_director');
  costConsultant = await company('cost_consultant', 'project_director');
  consultant = await company('lead_consultant', 'resident_engineer');
  liaison = await company('main_contractor', 'permits_liaison');
  manager = await seatsOn(run, TENANT).colleague(PROJECT, liaison, 'project_manager');
  await seatAs(manager, 'project_manager');
  rival = await company('main_contractor', 'permits_liaison');
  enabling = await company('enabling_contractor', 'permits_liaison');
  recordOnly = await subcontractorOnRecord();
  stranger = await company('main_contractor', 'permits_liaison', OTHER_PROJECT);
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower', '/TA', 0, $4, $4)`,
    [PLACE, TENANT, PROJECT, liaison.userId],
  );
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('recording a penalty', () => {
  it('is the visit host’s, from a clean notice, once the result is in', async () => {
    const requested = await visit();
    const early = await noticeFor(requested.id);
    expect(await code(create(liaison, requested.id, input(early)))).toEqual([
      422,
      'AUTHORITY_INSPECTION_NOT_OPEN',
    ]);

    const visitId = await decidedVisit();
    const notice = await noticeFor(visitId);
    for (const person of [client, consultant, pmc, rival, enabling]) {
      expect(await status(create(person, visitId, input(notice))), nameOf(person)).toBe(403);
    }
    expect(await status(create(stranger, visitId, input(notice)))).toBe(404);

    const penalty = await penaltyOf(create(liaison, visitId, input(notice)));
    expect(penalty).toMatchObject({
      status: 'notified',
      amountRecorded: false,
      issuedToOrgId: enabling.organisationId,
      may: { changeStatus: true, recordAmount: true },
    });
    expect(penalty.ref).toMatch(/^APN-/);
  });

  it('refuses a file that is not this visit’s clean notice, a stranger and a price', async () => {
    const visitId = await decidedVisit();
    const other = await decidedVisit();
    const bad = [
      await noticeFor(other),
      await file('authority_inspection', visitId, liaison),
      randomUUID(),
    ];
    for (const notice of bad) {
      expect(await code(create(liaison, visitId, input(notice)))).toEqual([
        422,
        'REFERENCE_INVALID',
      ]);
    }
    expect(
      await status(create(liaison, visitId, input(await noticeFor(visitId, 'infected')))),
    ).toBe(400);
    const notice = await noticeFor(visitId);
    expect(
      await code(create(liaison, visitId, input(notice, { cause: 'Fined AED 50,000 for it.' }))),
    ).toEqual([422, 'MONEY_IN_TEXT']);
    expect(
      await code(
        create(liaison, visitId, input(notice, { issuedToOrgId: stranger.organisationId })),
      ),
    ).toEqual([422, 'REFERENCE_INVALID']);
    expect(await status(create(liaison, visitId, input(notice, { issuedOn: '2099-01-01' })))).toBe(
      400,
    );
    expect(await status(create(liaison, visitId, input(notice, { amountMinor: AMOUNT })))).toBe(
      400,
    );
  });

  it('never lets one notice name two companies', async () => {
    const visitId = await decidedVisit();
    const notice = await noticeFor(visitId);
    await penaltyOf(create(liaison, visitId, input(notice)));
    await penaltyOf(create(liaison, visitId, input(notice, { kind: 'stop_work' })));
    expect(
      await code(
        create(liaison, visitId, input(notice, { issuedToOrgId: liaison.organisationId })),
      ),
    ).toEqual([422, 'REFERENCE_INVALID']);
  });
});

describe('two filings of one notice at once', () => {
  it('lets only one company be named by it', async () => {
    for (let round = 0; round < 4; round += 1) {
      const visitId = await decidedVisit();
      const notice = await noticeFor(visitId);
      const both = await Promise.all(
        [enabling, liaison].map((to) =>
          status(create(liaison, visitId, input(notice, { issuedToOrgId: to.organisationId }))),
        ),
      );
      expect(both.sort(), `round ${String(round)}`).toEqual([201, 422]);
    }
  });
});

describe('the amount (AC-AA-27)', () => {
  let visitId: string;
  let penalty: AuthorityPenalty;
  let notice: string;

  beforeAll(async () => {
    visitId = await decidedVisit();
    notice = await noticeFor(visitId);
    penalty = await penaltyOf(create(liaison, visitId, input(notice)));
    await ok(record(liaison, penalty.id, AMOUNT, { receiptNo: 'R-1' }));
  });

  it('answers the client, the host and the penalised company', async () => {
    for (const person of [client, liaison, manager, enabling]) {
      const amount = authorityPenaltyAmountSchema.parse(await ok(amountOf(person, penalty.id)));
      expect(amount.amountMinor, person.userId).toBe(AMOUNT);
    }
  });

  it('is not found by a consultant, the PMC, the cost consultant or another contractor', async () => {
    for (const person of [consultant, pmc, costConsultant, rival, stranger]) {
      const got = await amountOf(person, penalty.id);
      expect(got.statusCode, got.body).toBe(404);
      expect(got.body).not.toContain(String(AMOUNT));
    }
  });

  it('is typed by the host or the penalised company, and corrected in one row', async () => {
    for (const person of [client, consultant, rival]) {
      expect(await status(record(person, penalty.id))).toBe(403);
    }
    await ok(record(enabling, penalty.id, AMOUNT + 1, { paidOn: '2026-03-10' }));
    const amount = authorityPenaltyAmountSchema.parse(await ok(amountOf(client, penalty.id)));
    expect(amount).toMatchObject({ amountMinor: AMOUNT + 1, paidOn: '2026-03-10' });
    const rows = await run(`select 1 from authority_penalty_amounts where penalty_id = $1`, [
      penalty.id,
    ]);
    expect(rows.rowCount).toBe(1);
    expect(await status(record(liaison, penalty.id, 0))).toBe(400);
    expect(await status(record(liaison, penalty.id, AMOUNT, { paidOn: '2099-01-01' }))).toBe(400);
  });

  it('shows every member the fact without the amount', async () => {
    for (const person of [client, consultant, pmc, rival, enabling, liaison]) {
      const got = await penaltiesOf(person, visitId);
      expect(got.statusCode, `${nameOf(person)} ${got.body}`).toBe(200);
      expect(got.body).not.toContain(String(AMOUNT));
      expect(got.body).not.toContain('R-1');
      const { items } = authorityPenaltyListSchema.parse(JSON.parse(got.body));
      expect(items).toMatchObject([
        {
          kind: 'fine',
          cause: 'No edge protection on level 3.',
          responsibleOrgId: recordOnly,
          amountRecorded: true,
        },
      ]);
    }
  });

  it('keeps the notice, which states it, from everyone not granted the amount', async () => {
    const files = `/attachments?recordType=authority_penalty_notice&recordId=${visitId}`;
    for (const person of [client, liaison, enabling]) {
      const opened = await send(person, 'GET', `/attachments/${notice}`);
      expect(opened.statusCode, `${nameOf(person)} ${opened.body}`).toBe(200);
      expect((await send(person, 'GET', files)).body).toContain(notice);
    }
    for (const person of [consultant, pmc, costConsultant, rival]) {
      expect(await status(send(person, 'GET', `/attachments/${notice}`)), person.userId).toBe(404);
      expect(await status(send(person, 'GET', `/attachments/${notice}/download`))).toBe(404);
      const listed = await send(person, 'GET', files);
      expect(listed.body).not.toContain(notice);
      expect(listed.body).not.toContain('notice-of-the-fine');
    }
  });

  it('takes a notice from the visit host only', async () => {
    const slot = (person: Person) =>
      send(person, 'POST', '/attachments', {
        recordType: 'authority_penalty_notice',
        recordId: visitId,
        filename: 'notice.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
      });
    expect(await status(slot(liaison))).toBe(201);
    for (const person of [consultant, client, rival, enabling]) {
      expect(await status(slot(person)), person.userId).toBeGreaterThanOrEqual(400);
    }
  });

  it('is in no event, audit entry or notification (AC-AA-28)', async () => {
    for (const table of ['outbox_event', 'audit_event']) {
      const found = await run(`select 1 from ${table} as row where row::text like $1`, [
        `%${String(AMOUNT)}%`,
      ]);
      expect(found.rowCount, table).toBe(0);
    }
    const events = await run(
      `select 1 from outbox_event where event_type = 'authority_penalty.recorded.v1'
         and aggregate_id = $1`,
      [penalty.id],
    );
    expect(events.rowCount).toBe(1);
  });

  it('tells the project and the penalised company, whatever it owes', async () => {
    const told = await database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) =>
      authorityPenaltyNotification({ warn: () => undefined }).recipients({
        tx,
        event: {
          envelope: { tenantId: TENANT, projectId: PROJECT, actor: { id: liaison.userId } },
          payload: {
            inspection_id: visitId,
            issued_to_org_id: enabling.organisationId,
            kind: 'fine',
            effect_from: null,
            effect_to: null,
          },
        } as unknown as Delivery['event'],
      }),
    );
    const ids = told.map((one) => one.userId);
    for (const person of [client, consultant, manager, enabling]) {
      expect(ids).toContain(person.userId);
    }
    for (const person of [liaison, rival, stranger]) expect(ids).not.toContain(person.userId);
  });
});

describe('where a penalty stands', () => {
  it('is changed by the visit host with a reason, and ends when rescinded', async () => {
    const visitId = await decidedVisit();
    const penalty = await penaltyOf(create(liaison, visitId, input(await noticeFor(visitId))));
    const change = (person: Person, next: string, version: number) =>
      send(
        person,
        'POST',
        `/authority-penalties/${penalty.id}/status`,
        { status: next, reason: 'The authority withdrew it.' },
        version,
      );
    expect(await status(change(consultant, 'rescinded', penalty.rowVersion))).toBe(403);
    expect(await status(change(liaison, 'rescinded', penalty.rowVersion + 5))).toBe(409);
    const rescinded = await penaltyOf(change(liaison, 'rescinded', penalty.rowVersion), 200);
    expect(rescinded).toMatchObject({
      status: 'rescinded',
      statusReason: 'The authority withdrew it.',
      may: { changeStatus: false },
    });
    expect(await code(change(liaison, 'resolved', rescinded.rowVersion))).toEqual([
      422,
      'AUTHORITY_PENALTY_RESCINDED',
    ]);
  });
});

describe('a seat limited to one trade and one place', () => {
  /** A colleague of `company` whose seat names a trade: a visit names none (RULINGS §15). */
  async function limited(company: Person, role: string): Promise<Person> {
    const person = await seatsOn(run, TENANT).colleague(PROJECT, company, role);
    await seatAs(person, role);
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [person.userId, JSON.stringify({ disciplines: ['MEP'], locations: 'all' })],
    );
    return person;
  }

  it('reads the visits and their penalties', async () => {
    const visitId = await decidedVisit();
    await penaltyOf(create(liaison, visitId, input(await noticeFor(visitId))));
    const reader = await limited(consultant, 'resident_engineer');
    for (const url of [
      '/authority-inspections',
      `/authority-inspections/${visitId}`,
      `/authority-inspections/${visitId}/penalties`,
    ]) {
      const got = await send(reader, 'GET', url);
      expect(got.statusCode, `${url} ${got.body}`).toBe(200);
    }
  });

  it('works for the host as the unlimited seat does', async () => {
    const visitId = await decidedVisit();
    const penalty = await penaltyOf(create(liaison, visitId, input(await noticeFor(visitId))));
    const typist = await limited(liaison, 'permits_liaison');
    expect(await status(record(typist, penalty.id))).toBe(200);
    expect(await status(amountOf(typist, penalty.id))).toBe(200);
  });
});

describe('a company that becomes active after the amount was typed', () => {
  /** The event of an activation, delivered to the consumer that grants amounts. */
  async function activate(person: Person): Promise<void> {
    await run(`update participants set status = 'active' where id = $1`, [person.participantId]);
    const eventId = randomUUID();
    const payload = {
      participant_id: person.participantId,
      organisation_id: person.organisationId,
    };
    const keys = new InMemoryEventKeys();
    keys.rotateTo('k1');
    const audit = new AuditWriter();
    const consumer = penaltyAmountReadersConsumer({
      database,
      grants: new RecordGrantService(audit),
    });
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId,
      eventType: participantActivatedV1.type,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: 'participant',
      aggregateId: person.participantId,
      payload,
      actor: { type: 'organisation', id: person.organisationId },
    });
    await runConsumerDelivery(
      {
        database,
        keys: keys.verifyOnly(),
        clock: { now: () => new Date() },
        logger: recordingLogger(),
      },
      consumer,
      envelope,
    );
  }

  const invited = async (partyType: string, role: string): Promise<Person> => {
    const person = await company(partyType, role);
    await run(`update participants set status = 'invited' where id = $1`, [person.participantId]);
    return person;
  };

  it('grants it to a client, and never to a consultant or another contractor', async () => {
    const visitId = await decidedVisit();
    const developer = await invited('developer', 'project_director');
    const reviewer = await invited('lead_consultant', 'resident_engineer');
    const other = await invited('enabling_contractor', 'permits_liaison');
    const penalty = await penaltyOf(create(liaison, visitId, input(await noticeFor(visitId))));
    await ok(record(liaison, penalty.id, AMOUNT));

    for (const person of [developer, reviewer, other]) await activate(person);

    expect(await status(amountOf(developer, penalty.id))).toBe(200);
    expect(await status(amountOf(reviewer, penalty.id))).toBe(404);
    expect(await status(amountOf(other, penalty.id))).toBe(404);
    // The same event again changes nothing and fails nothing.
    await activate(developer);
    expect(await status(amountOf(developer, penalty.id))).toBe(200);
  });

  it('grants what was typed while it was suspended, once the typist is active again', async () => {
    const visitId = await decidedVisit();
    const penalty = await penaltyOf(
      create(
        liaison,
        visitId,
        input(await noticeFor(visitId), { issuedToOrgId: enabling.organisationId }),
      ),
    );
    await run(`update participants set status = 'suspended' where id = $1`, [client.participantId]);
    await ok(record(enabling, penalty.id, AMOUNT));
    await run(`update participants set status = 'suspended' where id = $1`, [
      enabling.participantId,
    ]);
    // Only the company that typed the amount may pass it on, so nothing happens yet.
    await activate(client);
    expect(await status(amountOf(client, penalty.id))).toBe(404);

    await activate(enabling);
    expect(await status(amountOf(client, penalty.id))).toBe(200);
  });
});

describe('the fees a company paid for a visit', () => {
  const url = (visitId: string) => `/authority-inspections/${visitId}/charges`;
  const put = (person: Person, visitId: string, body: object, kind = 'inspection_fee') =>
    send(person, 'PUT', `${url(visitId)}/${kind}`, body);
  const fee = (overrides: object = {}) => ({ amountMinor: AMOUNT, currency: 'AED', ...overrides });

  async function listed(person: Person, visitId: string): Promise<AuthorityChargeList> {
    const got = await send(person, 'GET', url(visitId));
    expect(got.statusCode, got.body).toBe(200);
    return authorityChargeListSchema.parse(JSON.parse(got.body));
  }

  it('is typed and read by the company that paid, and by nobody else', async () => {
    const visitId = await decidedVisit();
    expect(await status(put(liaison, visitId, fee({ receiptNo: 'R-1' })))).toBe(200);

    expect((await listed(manager, visitId)).items).toMatchObject([
      { kind: 'inspection_fee', amountMinor: AMOUNT, receiptNo: 'R-1', reimbursable: false },
    ]);
    // Another company with the same permission learns nothing, and keeps its own beside it.
    for (const other of [rival, client, consultant]) {
      const got = await listed(other, visitId);
      expect(got.items, nameOf(other)).toEqual([]);
    }
    expect(await status(put(rival, visitId, fee({ amountMinor: 100, receiptNo: 'R-1' })))).toBe(
      200,
    );
    expect((await listed(rival, visitId)).items).toHaveLength(1);
    expect((await listed(liaison, visitId)).items[0]?.amountMinor).toBe(AMOUNT);
  });

  it('is corrected by typing it again', async () => {
    const visitId = await decidedVisit();
    await ok(put(liaison, visitId, fee()));
    await ok(put(manager, visitId, fee({ amountMinor: 500, reimbursable: true })));
    expect((await listed(liaison, visitId)).items).toMatchObject([
      { amountMinor: 500, reimbursable: true },
    ]);
  });

  it('says who may type one, and refuses everybody else', async () => {
    const visitId = await decidedVisit();
    expect((await listed(liaison, visitId)).mayRecord).toBe(true);
    // Reads fees but does not edit the register.
    expect((await listed(client, visitId)).mayRecord).toBe(false);
    expect(await status(put(client, visitId, fee()))).toBe(403);
    expect(await status(put(consultant, visitId, fee()))).toBe(403);
    // No `noc:view_fee` at all: the fees are not there for them.
    const engineer = await seatsOn(run, TENANT).colleague(PROJECT, liaison, 'site_engineer');
    await seatAs(engineer, 'site_engineer');
    expect(await status(send(engineer, 'GET', url(visitId)))).toBe(404);
    expect(await status(put(engineer, visitId, fee()))).toBe(404);
  });

  it('is not shown to somebody who reads the register but not its fees', async () => {
    const visitId = await decidedVisit();
    await ok(put(liaison, visitId, fee()));
    // A document controller holds `noc:view` and no `noc:view_fee`.
    const controller = await seatsOn(run, TENANT).colleague(PROJECT, liaison, 'site_engineer');
    await seatAs(controller, 'contractor_document_controller');
    expect(await status(send(controller, 'GET', '/authority-requirements'))).toBe(200);
    expect(await status(send(controller, 'GET', url(visitId)))).toBe(403);
    expect(await status(put(controller, visitId, fee()))).toBe(403);
  });

  it('may be corrected in the database, column by column, and never deleted', async () => {
    const { rows } = await run(
      `select has_table_privilege('pm_app', 'authority_charges', 'DELETE') as deletes,
              has_table_privilege('pm_app', 'authority_charges', 'UPDATE') as updates,
              (select array_agg(attname::text order by attname::text) from pg_attribute
                where attrelid = 'authority_charges'::regclass and attnum > 0 and not attisdropped
                  and has_column_privilege('pm_app', attrelid, attnum, 'UPDATE')) as columns`,
    );
    expect(rows).toEqual([
      {
        deletes: false,
        updates: false,
        columns: [
          'amount_minor',
          'currency',
          'paid_on',
          'receipt_no',
          'reimbursable',
          'updated_at',
          'updated_by',
        ],
      },
    ]);
  });

  it('refuses a visit that is not there, a date to come and a receipt used before', async () => {
    const visitId = await decidedVisit();
    expect(await status(put(liaison, randomUUID(), fee()))).toBe(404);
    expect(await status(send(liaison, 'GET', url(randomUUID())))).toBe(404);
    expect(await status(put(stranger, visitId, fee()))).toBe(404);
    expect(await status(put(liaison, visitId, fee(), 'fine'))).toBe(400);
    expect(await status(put(liaison, visitId, fee({ paidOn: '2099-01-01' })))).toBe(400);
    await ok(put(liaison, visitId, fee({ receiptNo: 'R-TWICE' })));
    const again = await put(liaison, visitId, fee({ receiptNo: 'R-TWICE' }), 'late_request_fee');
    expect(again.statusCode, again.body).toBe(422);
  });

  it('keeps the amount out of the audit log', async () => {
    const visitId = await decidedVisit();
    // The log stores a hash only, so what it is handed is what has to be clean.
    const record = vi.spyOn(AuditWriter.prototype, 'record');
    await ok(put(liaison, visitId, fee()));
    await ok(put(liaison, visitId, fee({ amountMinor: AMOUNT + 1 })));
    const handed = record.mock.calls
      .map(([, entry]) => entry)
      .filter((e) => e.recordId === visitId);
    record.mockRestore();
    expect(handed.map((entry) => entry.action)).toContain('authority_charge.recorded');
    expect(JSON.stringify(handed)).not.toContain(String(AMOUNT));
    expect(JSON.stringify(handed)).not.toContain(String(AMOUNT + 1));
    const { rows } = await run(
      `select row_to_json(a)::text as line from audit_event a where record_id = $1`,
      [visitId],
    );
    const lines = (rows as { line: string }[]).map((row) => row.line).join('\n');
    expect(lines).toContain('authority_charge.recorded');
    expect(lines).not.toContain(String(AMOUNT));
  });
});
