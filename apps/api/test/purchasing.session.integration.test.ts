/**
 * Purchasing as signed-in people use it: the buying company's requisition and order from draft to
 * issue, the second person, prices, and what another company sees (nothing). Real application,
 * sessions, tables and row-level security; only the identity provider is a stand-in.
 */
import { hashState } from '../src/platform/audit/canonical-json.js';
import { whileHeld } from './support/lock-race.js';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  OrderDetail,
  RequisitionDetail,
  Supplier,
} from '../src/modules/purchasing/purchasing.contract.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type Person, seatsOn } from './support/seats.js';
import { startWorkflowPostgres } from './support/workflow-postgres.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}/purchasing`;
const REQUISITIONS = `${BASE}/requisitions`;
const ORDERS = `${BASE}/orders`;
const SUPPLIERS = `${BASE}/suppliers`;

type Fixture = Awaited<ReturnType<typeof startWorkflowPostgres>>;
let fixture: Fixture;
let app: StartedAuthApp;

const who = {} as Record<
  'officer' | 'engineer' | 'surveyor' | 'manager' | 'keeper' | 'rival' | 'consultant' | 'client',
  Person
>;
const browsers = new Map<Person, Browser>();
/** The officer's approved material, which the orders of these tests are bought against. */
let steel: string;
let workPackage: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function call(
  person: Person,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  options: { body?: object; version?: number; key?: string } = {},
) {
  let browser = browsers.get(person);
  if (browser === undefined) {
    browser = new Browser(app);
    await browser.signIn(person.subject);
    browsers.set(person, browser);
  }
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(method, url, method === 'GET' ? {} : headers, undefined, options.body);
}

async function ok<T>(response: ReturnType<typeof call>, status = 200): Promise<T> {
  const answer = await response;
  expect(answer.statusCode, answer.body).toBe(status);
  return answer.json<T>();
}

async function refused(response: ReturnType<typeof call>, status: number, code: string) {
  const answer = await response;
  expect(answer.statusCode, answer.body).toBe(status);
  expect(answer.json<{ code: string }>().code).toBe(code);
}

/** A delivery of a company with one line, as the delivery log stores a received note. */
async function delivered(
  owner: Person,
  {
    qty,
    uom = 't',
    state = 'received',
  }: { qty?: number | null; uom?: string; state?: string } = {},
): Promise<string> {
  const delivery = randomUUID();
  const line = randomUUID();
  await run(
    `insert into deliveries (id, tenant_id, project_id, ref, owner_org_id, holder_org_id,
       wbs_node_id, supplier_name, expected_on, created_by, updated_by)
     values ($1, $2, $3, $7, $4, $4, $5, 'Gulf Steel', '2027-02-20', $6, $6)`,
    [delivery, TENANT, PROJECT, owner.organisationId, workPackage, owner.userId, delivery],
  );
  await run(
    `insert into delivery_lines (id, tenant_id, project_id, delivery_id, line_no, description,
       uom, expected_qty, received_qty, state)
     values ($1, $2, $3, $4, 1, 'Rebar 16 mm', $5, 4, $6, $7)`,
    [line, TENANT, PROJECT, delivery, uom, qty === undefined ? 4 : qty, state],
  );
  return line;
}

const REQUISITION = {
  neededBy: '2027-03-01',
  purpose: 'Level 3 slab',
  lines: [{ description: 'Rebar 16 mm', unit: 't', quantity: '10' }],
};

const orderFor = (requisition: RequisitionDetail, supplierId: string, quantity = '4') => ({
  supplierId,
  paymentTerms: '30 days after delivery',
  deliveryDate: '2027-02-20',
  deliveryPlace: 'Gate 2',
  lines: [
    {
      requisitionLineId: requisition.lines[0]?.id,
      quantity,
      unitPriceMinor: 250_000,
      submittalId: steel,
    },
  ],
});

/** One transaction acting as a company, so that a record and its grant are written together. */
async function asCompany<T>(owner: Person, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
              set_config('app.party_org_id', $3, true)`,
      [TENANT, PROJECT, owner.organisationId],
    );
    const done = await work(client);
    await client.query('commit');
    return done;
  } finally {
    client.release();
  }
}

const originator = (client: PoolClient, type: string, id: string, owner: Person) =>
  client.query(`select pm_grants.grant_record_access($1, $2, $3, 'originator')`, [
    type,
    id,
    owner.organisationId,
  ]);

/** One revision of a material submittal, as document control stores it. */
async function revision(
  client: PoolClient,
  owner: Person,
  submittalId: string,
  number: number,
  state: string,
): Promise<void> {
  const id = randomUUID();
  await client.query(
    `insert into submittal_revisions
       (id, tenant_id, project_id, owner_org_id, submittal_id, revision_no, title_en, state)
     values ($1, $2, $3, $4, $5, $6, 'Rebar', $7)`,
    [id, TENANT, PROJECT, owner.organisationId, submittalId, number, state],
  );
  await originator(client, 'submittal_revision', id, owner);
}

/** A material submittal of a company with one sent revision. */
async function material(owner: Person, state = 'approved', kind = 'mas'): Promise<string> {
  const id = randomUUID();
  await asCompany(owner, async (client) => {
    await client.query(
      `insert into submittals (id, tenant_id, project_id, owner_org_id, kind, handler_user_id)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, TENANT, PROJECT, owner.organisationId, kind, owner.userId],
    );
    await originator(client, 'submittal', id, owner);
    await revision(client, owner, id, 1, state);
  });
  return id;
}

const stateOf = (submittalId: string, state: string) =>
  run(`update submittal_revisions set state = $2 where submittal_id = $1`, [submittalId, state]);

/** The same order with its line naming another material, or none. */
const against = (body: ReturnType<typeof orderFor>, submittalId: string | null) => ({
  ...body,
  lines: body.lines.map((line) => ({ ...line, submittalId })),
});

const move = <T>(
  person: Person,
  url: string,
  step: string,
  row: { rowVersion: number },
  body?: object,
) =>
  call(person, 'POST', `${url}/${step}`, {
    version: row.rowVersion,
    ...(body === undefined ? {} : { body }),
  }).then((response) => {
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  });

async function approvedRequisition(): Promise<RequisitionDetail> {
  const draft = await ok<RequisitionDetail>(
    call(who.engineer, 'POST', REQUISITIONS, { body: REQUISITION }),
    201,
  );
  const url = `${REQUISITIONS}/${draft.id}`;
  const sent = await move<RequisitionDetail>(who.engineer, url, 'submit', draft);
  return move<RequisitionDetail>(who.surveyor, url, 'approve', sent);
}

const proposed = (body: object = {}) =>
  ok<Supplier>(
    call(who.officer, 'POST', SUPPLIERS, { body: { name: 'Gulf Steel', ...body } }),
    201,
  );

const approve = (party: Supplier, status: 'approved' | 'conditional' = 'approved') =>
  move<Supplier>(who.manager, `${SUPPLIERS}/${party.id}`, 'approve', party, { status });

/** A supplier a second person has approved. */
const supplier = async (body: object = {}) => approve(await proposed(body));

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
  who.officer = await people.seat(PROJECT, { role: 'procurement_officer' });
  who.engineer = await people.colleague(PROJECT, who.officer, 'site_engineer');
  who.surveyor = await people.colleague(PROJECT, who.officer, 'quantity_surveyor');
  who.manager = await people.colleague(PROJECT, who.officer, 'project_manager');
  who.keeper = await people.colleague(PROJECT, who.officer, 'storekeeper');
  who.rival = await people.seat(PROJECT, { role: 'procurement_officer' });
  who.consultant = await people.seat(PROJECT, {
    partyType: 'lead_consultant',
    role: 'project_manager',
  });
  who.client = await people.seat(PROJECT, { partyType: 'developer', role: 'developer_finance' });
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'`,
  );
  steel = await material(who.officer);
  const node = async (parent: string | null, type: string, path: string, depth: number) => {
    const { rows } = await run(
      `insert into wbs_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path,
         depth, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $5, $6, $7, $8, $8) returning id`,
      [TENANT, PROJECT, parent, type, path.slice(-1), path, depth, who.officer.userId],
    );
    return (rows[0] as { id: string }).id;
  };
  workPackage = await node(await node(null, 'project', '/P', 0), 'package', '/P/W', 1);
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(6));
}, 180_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('from a requisition to an issued order', () => {
  it('is raised, approved by a second person, ordered, approved and issued', async () => {
    const requisition = await approvedRequisition();
    expect(requisition).toMatchObject({ ref: 'MR-TWR-0001', status: 'approved' });
    const { id: supplierId } = await supplier();

    const draft = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, supplierId) }),
      201,
    );
    expect(draft).toMatchObject({ ref: 'PO-TWR-0001', totalMinor: 1_000_000, currency: 'AED' });
    expect(draft.materialApproval).toBe('cleared');
    const url = `${ORDERS}/${draft.id}`;
    const pending = await move<OrderDetail>(who.officer, url, 'submit', draft);
    const approved = await move<OrderDetail>(who.manager, url, 'approve', pending);
    const issued = await move<OrderDetail>(who.officer, url, 'issue', approved);
    expect(issued).toMatchObject({ status: 'issued', approvedBy: who.manager.userId });

    const after = await ok<RequisitionDetail>(
      call(who.engineer, 'GET', `${REQUISITIONS}/${requisition.id}`),
    );
    expect(after.lines[0]?.ordered).toBe('4.000');
    const { rows } = await run(`select action from audit_event where record_id = $1 order by seq`, [
      draft.id,
    ]);
    expect(rows.map((row: { action: string }) => row.action)).toEqual([
      'purchase_order.created',
      'purchase_order.submitted',
      'purchase_order.approved',
      'purchase_order.issued',
    ]);
  });

  it('takes no approval from the person who raised or sent it', async () => {
    // A company's project manager may raise no order and a site engineer approves nothing, so the
    // one person who can do both here holds both roles.
    const both = await seatsOn(run, TENANT).colleague(PROJECT, who.officer, 'site_engineer');
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'quantity_surveyor', '{"disciplines": "all", "locations": "all"}'
         from project_members where user_id = $1`,
      [both.userId],
    );
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'`,
    );
    const draft = await ok<RequisitionDetail>(
      call(both, 'POST', REQUISITIONS, { body: REQUISITION }),
      201,
    );
    const url = `${REQUISITIONS}/${draft.id}`;
    const sent = await move<RequisitionDetail>(both, url, 'submit', draft);
    await refused(
      call(both, 'POST', `${url}/approve`, { version: sent.rowVersion }),
      422,
      'PURCHASE_SECOND_PERSON_REQUIRED',
    );
    // And the database holds it when no service is in the way.
    await expect(
      run(`update purchase_requisition set status = 'approved', approved_by = $2 where id = $1`, [
        draft.id,
        both.userId,
      ]),
    ).rejects.toMatchObject({ constraint: 'purchase_requisition_second_person' });
  });

  it('never takes more than was asked for, until an order is cancelled', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const order = (quantity: string) =>
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, supplierId, quantity) });

    const first = await ok<OrderDetail>(order('7'), 201);
    await refused(order('3.001'), 422, 'PURCHASE_ORDER_EXCEEDS_REQUISITION');
    await move(who.officer, `${ORDERS}/${first.id}`, 'cancel', first, { reason: 'Wrong grade' });
    await ok(order('10'), 201);
  });

  it('orders nothing from a requisition that is not approved', async () => {
    const draft = await ok<RequisitionDetail>(
      call(who.engineer, 'POST', REQUISITIONS, { body: REQUISITION }),
      201,
    );
    const { id: supplierId } = await supplier();
    await refused(
      call(who.officer, 'POST', ORDERS, { body: orderFor(draft, supplierId) }),
      422,
      'PURCHASE_ORDER_EXCEEDS_REQUISITION',
    );
  });

  it('issues to no supplier who is lapsed, unapproved, suspended or without a condition', async () => {
    const requisition = await approvedRequisition();
    let party = await supplier({ licenceExpiresOn: '2020-01-01' });
    const draft = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id) }),
      201,
    );
    const url = `${ORDERS}/${draft.id}`;
    const pending = await move<OrderDetail>(who.officer, url, 'submit', draft);
    const approved = await move<OrderDetail>(who.manager, url, 'approve', pending);
    const issue = () => call(who.officer, 'POST', `${url}/issue`, { version: approved.rowVersion });
    const refusedIssue = () => refused(issue(), 422, 'PURCHASE_SUPPLIER_NOT_ALLOWED');
    const partyUrl = () => `${SUPPLIERS}/${party.id}`;
    await refusedIssue();

    // New details take the approval away; the one who records them cannot give it back.
    party = await ok<Supplier>(
      call(who.officer, 'PATCH', partyUrl(), {
        body: { licenceExpiresOn: '2030-01-01' },
        version: party.rowVersion,
      }),
    );
    expect(party.status).toBe('proposed');
    await refusedIssue();
    const own = await call(who.officer, 'POST', `${partyUrl()}/approve`, {
      body: { status: 'approved' },
      version: party.rowVersion,
    });
    expect(own.statusCode, own.body).toBe(403);

    party = await approve(party, 'conditional');
    await refusedIssue();
    party = await move<Supplier>(who.officer, partyUrl(), 'suspend', party);
    await refusedIssue();
    await approve(party);
    expect((await issue()).statusCode).toBe(200);
  });

  it('lets nobody approve a supplier whose details they wrote', async () => {
    const both = await seatsOn(run, TENANT).colleague(PROJECT, who.officer, 'procurement_officer');
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'project_manager', '{"disciplines": "all", "locations": "all"}'
         from project_members where user_id = $1`,
      [both.userId],
    );
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'`,
    );
    const party = await ok<Supplier>(
      call(both, 'POST', SUPPLIERS, { body: { name: 'My own supplier' } }),
      201,
    );
    await refused(
      call(both, 'POST', `${SUPPLIERS}/${party.id}/approve`, {
        body: { status: 'approved' },
        version: party.rowVersion,
      }),
      422,
      'PURCHASE_SECOND_PERSON_REQUIRED',
    );
  });

  it('keeps who a supplier is once an order has left draft', async () => {
    const requisition = await approvedRequisition();
    const party = await supplier();
    const draft = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id) }),
      201,
    );
    await move<OrderDetail>(who.officer, `${ORDERS}/${draft.id}`, 'submit', draft);
    await refused(
      call(who.officer, 'PATCH', `${SUPPLIERS}/${party.id}`, {
        body: { name: 'Another company' },
        version: party.rowVersion,
      }),
      422,
      'PURCHASE_STATE_INVALID',
    );
  });

  it('remembers everyone who wrote a record, whoever wrote it last', async () => {
    const draft = await ok<RequisitionDetail>(
      call(who.engineer, 'POST', REQUISITIONS, { body: REQUISITION }),
      201,
    );
    const second = await seatsOn(run, TENANT).colleague(PROJECT, who.officer, 'site_engineer');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines": "all", "locations": "all"}'`,
    );
    await ok<RequisitionDetail>(
      call(second, 'PATCH', `${REQUISITIONS}/${draft.id}`, {
        body: REQUISITION,
        version: draft.rowVersion,
      }),
    );
    // The first author writes last and sends it: the one in between must not be forgotten.
    const again = await ok<RequisitionDetail>(
      call(who.engineer, 'GET', `${REQUISITIONS}/${draft.id}`),
    );
    await ok<RequisitionDetail>(
      call(who.engineer, 'PATCH', `${REQUISITIONS}/${draft.id}`, {
        body: REQUISITION,
        version: again.rowVersion,
      }),
    );
    await run(
      `update purchase_requisition set status = 'submitted', updated_by = $2 where id = $1`,
      [draft.id, second.userId],
    );
    await expect(
      run(`update purchase_requisition set status = 'approved', approved_by = $2 where id = $1`, [
        draft.id,
        second.userId,
      ]),
    ).rejects.toMatchObject({ constraint: 'purchase_requisition_second_person' });
    await expect(
      run(`update purchase_requisition set purpose = 'Other' where id = $1`, [draft.id]),
    ).rejects.toMatchObject({ constraint: 'purchase_content_frozen' });
  });

  it('issues no order until every line has an approved material, read again at issue', async () => {
    const requisition = await approvedRequisition();
    const party = await supplier();
    const tiles = await material(who.officer, 'returned');
    const body = orderFor(requisition, party.id);
    let order = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: against(body, null) }),
      201,
    );
    const url = `${ORDERS}/${order.id}`;
    expect(order).toMatchObject({ materialApproval: 'held', lines: [{ material: 'held' }] });

    order = await ok<OrderDetail>(
      call(who.officer, 'PATCH', url, { body: against(body, tiles), version: order.rowVersion }),
    );
    expect(order.materialApproval).toBe('held');
    order = await move<OrderDetail>(who.officer, url, 'submit', order);
    order = await move<OrderDetail>(who.manager, url, 'approve', order);
    const issue = () => call(who.officer, 'POST', `${url}/issue`, { version: order.rowVersion });
    await refused(issue(), 422, 'PURCHASE_MATERIAL_NOT_APPROVED');

    await stateOf(tiles, 'rejected');
    await refused(issue(), 422, 'PURCHASE_MATERIAL_NOT_APPROVED');
    await stateOf(tiles, 'approved_with_comments');
    const list = await ok<{ data: OrderDetail[] }>(call(who.officer, 'GET', ORDERS));
    expect(list.data.find((one) => one.id === order.id)?.materialApproval).toBe('cleared');
    expect((await issue()).statusCode).toBe(200);
  });

  it('keeps an approval while a newer round is only a draft', async () => {
    const requisition = await approvedRequisition();
    const party = await supplier();
    await asCompany(who.officer, (client) => revision(client, who.officer, steel, 2, 'draft'));
    const order = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id) }),
      201,
    );
    expect(order.materialApproval).toBe('cleared');
  });

  it('takes only the buying company’s own material submittals', async () => {
    // Even one the company may read, because its owner shared it.
    const shared = await material(who.rival);
    await run(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       select tenant_id, project_id, record_type, record_id, $2, 'reviewer', org_id
         from record_party_grant where record_id = $1`,
      [shared, who.officer.organisationId],
    );
    const requisition = await approvedRequisition();
    const party = await supplier();
    for (const other of [
      shared,
      await material(who.rival),
      await material(who.officer, 'approved', 'shop_drawing'),
      randomUUID(),
    ]) {
      await refused(
        call(who.officer, 'POST', ORDERS, {
          body: against(orderFor(requisition, party.id), other),
        }),
        422,
        'REFERENCE_INVALID',
      );
    }
  });

  it('lets the approver alone waive the hold, and a return ends the waiver', async () => {
    const requisition = await approvedRequisition();
    const party = await supplier();
    let order = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: against(orderFor(requisition, party.id), null) }),
      201,
    );
    const url = `${ORDERS}/${order.id}`;
    const waive = (person: Person) =>
      call(person, 'POST', `${url}/waive-material-approval`, {
        body: { lineNo: 1, reason: 'Site consumable' },
        version: order.rowVersion,
      });
    await refused(waive(who.manager), 422, 'PURCHASE_STATE_INVALID');
    // The database says the same to a writer who goes round the service.
    const direct = (by: string) =>
      run(
        `update purchase_order_line set needs_material_approval = false, waived_by = $2,
           waived_at = now(), waiver_reason = 'x' where order_id = $1`,
        [order.id, by],
      );
    await expect(direct(who.manager.userId)).rejects.toMatchObject({
      constraint: 'purchase_content_frozen',
    });

    order = await move<OrderDetail>(who.officer, url, 'submit', order);
    expect((await waive(who.officer)).statusCode).toBe(403);
    await expect(direct(who.officer.userId)).rejects.toMatchObject({
      constraint: 'purchase_order_second_person',
    });
    order = await ok<OrderDetail>(waive(who.manager));
    // A waiver is given once: its line takes no second writing.
    await expect(direct(who.manager.userId)).rejects.toMatchObject({
      constraint: 'purchase_content_frozen',
    });
    expect(order).toMatchObject({
      materialApproval: 'cleared',
      lines: [
        { material: 'waived', waiver: { by: who.manager.userId, reason: 'Site consumable' } },
      ],
    });

    order = await move<OrderDetail>(who.manager, url, 'return', order, { reason: 'Wrong gate' });
    expect(order).toMatchObject({ materialApproval: 'held', lines: [{ waiver: null }] });
    order = await move<OrderDetail>(who.officer, url, 'submit', order);
    order = await ok<OrderDetail>(waive(who.manager));
    order = await move<OrderDetail>(who.manager, url, 'approve', order);
    const issued = await move<OrderDetail>(who.officer, url, 'issue', order);
    expect(issued.status).toBe('issued');
  });

  /** An issued order for four tonnes. */
  async function issuedOrder(): Promise<OrderDetail> {
    const requisition = await approvedRequisition();
    const party = await supplier();
    let order = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id) }),
      201,
    );
    const url = `${ORDERS}/${order.id}`;
    order = await move<OrderDetail>(who.officer, url, 'submit', order);
    order = await move<OrderDetail>(who.manager, url, 'approve', order);
    return move<OrderDetail>(who.officer, url, 'issue', order);
  }

  const receive = (order: OrderDetail, deliveryLineId: string, person = who.keeper) =>
    call(person, 'POST', `${ORDERS}/${order.id}/link-receipt`, {
      body: { lineNo: 1, deliveryLineId },
    });

  it('counts what the delivery log received against an issued order, each line once', async () => {
    const order = await issuedOrder();
    expect(order).toMatchObject({ receipt: 'none', receipts: [] });

    const first = await delivered(who.officer, { qty: 1.5 });
    const part = await ok<OrderDetail>(receive(order, first));
    expect(part).toMatchObject({
      receipt: 'part',
      lines: [{ receivedQuantity: '1.500', acceptedQuantity: '0.000' }],
      receipts: [{ lineNo: 1, deliveryLineId: first, quantity: '1.500' }],
    });
    expect(part.totalMinor).toBeUndefined();
    await refused(receive(order, first), 422, 'PURCHASE_RECEIPT_NOT_ALLOWED');

    const rest = await delivered(who.officer, { qty: 2.5, state: 'accepted' });
    const full = await ok<OrderDetail>(receive(order, rest));
    expect(full).toMatchObject({
      receipt: 'full',
      lines: [{ receivedQuantity: '4.000', acceptedQuantity: '2.500' }],
    });

    // Refused at inspection later: the log says so, and the order counts it no more.
    await run(`update delivery_lines set state = 'quarantined' where id = $1`, [first]);
    const after = await ok<OrderDetail>(call(who.officer, 'GET', `${ORDERS}/${order.id}`));
    expect(after).toMatchObject({ receipt: 'part', lines: [{ receivedQuantity: '2.500' }] });
  });

  it('refuses goods that are not the company’s, not arrived or in another unit', async () => {
    const order = await issuedOrder();
    for (const other of [await delivered(who.rival), randomUUID()]) {
      await refused(receive(order, other), 422, 'REFERENCE_INVALID');
    }
    for (const unfit of [
      await delivered(who.officer, { qty: null, state: 'expected' }),
      await delivered(who.officer, { uom: 'kg' }),
      await delivered(who.officer, { state: 'quarantined' }),
    ]) {
      await refused(receive(order, unfit), 422, 'PURCHASE_RECEIPT_NOT_ALLOWED');
    }
    // No right to receive: the order stays hidden. Another company's storekeeper: the same.
    const other = await seatsOn(run, TENANT).colleague(PROJECT, who.rival, 'storekeeper');
    for (const person of [who.engineer, other]) {
      const answer = await receive(order, await delivered(who.officer), person);
      expect(answer.statusCode, answer.body).toBe(404);
    }
  });

  it('does not cancel an order with goods against it until the receipt is taken back', async () => {
    const order = await issuedOrder();
    const line = await delivered(who.officer);
    await ok<OrderDetail>(receive(order, line));
    const url = `${ORDERS}/${order.id}`;
    const cancel = () =>
      call(who.officer, 'POST', `${url}/cancel`, {
        body: { reason: 'Supplier closed' },
        version: order.rowVersion,
      });
    await refused(cancel(), 422, 'PURCHASE_STATE_INVALID');
    // Seeing the order is not the right to take a receipt back.
    await refused(
      call(who.manager, 'POST', `${url}/unlink-receipt`, { body: { deliveryLineId: line } }),
      404,
      'NOT_FOUND',
    );
    const back = await ok<OrderDetail>(
      call(who.keeper, 'POST', `${url}/unlink-receipt`, { body: { deliveryLineId: line } }),
    );
    expect(back.receipt).toBe('none');
    // The link stays as history, and the audit entries are the hash of line and delivery line.
    const history = await run(
      `select removed_by from purchase_receipt_link where delivery_line_id = $1`,
      [line],
    );
    expect(history.rows).toEqual([{ removed_by: who.keeper.userId }]);
    const { rows } = await run(
      `select action, after_hash from audit_event
        where record_id = $1 and action like 'purchase_order.receipt_%' order by seq`,
      [order.id],
    );
    const covered = hashState({
      status: 'issued',
      ownerOrgId: who.officer.organisationId,
      lineNo: 1,
      deliveryLineId: line,
    });
    expect(rows).toEqual([
      { action: 'purchase_order.receipt_linked', after_hash: covered },
      { action: 'purchase_order.receipt_unlinked', after_hash: covered },
    ]);
    await expect(
      run(`update purchase_receipt_link set removed_at = null, removed_by = null
            where delivery_line_id = '${line}'`),
    ).rejects.toMatchObject({ constraint: 'purchase_content_frozen' });
    // Taken back, it may be linked again.
    await ok<OrderDetail>(receive(order, line));
    await ok<OrderDetail>(
      call(who.keeper, 'POST', `${url}/unlink-receipt`, { body: { deliveryLineId: line } }),
    );
    expect((await cancel()).statusCode).toBe(200);
    await refused(receive(order, line), 422, 'PURCHASE_STATE_INVALID');
    // The database holds both rules against a writer who goes round the service.
    await expect(
      run(
        `insert into purchase_receipt_link
           (tenant_id, project_id, owner_org_id, order_line_id, delivery_line_id, created_by)
         select tenant_id, project_id, owner_org_id, id, $2, $3
           from purchase_order_line where order_id = $1`,
        [order.id, line, who.keeper.userId],
      ),
    ).rejects.toMatchObject({ constraint: 'purchase_step_allowed' });
  });

  const cancelInDatabase = `update purchase_order set status = 'cancelled', updated_by = $2,
    decision_note = 'Supplier closed' where id = $1`;
  const linkInDatabase = `insert into purchase_receipt_link
    (tenant_id, project_id, owner_org_id, order_line_id, delivery_line_id, created_by)
    select tenant_id, project_id, owner_org_id, id, $2, $3
      from purchase_order_line where order_id = $1`;

  it('counts no goods against an order that is being cancelled at the same moment', async () => {
    const order = await issuedOrder();
    const line = await delivered(who.officer);

    const race = await whileHeld(
      fixture.adminPool,
      (holder) => holder.query(cancelInDatabase, [order.id, who.officer.userId]),
      () => receive(order, line),
    );

    expect(race.waited).toBe(true);
    const answer = await race.second;
    expect(answer.statusCode, answer.body).toBe(422);
    const { rows } = await run(`select 1 from purchase_receipt_link where delivery_line_id = $1`, [
      line,
    ]);
    expect(rows).toEqual([]);
  });

  it('cancels no order that is receiving goods at the same moment', async () => {
    const order = await issuedOrder();
    const line = await delivered(who.officer);

    const race = await whileHeld(
      fixture.adminPool,
      (holder) => holder.query(linkInDatabase, [order.id, line, who.keeper.userId]),
      () =>
        call(who.officer, 'POST', `${ORDERS}/${order.id}/cancel`, {
          body: { reason: 'Supplier closed' },
          version: order.rowVersion,
        }),
    );

    expect(race.waited).toBe(true);
    await refused(race.second, 422, 'PURCHASE_STATE_INVALID');
  });

  it('changes only a draft, and only at the version that was read', async () => {
    const requisition = await approvedRequisition();
    const url = `${REQUISITIONS}/${requisition.id}`;
    await refused(
      call(who.engineer, 'PATCH', url, { body: REQUISITION, version: requisition.rowVersion }),
      422,
      'PURCHASE_STATE_INVALID',
    );
    await refused(
      call(who.engineer, 'PATCH', url, { body: REQUISITION, version: 1 }),
      409,
      'STALE_VERSION',
    );
  });
});

describe('what stays inside the buying company', () => {
  it('shows prices to those who prepare or approve orders only', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const draft = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, supplierId) }),
      201,
    );
    const seen = await call(who.keeper, 'GET', `${ORDERS}/${draft.id}`);
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.body).not.toMatch(/Minor|250000|1000000/);
    const priced = await ok<OrderDetail>(call(who.manager, 'GET', `${ORDERS}/${draft.id}`));
    expect(priced.lines[0]?.amountMinor).toBe(1_000_000);
  });

  it.each(['rival', 'consultant', 'client'] as const)(
    'shows the %s no record, by list or by id',
    async (other) => {
      const requisition = await approvedRequisition();
      const party = await supplier();
      const draft = await ok<OrderDetail>(
        call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id) }),
        201,
      );
      for (const url of [
        `${REQUISITIONS}/${requisition.id}`,
        `${ORDERS}/${draft.id}`,
        REQUISITIONS,
        ORDERS,
        SUPPLIERS,
      ]) {
        const answer = await call(who[other], 'GET', url);
        // Refused outright, not found, or an empty page of the caller's own: never this record.
        expect([200, 403, 404]).toContain(answer.statusCode);
        if (answer.statusCode === 200) expect(answer.json<{ data: unknown[] }>().data).toEqual([]);
      }
    },
  );

  it('is kept by row security from another company that asks the database itself', async () => {
    await approvedRequisition();
    const visibleTo = async (organisationId: string) => {
      const client = await fixture.adminPool.connect();
      try {
        await client.query('begin');
        await client.query('set local role pm_app');
        await client.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true),
             set_config('app.party_org_id', $3, true)`,
          [TENANT, PROJECT, organisationId],
        );
        const { rows } = await client.query<{ n: string }>(
          `select (select count(*) from purchase_requisition)
             + (select count(*) from purchase_requisition_line) as n`,
        );
        return Number(rows[0]?.n);
      } finally {
        await client.query('rollback');
        client.release();
      }
    };
    expect(await visibleTo(who.officer.organisationId)).toBeGreaterThan(0);
    expect(await visibleTo(who.rival.organisationId)).toBe(0);
  });

  it("takes no other company's supplier or requisition line", async () => {
    const requisition = await approvedRequisition();
    const theirs = await ok<Supplier>(
      call(who.rival, 'POST', SUPPLIERS, { body: { name: 'Rival supplier' } }),
      201,
    );
    const own = await supplier();
    await refused(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, theirs.id) }),
      422,
      'REFERENCE_INVALID',
    );
    const stolen = await call(who.rival, 'POST', ORDERS, {
      body: orderFor(requisition, theirs.id),
    });
    expect(stolen.statusCode, stolen.body).toBe(422);
    expect(own.id).not.toBe(theirs.id);
  });

  it('pages a list with a cursor that works for the company it was made for only', async () => {
    await supplier({ name: 'One' });
    await supplier({ name: 'Two' });
    const first = await ok<{ data: Supplier[]; page: { nextCursor: string } }>(
      call(who.officer, 'GET', `${SUPPLIERS}?limit=1`),
    );
    const next = `${SUPPLIERS}?limit=1&cursor=${first.page.nextCursor}`;
    const second = await ok<{ data: Supplier[] }>(call(who.officer, 'GET', next));
    expect(second.data[0]?.id).not.toBe(first.data[0]?.id);
    await refused(call(who.rival, 'GET', next), 400, 'VALIDATION_FAILED');
  });
});
