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
  authorityInspectionTakenOverV1,
  PARTY_TYPE_CATALOGUE,
  PARTY_TYPES,
  type PartyType,
  participantActivatedV1,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthorityChargeRepository } from '../src/modules/authority-approvals/charges/charge.repository.js';
import { amountParties } from '../src/modules/authority-approvals/domain/penalty-parties.js';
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
async function subcontractorOnRecord(type = 'domestic_subcontractor'): Promise<string> {
  const organisationId = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Scaffolders', array[$3]::text[])`,
    [organisationId, TENANT, type],
  );
  await run(
    `insert into participants
       (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, $5, 'record_only', 'active')`,
    [randomUUID(), TENANT, PROJECT, organisationId, type],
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

/** One session for each person, as a browser keeps it: every new sign-in counts against the limit. */
const sessions = new Map<string, Promise<Browser>>();
function signedIn({ subject }: Person): Promise<Browser> {
  const held = sessions.get(subject);
  if (held !== undefined) return held;
  const browser = new Browser(app);
  const opened = browser.signIn(subject).then(() => browser);
  sessions.set(subject, opened);
  return opened;
}

async function send(
  person: Person,
  method: 'POST' | 'PUT' | 'GET',
  url: string,
  body?: object,
  version?: number,
) {
  const browser = await signedIn(person);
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

async function visit(host = liaison): Promise<{ id: string; rowVersion: number }> {
  const body = await ok(
    send(host, 'POST', '/authority-inspections', {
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
async function decidedVisit(host = liaison): Promise<string> {
  const requested = await visit(host);
  const url = `/authority-inspections/${requested.id}`;
  const booked = authorityVisitDetailSchema.parse(
    await ok(
      send(
        host,
        'POST',
        `${url}/schedule`,
        { scheduledStart: '2026-03-02T06:00:00.000Z' },
        requested.rowVersion,
      ),
    ),
  );
  const held = authorityVisitDetailSchema.parse(
    await ok(send(host, 'POST', `${url}/mark-held`, undefined, booked.rowVersion)),
  );
  await ok(
    send(
      host,
      'POST',
      `${url}/record-result`,
      {
        result: 'violation_recorded',
        reportAttachmentId: await file('authority_inspection', requested.id, host),
      },
      held.rowVersion,
    ),
  );
  return requested.id;
}

const noticeFor = (visitId: string, state?: string, host = liaison) =>
  file('authority_penalty_notice', visitId, host, state);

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

const versionOf = async (penaltyId: string): Promise<number> => {
  const { rows } = await run(`select row_version from authority_penalties where id = $1`, [
    penaltyId,
  ]);
  return (rows[0] as { row_version: number }).row_version;
};

/** Types the amount over the version that is current, unless the test names a stale one. */
const record = async (
  person: Person,
  penaltyId: string,
  amountMinor = AMOUNT,
  extra: object = {},
  version?: number,
) =>
  send(
    person,
    'PUT',
    `/authority-penalties/${penaltyId}/amount`,
    { amountMinor, currency: 'AED', ...extra },
    version ?? (await versionOf(penaltyId)),
  );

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

/** One event, delivered to the consumer that grants amounts. */
async function deliver(event: {
  readonly eventType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly payload: Record<string, unknown>;
}): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const consumer = penaltyAmountReadersConsumer({
    database,
    grants: new RecordGrantService(new AuditWriter()),
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    ...event,
    eventId: randomUUID(),
    tenantId: TENANT,
    projectId: PROJECT,
    actor: { type: 'system', id: null },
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

/** The activation of a participant, as the consumer hears of it. */
async function activate(person: {
  readonly participantId: string;
  readonly organisationId: string;
}): Promise<void> {
  await run(`update participants set status = 'active' where id = $1`, [person.participantId]);
  await deliver({
    eventType: participantActivatedV1.type,
    aggregateType: 'participant',
    aggregateId: person.participantId,
    payload: {
      participant_id: person.participantId,
      organisation_id: person.organisationId,
    },
  });
}

describe('a company that becomes active after the amount was typed', () => {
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
  const put = (
    person: Person,
    visitId: string,
    body: object,
    kind = 'inspection_fee',
    version?: number,
  ) => send(person, 'PUT', `${url(visitId)}/${kind}`, body, version);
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
    await ok(
      put(manager, visitId, fee({ amountMinor: 500, reimbursable: true }), 'inspection_fee', 1),
    );
    expect((await listed(liaison, visitId)).items).toMatchObject([
      { amountMinor: 500, reimbursable: true },
    ]);
  });

  it('is not overwritten by a colleague who has not seen it', async () => {
    const visitId = await decidedVisit();
    expect(await code(put(liaison, visitId, fee(), 'inspection_fee', 1))).toEqual([
      409,
      'STALE_VERSION',
    ]);
    await ok(put(liaison, visitId, fee()));
    expect(await status(put(manager, visitId, fee({ amountMinor: 500 })))).toBe(428);
    await ok(put(manager, visitId, fee({ amountMinor: 500 }), 'inspection_fee', 1));
    expect(
      await code(put(liaison, visitId, fee({ amountMinor: 900 }), 'inspection_fee', 1)),
    ).toEqual([409, 'STALE_VERSION']);
    expect((await listed(liaison, visitId)).items).toMatchObject([
      { amountMinor: 500, rowVersion: 2 },
    ]);
  });

  /** Runs both writes so that each has read the fees before either of them writes. */
  async function atOnce<T>(writes: () => Promise<T>[]): Promise<T[]> {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called on its own instance below
    const read = AuthorityChargeRepository.prototype.list;
    let waiting = 2;
    let release = (): void => undefined;
    const bothHaveRead = new Promise<void>((resolve) => (release = resolve));
    const spy = vi
      .spyOn(AuthorityChargeRepository.prototype, 'list')
      .mockImplementation(async function (this: AuthorityChargeRepository, ...args) {
        const rows = await read.apply(this, args);
        if (waiting > 0) {
          waiting -= 1;
          if (waiting === 0) release();
          await bothHaveRead;
        }
        return rows;
      });
    try {
      return await Promise.all(writes());
    } finally {
      spy.mockRestore();
    }
  }

  it('takes one of two corrections made at once, and refuses the other as stale', async () => {
    const visitId = await decidedVisit();
    await ok(put(liaison, visitId, fee()));
    const both = await atOnce(() =>
      [500, 900].map((amountMinor) =>
        code(put(liaison, visitId, fee({ amountMinor }), 'inspection_fee', 1)),
      ),
    );
    expect(both.map(([answer]) => answer).sort()).toEqual([200, 409]);
    expect(both.find(([answer]) => answer === 409)?.[1]).toBe('STALE_VERSION');
    expect((await listed(liaison, visitId)).items).toMatchObject([{ rowVersion: 2 }]);
  });

  it('takes one of two first entries made at once, and refuses the other as stale', async () => {
    const visitId = await decidedVisit();
    const both = await atOnce(() =>
      [liaison, manager].map((person) => code(put(person, visitId, fee()))),
    );
    expect(both.map(([answer]) => answer).sort()).toEqual([200, 409]);
    expect(both.find(([answer]) => answer === 409)?.[1]).toBe('STALE_VERSION');
    expect((await listed(liaison, visitId)).items).toHaveLength(1);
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
    await ok(put(liaison, visitId, fee({ amountMinor: AMOUNT + 1 }), 'inspection_fee', 1));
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

describe('an amount when the host of the visit has left', () => {
  it('is granted to the contractor that takes the chain over, with the notice', async () => {
    const leaving = await company('main_contractor', 'permits_liaison');
    const visitId = await decidedVisit(leaving);
    const notice = await noticeFor(visitId, 'clean', leaving);
    const penalty = await penaltyOf(create(leaving, visitId, input(notice)));
    // The penalised company types it, so the host's leaving orphans no record.
    await ok(record(enabling, penalty.id, AMOUNT));
    await run(`update participants set status = 'removed' where id = $1`, [leaving.participantId]);
    await ok(
      send(client, 'POST', `/authority-inspections/${visitId}/take-over`, {
        orgId: rival.organisationId,
      }),
    );
    const offered = async () =>
      authorityPenaltyListSchema.parse(await ok(penaltiesOf(rival, visitId))).items[0]?.may
        .recordAmount;

    // Until the grant arrives the amount is not theirs to type over.
    expect(await offered()).toBe(false);
    expect(await status(record(rival, penalty.id, AMOUNT + 5))).toBe(403);
    expect(await status(amountOf(rival, penalty.id))).toBe(404);

    const { rows } = await run(
      `select payload from outbox_event
        where event_type = 'authority_inspection.taken_over.v1' and aggregate_id = $1`,
      [visitId],
    );
    await deliver({
      eventType: authorityInspectionTakenOverV1.type,
      aggregateType: 'authority_inspection',
      aggregateId: visitId,
      payload: (rows[0] as { payload: Record<string, unknown> }).payload,
    });

    const amount = authorityPenaltyAmountSchema.parse(await ok(amountOf(rival, penalty.id)));
    expect(amount.amountMinor).toBe(AMOUNT);
    expect(await status(send(rival, 'GET', `/attachments/${notice}`))).toBe(200);
    expect(await offered()).toBe(true);
    await ok(record(rival, penalty.id, AMOUNT + 5));
  });
});

describe('what guards a penalty', () => {
  it('refuses an amount typed over a version nobody read, or over none', async () => {
    const visitId = await decidedVisit();
    const penalty = await penaltyOf(create(liaison, visitId, input(await noticeFor(visitId))));
    const first = authorityPenaltyAmountSchema.parse(await ok(record(liaison, penalty.id)));
    await ok(record(enabling, penalty.id, AMOUNT + 1, {}, first.rowVersion));
    expect(await code(record(liaison, penalty.id, AMOUNT + 2, {}, first.rowVersion))).toEqual([
      409,
      'STALE_VERSION',
    ]);
    const url = `/authority-penalties/${penalty.id}/amount`;
    const body = { amountMinor: AMOUNT, currency: 'AED' };
    expect(await status(send(liaison, 'PUT', url, body))).toBe(428);
    const amount = authorityPenaltyAmountSchema.parse(await ok(amountOf(liaison, penalty.id)));
    expect(amount.amountMinor).toBe(AMOUNT + 1);
  });

  it('lets a company granted as the developer type nothing, though its seat records results', async () => {
    // One company, two appointments: it reads the amount as developer and neither hosted nor paid.
    const both = await company('enabling_contractor', 'permits_liaison');
    await run(
      `update organisations set party_types = array['enabling_contractor','developer'] where id = $1`,
      [both.organisationId],
    );
    await run(
      `insert into participants
         (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $4, 'developer', 'user', 'active')`,
      [randomUUID(), TENANT, PROJECT, both.organisationId],
    );
    const visitId = await decidedVisit();
    const penalty = await penaltyOf(create(liaison, visitId, input(await noticeFor(visitId))));
    await ok(record(liaison, penalty.id));
    expect(await status(amountOf(both, penalty.id))).toBe(200);
    expect(await status(record(both, penalty.id, AMOUNT + 1))).toBe(403);
    await run(
      `update participants set status = 'removed' where organisation_id = $1 and party_type = 'developer'`,
      [both.organisationId],
    );
  });

  it('refuses a price in the reason of a status', async () => {
    const visitId = await decidedVisit();
    const penalty = await penaltyOf(create(liaison, visitId, input(await noticeFor(visitId))));
    const change = send(
      liaison,
      'POST',
      `/authority-penalties/${penalty.id}/status`,
      { status: 'resolved', reason: 'Settled for AED 50,000.' },
      penalty.rowVersion,
    );
    expect(await code(change)).toEqual([422, 'MONEY_IN_TEXT']);
  });

  it('grants a company that gains a login only what it answers for', async () => {
    const penalised = await subcontractorOnRecord('testing_lab');
    const bystander = await subcontractorOnRecord('testing_lab');
    const visitId = await decidedVisit();
    const penalty = await penaltyOf(
      create(liaison, visitId, input(await noticeFor(visitId), { issuedToOrgId: penalised })),
    );
    await ok(record(liaison, penalty.id));
    const holds = async (orgId: string) =>
      (
        await run(
          `select 1 from record_party_grant g
             join authority_penalty_amounts a on a.id = g.record_id
            where a.penalty_id = $1 and g.org_id = $2`,
          [penalty.id, orgId],
        )
      ).rowCount;
    expect(await holds(penalised)).toBe(0);
    for (const organisationId of [penalised, bystander]) {
      const { rows } = await run(
        `update participants set access_mode = 'user' where organisation_id = $1 returning id`,
        [organisationId],
      );
      await activate({ participantId: (rows[0] as { id: string }).id, organisationId });
    }
    expect(await holds(penalised)).toBe(1);
    expect(await holds(bystander)).toBe(0);
  });
});

describe('an amount typed by a company that is then removed', () => {
  /** The host mark is set when a participation is made and never moved, so with triggers off. */
  async function makeHost(person: Person, isHost: boolean): Promise<void> {
    await run(
      `do $$ begin
         set local session_replication_role = replica;
         update participants set is_host = ${isHost} where id = '${person.participantId}';
       end $$`,
    );
  }

  const holdersOf = async (penaltyId: string) =>
    (
      await run(
        `select g.org_id, g.grant_role from record_party_grant g
           join authority_penalty_amounts a on a.id = g.record_id
          where a.penalty_id = $1`,
        [penaltyId],
      )
    ).rows as { org_id: string; grant_role: string }[];

  /** A fine on a visit of a contractor that typed its amount and is the only one to hold it. */
  async function typedByOneThatLeaves() {
    const leaving = await company('main_contractor', 'permits_liaison');
    const visitId = await decidedVisit(leaving);
    const notice = await noticeFor(visitId, 'clean', leaving);
    const penalty = await penaltyOf(create(leaving, visitId, input(notice)));
    await ok(record(leaving, penalty.id));
    return { leaving, visitId, penaltyId: penalty.id };
  }

  /** The host hands the records over and removes the company, through the route of the platform. */
  const removeWith = (director: Person, leaving: Person, receiver: Person) =>
    send(director, 'POST', `/participants/${leaving.participantId}/removal`, {
      reason: 'Left the project.',
      handOverTo: receiver.organisationId,
    });

  it('moves to a developer host, who reads it, and on to the next contractor', async () => {
    await makeHost(client, true);
    const director = await seatsOn(run, TENANT).colleague(PROJECT, client, 'project_director');
    await seatAs(director, 'project_director');
    const { leaving, visitId, penaltyId } = await typedByOneThatLeaves();

    const removed = await removeWith(director, leaving, client);
    expect(removed.statusCode, removed.body).toBe(200);
    expect(await holdersOf(penaltyId)).toContainEqual({
      org_id: client.organisationId,
      grant_role: 'originator',
    });
    expect(await status(amountOf(client, penaltyId))).toBe(200);
    expect(await status(amountOf(consultant, penaltyId))).toBe(404);

    await ok(
      send(client, 'POST', `/authority-inspections/${visitId}/take-over`, {
        orgId: rival.organisationId,
      }),
    );
    const { rows } = await run(
      `select payload from outbox_event
        where event_type = 'authority_inspection.taken_over.v1' and aggregate_id = $1`,
      [visitId],
    );
    await deliver({
      eventType: authorityInspectionTakenOverV1.type,
      aggregateType: 'authority_inspection',
      aggregateId: visitId,
      payload: (rows[0] as { payload: Record<string, unknown> }).payload,
    });
    expect(await status(amountOf(rival, penaltyId))).toBe(200);
    await makeHost(client, false);
  });

  it('stays unmoved under a consultant host, and the company is still removed', async () => {
    await makeHost(consultant, true);
    const director = await seatsOn(run, TENANT).colleague(
      PROJECT,
      consultant,
      'lead_consultant_design_manager',
    );
    await seatAs(director, 'lead_consultant_design_manager');
    const { leaving, penaltyId } = await typedByOneThatLeaves();

    const removed = await removeWith(director, leaving, consultant);
    expect(removed.statusCode, removed.body).toBe(200);
    const holders = (await holdersOf(penaltyId)).map((holder) => holder.org_id);
    expect(holders).not.toContain(consultant.organisationId);
    expect(holders).not.toContain(leaving.organisationId);
    expect(holders).toContain(client.organisationId);
    await makeHost(consultant, false);
  });

  it('is given to a company appointed only as a developer or as a main contractor', async () => {
    const connection = await fixture.adminPool.connect();
    const mayHold = async (appointment: PartyType) => {
      const { accessModes, defaultAccessMode } = PARTY_TYPE_CATALOGUE[appointment];
      const login = (accessModes as readonly string[]).includes('user');
      const organisationId = randomUUID();
      await connection.query('begin');
      try {
        await connection.query(
          `insert into organisations (id, tenant_id, legal_name_en, party_types)
           values ($1, $2, 'Alone', array[$3]::text[])`,
          [organisationId, TENANT, appointment],
        );
        await connection.query(
          `insert into participants
             (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
           values ($1, $2, $3, $4, $5, $6, 'active')`,
          [
            randomUUID(),
            TENANT,
            PROJECT,
            organisationId,
            appointment,
            login ? 'user' : defaultAccessMode,
          ],
        );
        await connection.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
          [TENANT, PROJECT],
        );
        const { rows } = await connection.query(
          `select pm_grants.may_receive('authority_penalty_amount', $1, $2) as may`,
          [randomUUID(), organisationId],
        );
        return (rows[0] as { may: boolean }).may;
      } finally {
        await connection.query('rollback');
      }
    };
    const allowed: PartyType[] = [];
    try {
      for (const type of PARTY_TYPES) if (await mayHold(type)) allowed.push(type);
    } finally {
      connection.release();
    }
    expect(allowed).toEqual(['developer', 'main_contractor']);
  });

  it('does not go to a main contractor host as well, when another company is named', async () => {
    await makeHost(client, true);
    const hostContractor = await company('main_contractor', 'permits_liaison');
    const receiver = await company('main_contractor', 'permits_liaison');
    const { leaving, penaltyId } = await typedByOneThatLeaves();

    const heirsUnder = async (host: Person) => {
      const connection = await fixture.adminPool.connect();
      try {
        await connection.query('begin');
        await connection.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
          [TENANT, PROJECT],
        );
        const { rows } = await connection.query(
          `select h.org_id from pm_grants.heirs($1, $2, $3) h
             join authority_penalty_amounts a on a.id = h.record_id
            where a.penalty_id = $4`,
          [leaving.organisationId, receiver.organisationId, host.organisationId, penaltyId],
        );
        return (rows as { org_id: string }[]).map((row) => row.org_id).sort();
      } finally {
        await connection.query('rollback');
        connection.release();
      }
    };

    expect(await heirsUnder(hostContractor)).toEqual([receiver.organisationId]);
    expect(await heirsUnder(client)).toEqual(
      [client.organisationId, receiver.organisationId].sort(),
    );
    await makeHost(client, false);
  });

  it('goes to the main contractor named as receiver and, as well, to the developer host', async () => {
    await makeHost(client, true);
    const director = await seatsOn(run, TENANT).colleague(PROJECT, client, 'project_director');
    await seatAs(director, 'project_director');
    const receiver = await company('main_contractor', 'permits_liaison');
    const { leaving, visitId, penaltyId } = await typedByOneThatLeaves();

    const removed = await removeWith(director, leaving, receiver);
    expect(removed.statusCode, removed.body).toBe(200);
    const originators = (await holdersOf(penaltyId))
      .filter((holder) => holder.grant_role === 'originator')
      .map((holder) => holder.org_id);
    expect(originators.sort()).toEqual([client.organisationId, receiver.organisationId].sort());
    expect(await status(amountOf(receiver, penaltyId))).toBe(200);
    expect(await status(amountOf(client, penaltyId))).toBe(200);
    expect(await status(amountOf(consultant, penaltyId))).toBe(404);
    // The receiver then takes the visit over too, as when it replaces the contractor that left.
    await ok(
      send(client, 'POST', `/authority-inspections/${visitId}/take-over`, {
        orgId: receiver.organisationId,
      }),
    );
    expect(await status(amountOf(receiver, penaltyId))).toBe(200);
    await makeHost(client, false);
  });

  it('is kept by the main contractor named as receiver under a consultant host', async () => {
    await makeHost(consultant, true);
    const director = await seatsOn(run, TENANT).colleague(
      PROJECT,
      consultant,
      'lead_consultant_design_manager',
    );
    await seatAs(director, 'lead_consultant_design_manager');
    const receiver = await company('main_contractor', 'permits_liaison');
    const { leaving, penaltyId } = await typedByOneThatLeaves();

    const removed = await removeWith(director, leaving, receiver);
    expect(removed.statusCode, removed.body).toBe(200);
    const holders = (await holdersOf(penaltyId)).map((holder) => holder.org_id);
    expect(holders).toContain(receiver.organisationId);
    expect(holders).not.toContain(consultant.organisationId);
    expect(await status(amountOf(receiver, penaltyId))).toBe(200);
    await makeHost(consultant, false);
  });

  it('is not counted among the payment claims that stay behind', async () => {
    await makeHost(consultant, true);
    const director = await seatsOn(run, TENANT).colleague(
      PROJECT,
      consultant,
      'lead_consultant_design_manager',
    );
    await seatAs(director, 'lead_consultant_design_manager');
    const { leaving } = await typedByOneThatLeaves();
    await run(`update participants set status = 'suspended' where id = $1`, [
      leaving.participantId,
    ]);

    // Asked of the database: the preview asks only when the company holds a payment claim.
    const connection = await fixture.adminPool.connect();
    try {
      await connection.query('begin');
      await connection.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
                set_config('app.party_org_id', $3, true)`,
        [TENANT, PROJECT, consultant.organisationId],
      );
      const { rows } = await connection.query(
        `select pm_grants.claims_staying($1, $2)::int as claims`,
        [leaving.organisationId, consultant.organisationId],
      );
      expect(rows).toEqual([{ claims: 0 }]);
    } finally {
      await connection.query('rollback');
      connection.release();
    }
    // Removed through the route: the database refuses it by hand while it alone holds a record.
    await ok(removeWith(director, leaving, consultant));
    await makeHost(consultant, false);
  });

  it('is never given to a company that is suspended, or could have no login', async () => {
    const receiver = await company('main_contractor', 'permits_liaison');
    const may = async () => {
      const connection = await fixture.adminPool.connect();
      try {
        await connection.query('begin');
        await connection.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
          [TENANT, PROJECT],
        );
        const { rows } = await connection.query(
          `select pm_grants.may_receive('authority_penalty_amount', $1, $2) as may`,
          [randomUUID(), receiver.organisationId],
        );
        return (rows[0] as { may: boolean }).may;
      } finally {
        await connection.query('rollback');
        connection.release();
      }
    };
    expect(await may()).toBe(true);
    await run(`update participants set status = 'suspended' where id = $1`, [
      receiver.participantId,
    ]);
    expect(await may()).toBe(false);
    // The clause on the login has nothing to refuse today: no such row can be written.
    await expect(
      run(`update participants set access_mode = 'record_only' where id = $1`, [
        receiver.participantId,
      ]),
    ).rejects.toThrow('participants_access_mode_by_type');
  });

  /** The database states the bar of `amountParties` again, so it is held to it type by type. */
  it('is given to no company that also holds an appointment which never reads money', async () => {
    await makeHost(client, true);
    const penaltyless = randomUUID();
    const verdict = async (appointment: PartyType) => {
      const connection = await fixture.adminPool.connect();
      try {
        await connection.query('begin');
        await connection.query(
          `insert into participants
             (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
           values ($1, $2, $3, $4, $5, $6, 'active')`,
          [
            randomUUID(),
            TENANT,
            PROJECT,
            client.organisationId,
            appointment,
            PARTY_TYPE_CATALOGUE[appointment].defaultAccessMode,
          ],
        );
        await connection.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
          [TENANT, PROJECT],
        );
        const { rows } = await connection.query(
          `select pm_grants.may_receive('authority_penalty_amount', $1, $2) as may`,
          [penaltyless, client.organisationId],
        );
        return (rows[0] as { may: boolean }).may;
      } finally {
        await connection.query('rollback');
        connection.release();
      }
    };
    for (const appointment of PARTY_TYPES.filter((type) => type !== 'developer')) {
      const granted = amountParties(
        ['developer' as const, appointment].map((partyType) => ({
          organisationId: client.organisationId,
          partyType,
          hasLogin: true,
        })),
        client.organisationId,
        [],
      );
      expect(await verdict(appointment), appointment).toBe(granted.length === 1);
    }
    await makeHost(client, false);
  });
});
