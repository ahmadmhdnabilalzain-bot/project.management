/**
 * Purchasing as signed-in people use it: the buying company's requisition and order from draft to
 * issue, the second person, prices, and what another company sees (nothing). Real application,
 * sessions, tables and row-level security; only the identity provider is a stand-in.
 */
import { randomUUID } from 'node:crypto';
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
  lines: [{ requisitionLineId: requisition.lines[0]?.id, quantity, unitPriceMinor: 250_000 }],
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
    // Nothing has checked the materials yet (PU-9), and the order says so.
    expect(draft.materialApproval).toBe('not_checked');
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
