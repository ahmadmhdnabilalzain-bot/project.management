/**
 * The payment claim tracker as signed-in people use it: each party's view, the amount that only the
 * raising contractor may open, two people at one step, the notices around a due date and a company
 * that joins later. Real application, sessions, tables and row-level security; only the identity
 * provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
import type {
  ClaimStatusWidget,
  ExportJob,
  PaymentClaim,
  PaymentClaimDetail,
  PaymentClaimList,
  WidgetData,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationSources } from '../src/modules/notification-sources.js';
import {
  listDueAs,
  reminderRun,
} from '../src/modules/payment-claims/payment-claim.reminder.job.js';
import { claimReadersOnActivationConsumer } from '../src/modules/payment-claims/readers-on-activation.consumer.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import type { Database } from '../src/platform/database/database.js';
import type { ConsumerDefinition } from '../src/platform/events/consumers/define-consumer.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { ObjectStorage } from '../src/platform/storage/index.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { exportWorker } from './support/export-worker.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { switchesWithOff } from './support/module-switches.js';
import { type Person, seatsOn } from './support/seats.js';
import { rowsOf } from './support/workbook.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const CLAIMS = `${BASE}/payment-claims`;
/** Digits that occur nowhere else, so that a search of the whole database can find them. */
const AMOUNT = 987_654_321_377;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
let fixture: Fixture;
let app: StartedAuthApp;
let database: Database;
const exporter = exportWorker((text, values) => fixture.adminPool.query(text, values));

const who = {} as Record<
  | 'finance'
  | 'representative'
  | 'certifier'
  | 'secondCertifier'
  | 'resident'
  | 'surveyor'
  | 'leaver'
  | 'rival'
  | 'otherConsultant'
  | 'manager',
  Person
>;
const browsers = new Map<Person, Browser>();
/** Every line the application logs. */
const logLines: string[] = [];
let contractId: string;
let rivalContractId: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function browserOf(person: Person): Promise<Browser> {
  const known = browsers.get(person);
  if (known !== undefined) return known;
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  browsers.set(person, browser);
  return browser;
}

interface Sent {
  readonly body?: object;
  readonly version?: number;
  readonly key?: string;
}

async function call(
  person: Person,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  options: Sent = {},
) {
  const browser = await browserOf(person);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
}

async function raise(person: Person, contract: string): Promise<PaymentClaimDetail> {
  const response = await call(person, 'POST', CLAIMS, {
    body: { contractId: contract, periodFrom: '2026-11-01', periodTo: '2026-11-30' },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<PaymentClaimDetail>();
}

const read = async (person: Person, id: string): Promise<PaymentClaimDetail> => {
  const response = await call(person, 'GET', `${CLAIMS}/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<PaymentClaimDetail>();
};

async function step(person: Person, id: string, body: object): Promise<PaymentClaimDetail> {
  const { rowVersion } = await read(person, id);
  const response = await call(person, 'POST', `${CLAIMS}/${id}/steps`, {
    body,
    version: rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<PaymentClaimDetail>();
}

const holderOf = (claim: PaymentClaim) => claim.holder?.role ?? null;

const setAmount = (person: Person, id: string, amountMinor: number, version?: number) =>
  call(person, 'PUT', `${CLAIMS}/${id}/amount`, {
    body: { currency: 'AED', amountMinor },
    ...(version === undefined ? {} : { version }),
  });

/** A date this many days from today in the UAE, whose day starts four hours before the UTC one. */
const daysOn = (days: number): string => addDays(dubaiDateOf(new Date()), days);

/** Delivers every claim event of the outbox to the planner, as the relay and worker would. */
async function deliverNotices(): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    ...notificationSources(switchesWithOff(), database, logger),
    logger,
  });
  await deliver(consumer, keys, "event_type like 'payment_claim%'");
}

async function deliver(
  consumer: ConsumerDefinition,
  keys: InMemoryEventKeys,
  where: string,
): Promise<void> {
  const { rows } = await fixture.adminPool.query<{
    id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    actor: { type: 'user'; id: string };
  }>(
    `select id, event_type, aggregate_type, aggregate_id, payload,
        jsonb_build_object('type', actor_type, 'id', actor_id) as actor
       from outbox_event where ${where} order by seq`,
  );
  const logger = recordingLogger();
  for (const event of rows) {
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: event.actor,
    });
    await runConsumerDelivery(
      { database, keys: keys.verifyOnly(), clock: { now: () => new Date() }, logger },
      consumer,
      envelope,
    );
  }
}

/** The reminder job as the worker runs it, on a day this many days from today. */
const remindOn = async (days: number, batch?: number) => {
  const logger = recordingLogger();
  const summary = await reminderRun({
    logger,
    database,
    outbox: new Outbox(),
    clock: { now: () => new Date(Date.now() + days * 86_400_000) },
    listDue: listDueAs(fixture.timerPool),
    ...(batch === undefined ? {} : { batch }),
  })({ signal: new AbortController().signal, state: {} as never });
  expect(summary['failed'], logger.lines.join('\n')).toBe(0);
};

const activate = async (person: Person) => {
  await run(`update participants set status = 'active' where id = $1`, [person.participantId]);
  await announceActivation(person);
};

const suspend = (person: Person) =>
  run(`update participants set status = 'suspended' where id = $1`, [person.participantId]);

/** The event of an activation, delivered to the consumer that grants claims. */
async function announceActivation(person: Person): Promise<void> {
  const eventId = randomUUID();
  await run(
    `insert into outbox_event (id, tenant_id, project_id, event_type, aggregate_type,
       aggregate_id, aggregate_version, actor_type, actor_id, payload, occurred_at,
       correlation_id)
     values ($1, $2, $3, 'participant.activated.v1', 'participant', $4,
       (select count(*) + 1 from outbox_event where aggregate_id = $4),
       'organisation', $5, $6, now(), 'req-claims')`,
    [
      eventId,
      TENANT,
      PROJECT,
      person.participantId,
      person.organisationId,
      JSON.stringify({
        participant_id: person.participantId,
        organisation_id: person.organisationId,
      }),
    ],
  );
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const audit = new AuditWriter();
  await deliver(
    claimReadersOnActivationConsumer({ database, grants: new RecordGrantService(audit), audit }),
    keys,
    `id = '${eventId}'`,
  );
}

const titlesFor = async (person: Person, claimId: string): Promise<string[]> => {
  const { rows } = await run(
    `select type_key from notification where recipient_user_id = $1 and record_id = $2
      order by type_key`,
    [person.userId, claimId],
  );
  return (rows as { type_key: string }[]).map((row) => row.type_key);
};

async function company(person: Person, partyType: string, role: string, name: string) {
  await run(`update organisations set party_types = array[$2], legal_name_en = $3 where id = $1`, [
    person.organisationId,
    partyType,
    name,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines": "all", "locations": "all"}'
      where project_member_id = (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
}

async function mainContract(contractor: Person, engineer: Person, reference: string) {
  const response = await call(who.finance, 'POST', `${BASE}/contracts`, {
    body: {
      kind: 'main',
      reference,
      parties: [
        { participantId: who.finance.participantId, role: 'employer' },
        { participantId: contractor.participantId, role: 'contractor' },
        { participantId: engineer.participantId, role: 'engineer' },
      ],
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

beforeAll(async () => {
  fixture = await startWorkflowPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  who.finance = await people.seat(PROJECT);
  who.certifier = await people.seat(PROJECT);
  who.surveyor = await people.seat(PROJECT);
  who.rival = await people.seat(PROJECT);
  who.otherConsultant = await people.seat(PROJECT);
  who.manager = await people.seat(PROJECT);
  await company(who.finance, 'developer', 'developer_finance', 'Cedar Developments');
  // Companies whose people may certify or approve, and that hold no such place on a contract.
  await company(who.otherConsultant, 'mep_consultant', 'certifier', 'Other Consultant');
  await company(who.manager, 'pmc', 'developer_finance', 'Manager');
  await company(who.certifier, 'lead_consultant', 'certifier', 'Keystone');
  await company(who.surveyor, 'main_contractor', 'quantity_surveyor', 'Ironbark');
  await company(who.rival, 'enabling_contractor', 'quantity_surveyor', 'Rival');
  const colleague = async (of: Person, role: string) => {
    const person = await people.colleague(PROJECT, of, role);
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'
        where project_member_id = (select id from project_members where user_id = $1)`,
      [person.userId],
    );
    return person;
  };
  who.representative = await colleague(who.finance, 'developer_representative');
  who.resident = await colleague(who.certifier, 'resident_engineer');
  who.secondCertifier = await colleague(who.certifier, 'certifier');
  who.leaver = await colleague(who.surveyor, 'quantity_surveyor');

  database = fixture.createAppDatabase(6);
  app = await startAuthApp(
    { LOG_LEVEL: 'trace' },
    { write: (line) => logLines.push(line) },
    database,
    [],
    (builder) => {
      builder.overrideProvider(ObjectStorage).useValue(exporter.storage);
    },
  );
  contractId = await mainContract(who.surveyor, who.certifier, 'ORD-1');
  rivalContractId = await mainContract(who.rival, who.certifier, 'ORD-2');
}, 240_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a claim from raising to payment', () => {
  it('moves party by party, and each sees who must act and no amount', async () => {
    const raised = await raise(who.surveyor, contractId);
    expect(raised).toMatchObject({ claimNo: 1, stage: 'draft', dueOn: null, daysLate: 0 });
    expect(raised.actions).toEqual(['submit']);
    const sent = await step(who.surveyor, raised.id, { action: 'submit', dueOn: daysOn(30) });
    // Submitted, and still with no amount, the client side and the consultant see it.
    for (const person of [who.finance, who.representative, who.certifier, who.resident]) {
      const seen = await read(person, raised.id);
      expect(seen.stage).toBe('submitted');
      expect(seen.actions.includes('submit')).toBe(false);
    }
    expect([sent.stage, holderOf(sent)]).toEqual(['submitted', 'engineer']);
    expect((await read(who.resident, raised.id)).actions).toEqual([]);
    const accepted = await step(who.certifier, raised.id, { action: 'accept' });
    expect(accepted.stage).toBe('under_review');
    const certified = await step(who.certifier, raised.id, { action: 'certify' });
    expect([certified.stage, holderOf(certified)]).toEqual(['certified', 'employer']);
    const approved = await step(who.finance, raised.id, { action: 'approve' });
    expect(approved.stage).toBe('client_approved');
    const paid = await step(who.surveyor, raised.id, {
      action: 'record_payment',
      paidOn: daysOn(0),
    });
    expect([paid.stage, paid.holder, paid.daysLate]).toEqual(['paid', null, 0]);
    expect(paid.steps.map((taken) => [taken.kind, taken.organisationName])).toEqual([
      ['create', 'Ironbark'],
      ['submit', 'Ironbark'],
      ['accept', 'Keystone'],
      ['certify', 'Keystone'],
      ['approve', 'Cedar Developments'],
      ['record_payment', 'Ironbark'],
    ]);
  });

  it('refuses a step to a company that does not hold that place, and out of turn', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    const { rowVersion } = await read(who.surveyor, id);
    const tries = async (person: Person, action: string) => {
      const response = await call(person, 'POST', `${CLAIMS}/${id}/steps`, {
        body: { action },
        version: rowVersion,
      });
      return response.statusCode;
    };

    expect(await tries(who.surveyor, 'accept')).toBe(403);
    expect(await tries(who.finance, 'accept')).toBe(403);
    expect(await tries(who.resident, 'accept')).toBe(403);
    expect(await tries(who.finance, 'approve')).toBe(422);
    expect(await tries(who.certifier, 'certify')).toBe(422);
    // A return says why.
    expect(await tries(who.certifier, 'return')).toBe(422);
    // The right role in a company that holds no such place on the contract is not enough.
    expect(await tries(who.otherConsultant, 'accept')).toBe(403);
    await step(who.certifier, id, { action: 'accept' });
    await step(who.certifier, id, { action: 'certify' });
    const certified = await read(who.manager, id);
    expect(certified.actions).toEqual([]);
    const approval = await call(who.manager, 'POST', `${CLAIMS}/${id}/steps`, {
      body: { action: 'approve' },
      version: certified.rowVersion,
    });
    expect(approval.statusCode, approval.body).toBe(403);
  });

  it('takes the last step back, by the company that took it and with a reason', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    await step(who.certifier, id, { action: 'accept' });

    expect((await read(who.surveyor, id)).actions).toEqual([]);
    const corrected = await step(who.certifier, id, { action: 'correct', note: 'Wrong claim.' });

    expect(corrected.stage).toBe('submitted');
    expect(corrected.steps.at(-1)).toMatchObject({ kind: 'correct', correctsSeq: 3 });
    // A correction is not corrected: the step is taken again.
    expect(corrected.actions).toEqual(['accept', 'return']);
  });

  it('is never a claim of a contract the company is not the main contractor of', async () => {
    const response = await call(who.rival, 'POST', CLAIMS, {
      body: { contractId, periodFrom: '2026-11-01', periodTo: '2026-11-30' },
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'PAYMENT_CLAIM_CONTRACT_INVALID' });
    await expect(
      run(
        `insert into payment_claim (id, tenant_id, project_id, contract_id, owner_org_id, claim_no,
           period_from, period_to, created_by)
         values (gen_random_uuid(), $1, $2, $3, $4, 99, '2026-11-01', '2026-11-30', $5)`,
        [TENANT, PROJECT, contractId, who.rival.organisationId, who.rival.userId],
      ),
    ).rejects.toThrow('main contract');
  });
});

describe('the amount of a claim', () => {
  let id: string;

  const views = async (): Promise<string> => {
    const bodies: string[] = [];
    for (const person of [who.finance, who.representative, who.certifier, who.resident]) {
      for (const url of [CLAIMS, `${CLAIMS}/${id}`, '/api/v1/me/notifications']) {
        const response = await call(person, 'GET', url);
        expect(response.statusCode, response.body).toBe(200);
        bodies.push(response.body);
      }
    }
    return bodies.join('\n');
  };

  it('is the contractor’s to record and read, and changes nothing anyone else is told', async () => {
    ({ id } = await raise(who.surveyor, contractId));
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    await deliverNotices();
    const before = await views();

    const stored = await setAmount(who.surveyor, id, AMOUNT);
    expect(stored.statusCode, stored.body).toBe(204);
    expect(stored.body).toBe('');
    const mine = await call(who.surveyor, 'GET', `${CLAIMS}/${id}/amount`);
    expect(mine.json()).toEqual({ currency: 'AED', amountMinor: AMOUNT, rowVersion: 1 });
    // A second writer who has not seen it is told so.
    expect((await setAmount(who.surveyor, id, AMOUNT + 1)).statusCode).toBe(409);
    expect((await setAmount(who.surveyor, id, AMOUNT, 1)).statusCode).toBe(204);

    await deliverNotices();
    expect(await views()).toBe(before);
  });

  it('is refused to the client side and the consultant, on record, entered or not', async () => {
    const other = await raise(who.surveyor, contractId);
    for (const claimId of [id, other.id]) {
      if ((await read(who.surveyor, claimId)).stage === 'draft') {
        await step(who.surveyor, claimId, { action: 'submit', dueOn: daysOn(30) });
      }
    }
    for (const person of [who.finance, who.representative, who.certifier, who.resident]) {
      for (const claimId of [id, other.id]) {
        const read403 = await call(person, 'GET', `${CLAIMS}/${claimId}/amount`);
        expect(read403.statusCode, read403.body).toBe(403);
        expect(read403.body).not.toContain(String(AMOUNT));
        expect((await setAmount(person, claimId, 1)).statusCode).toBe(403);
      }
    }
    const { rows } = await run(
      `select count(*)::int as n from audit_event where action = 'payment_claim.amount_refused'`,
    );
    expect(rows).toEqual([{ n: 16 }]);
  });

  it('does not exist, and neither does the claim, for another contractor', async () => {
    expect((await call(who.rival, 'GET', CLAIMS)).json<PaymentClaimList>().items).toEqual([]);
    for (const url of [`${CLAIMS}/${id}`, `${CLAIMS}/${id}/amount`]) {
      expect((await call(who.rival, 'GET', url)).statusCode).toBe(404);
    }
    expect((await setAmount(who.rival, id, 1)).statusCode).toBe(404);
    const theirs = await raise(who.rival, rivalContractId);
    expect((await call(who.surveyor, 'GET', `${CLAIMS}/${theirs.id}`)).statusCode).toBe(404);
  });

  it('is in no row of any table but its own, and row security gives that to no other', async () => {
    const { rows: tables } = await run(
      `select format('%I.%I', schemaname, tablename) as name from pg_tables
        where schemaname not in ('pg_catalog', 'information_schema')`,
    );
    const holding: string[] = [];
    for (const { name } of tables as { name: string }[]) {
      const { rows } = await run(
        `select 1 from ${name} t where t::text like '%' || $1 || '%' limit 1`,
        [String(AMOUNT)],
      );
      if (rows.length > 0) holding.push(name);
    }
    expect(holding).toEqual(['public.payment_claim_amount']);

    for (const person of [who.finance, who.certifier, who.rival]) {
      const seen = await database.withScope(
        { tenantId: TENANT, projectId: PROJECT, partyOrgId: person.organisationId },
        (tx) => tx.execute('select * from payment_claim_amount'),
      );
      expect(seen.rows).toEqual([]);
    }
  });

  it('gives the job that looks for due claims no amount and no other column', async () => {
    await expect(fixture.timerPool.query('select * from payment_claim_amount')).rejects.toThrow(
      'permission denied',
    );
    await expect(fixture.timerPool.query('select claim_no from payment_claim')).rejects.toThrow(
      'permission denied',
    );
    await expect(fixture.timerPool.query('select id from payment_claim_step')).rejects.toThrow(
      'permission denied',
    );
  });
});

describe('two people at one step', () => {
  it.each([0, 1, 2])('one takes it and the other is told it changed (round %i)', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    const { rowVersion } = await read(who.certifier, id);
    await browserOf(who.secondCertifier);
    const accept = (person: Person) =>
      call(person, 'POST', `${CLAIMS}/${id}/steps`, {
        body: { action: 'accept' },
        version: rowVersion,
      });

    const answers = await Promise.all([accept(who.certifier), accept(who.secondCertifier)]);

    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    expect((await read(who.surveyor, id)).steps).toHaveLength(3);
  });
});

describe('the notices of a step', () => {
  it('tell the company that must act, and everybody once it is paid', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    await deliverNotices();
    expect(await titlesFor(who.certifier, id)).toEqual(['commercial.claim_moved']);
    expect(await titlesFor(who.representative, id)).toEqual([]);

    // A new date leaves nobody new to act.
    const { rowVersion } = await read(who.surveyor, id);
    await call(who.surveyor, 'PUT', `${CLAIMS}/${id}/due-date`, {
      body: { dueOn: daysOn(40), note: 'Agreed.' },
      version: rowVersion,
    });
    await step(who.certifier, id, { action: 'accept' });
    await step(who.certifier, id, { action: 'certify' });
    await step(who.surveyor, id, { action: 'record_payment', paidOn: daysOn(0) });
    await deliverNotices();
    expect(await titlesFor(who.representative, id)).toEqual(['commercial.claim_paid']);
    expect(await titlesFor(who.certifier, id)).toEqual([
      'commercial.claim_moved',
      'commercial.claim_paid',
    ]);
    expect(await titlesFor(who.rival, id)).toEqual([]);
  });
});

describe('a due date', () => {
  it('moves off a day off, and its notices go out once before and once after', async () => {
    // The first Saturday at least three weeks on: the Monday after it is the next working day.
    const saturday = daysOn(21 + ((6 - new Date(daysOn(21)).getUTCDay() + 7) % 7));
    const { id } = await raise(who.surveyor, contractId);
    const sent = await step(who.surveyor, id, { action: 'submit', dueOn: saturday });
    const monday = new Date(Date.parse(saturday) + 2 * 86_400_000).toISOString().slice(0, 10);
    expect(sent.dueOn).toBe(monday);
    const until = Math.round((Date.parse(monday) - Date.parse(daysOn(0))) / 86_400_000);

    await remindOn(until - 8);
    await deliverNotices();
    expect(await titlesFor(who.representative, id)).toEqual([]);

    await remindOn(until - 7);
    await remindOn(until - 6);
    await deliverNotices();
    expect(await titlesFor(who.representative, id)).toEqual(['commercial.claim_due_soon']);

    await remindOn(until);
    await deliverNotices();
    expect(await titlesFor(who.representative, id)).toEqual(['commercial.claim_due_soon']);

    await remindOn(until + 1);
    await remindOn(until + 2);
    await deliverNotices();
    for (const person of [who.representative, who.finance, who.resident]) {
      expect((await titlesFor(person, id)).filter((key) => key.endsWith('late'))).toEqual([
        'commercial.claim_late',
      ]);
    }
    expect(await titlesFor(who.rival, id)).toEqual([]);
  });

  it('counts the days late in calendar days, and a new date gives new notices', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(-10) });
    const late = await read(who.certifier, id);
    expect(late.daysLate).toBeGreaterThanOrEqual(7);

    const { rowVersion } = await read(who.surveyor, id);
    const moved = await call(who.surveyor, 'PUT', `${CLAIMS}/${id}/due-date`, {
      body: { dueOn: daysOn(40), note: 'The certificate came late.' },
      version: rowVersion,
    });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json<PaymentClaimDetail>().daysLate).toBe(0);
    // Only the contractor moves it, and a note with money is refused.
    expect(
      (
        await call(who.certifier, 'PUT', `${CLAIMS}/${id}/due-date`, {
          body: { dueOn: daysOn(50), note: 'No.' },
          version: moved.json<PaymentClaimDetail>().rowVersion,
        })
      ).statusCode,
    ).toBe(403);
  });
});

describe('a person who lost their seat', () => {
  it('reads nothing and replays nothing', async () => {
    const key = randomUUID();
    const body = { contractId, periodFrom: '2026-12-01', periodTo: '2026-12-31' };
    const first = await call(who.leaver, 'POST', CLAIMS, { body, key });
    expect(first.statusCode, first.body).toBe(201);
    const { id } = first.json<PaymentClaimDetail>();
    await setAmount(who.leaver, id, AMOUNT);

    await run(`update project_members set deleted_at = now() where user_id = $1`, [
      who.leaver.userId,
    ]);

    for (const url of [CLAIMS, `${CLAIMS}/${id}`, `${CLAIMS}/${id}/amount`]) {
      const response = await call(who.leaver, 'GET', url);
      expect([403, 404]).toContain(response.statusCode);
      expect(response.body).not.toContain(String(AMOUNT));
    }
    const replay = await call(who.leaver, 'POST', CLAIMS, { body, key });
    expect([403, 404]).toContain(replay.statusCode);
  });
});

describe('a company that joins the project', () => {
  it('is granted the claims already raised, and reads no amount of them', async () => {
    const people = seatsOn(run, TENANT);
    const joiner = await people.seat(PROJECT);
    await company(joiner, 'supervision_consultant', 'resident_engineer', 'Latecomer');
    expect((await call(joiner, 'GET', CLAIMS)).json<PaymentClaimList>().items).toEqual([]);
    const theirs = await raise(who.rival, rivalContractId);
    await step(who.rival, theirs.id, { action: 'submit', dueOn: daysOn(30) });

    await announceActivation(joiner);

    const { items } = (await call(joiner, 'GET', CLAIMS)).json<PaymentClaimList>();
    expect(new Set(items.map((claim) => claim.contractId))).toEqual(
      new Set([contractId, rivalContractId]),
    );
    expect((await call(joiner, 'GET', `${CLAIMS}/${items[0]?.id ?? ''}/amount`)).statusCode).toBe(
      403,
    );
  });
});

describe('a draft', () => {
  it('stays inside the contractor until it is submitted', async () => {
    const { id } = await raise(who.surveyor, contractId);
    for (const person of [who.representative, who.certifier, who.finance]) {
      expect((await call(person, 'GET', `${CLAIMS}/${id}`)).statusCode).toBe(404);
    }
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    expect((await read(who.representative, id)).stage).toBe('submitted');
  });
});

describe('the words and names on a claim', () => {
  const priced = 'They still owe AED 12,000 for it.';

  it('takes no amount in the note of a step or of a new date', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    const { rowVersion } = await read(who.certifier, id);
    const returned = await call(who.certifier, 'POST', `${CLAIMS}/${id}/steps`, {
      body: { action: 'return', note: priced },
      version: rowVersion,
    });
    const moved = await call(who.surveyor, 'PUT', `${CLAIMS}/${id}/due-date`, {
      body: { dueOn: daysOn(40), note: priced },
      version: rowVersion,
    });
    for (const response of [returned, moved]) {
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    }
    expect((await read(who.certifier, id)).steps).toHaveLength(2);
  });

  it('name the person to their own company and only the company to everybody else', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    await step(who.certifier, id, { action: 'accept' });

    const names = async (person: Person) =>
      (await read(person, id)).steps.map((one) => [one.organisationName, one.userName]);
    expect(await names(who.surveyor)).toEqual([
      ['Ironbark', 'Person'],
      ['Ironbark', 'Person'],
      ['Keystone', null],
    ]);
    expect(await names(who.representative)).toEqual([
      ['Ironbark', null],
      ['Ironbark', null],
      ['Keystone', null],
    ]);
    expect((await names(who.resident)).at(-1)).toEqual(['Keystone', 'Person']);
  });
});

describe('a suspended contractor', () => {
  it('has its late claim told by the employer, and passes its claims on when it is back', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(3) });
    await suspend(who.surveyor);
    const people = seatsOn(run, TENANT);
    const joiner = await people.seat(PROJECT);
    await company(joiner, 'supervision_consultant', 'resident_engineer', 'Arrived meanwhile');
    await announceActivation(joiner);
    expect((await call(joiner, 'GET', `${CLAIMS}/${id}`)).statusCode).toBe(404);

    await remindOn(10);
    await deliverNotices();
    expect(await titlesFor(who.representative, id)).toContain('commercial.claim_late');

    await activate(who.surveyor);
    expect((await read(joiner, id)).stage).toBe('submitted');
  });

  it('holds up no claim behind one the job cannot act for', async () => {
    const stuck = await raise(who.rival, rivalContractId);
    await step(who.rival, stuck.id, { action: 'submit', dueOn: daysOn(1) });
    const behind = await raise(who.surveyor, contractId);
    await step(who.surveyor, behind.id, { action: 'submit', dueOn: daysOn(2) });
    // Neither the claimant nor the employer can write for the first one.
    await suspend(who.rival);
    await suspend(who.finance);
    await run(
      `update payment_claim set stage = 'paid', paid_on = current_date where id not in ($1, $2)`,
      [stuck.id, behind.id],
    );
    await suspend(who.surveyor);
    await remindOn(10);
    await activate(who.surveyor);
    await remindOn(10, 1);
    const { rows } = await run(
      `select claim_id from payment_claim_notice where claim_id in ($1, $2)`,
      [stuck.id, behind.id],
    );
    expect(rows).toEqual([{ claim_id: behind.id }]);
    await activate(who.finance);
    await activate(who.rival);
  });
});

describe('a failure while the amount is written', () => {
  it('says nothing of the amount, to the caller or to the log', async () => {
    const { id } = await raise(who.surveyor, contractId);
    await run(`create function refuse_amount() returns trigger language plpgsql as
      $$ begin raise exception 'failing row holds %', new.amount_minor; end $$`);
    await run(`create trigger refuse_amount before insert or update on payment_claim_amount
      for each row execute function refuse_amount()`);
    logLines.length = 0;
    try {
      const response = await setAmount(who.surveyor, id, AMOUNT);
      expect(response.statusCode).toBe(500);
      expect(response.body).not.toContain(String(AMOUNT));
    } finally {
      await run(`drop trigger refuse_amount on payment_claim_amount`);
      await run(`drop function refuse_amount()`);
    }
    expect(logLines.join('')).toContain('could not be stored');
    expect(logLines.join('')).not.toContain(String(AMOUNT));
  });
});

describe('the claim status widget (W14)', () => {
  /** The card of the person, or why there is none. */
  async function card(person: Person): Promise<ClaimStatusWidget | 'not offered'> {
    const response = await call(person, 'GET', `${BASE}/widgets/W14/data`);
    if (response.statusCode === 404) return 'not offered';
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).not.toContain(String(AMOUNT));
    const data = response.json<WidgetData>();
    if (data.status !== 'ready') throw new Error(`W14 answers ${data.status}`);
    return data.data as unknown as ClaimStatusWidget;
  }
  const offered = async (person: Person): Promise<ClaimStatusWidget> => {
    const found = await card(person);
    if (found === 'not offered') throw new Error('W14 is not offered');
    return found;
  };
  /** What the register lists to this person that still waits to be paid. */
  const unpaid = async (person: Person): Promise<readonly PaymentClaim[]> => {
    const list = (await call(person, 'GET', CLAIMS)).json<PaymentClaimList>();
    return list.items.filter((claim) => claim.stage !== 'paid');
  };

  let lateId: string;

  beforeAll(async () => {
    const { id } = await raise(who.surveyor, contractId);
    await step(who.surveyor, id, { action: 'submit', dueOn: daysOn(30) });
    // Late, and of an older period than the rest: the register's own order would put it last.
    await run(
      `update payment_claim set due_on = $2, period_from = '2025-01-01', period_to = '2025-01-31'
        where id = $1`,
      [id, daysOn(-10)],
    );
    lateId = id;
    // More than a card holds.
    for (let n = 0; n < 5; n += 1) await raise(who.surveyor, contractId);
  });

  it('says that there are more than it shows', async () => {
    expect((await unpaid(who.surveyor)).length).toBeGreaterThan(5);
    expect(await offered(who.surveyor)).toMatchObject({ hasMore: true });
  });

  it.each(['finance', 'representative', 'certifier', 'resident', 'surveyor', 'rival'] as const)(
    'shows the %s only claims of their register',
    async (name) => {
      const mine = await unpaid(who[name]);
      const shown = await offered(who[name]);

      expect(shown.items).toHaveLength(Math.min(mine.length, 5));
      expect(mine.map((claim) => claim.id)).toEqual(
        expect.arrayContaining(shown.items.map((item) => item.claimId)),
      );
      expect(shown.hasMore).toBe(mine.length > 5);
    },
  );

  it('shows another contractor nothing of this one', async () => {
    const theirs = (await offered(who.rival)).items;

    expect(theirs.map((item) => item.contractorName).filter((name) => name !== 'Rival')).toEqual(
      [],
    );
  });

  it('puts the latest first and says who holds it', async () => {
    const [first] = (await offered(who.certifier)).items;

    expect(first).toMatchObject({
      claimId: lateId,
      contractorName: 'Ironbark',
      holderName: 'Keystone',
      stage: 'submitted',
      daysLate: 10,
      link: `/projects/${PROJECT}/payment-claims/${lateId}`,
    });
  });

  it('shows a consultant with no place on the contract what their register shows', async () => {
    const theirs = await unpaid(who.otherConsultant);
    const shown = await offered(who.otherConsultant);

    expect(shown.items).toHaveLength(Math.min(theirs.length, 5));
    expect(theirs.map((claim) => claim.id)).toEqual(
      expect.arrayContaining(shown.items.map((item) => item.claimId)),
    );
  });

  it('is not offered to a person whose role reads no claim', async () => {
    const engineer = await seatsOn(run, TENANT).colleague(PROJECT, who.surveyor, 'site_engineer');

    expect((await call(engineer, 'GET', CLAIMS)).statusCode).toBe(403);
    expect(await card(engineer)).toBe('not offered');
  });

  it.each([
    ['no limit', '{"disciplines": "all", "locations": "all"}'],
    ['a discipline', '{"disciplines": ["MEC"], "locations": "all"}'],
    ['a place', `{"disciplines": "all", "locations": ["${randomUUID()}"]}`],
  ])('answers as the register does for a seat with %s', async (label, conditions) => {
    const person = await seatsOn(run, TENANT).colleague(PROJECT, who.certifier, 'certifier');
    await run(
      `update project_member_roles set abac_conditions = $2
        where project_member_id = (select id from project_members where user_id = $1)`,
      [person.userId, conditions],
    );

    const register = (await call(person, 'GET', CLAIMS)).statusCode;
    const shown = await card(person);

    if (label === 'no limit') expect(register).toBe(200);
    expect(shown === 'not offered').toBe(register !== 200);
  });

  it('finds the latest claim however many newer ones are unpaid', async () => {
    await run(
      `with made as (
         insert into payment_claim (id, tenant_id, project_id, contract_id, owner_org_id, claim_no,
           period_from, period_to, created_by)
         select gen_random_uuid(), tenant_id, project_id, contract_id, owner_org_id, 2000 + n,
           '2027-01-01', '2027-01-31', created_by
           from payment_claim, generate_series(1, 200) n where id = $1
         returning id, tenant_id, project_id, owner_org_id)
       insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       select tenant_id, project_id, 'payment_claim', id, owner_org_id, 'originator', owner_org_id
         from made`,
      [lateId],
    );

    const [first] = (await offered(who.surveyor)).items;

    expect(first?.claimId).toBe(lateId);
    await run(`update payment_claim set stage = 'paid', paid_on = current_date
      where claim_no >= 2000`);
  });

  it('drops a claim once it is paid', async () => {
    await run(`update payment_claim set stage = 'paid', paid_on = current_date where id = $1`, [
      lateId,
    ]);

    const ids = (await offered(who.certifier)).items.map((item) => item.claimId);

    expect(ids).not.toContain(lateId);
  });
});

describe('a list too long to show', () => {
  it('puts the unpaid first and says that it is cut', async () => {
    await run(`update payment_claim set stage = 'paid', paid_on = current_date`);
    const { id } = await raise(who.surveyor, contractId);
    await run(
      `with made as (
         insert into payment_claim (id, tenant_id, project_id, contract_id, owner_org_id, claim_no,
           period_from, period_to, stage, paid_on, created_by)
         select gen_random_uuid(), tenant_id, project_id, contract_id, owner_org_id, 1000 + n,
           '2027-01-01', '2027-01-31', 'paid', current_date, created_by
           from payment_claim, generate_series(1, 200) n where id = $1
         returning id, tenant_id, project_id, owner_org_id)
       insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       select tenant_id, project_id, 'payment_claim', id, owner_org_id, 'originator', owner_org_id
         from made`,
      [id],
    );

    const list = (await call(who.surveyor, 'GET', CLAIMS)).json<PaymentClaimList>();
    expect(list.items).toHaveLength(200);
    expect(list.truncated).toBe(true);
    // Its period is older than all the paid ones, and it is still the first.
    expect(list.items[0]?.id).toBe(id);
  });
});

describe('the claim list as a file', () => {
  const ask = (person: Person, body: object = {}) =>
    call(person, 'POST', `${BASE}/exports`, {
      body: { dataset: 'payment-claims', format: 'xlsx', locale: 'en', ...body },
    });

  const exported = async (person: Person): Promise<string[][]> => {
    const response = await ask(person);
    expect(response.statusCode, response.body).toBe(202);
    const { id } = response.json<ExportJob>();
    await exporter.run(database, id);
    return rowsOf(exporter.file(id));
  };

  it('holds the claims the company sees on screen, and no amount', async () => {
    const { id } = await raise(who.surveyor, contractId);
    expect((await setAmount(who.surveyor, id, AMOUNT)).statusCode).toBe(204);
    const shown = (await call(who.surveyor, 'GET', CLAIMS)).json<PaymentClaimList>().items;

    const rows = await exported(who.surveyor);
    // The client's finance may export claims and may not know an amount (L-062).
    const clientRows = await exported(who.finance);

    // The screen shows the first 200; the file is the whole list.
    const { rows: own } = await run(
      `select count(*)::int as n from payment_claim where owner_org_id = $1`,
      [who.surveyor.organisationId],
    );
    const [held] = own as { n: number }[];
    expect(rows).toHaveLength((held?.n ?? 0) + 1);
    expect(shown.length).toBeLessThan(rows.length);
    expect(new Set(rows.slice(1).map((row) => row[2]))).toEqual(new Set(['Ironbark']));
    expect(clientRows.length).toBeGreaterThan(1);
    expect(clientRows[0]).toEqual(rows[0]);
    for (const row of [...rows, ...clientRows]) {
      expect(row.join(' ').replace(/[,\s]/g, '')).not.toMatch(
        new RegExp(`${String(AMOUNT)}|${String(AMOUNT / 100)}`),
      );
    }
  });

  it('gives another contractor its own claims only', async () => {
    const rows = await exported(who.rival);

    expect(new Set(rows.slice(1).map((row) => row[2]))).toEqual(new Set(['Rival']));
  });

  it('is refused to whoever may not export claims, and leaves no job behind', async () => {
    const jobs = async (): Promise<unknown[]> => {
      const { rows } = await run(`select count(*)::int as n from document_export_jobs`);
      return rows as unknown[];
    };
    const before = await jobs();

    const answers: Record<string, number> = {};
    for (const name of ['representative', 'certifier', 'resident'] as const) {
      answers[name] = (await ask(who[name])).statusCode;
    }
    expect(answers).toEqual({ representative: 403, certifier: 403, resident: 403 });
    expect(await jobs()).toEqual(before);
  });

  it('makes no file rather than one that leaves claims out', async () => {
    const { id } = (await ask(who.surveyor)).json<ExportJob>();

    await expect(exporter.run(database, id, 1)).rejects.toThrow();

    const { rows } = await run(`select failure_code from document_export_jobs where id = $1`, [id]);
    expect(rows).toEqual([{ failure_code: 'DOCGEN_EXPORT_TOO_LARGE' }]);
  });

  it('takes no filter, for the screen has none', async () => {
    const response = await ask(who.surveyor, { filters: { stage: 'paid' } });

    expect(response.statusCode, response.body).toBe(422);
  });
});
