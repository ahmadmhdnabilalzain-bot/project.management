/**
 * Site stock (L61-DELIV), with real sessions: a received line waits for its material inspection,
 * the consultant's decision takes the goods into stock or quarantines them, and only the company
 * that keeps the record issues or corrects the stock.
 */
import {
  type Delivery,
  deliverySchema,
  inspectionChoiceListSchema,
  type InspectionDetail,
  inspectionDetailSchema,
  type StockBalance,
  stockBalanceListSchema,
  stockBalanceSchema,
  stockLedgerSchema,
  notificationListSchema,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { meetingNoticeDelivery } from './support/meeting-notices.js';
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
const ITEMS = ['brand_matches', 'model_matches', 'batch_matches', 'no_damage', 'papers'];

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let manager: Person;
let storekeeper: Person;
let consultant: Person;
let client: Person;
let rival: Person;
let activity: string;
let place: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

/** One sign-in per person: signing in is rate limited. */
const sessions = new Map<string, Promise<Browser>>();
function as(person: Person): Promise<Browser> {
  let session = sessions.get(person.userId);
  if (session === undefined) {
    const browser = new Browser(app);
    session = browser.signIn(person.subject).then(() => browser);
    sessions.set(person.userId, session);
  }
  return session;
}

const unlimited = (person: Person, role: string) =>
  run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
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
  await unlimited(person, role);
  return person;
}

async function send(
  person: Person,
  method: 'POST' | 'PUT' | 'PATCH',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    'idempotency-key': `"${key}"`,
    ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
  };
  return (await as(person)).request(method, `${BASE}${url}`, headers, undefined, body);
}

const get = async (person: Person, url: string) => (await as(person)).request('GET', BASE + url);
const code = (response: { body: string }) => (JSON.parse(response.body) as { code: string }).code;

async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return got;
}

async function node(table: 'wbs_nodes' | 'location_nodes', type: string, name: string) {
  const { rows } = await run(
    `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, $3, $4, $4, '/' || $4, 0, $5, $5) returning id`,
    [TENANT, PROJECT, type, name, manager.userId],
  );
  return (rows[0] as { id: string }).id;
}

let submittals = 0;

/** An approved material submittal of the contractor, held by it. Each test has its own. */
async function material(): Promise<string> {
  const id = randomUUID();
  const revision = randomUUID();
  const by = [TENANT, PROJECT, manager.organisationId, manager.userId];
  submittals += 1;
  // One transaction: the database asks at its end that a record has its originator grant.
  const connection = await fixture.adminPool.connect();
  try {
    await connection.query('begin');
    await connection.query(
      `insert into submittals (tenant_id, project_id, owner_org_id, created_by, updated_by, id, kind,
         ref, handler_user_id) values ($1, $2, $3, $4, $4, $5, 'mas', $6, $4)`,
      [...by, id, `SUB-${String(submittals)}`],
    );
    await connection.query(
      `insert into submittal_revisions (tenant_id, project_id, owner_org_id, created_by, updated_by,
         id, submittal_id, revision_no, state, title_en)
       values ($1, $2, $3, $4, $4, $5, $6, 1, 'approved', 'Rebar')`,
      [...by, revision, id],
    );
    for (const [type, subject] of [
      ['submittal', id],
      ['submittal_revision', revision],
    ]) {
      await connection.query(
        `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
           grant_role, granted_by_org_id) values ($1, $2, $3, $4, $5, 'originator', $5)`,
        [TENANT, PROJECT, type, subject, manager.organisationId],
      );
    }
    await connection.query('commit');
  } finally {
    // Destroyed, so a transaction that failed half-way does not go back to the pool.
    connection.release(true);
  }
  return id;
}

async function read(person: Person, id: string): Promise<Delivery> {
  const response = await ok(get(person, `/deliveries/${id}`));
  return deliverySchema.strict().parse(JSON.parse(response.body));
}

/** A delivery of one line, received with a photo of its note. */
async function received(materialId: string | null, qty = 1000, uom = 'kg'): Promise<Delivery> {
  const line = {
    description: 'Rebar 16 mm',
    uom,
    expectedQty: qty,
    ...(materialId === null ? {} : { materialSubmittalId: materialId }),
  };
  const body = { supplierName: 'Gulf Steel', wbsNodeId: activity, expectedOn: '2099-03-01' };
  const made = await ok(send(storekeeper, 'POST', '/deliveries', { ...body, lines: [line] }), 201);
  const delivery = deliverySchema.parse(JSON.parse(made.body));
  await run(
    `insert into attachments (tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, 'delivery', $3, $4, 'note.jpg', 'image/jpeg', 100, 'clean', $5)`,
    [TENANT, PROJECT, delivery.id, storekeeper.userId, `${TENANT}/${randomUUID()}`],
  );
  const lines = delivery.lines.map(({ id }) => ({ lineId: id, receivedQty: qty }));
  await ok(
    send(storekeeper, 'POST', `/deliveries/${delivery.id}/receive`, { lines }, delivery.rowVersion),
  );
  return read(storekeeper, delivery.id);
}

const inspection = async (person: Person, id: string): Promise<InspectionDetail> => {
  const response = await ok(get(person, `/material-inspections/${id}`));
  return inspectionDetailSchema.parse(JSON.parse(response.body));
};

const act = async (
  person: Person,
  id: string,
  path: string,
  body: object,
  method: 'POST' | 'PUT' | 'PATCH' = 'POST',
) => {
  const { rowVersion } = await inspection(person, id);
  return ok(send(person, method, `/material-inspections/${id}${path}`, body, rowVersion));
};

const answers = {
  items: ITEMS.map((itemKey) => ({ itemKey, answer: 'yes' })),
};

const materialOf = (materialId: string | null, quantity: number) => ({
  ...(materialId === null
    ? { noMasReason: 'Sand needs no material submittal.' }
    : { materialSubmittalId: materialId }),
  brand: 'Al Noor',
  quantity,
  uom: 'kg',
  damageFound: false,
});

async function draftOf(materialId: string | null, quantity = 1000): Promise<string> {
  const made = await ok(
    send(storekeeper, 'POST', '/material-inspections', {
      disciplineCode: 'civil',
      wbsNodeId: activity,
      locationNodeId: place,
      noItpReason: 'No plan point covers this delivery.',
      lang: 'en',
      material: materialOf(materialId, quantity),
    }),
    201,
  );
  return (JSON.parse(made.body) as { id: string }).id;
}

/** Sends a draft and has the consultant accept the time and answer the checklist. */
async function present(id: string): Promise<void> {
  await act(storekeeper, id, '/checklist', answers, 'PUT');
  await act(storekeeper, id, '/submit', SLOT);
  await act(consultant, id, '/slots', { action: 'accept' });
  await act(consultant, id, '/checklist', answers, 'PUT');
}

/** A material inspection ready for the consultant's decision. */
async function inspectionOf(materialId: string | null, quantity = 1000): Promise<string> {
  const id = await draftOf(materialId, quantity);
  await present(id);
  return id;
}

async function decide(id: string, outcome: 'approved' | 'rejected') {
  const { openStep } = await inspection(consultant, id);
  if (openStep === null) throw new Error('No open step for the inspector.');
  const url = `/workflow/steps/${openStep.stepId}/decisions`;
  const comment = outcome === 'rejected' ? { comment: 'Rusted bars.' } : {};
  await ok(send(consultant, 'POST', url, { outcome, ...comment }, openStep.rowVersion));
}

const line = (delivery: Delivery) => {
  const [first] = delivery.lines;
  if (first === undefined) throw new Error('A delivery has a line.');
  return first;
};
const lineUrl = (delivery: Delivery) => `/deliveries/${delivery.id}/lines/${line(delivery).id}`;

const link = async (delivery: Delivery, inspectionId: string, who: Person = storekeeper) => {
  const { rowVersion } = await read(who, delivery.id);
  return send(who, 'PUT', `${lineUrl(delivery)}/inspection`, { inspectionId }, rowVersion);
};

const name = async (delivery: Delivery, materialId: string, who: Person = storekeeper) => {
  const { rowVersion } = await read(who, delivery.id);
  const body = { materialSubmittalId: materialId };
  return send(who, 'PUT', `${lineUrl(delivery)}/material`, body, rowVersion);
};

async function balances(person: Person): Promise<StockBalance[]> {
  const response = await ok(get(person, '/site-stock'));
  return stockBalanceListSchema.parse(JSON.parse(response.body)).items;
}

/** The balance of the material of the delivery's line, told apart by its submittal's number. */
async function balanceOf(delivery: Delivery, person: Person = storekeeper): Promise<StockBalance> {
  const ref = line(delivery).material?.submittal?.ref;
  const found = (await balances(person)).find((one) => one.material?.ref === ref);
  if (found === undefined) throw new Error(`No balance of ${String(ref)}.`);
  return found;
}

/** A received and approved delivery: `qty` on hand. */
async function inStock(qty = 1000): Promise<StockBalance> {
  const materialId = await material();
  const delivery = await received(materialId, qty);
  const mir = await inspectionOf(materialId, qty);
  await ok(link(delivery, mir));
  await decide(mir, 'approved');
  return balanceOf(delivery);
}

const movements = async (person: Person, id: string) => {
  const response = await ok(get(person, `/site-stock/${id}/ledger`));
  return stockLedgerSchema.parse(JSON.parse(response.body)).items;
};

const issue = (balance: StockBalance, quantity: number, who = storekeeper, key?: string) =>
  send(
    who,
    'POST',
    `/site-stock/${balance.id}/issue`,
    { quantity, wbsNodeId: activity },
    undefined,
    key,
  );

const adjust = (balance: StockBalance, delta: number, reason = 'Recount at the yard') =>
  send(storekeeper, 'POST', `/site-stock/${balance.id}/adjust`, {
    delta,
    kind: 'count_correction',
    reason,
  });

const current = async (balance: StockBalance): Promise<StockBalance> => {
  const response = await ok(get(storekeeper, `/site-stock/${balance.id}`));
  return stockBalanceSchema.parse(JSON.parse(response.body));
};

const waitingOnLocks = async () => {
  const { rows } = await run(
    `select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock'`,
  );
  return (rows[0] as { n: number }).n;
};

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
  storekeeper = await seatsOn(run, TENANT).colleague(PROJECT, manager, 'storekeeper');
  await unlimited(storekeeper, 'storekeeper');
  consultant = await company('lead_consultant', 'resident_engineer');
  client = await company('developer', 'developer_representative');
  rival = await company('enabling_contractor', 'project_manager');
  app = await startAuthApp({}, undefined, database);
  const root = await node('wbs_nodes', 'project', 'P');
  const { rows } = await run(
    `insert into wbs_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path,
       depth, created_by, updated_by)
     values ($1, $2, $3, 'package', 'W1', 'W1', '/P/W1', 1, $4, $4) returning id`,
    [TENANT, PROJECT, root, manager.userId],
  );
  activity = (rows[0] as { id: string }).id;
  place = await node('location_nodes', 'building', 'B1');
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a received line', () => {
  it('waits for its inspection, and its approval takes the goods into stock', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    expect(await balanceOf(delivery)).toMatchObject({
      onHand: 0,
      awaitingInspection: 1000,
      quarantined: 0,
    });

    const mir = await inspectionOf(materialId);
    const choices = await ok(get(storekeeper, `${lineUrl(delivery)}/inspection-choices`));
    expect(inspectionChoiceListSchema.parse(JSON.parse(choices.body)).items).toEqual([
      expect.objectContaining({ id: mir, result: 'open' }),
    ]);
    await ok(link(delivery, mir));
    expect((await read(storekeeper, delivery.id)).canInspect).toBe(true);
    expect((await read(consultant, delivery.id)).canInspect).toBe(false);
    expect(line(await read(storekeeper, delivery.id))).toMatchObject({
      state: 'awaiting_inspection',
      inspection: { id: mir, result: 'open' },
    });

    await decide(mir, 'approved');
    expect(line(await read(consultant, delivery.id)).state).toBe('accepted');
    const balance = await balanceOf(delivery);
    expect(balance).toMatchObject({ onHand: 1000, awaitingInspection: 0, canIssue: true });
    expect(await movements(storekeeper, balance.id)).toEqual([
      expect.objectContaining({ type: 'receipt', quantity: 1000 }),
    ]);
  });

  it('is quarantined when rejected, never issued, and then returned', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await inspectionOf(materialId);
    await ok(link(delivery, mir));
    const early = await read(storekeeper, delivery.id);
    const dispose = { disposition: 'returned', reason: 'Back to the supplier' };
    const refused = await send(
      storekeeper,
      'POST',
      `${lineUrl(delivery)}/dispose`,
      dispose,
      early.rowVersion,
    );
    expect(code(refused)).toBe('LINE_NOT_QUARANTINED');

    await decide(mir, 'rejected');
    const balance = await balanceOf(delivery);
    expect(balance).toMatchObject({ onHand: 0, quarantined: 1000, awaitingInspection: 0 });
    expect(code(await issue(balance, 1))).toBe('STOCK_INSUFFICIENT');

    const now = await read(storekeeper, delivery.id);
    expect(line(now).state).toBe('quarantined');
    await ok(send(storekeeper, 'POST', `${lineUrl(delivery)}/dispose`, dispose, now.rowVersion));
    expect(line(await read(storekeeper, delivery.id)).state).toBe('returned');
    expect((await current(balance)).quarantined).toBe(0);
  });

  it('takes only an inspection of the same material and quantity, once', async () => {
    const materialId = await material();
    const first = await received(materialId);
    const second = await received(materialId);
    const other = await inspectionOf(materialId, 999);
    expect(code(await link(first, other))).toBe('INSPECTION_DOES_NOT_COVER');
    expect(code(await link(first, randomUUID()))).toBe('REFERENCE_INVALID');

    const mir = await inspectionOf(materialId);
    await ok(link(first, mir));
    expect(code(await link(second, mir))).toBe('INSPECTION_DOES_NOT_COVER');
  });

  it('that failed is cleared only by an inspection raised after it failed', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    const passedEarlier = await inspectionOf(materialId);
    await decide(passedEarlier, 'approved');
    const failing = await inspectionOf(materialId);
    await ok(link(delivery, failing));
    await decide(failing, 'rejected');

    expect(code(await link(delivery, passedEarlier))).toBe('INSPECTION_DOES_NOT_COVER');
    const again = await inspectionOf(materialId);
    const choices = await ok(get(storekeeper, `${lineUrl(delivery)}/inspection-choices`));
    const offered = inspectionChoiceListSchema.parse(JSON.parse(choices.body)).items;
    expect(offered.map((one) => one.id)).toEqual([again]);
    await ok(link(delivery, again));
    await decide(again, 'approved');
    expect(line(await read(storekeeper, delivery.id)).state).toBe('accepted');
  });

  it('is released when its inspection changed to other goods after the link', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await draftOf(materialId);
    await ok(link(delivery, mir));
    await act(storekeeper, mir, '', { material: materialOf(materialId, 5) }, 'PATCH');
    await present(mir);
    await decide(mir, 'approved');
    expect(line(await read(storekeeper, delivery.id))).toMatchObject({
      state: 'received',
      inspection: null,
    });
    expect((await balanceOf(delivery)).onHand).toBe(0);
  });

  it('is quarantined by a rejection even when its inspection changed after the link', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await draftOf(materialId);
    await ok(link(delivery, mir));
    await act(storekeeper, mir, '', { material: materialOf(materialId, 5) }, 'PATCH');
    await present(mir);
    await decide(mir, 'rejected');
    expect(line(await read(storekeeper, delivery.id)).state).toBe('quarantined');
  });

  it('shows and takes an inspection only for who may see it', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await inspectionOf(materialId);
    await ok(link(delivery, mir));
    // A storekeeper of another trade: the delivery is theirs to read, the inspection is not.
    const narrow = await seatsOn(run, TENANT).colleague(PROJECT, manager, 'storekeeper');
    await run(
      `update project_member_roles set role_key = 'storekeeper',
         abac_conditions = '{"disciplines":["mechanical"],"locations":"all"}'
       where project_member_id in (select id from project_members where user_id = $1)`,
      [narrow.userId],
    );
    expect(line(await read(narrow, delivery.id)).inspection).toBeNull();
    expect(line(await read(storekeeper, delivery.id)).inspection?.id).toBe(mir);

    const second = await received(materialId);
    const other = await inspectionOf(materialId);
    const choices = await ok(get(narrow, `${lineUrl(second)}/inspection-choices`));
    expect(inspectionChoiceListSchema.parse(JSON.parse(choices.body)).items).toEqual([]);
    expect(code(await link(second, other, narrow))).toBe('REFERENCE_INVALID');
  });

  it('takes a result that was given before the link', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await inspectionOf(materialId);
    await decide(mir, 'approved');
    await ok(link(delivery, mir));
    expect(line(await read(storekeeper, delivery.id)).state).toBe('accepted');
    expect((await balanceOf(delivery)).onHand).toBe(1000);
  });

  it('with no approved material is inspected and never becomes stock', async () => {
    const before = (await balances(storekeeper)).length;
    const delivery = await received(null, 40);
    const mir = await inspectionOf(null, 40);
    await ok(link(delivery, mir));
    await decide(mir, 'approved');
    expect(line(await read(storekeeper, delivery.id)).state).toBe('inspected_unlinked');
    expect(await balances(storekeeper)).toHaveLength(before);
  });

  it('is refused at receipt in another unit than its material is kept in', async () => {
    const materialId = await material();
    await received(materialId);
    await expect(received(materialId, 5, 'ton')).rejects.toThrow('STOCK_UNIT_MISMATCH');
  });

  it('is linked by the company that recorded it and by no other', async () => {
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await inspectionOf(materialId);
    const { rowVersion } = await read(storekeeper, delivery.id);
    const url = `${lineUrl(delivery)}/inspection`;
    const body = { inspectionId: mir };
    expect((await send(consultant, 'PUT', url, body, rowVersion)).statusCode).toBe(403);
    expect((await send(client, 'PUT', url, body, rowVersion)).statusCode).toBe(403);
    expect((await send(rival, 'PUT', url, body, rowVersion)).statusCode).toBe(404);
    expect((await send(storekeeper, 'PUT', url, body, rowVersion - 1)).statusCode).toBe(409);
  });
});

describe('goods that fail inspection', () => {
  const TITLE = 'Goods failed inspection';
  const told = async (person: Person) => {
    const response = await (await as(person)).request('GET', '/api/v1/me/notifications');
    const { data } = notificationListSchema.parse(response.json());
    return data.filter((item) => item.title === TITLE);
  };

  it('are told to the person who recorded the delivery, with a link to it', async () => {
    const deliver = meetingNoticeDelivery(fixture, database, TENANT, PROJECT, 'delivery');
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await inspectionOf(materialId);
    await ok(link(delivery, mir));
    await decide(mir, 'rejected');
    await deliver();

    const notices = await told(storekeeper);
    expect(notices.map((notice) => notice.record)).toContainEqual(
      expect.objectContaining({
        reference: delivery.ref,
        deepLink: `/projects/${PROJECT}/deliveries/${delivery.id}`,
      }),
    );
    for (const other of [consultant, client, rival]) expect(await told(other)).toEqual([]);
  });

  /** A delivery whose inspection is rejected; `before` runs between receipt and decision. */
  async function rejected(
    before: (delivery: Delivery) => Promise<unknown>,
    linker: Person = storekeeper,
  ) {
    const deliver = meetingNoticeDelivery(fixture, database, TENANT, PROJECT, 'delivery');
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await inspectionOf(materialId);
    await before(delivery);
    await ok(link(delivery, mir, linker));
    await decide(mir, 'rejected');
    await deliver();
    const { rows } = await run('select recipient_user_id from notification where record_id = $1', [
      delivery.id,
    ]);
    return rows.map((row: { recipient_user_id: string }) => row.recipient_user_id);
  }
  const recordedBy = (delivery: Delivery, person: Person) =>
    run('update deliveries set created_by = $2 where id = $1', [delivery.id, person.userId]);

  it('tell nobody when the recorder linked the rejected inspection', async () => {
    const deliver = meetingNoticeDelivery(fixture, database, TENANT, PROJECT, 'delivery');
    const materialId = await material();
    const delivery = await received(materialId);
    const mir = await inspectionOf(materialId);
    await decide(mir, 'rejected');
    await ok(link(delivery, mir));
    await deliver();
    const { rows } = await run('select id from notification where record_id = $1', [delivery.id]);
    expect(rows).toEqual([]);
  });

  it('tell nobody of another company, whatever the record says of its recorder', async () => {
    expect(await rejected((delivery) => recordedBy(delivery, client))).toEqual([]);
  });

  it('tell nobody who no longer reads deliveries', async () => {
    try {
      const told = await rejected(
        () => unlimited(storekeeper, 'quantity_surveyor'),
        manager, // The recorder may no longer link, so a colleague does.
      );
      expect(told).toEqual([]);
    } finally {
      await unlimited(storekeeper, 'storekeeper');
    }
  });
});

describe('a line received without an approved material', () => {
  it('takes one later, and then its inspection takes the goods into stock', async () => {
    const materialId = await material();
    const delivery = await received(null);
    await ok(name(delivery, materialId));
    const named = line(await read(storekeeper, delivery.id));
    expect([named.state, named.material?.submittal?.id]).toEqual(['received', materialId]);

    const mir = await inspectionOf(materialId);
    await ok(link(delivery, mir));
    await decide(mir, 'approved');
    const after = await read(storekeeper, delivery.id);
    expect(line(after).state).toBe('accepted');
    expect((await balanceOf(after)).onHand).toBe(1000);
  });

  it('that was already inspected goes into stock when the material is named', async () => {
    const materialId = await material();
    const delivery = await received(null, 40);
    const mir = await inspectionOf(null, 40);
    await ok(link(delivery, mir));
    await decide(mir, 'approved');
    await ok(name(delivery, materialId));
    const after = await read(storekeeper, delivery.id);
    expect(line(after).state).toBe('accepted');
    expect((await balanceOf(after)).onHand).toBe(40);
  });

  it('takes no material kept in another unit, which its approval could not add', async () => {
    const materialId = await material();
    await received(materialId);
    const delivery = await received(null, 5, 'ton');
    expect(code(await name(delivery, materialId))).toBe('STOCK_UNIT_MISMATCH');
    expect(line(await read(storekeeper, delivery.id)).material).toBeNull();
  });

  it('is not named while its inspection is open', async () => {
    const delivery = await received(null, 40);
    await ok(link(delivery, await inspectionOf(null, 40)));
    expect(code(await name(delivery, await material()))).toBe('LINE_NOT_RECEIVED');
  });

  it('is named by the recording company alone, once, and only when received', async () => {
    const materialId = await material();
    const delivery = await received(null);
    const { rowVersion } = await read(storekeeper, delivery.id);
    const url = `${lineUrl(delivery)}/material`;
    const body = { materialSubmittalId: materialId };
    expect((await send(consultant, 'PUT', url, body, rowVersion)).statusCode).toBe(403);
    expect((await send(client, 'PUT', url, body, rowVersion)).statusCode).toBe(403);
    expect((await send(rival, 'PUT', url, body, rowVersion)).statusCode).toBe(404);
    expect((await send(storekeeper, 'PUT', url, body, rowVersion - 1)).statusCode).toBe(409);
    expect(code(await name(delivery, randomUUID()))).toBe('REFERENCE_INVALID');

    await ok(name(delivery, materialId));
    expect(code(await name(delivery, await material()))).toBe('LINE_MATERIAL_SET');

    const expected = await ok(
      send(storekeeper, 'POST', '/deliveries', {
        supplierName: 'Gulf Steel',
        wbsNodeId: activity,
        expectedOn: '2099-03-01',
        lines: [{ description: 'Sand', uom: 'kg', expectedQty: 5 }],
      }),
      201,
    );
    const pending = deliverySchema.parse(JSON.parse(expected.body));
    expect(code(await name(pending, materialId))).toBe('LINE_NOT_RECEIVED');
  });
});

describe('stock on site', () => {
  it('is issued to a work package, once per key, and never below nothing', async () => {
    const balance = await inStock(100);
    const key = randomUUID();
    await ok(issue(balance, 30, storekeeper, key));
    const replay = await ok(issue(balance, 30, storekeeper, key));
    expect((replay as { headers?: Record<string, unknown> }).headers?.['idempotent-replayed']).toBe(
      'true',
    );
    expect((await current(balance)).onHand).toBe(70);
    expect(code(await issue(balance, 70.001))).toBe('STOCK_INSUFFICIENT');

    // The balance is held while both arrive, so that neither can finish before the other starts.
    const holder = await fixture.adminPool.connect();
    let sent: ReturnType<typeof issue>[];
    try {
      await holder.query('begin');
      await holder.query('select 1 from site_stock_balances where id = $1 for update', [
        balance.id,
      ]);
      sent = [issue(balance, 70), issue(balance, 70)];
      await expect.poll(waitingOnLocks).toBeGreaterThanOrEqual(2);
    } finally {
      await holder.query('commit');
      holder.release();
    }
    const both = await Promise.all(sent);
    expect(both.map((one) => one.statusCode).sort()).toEqual([200, 422]);
    expect((await current(balance)).onHand).toBe(0);
    expect(await movements(consultant, balance.id)).toHaveLength(3);
  });

  it('is corrected with a kind and a reason, and never below nothing', async () => {
    const balance = await inStock(10);
    expect((await adjust(balance, 1, 'why')).statusCode).toBe(400);
    expect(code(await adjust(balance, -11))).toBe('STOCK_INSUFFICIENT');
    expect(code(await adjust(balance, 1, 'Bought back for AED 500'))).toBe('MONEY_IN_TEXT');
    await ok(adjust(balance, -0.3));
    expect((await current(balance)).onHand).toBe(9.7);
  });

  it('is read by the consultant and the client, who move nothing', async () => {
    const balance = await inStock(10);
    for (const person of [consultant, client]) {
      const seen = (await balances(person)).find((one) => one.id === balance.id);
      expect(seen).toMatchObject({ onHand: 10, canIssue: false, canAdjust: false });
      expect((await issue(balance, 1, person)).statusCode).toBe(403);
    }
  });

  it('does not exist for another contractor, in the list, by its id or in its ledger', async () => {
    const balance = await inStock(10);
    expect(await balances(rival)).toEqual([]);
    for (const url of [`/site-stock/${balance.id}`, `/site-stock/${balance.id}/ledger`]) {
      expect((await get(rival, url)).statusCode).toBe(404);
    }
    expect((await issue(balance, 1, rival)).statusCode).toBe(404);
  });

  it('has a ledger the application can add to and never change', async () => {
    for (const statement of [
      'update site_stock_ledger set qty_delta = 1',
      'delete from site_stock_ledger',
      'delete from site_stock_balances',
    ]) {
      const client = await fixture.adminPool.connect();
      try {
        await client.query('set role pm_app');
        await expect(client.query(statement)).rejects.toThrow('permission denied');
      } finally {
        client.release(true);
      }
    }
  });
});
