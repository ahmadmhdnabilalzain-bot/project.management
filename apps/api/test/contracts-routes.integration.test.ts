/**
 * The contract register over HTTP (P-CON-2): every participant reads headers without an amount,
 * only the two contracting parties read a value, and each read of it is audited.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BASE, type Seat, startContractApp } from './support/contract-app.js';
import { PARTY, seedContract } from './support/contract-fixtures.js';

/** An amount nobody could produce by accident: it must appear only to the two parties. */
const SENTINEL = 765432109;
const value = { currency: 'AED', contractSumMinor: SENTINEL, contractSumAedMinor: SENTINEL };

let world: Awaited<ReturnType<typeof startContractApp>>;
let main: string;
let subcontractId: string;

/** A subcontract: the main contractor employs. */
const subcontractBody = () => ({
  kind: 'subcontract',
  parentContractId: main,
  title: 'MEP works',
  parties: [
    { participantId: PARTY.mainContractor, role: 'employer' },
    // Record-only: a subcontractor has no login, so its employer is the one reader (L-061).
    { participantId: PARTY.domestic, role: 'contractor' },
  ],
  commercial: value,
});

beforeAll(async () => {
  world = await startContractApp();
  await world.setStage('construction');
  // Seeded with its value and a PMC party, so that the reads below stand on their own.
  main = await seedContract(world.database, {
    kind: 'main',
    employer: PARTY.developer,
    contractor: PARTY.mainContractor,
    roles: [[PARTY.pmc, 'pmc']],
    sum: BigInt(SENTINEL),
  });
  const created = await world.call('mainContractor', 'POST', BASE, { payload: subcontractBody() });
  expect(created.statusCode, created.body).toBe(201);
  subcontractId = created.json<{ id: string }>().id;
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const versionOf = async (contractId: string) =>
  (await world.call('developer', 'GET', `${BASE}/${contractId}`)).json<{ rowVersion: number }>()
    .rowVersion;

const HEADERS_ONLY: readonly Seat[] = [
  'representative',
  'pmc',
  'costConsultant',
  'leadConsultant',
  'mepContractor',
];
const ALL: readonly Seat[] = ['developer', 'mainContractor', ...HEADERS_ONLY];
const MONEY = /765432109|Minor|currency|amount/i;

describe('headers', () => {
  it.each(ALL)('%s reads the register, with no amount in any body', async (seat) => {
    for (const url of [BASE, `${BASE}/${main}`, `${BASE}/${main}/parties`]) {
      const response = await world.call(seat, 'GET', url);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.body).not.toMatch(MONEY);
    }
  });

  it('numbers a contract that names no reference', async () => {
    const response = await world.call('developer', 'GET', `${BASE}/${subcontractId}`);
    expect(response.json<{ reference: string }>().reference).toMatch(/CTR/);
  });

  it('filters and pages the list', async () => {
    const list = async (query: string) =>
      (await world.call('developer', 'GET', `${BASE}?${query}`)).json<{
        items: { id: string }[];
        nextCursor: string | null;
      }>();
    expect((await list('kind=subcontract')).items.map((c) => c.id)).toEqual([subcontractId]);
    const first = await list('limit=1');
    expect(first.items).toHaveLength(1);
    const second = await list(`limit=1&cursor=${String(first.nextCursor)}`);
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    expect((await world.call('developer', 'GET', `${BASE}?cursor=%21`)).statusCode).toBe(400);
  });

  it('answers 404 for a contract that does not exist', async () => {
    const response = await world.call('developer', 'GET', `${BASE}/${PARTY.developer}`);
    expect(response.statusCode).toBe(404);
  });
});

describe('the value', () => {
  it.each(['developer', 'mainContractor'] as const)('is read by %s, and audited', async (seat) => {
    const count = async () =>
      (await world.rows(`select 1 from audit_event where action = 'contract_value.read'`)).length;
    const before = await count();
    const response = await world.call(seat, 'GET', `${BASE}/${main}/commercial`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ ...value, rowVersion: 1 });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(await count()).toBe(before + 1);
  });

  it.each(HEADERS_ONLY)('is not shown to %s', async (seat) => {
    for (const url of [`${BASE}/${main}/commercial`, `${BASE}/${main}/authority/${PARTY.pmc}`]) {
      const response = await world.call(seat, 'GET', url);
      expect(response.statusCode, response.body).toBe(403);
      expect(response.json()).toMatchObject({ code: 'CONTRACT_VALUE_NOT_SHOWN' });
      expect(response.body).not.toContain(String(SENTINEL));
    }
  });

  it('gives the same refusal whether or not a value was entered', async () => {
    const bare = await seedContract(world.database, {
      kind: 'main',
      employer: PARTY.developer,
      contractor: PARTY.mepContractor,
    });
    const shape = async (contractId: string) => {
      const response = await world.call('pmc', 'GET', `${BASE}/${contractId}/commercial`);
      const { requestId, instance, ...body } = response.json<Record<string, unknown>>();
      expect([requestId, instance]).not.toContain(undefined);
      return { status: response.statusCode, body, type: response.headers['content-type'] };
    };
    expect(await shape(bare)).toEqual(await shape(main));
    const entered = await world.call('developer', 'GET', `${BASE}/${bare}/commercial`);
    expect(entered.statusCode).toBe(404);
  });

  it('hides a subcontract’s value from the client and the consultants', async () => {
    for (const seat of ['developer', 'representative', 'leadConsultant'] as const) {
      const response = await world.call(seat, 'GET', `${BASE}/${subcontractId}/commercial`);
      expect(response.statusCode, response.body).toBe(403);
    }
  });

  it('shows a consultant no amount, its own fee included', async () => {
    const appointed = await world.call('mainContractor', 'POST', BASE, {
      payload: {
        kind: 'consultancy',
        parentContractId: main,
        parties: [
          { participantId: PARTY.mainContractor, role: 'employer' },
          { participantId: PARTY.subConsultant, role: 'contractor' },
        ],
        commercial: value,
      },
    });
    const url = `${BASE}/${appointed.json<{ id: string }>().id}/commercial`;
    const own = await world.call('subConsultant', 'GET', url);
    expect(own.statusCode, own.body).toBe(403);
    expect(own.body).not.toContain(String(SENTINEL));
    expect((await world.call('mainContractor', 'GET', url)).statusCode).toBe(200);
  });

  it('is changed by the employer only, on the version read', async () => {
    const url = `${BASE}/${subcontractId}/commercial`;
    const byContractor = await world.call('mepContractor', 'PUT', url, {
      payload: value,
      ifMatch: 1,
    });
    expect(byContractor.statusCode, byContractor.body).toBe(403);
    const stale = await world.call('mainContractor', 'PUT', url, { payload: value, ifMatch: 9 });
    expect(stale.statusCode, stale.body).toBe(409);
    const changed = await world.call('mainContractor', 'PUT', url, { payload: value, ifMatch: 1 });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json()).toMatchObject({ rowVersion: 2 });
  });

  it('keeps the approval limit to the two parties', async () => {
    const url = `${BASE}/${main}/authority/${PARTY.pmc}`;
    const set = await world.call('developer', 'PUT', url, {
      payload: { role: 'pmc', delegationRef: null, approvalLimitMinor: SENTINEL },
      ifMatch: await versionOf(main),
    });
    expect(set.statusCode, set.body).toBe(200);
    for (const seat of ['developer', 'mainContractor'] as const) {
      const read = await world.call(seat, 'GET', url);
      expect(read.json()).toEqual({
        items: [{ role: 'pmc', delegationRef: null, approvalLimitMinor: SENTINEL }],
      });
    }
  });

  it('never enters an audit entry or an event', async () => {
    const events = await world.rows<{ payload: unknown; event_type: string }>(
      `select event_type, payload from outbox_event`,
    );
    expect(events.map((event) => event.event_type)).toEqual(
      expect.arrayContaining(['contract.created.v1', 'contract_commercial.changed.v1']),
    );
    const audit = await world.rows(`select * from audit_event`);
    const text = JSON.stringify([events, audit], (_key, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    );
    expect(text).not.toContain(String(SENTINEL));
  });
});

describe('refusals', () => {
  const count = async () => (await world.rows('select 1 from contract')).length;

  it.each(['title', 'reference'])('refuses an amount in %s before any write', async (field) => {
    const before = await count();
    const response = await world.call('mainContractor', 'POST', BASE, {
      payload: { ...subcontractBody(), [field]: 'Works AED 4,500,000' },
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(await count()).toBe(before);
  });

  it('refuses a reference already used, and a role already held, with their own codes', async () => {
    const first = await world.call('developer', 'GET', `${BASE}/${subcontractId}`);
    const { reference } = first.json<{ reference: string }>();
    const before = await count();
    const taken = await world.call('mainContractor', 'POST', BASE, {
      payload: { ...subcontractBody(), reference },
    });
    expect(taken.statusCode, taken.body).toBe(422);
    expect(taken.json()).toMatchObject({ code: 'CONTRACT_REFERENCE_TAKEN' });
    expect(await count()).toBe(before);
    const held = await world.call('mainContractor', 'POST', `${BASE}/${subcontractId}/parties`, {
      payload: { participantId: PARTY.domestic, role: 'contractor' },
    });
    expect(held.statusCode, held.body).toBe(422);
  });

  it('gives and takes a role, once per idempotency key', async () => {
    const once = randomUUID();
    const url = `${BASE}/${subcontractId}/parties`;
    const payload = { participantId: PARTY.costConsultant, role: 'administrator' };
    const added = await world.call('mainContractor', 'POST', url, {
      payload: { participantId: PARTY.mainContractor, role: 'administrator' },
      key: once,
    });
    expect(added.statusCode, added.body).toBe(201);
    const again = await world.call('mainContractor', 'POST', url, {
      payload: { participantId: PARTY.mainContractor, role: 'administrator' },
      key: once,
    });
    expect(again.headers['idempotent-replayed']).toBe('true');
    const barred = await world.call('mainContractor', 'POST', url, { payload });
    expect(barred.statusCode, barred.body).toBe(422);
    const removed = await world.call(
      'mainContractor',
      'DELETE',
      `${url}/${PARTY.mainContractor}/roles/administrator`,
      { ifMatch: await versionOf(subcontractId) },
    );
    expect(removed.statusCode, removed.body).toBe(200);
  });

  it('lets only the employer edit the header, on the version read', async () => {
    const url = `${BASE}/${subcontractId}`;
    const version = (await world.call('developer', 'GET', url)).json<{ rowVersion: number }>()
      .rowVersion;
    const payload = { title: 'MEP installation works' };
    const other = await world.call('mepContractor', 'PATCH', url, { payload, ifMatch: version });
    expect(other.statusCode).toBe(403);
    expect((await world.call('mainContractor', 'PATCH', url, { payload })).statusCode).toBe(428);
    const changed = await world.call('mainContractor', 'PATCH', url, { payload, ifMatch: version });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json()).toMatchObject({ rowVersion: version + 1, title: payload.title });
  });
});

/** `developer_finance` writes for the developer, on contracts its own company is a party to. */
describe('the developer’s own contracts', () => {
  const mainBody = (employer: string) => ({
    kind: 'main',
    parties: [
      { participantId: employer, role: 'employer' },
      { participantId: PARTY.mepContractor, role: 'contractor' },
    ],
  });

  it('are created, valued and edited by developer finance', async () => {
    const created = await world.call('developer', 'POST', BASE, {
      payload: { ...mainBody(PARTY.developer), commercial: value },
    });
    expect(created.statusCode, created.body).toBe(201);
    const url = `${BASE}/${created.json<{ id: string }>().id}`;
    const changed = await world.call('developer', 'PUT', `${url}/commercial`, {
      payload: value,
      ifMatch: 1,
    });
    expect(changed.statusCode, changed.body).toBe(200);
    const patched = await world.call('developer', 'PATCH', url, {
      payload: { title: 'Enabling works' },
      ifMatch: 1,
    });
    expect(patched.statusCode, patched.body).toBe(200);
  });

  it('cannot be written for a company the writer does not work for', async () => {
    const response = await world.call('developer', 'POST', BASE, { payload: mainBody(PARTY.pmc) });
    expect(response.statusCode, response.body).toBe(403);
  });

  // Naming itself beside them, in a delegated role, does not make two other companies' contract its own.
  it('cannot be written for others by naming itself in a delegated role', async () => {
    const response = await world.call('developer', 'POST', BASE, {
      payload: {
        ...mainBody(PARTY.pmc),
        parties: [...mainBody(PARTY.pmc).parties, { participantId: PARTY.developer, role: 'pmc' }],
      },
    });
    expect(response.statusCode, response.body).toBe(403);
  });

  it('are not written by the client’s representative', async () => {
    const response = await world.call('representative', 'POST', BASE, {
      payload: mainBody(PARTY.developer),
    });
    expect(response.statusCode, response.body).toBe(403);
  });
});
