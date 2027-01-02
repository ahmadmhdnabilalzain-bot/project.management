/**
 * Purchasing as signed-in people use it: the buying company's requisition and order from draft to
 * issue, the second person, prices, and what another company sees (nothing). Real application,
 * sessions, tables and row-level security; only the identity provider is a stand-in.
 */
import { sql } from 'drizzle-orm';
import { hashState } from '../src/platform/audit/canonical-json.js';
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
import { whileHeld } from './support/lock-race.js';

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

const approve = (party: Supplier, body: object = {}) =>
  move<Supplier>(who.manager, `${SUPPLIERS}/${party.id}`, 'approve', party, body);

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
      body: {},
      version: party.rowVersion,
    });
    expect(own.statusCode, own.body).toBe(403);

    party = await approve(party);
    party = await move<Supplier>(who.officer, partyUrl(), 'suspend', party);
    await refusedIssue();
    await approve(party);
    expect((await issue()).statusCode).toBe(200);
  });

  it('shows the approver’s note when an order is raised, and no author writes it', async () => {
    const note = 'Up to 20 tonnes a month';
    const party = await approve(await proposed(), { note });
    expect(party).toMatchObject({ status: 'approved', approvalNote: note });
    const order = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, {
        body: orderFor(await approvedRequisition(), party.id),
      }),
      201,
    );
    expect(order.supplierNote).toBe(note);
    // A storekeeper sees the order and may not see suppliers.
    const seen = await ok<OrderDetail>(call(who.keeper, 'GET', `${ORDERS}/${order.id}`));
    expect(seen.supplierNote).toBeNull();

    // A note is an approval: absent keeps it, and the database lets no author change it.
    expect((await approve(party)).approvalNote).toBe(note);
    await expect(
      run(`update purchase_supplier set approval_note = null, updated_by = $2 where id = $1`, [
        party.id,
        who.officer.userId,
      ]),
    ).rejects.toMatchObject({ constraint: 'purchase_supplier_second_person' });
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
        body: {},
        version: party.rowVersion,
      }),
      422,
      'PURCHASE_SECOND_PERSON_REQUIRED',
    );
  });

  it('lets a suspension be lifted by neither the proposer nor the one who suspended', async () => {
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
    let party = await supplier();
    const url = `${SUPPLIERS}/${party.id}`;
    party = await move<Supplier>(both, url, 'suspend', party);
    // A later write by somebody else does not hand the suspension over.
    party = await move<Supplier>(who.officer, url, 'suspend', party);
    const lift = (person: Person) =>
      call(person, 'POST', `${url}/approve`, {
        body: {},
        version: party.rowVersion,
      });
    await refused(lift(both), 422, 'PURCHASE_SECOND_PERSON_REQUIRED');
    expect(await ok<Supplier>(lift(who.manager))).toMatchObject({ status: 'approved' });
  });

  it('keeps an ended supplier ended, and issues nothing to it', async () => {
    const requisition = await approvedRequisition();
    let party = await supplier();
    const draft = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id) }),
      201,
    );
    const order = `${ORDERS}/${draft.id}`;
    const pending = await move<OrderDetail>(who.officer, order, 'submit', draft);
    const approved = await move<OrderDetail>(who.manager, order, 'approve', pending);
    const url = `${SUPPLIERS}/${party.id}`;
    party = await move<Supplier>(who.officer, url, 'end', party);
    expect(party.status).toBe('ended');
    const version = party.rowVersion;

    await refused(
      call(who.officer, 'POST', `${order}/issue`, { version: approved.rowVersion }),
      422,
      'PURCHASE_SUPPLIER_NOT_ALLOWED',
    );
    await refused(
      call(who.manager, 'POST', `${url}/approve`, { body: {}, version }),
      422,
      'PURCHASE_STATE_INVALID',
    );
    await refused(
      call(who.officer, 'PATCH', url, { body: { taxNumber: '1' }, version }),
      422,
      'PURCHASE_STATE_INVALID',
    );
    await refused(
      call(who.officer, 'POST', `${url}/suspend`, { version }),
      422,
      'PURCHASE_STATE_INVALID',
    );
    // Another company does not even learn that it exists.
    const theirs = await call(who.rival, 'POST', `${url}/end`, { version });
    expect(theirs.statusCode, theirs.body).toBe(404);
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

  it.each(['in_review', 'returned', 'rejected'])(
    'holds again once a newer sent round is %s',
    async (newer) => {
      const steel = await material(who.officer);
      const requisition = await approvedRequisition();
      const party = await supplier();
      let order = await ok<OrderDetail>(
        call(who.officer, 'POST', ORDERS, {
          body: against(orderFor(requisition, party.id), steel),
        }),
        201,
      );
      const url = `${ORDERS}/${order.id}`;
      order = await move<OrderDetail>(who.officer, url, 'submit', order);
      order = await move<OrderDetail>(who.manager, url, 'approve', order);
      expect(order.materialApproval).toBe('cleared');

      await asCompany(who.officer, (client) => revision(client, who.officer, steel, 2, newer));

      const now = await ok<OrderDetail>(call(who.officer, 'GET', url));
      expect(now.materialApproval).toBe('held');
      await refused(
        call(who.officer, 'POST', `${url}/issue`, { version: order.rowVersion }),
        422,
        'PURCHASE_MATERIAL_NOT_APPROVED',
      );
    },
  );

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
    // The line forgets the waiver; who gave it, when and why stays in the history, which the
    // application cannot rewrite, and the audit entry is the hash of line and reason.
    const given = { lineNo: 1, by: who.manager.userId, reason: 'Site consumable' };
    expect(order.waiverHistory).toMatchObject([given]);
    for (const change of ['update', 'delete'] as const) {
      await expect(
        fixture
          .createAppDatabase(1)
          .withScope(
            { tenantId: TENANT, projectId: PROJECT, partyOrgId: who.officer.organisationId },
            (tx) =>
              tx.execute(
                change === 'update'
                  ? sql`update purchase_order_waiver set reason = 'y'`
                  : sql`delete from purchase_order_waiver`,
              ),
          ),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
    }
    await expect(
      run(
        `insert into purchase_order_waiver (tenant_id, project_id, owner_org_id, order_id,
           requisition_line_id, line_no, waived_by, waived_at, reason)
         select tenant_id, project_id, owner_org_id, order_id, requisition_line_id, line_no,
           $2, now(), 'forged' from purchase_order_line where order_id = $1`,
        [order.id, who.officer.userId],
      ),
    ).rejects.toMatchObject({ constraint: 'purchase_content_frozen' });
    const { rows } = await run(
      `select actor_id, after_hash from audit_event
        where record_id = $1 and action = 'purchase_order.material_waived'`,
      [order.id],
    );
    expect(rows).toEqual([
      {
        actor_id: who.manager.userId,
        after_hash: hashState({
          status: 'pending',
          ownerOrgId: who.officer.organisationId,
          lineNo: 1,
          reason: 'Site consumable',
        }),
      },
    ]);
    order = await move<OrderDetail>(who.officer, url, 'submit', order);
    order = await ok<OrderDetail>(waive(who.manager));
    order = await move<OrderDetail>(who.manager, url, 'approve', order);
    const issued = await move<OrderDetail>(who.officer, url, 'issue', order);
    expect(issued.status).toBe('issued');
    expect(issued.waiverHistory).toMatchObject([given, given]);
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

  /** An order in the given status, for four tonnes of a fresh requisition. */
  async function orderAt(status: 'draft' | 'approved', party: Supplier, quantity = '4') {
    const requisition = await approvedRequisition();
    let order = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id, quantity) }),
      201,
    );
    if (status === 'approved') {
      const url = `${ORDERS}/${order.id}`;
      order = await move<OrderDetail>(who.officer, url, 'submit', order);
      order = await move<OrderDetail>(who.manager, url, 'approve', order);
    }
    return { requisition, order };
  }

  it.each([
    ['suspended', `status = 'suspended'`],
    ['given a new licence date', `licence_expires_on = '2030-01-01'`],
  ])('issues nothing to a supplier %s at the same moment', async (_, change) => {
    const party = await supplier();
    const { order } = await orderAt('approved', party);
    const race = await whileHeld(
      fixture.adminPool,
      (holder) =>
        holder.query(`update purchase_supplier set ${change}, updated_by = $2 where id = $1`, [
          party.id,
          who.officer.userId,
        ]),
      () => call(who.officer, 'POST', `${ORDERS}/${order.id}/issue`, { version: order.rowVersion }),
    );
    expect(race.waited).toBe(true);
    await refused(race.second, 422, 'PURCHASE_SUPPLIER_NOT_ALLOWED');
  });

  it('holds the supplier still while an order leaves draft', async () => {
    const party = await supplier();
    const { order } = await orderAt('draft', party);
    const race = await whileHeld(
      fixture.adminPool,
      (holder) =>
        holder.query(
          `update purchase_order set status = 'pending', submitted_by = $2 where id = $1`,
          [order.id, who.officer.userId],
        ),
      () =>
        run(`update purchase_supplier set name = 'Another', updated_by = $2 where id = $1`, [
          party.id,
          who.officer.userId,
        ]),
    );
    expect(race.waited).toBe(true);
    await expect(race.second).rejects.toMatchObject({ code: '23514' });
  });

  it('gives the last of a requisition line to one of two orders taking it at once', async () => {
    const party = await supplier();
    const { requisition, order } = await orderAt('draft', party, '1');
    const other = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, party.id, '1') }),
      201,
    );
    // Ten were asked for: six and six are more than that.
    const takeSix = 'update purchase_order_line set quantity = 6 where order_id = $1';
    const race = await whileHeld(
      fixture.adminPool,
      (holder) => holder.query(takeSix, [order.id]),
      () => run(takeSix, [other.id]),
    );
    expect(race.waited).toBe(true);
    await expect(race.second).rejects.toMatchObject({
      constraint: 'purchase_order_line_within_requisition',
    });
  });

  it('locks requisitions in one order, so crosswise orders wait and do not deadlock', async () => {
    const party = await supplier();
    const pair = [await approvedRequisition(), await approvedRequisition()].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    const [low, high] = pair as [RequisitionDetail, RequisitionDetail];
    const lock = 'select 1 from purchase_requisition where id = $1 for update';
    const body = orderFor(high, party.id, '1');
    const race = await whileHeld(
      fixture.adminPool,
      (holder) => holder.query(lock, [low.id]),
      () =>
        call(who.officer, 'POST', ORDERS, {
          body: { ...body, lines: [...body.lines, ...orderFor(low, party.id, '1').lines] },
        }),
      // The waiting order holds nothing of the later requisition yet.
      (holder) => holder.query(`${lock} nowait`, [high.id]),
    );
    expect(race.waited).toBe(true);
    const created = await race.second;
    expect(created.statusCode, created.body).toBe(201);
  });

  it('refuses a line that comes to more than a line may, in the service and the database', async () => {
    const draft = await ok<RequisitionDetail>(
      call(who.engineer, 'POST', REQUISITIONS, {
        body: {
          ...REQUISITION,
          lines: [{ description: 'Cement', unit: 'bag', quantity: '1000' }],
        },
      }),
      201,
    );
    const url = `${REQUISITIONS}/${draft.id}`;
    const sent = await move<RequisitionDetail>(who.engineer, url, 'submit', draft);
    const requisition = await move<RequisitionDetail>(who.surveyor, url, 'approve', sent);
    const party = await supplier();
    const body = orderFor(requisition, party.id, '1000');
    const priced = (unitPriceMinor: number) => ({
      ...body,
      lines: body.lines.map((line) => ({ ...line, unitPriceMinor })),
    });
    for (const quantity of ['1000', '999999999']) {
      const lines = priced(100_000_000_000).lines.map((line) => ({ ...line, quantity }));
      await refused(
        call(who.officer, 'POST', ORDERS, { body: { ...body, lines } }),
        422,
        'PURCHASE_AMOUNT_TOO_LARGE',
      );
    }
    const order = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: priced(1) }),
      201,
    );
    await expect(
      run('update purchase_order_line set unit_price_minor = 100000000000 where order_id = $1', [
        order.id,
      ]),
    ).rejects.toMatchObject({ constraint: 'purchase_order_line_amount_valid' });
  });
});

describe('closing requisitions and orders', () => {
  const requisitionOf = (id: string) =>
    ok<RequisitionDetail>(call(who.officer, 'GET', `${REQUISITIONS}/${id}`));

  /** An order for `quantity` of a requisition, taken as far as `issue`. */
  async function issuedOrder(
    requisition: RequisitionDetail,
    supplierId: string,
    quantity: string,
  ): Promise<OrderDetail> {
    const approved = await approvedOrder(requisition, supplierId, quantity);
    return move<OrderDetail>(who.officer, `${ORDERS}/${approved.id}`, 'issue', approved);
  }

  async function approvedOrder(
    requisition: RequisitionDetail,
    supplierId: string,
    quantity: string,
  ): Promise<OrderDetail> {
    const draft = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, supplierId, quantity) }),
      201,
    );
    const url = `${ORDERS}/${draft.id}`;
    const pending = await move<OrderDetail>(who.officer, url, 'submit', draft);
    return move<OrderDetail>(who.manager, url, 'approve', pending);
  }

  const cancel = (order: OrderDetail) =>
    move<OrderDetail>(who.officer, `${ORDERS}/${order.id}`, 'cancel', order, {
      reason: 'Supplier cannot deliver',
    });

  const closeByHand = (requisition: RequisitionDetail) =>
    call(who.officer, 'POST', `${REQUISITIONS}/${requisition.id}/close`, {
      version: requisition.rowVersion,
      body: { reason: 'No longer needed' },
    });

  it('closes a requisition when its last quantity is on an issued order', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const first = await approvedOrder(requisition, supplierId, '4');
    const rest = await approvedOrder(requisition, supplierId, '6');
    await move(who.officer, `${ORDERS}/${first.id}`, 'issue', first);
    // All of it is on orders, but one of them is not issued yet.
    expect(await requisitionOf(requisition.id)).toMatchObject({
      status: 'approved',
      closedHow: null,
    });

    await move(who.officer, `${ORDERS}/${rest.id}`, 'issue', rest);
    expect(await requisitionOf(requisition.id)).toMatchObject({
      status: 'closed',
      closedHow: 'ordered',
      approvedBy: who.surveyor.userId,
    });
    const { rows } = await run(
      `select action, actor_id from audit_event where record_id = $1 order by seq desc limit 1`,
      [requisition.id],
    );
    expect(rows[0]).toEqual({
      action: 'purchase_requisition.closed',
      actor_id: who.officer.userId,
    });
  });

  it('opens a requisition again when an order that completed it is cancelled', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const order = await issuedOrder(requisition, supplierId, '10');
    expect((await requisitionOf(requisition.id)).status).toBe('closed');

    await cancel(order);
    const again = await requisitionOf(requisition.id);
    expect(again).toMatchObject({ status: 'approved', closedHow: null });
    expect(again.lines[0]?.ordered).toBe('0.000');
    await issuedOrder(requisition, supplierId, '10');
    expect((await requisitionOf(requisition.id)).status).toBe('closed');
  });

  it('closes by hand with a reason, once no unissued order takes from it, and for good', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const issued = await issuedOrder(requisition, supplierId, '3');
    const open = await approvedOrder(requisition, supplierId, '2');
    await refused(closeByHand(requisition), 422, 'PURCHASE_STATE_INVALID');
    await cancel(open);

    const closed = await ok<RequisitionDetail>(closeByHand(requisition));
    expect(closed).toMatchObject({
      status: 'closed',
      closedHow: 'by_hand',
      decisionNote: 'No longer needed',
    });
    await refused(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, supplierId, '1') }),
      422,
      'PURCHASE_ORDER_EXCEEDS_REQUISITION',
    );
    await cancel(issued);
    expect((await requisitionOf(requisition.id)).status).toBe('closed');
  });

  it('closes an issued order, which keeps what it took and is not cancelled after', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const approved = await approvedOrder(requisition, supplierId, '4');
    const close = (order: OrderDetail) =>
      call(who.officer, 'POST', `${ORDERS}/${order.id}/close`, {
        version: order.rowVersion,
        body: { reason: 'The rest will not come' },
      });
    await refused(close(approved), 422, 'PURCHASE_STATE_INVALID');
    const issued = await move<OrderDetail>(
      who.officer,
      `${ORDERS}/${approved.id}`,
      'issue',
      approved,
    );

    const closed = await ok<OrderDetail>(close(issued));
    expect(closed).toMatchObject({ status: 'closed', decisionNote: 'The rest will not come' });
    await refused(
      call(who.officer, 'POST', `${ORDERS}/${closed.id}/cancel`, {
        version: closed.rowVersion,
        body: { reason: 'Too late' },
      }),
      422,
      'PURCHASE_STATE_INVALID',
    );
    expect((await requisitionOf(requisition.id)).lines[0]?.ordered).toBe('4.000');
  });

  it('counts what a closed order took towards the whole', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const first = await issuedOrder(requisition, supplierId, '6');
    await ok(
      call(who.officer, 'POST', `${ORDERS}/${first.id}/close`, {
        version: first.rowVersion,
        body: { reason: 'All that will come has come' },
      }),
    );
    await issuedOrder(requisition, supplierId, '4');
    expect((await requisitionOf(requisition.id)).status).toBe('closed');
  });

  it('lets only the company’s procurement officer close', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const order = await issuedOrder(requisition, supplierId, '4');
    const body = { reason: 'No longer needed' };
    const closing = (person: Person, url: string, version: number) =>
      call(person, 'POST', `${url}/close`, { version, body });

    const orderUrl = `${ORDERS}/${order.id}`;
    const requisitionUrl = `${REQUISITIONS}/${requisition.id}`;
    await refused(closing(who.manager, orderUrl, order.rowVersion), 403, 'FORBIDDEN');
    await refused(closing(who.engineer, requisitionUrl, requisition.rowVersion), 403, 'FORBIDDEN');
    await refused(closing(who.rival, orderUrl, order.rowVersion), 404, 'NOT_FOUND');
    await refused(closing(who.rival, requisitionUrl, requisition.rowVersion), 404, 'NOT_FOUND');
  });

  it('is held by the database when no service is in the way', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    await approvedOrder(requisition, supplierId, '2');
    const set = (status: string, closedHow: string | null) =>
      run(`update purchase_requisition set status = $2, closed_how = $3 where id = $1`, [
        requisition.id,
        status,
        closedHow,
      ]);
    await expect(set('closed', 'by_hand')).rejects.toMatchObject({
      constraint: 'purchase_requisition_open_orders',
    });

    const other = await approvedRequisition();
    await expect(
      run(`update purchase_requisition set status = 'closed' where id = $1`, [other.id]),
    ).rejects.toMatchObject({ constraint: 'purchase_requisition_closed_how' });
    await ok(closeByHand(other));
    await expect(
      run(`update purchase_requisition set status = 'approved', closed_how = null where id = $1`, [
        other.id,
      ]),
    ).rejects.toMatchObject({ constraint: 'purchase_step_allowed' });
  });

  it('counts after a cancellation that is going on, not beside it', async () => {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const other = await issuedOrder(requisition, supplierId, '6');
    const last = await approvedOrder(requisition, supplierId, '4');
    const race = await whileHeld(
      fixture.adminPool,
      async (holder) => {
        await holder.query(`select 1 from purchase_requisition where id = $1 for update`, [
          requisition.id,
        ]);
        await holder.query(
          `update purchase_order set status = 'cancelled', updated_by = $2 where id = $1`,
          [other.id, who.officer.userId],
        );
      },
      () => call(who.officer, 'POST', `${ORDERS}/${last.id}/issue`, { version: last.rowVersion }),
    );
    expect(race.waited).toBe(true);
    const issued = await race.second;
    expect(issued.statusCode, issued.body).toBe(200);
    expect((await requisitionOf(requisition.id)).status).toBe('approved');
  });
});

describe('what each role may not do', () => {
  const noted = { reason: 'Not mine to decide' };

  /** An order at a step, so that only the person's role can be what refuses them. */
  async function orderAt(step: 'pending' | 'approved'): Promise<OrderDetail> {
    const requisition = await approvedRequisition();
    const { id: supplierId } = await supplier();
    const draft = await ok<OrderDetail>(
      call(who.officer, 'POST', ORDERS, { body: orderFor(requisition, supplierId) }),
      201,
    );
    const url = `${ORDERS}/${draft.id}`;
    const pending = await move<OrderDetail>(who.officer, url, 'submit', draft);
    return step === 'pending' ? pending : move<OrderDetail>(who.manager, url, 'approve', pending);
  }

  const forbidden = (
    person: Person,
    url: string,
    step: string,
    row: { rowVersion: number },
    body?: object,
  ) =>
    refused(
      call(person, 'POST', `${url}/${step}`, {
        version: row.rowVersion,
        ...(body === undefined ? {} : { body }),
      }),
      403,
      'FORBIDDEN',
    );

  it('lets the buyer who orders neither approve the order nor send it back', async () => {
    const order = await orderAt('pending');
    await forbidden(who.officer, `${ORDERS}/${order.id}`, 'approve', order);
    await forbidden(who.officer, `${ORDERS}/${order.id}`, 'return', order, noted);
  });

  it('lets the person who approves an order neither issue nor cancel it', async () => {
    const order = await orderAt('approved');
    await forbidden(who.manager, `${ORDERS}/${order.id}`, 'issue', order);
    await forbidden(who.manager, `${ORDERS}/${order.id}`, 'cancel', order, noted);
  });

  it('lets whoever raises a requisition neither approve it nor send it back', async () => {
    const draft = await ok<RequisitionDetail>(
      call(who.engineer, 'POST', REQUISITIONS, { body: REQUISITION }),
      201,
    );
    const url = `${REQUISITIONS}/${draft.id}`;
    const sent = await move<RequisitionDetail>(who.engineer, url, 'submit', draft);
    await forbidden(who.engineer, url, 'approve', sent);
    await forbidden(who.engineer, url, 'return', sent, noted);
  });

  it('lets whoever only sees suppliers neither suspend nor end one', async () => {
    const party = await supplier();
    await forbidden(who.engineer, `${SUPPLIERS}/${party.id}`, 'suspend', party);
    await forbidden(who.engineer, `${SUPPLIERS}/${party.id}`, 'end', party);
  });
});

describe('what a supplier and a requisition keep', () => {
  it('changes a supplier only at the version that was read', async () => {
    const party = await supplier();
    const stale = { version: party.rowVersion - 1 };
    const url = `${SUPPLIERS}/${party.id}`;
    await refused(
      call(who.officer, 'PATCH', url, { ...stale, body: { taxNumber: '9' } }),
      409,
      'STALE_VERSION',
    );
    await refused(call(who.officer, 'POST', `${url}/suspend`, stale), 409, 'STALE_VERSION');
  });

  it('keeps no approval note from an earlier approval', async () => {
    const first = await approve(await proposed(), { note: 'Rebar only' });
    const url = `${SUPPLIERS}/${first.id}`;
    const suspended = await move<Supplier>(who.officer, url, 'suspend', first);
    const again = await move<Supplier>(who.manager, url, 'approve', suspended, {});
    expect(again).toMatchObject({ status: 'approved', approvalNote: null });
  });

  it('holds the lines of a requisition still once it has left draft', async () => {
    const requisition = await approvedRequisition();
    const line = requisition.lines[0]?.id;
    const frozen = { constraint: 'purchase_content_frozen' };
    await expect(
      run(`update purchase_requisition_line set quantity = 99 where id = $1`, [line]),
    ).rejects.toMatchObject(frozen);
    await expect(
      run(`delete from purchase_requisition_line where id = $1`, [line]),
    ).rejects.toMatchObject(frozen);
  });

  it('lets only the approval name who approved', async () => {
    const requisition = await approvedRequisition();
    await expect(
      run(`update purchase_requisition set approved_by = $2 where id = $1`, [
        requisition.id,
        who.officer.userId,
      ]),
    ).rejects.toMatchObject({ constraint: 'purchase_step_allowed' });
  });
});
