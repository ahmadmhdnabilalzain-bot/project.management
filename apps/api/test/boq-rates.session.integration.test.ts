/**
 * Rate analysis (slice BOQ-4) through real sessions: a build-up gives the expected fils, its rate
 * becomes the price, and no other company reads a line or a figure of it.
 */
import type { BoqBuildUp, BoqItem, BoqItemPrice } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BILLS,
  type BoqApp,
  type BoqSeat,
  errorsOf,
  file,
  HEAD,
  ITEM_INPUT,
  startBoqApp,
} from './support/boq-app.js';
import { reviewFlow } from './support/boq-review-flow.js';
import type { Person } from './support/seats.js';

const TYPED = 1_000;
let boq: BoqApp;
let contractId: string;

beforeAll(async () => {
  boq = await startBoqApp();
  contractId = await boq.mainContract();
}, 240_000);

afterAll(() => boq.stop());

const flow = reviewFlow(() => ({ boq, contractId }), TYPED);

/** A cost no log line may hold. */
const MARKED_COST = 987_654_321;
const part = (over: object = {}) => ({
  kind: 'material',
  name: 'Ready-mix zzq',
  unit: 'm³',
  quantity: '1.05',
  unitCostMinor: 30_000,
  upliftBp: 500,
  ...over,
});
/** 330.75 of material, 65.00 of labour and 12.34 of plant. */
const PARTS = [
  part(),
  part({
    kind: 'labour',
    name: 'Concretor',
    unit: 'h',
    quantity: '2.5',
    unitCostMinor: 2_000,
    upliftBp: 3_000,
  }),
  part({
    kind: 'plant',
    name: 'Pump',
    unit: 'h',
    quantity: '1',
    unitCostMinor: 1_234,
    upliftBp: 0,
  }),
];
const RATE = 40_809;
const body = (components: object[] = PARTS) => ({ currency: 'AED', components });

async function draft(over: object = {}) {
  const { id } = await boq.newBill(boq.who.commercial);
  const bill = `${BILLS}/${id}`;
  const item = await boq.addItem(boq.who.commercial, id, {
    ...ITEM_INPUT,
    quantity: '10',
    ...over,
  });
  const path = `${bill}/items/${item.id}`;
  return { id, bill, item, path, buildUp: `${path}/build-up` };
}
const save = async (url: string, components: object[] = PARTS, version?: number) =>
  (
    await boq.ok(boq.who.commercial, 'PUT', url, {
      body: body(components),
      ...(version === undefined ? {} : { version }),
    })
  ).json<BoqBuildUp>();
const readAs = async (person: Person, url: string) =>
  (await boq.ok(person, 'GET', url)).json<BoqBuildUp>();
const use = async (url: string, version: number) =>
  (await boq.ok(boq.who.commercial, 'PUT', `${url}/rate`, { version })).json<BoqItemPrice>();

describe('the company that owns the bill', () => {
  it('saves a build-up, and the server gives the rate to the fil', async () => {
    const { buildUp } = await draft();
    expect(await readAs(boq.who.commercial, buildUp)).toMatchObject({
      components: [],
      rateMinor: 0,
      rowVersion: null,
      isUsed: false,
    });

    const saved = await save(buildUp);

    expect(saved).toMatchObject({ rateMinor: RATE, rowVersion: 1, isUsed: false });
    expect(await readAs(boq.who.surveyor, buildUp)).toEqual(saved);
  });

  it('prices the item with it, until a price is typed or the build-up changes', async () => {
    const { bill, buildUp, path } = await draft();
    await save(buildUp);

    const price = await use(buildUp, 1);
    expect(price).toMatchObject({ rateMinor: RATE, amountMinor: RATE * 10, fromBuildUp: true });
    expect((await readAs(boq.who.commercial, buildUp)).isUsed).toBe(true);

    const typed = await boq.ok(boq.who.commercial, 'PUT', `${path}/price`, {
      version: price.rowVersion,
      body: { currency: 'AED', rateMinor: TYPED },
    });
    expect(typed.json()).toMatchObject({ rateMinor: TYPED, fromBuildUp: false });

    await use(buildUp, 1);
    await save(buildUp, [part()], 1);
    const [after] = (await boq.pricesOf(boq.who.commercial, bill.split('/').pop() ?? '')).prices;
    expect(after).toMatchObject({ rateMinor: RATE, fromBuildUp: false });
  });

  it('refuses a version that is not the one held', async () => {
    const { buildUp } = await draft();
    await save(buildUp);
    const calls = [
      await boq.call(boq.who.commercial, 'PUT', buildUp, { body: body() }),
      await boq.call(boq.who.commercial, 'PUT', buildUp, { body: body(), version: 2 }),
      await boq.call(boq.who.commercial, 'PUT', `${buildUp}/rate`, { version: 2 }),
    ];
    expect(calls.map((response) => response.statusCode)).toEqual([409, 409, 409]);
  });

  it('removes a build-up that is saved empty, and with a change of kind', async () => {
    const made = await draft();
    await save(made.buildUp);
    expect(await save(made.buildUp, [], 1)).toMatchObject({ rowVersion: null, rateMinor: 0 });

    await save(made.buildUp);
    const other = { ...ITEM_INPUT, quantity: '1' };
    const asSum = await boq.ok(boq.who.commercial, 'PUT', made.path, {
      version: made.item.rowVersion,
      body: { ...other, kind: 'lump_sum' },
    });
    await boq.ok(boq.who.commercial, 'PUT', made.path, {
      version: asSum.json<BoqItem>().rowVersion,
      body: other,
    });
    expect((await readAs(boq.who.commercial, made.buildUp)).components).toEqual([]);
  });

  it('keeps it on an item that a quantity file keeps', async () => {
    const { bill, buildUp, id } = await draft();
    await save(buildUp);
    await use(buildUp, 1);

    await boq.ok(boq.who.commercial, 'POST', `${bill}/import`, {
      body: file(HEAD, 'A1,Blinding concrete,m³,10,,'),
    });

    const [item] = await boq.itemsOf(boq.who.commercial, id);
    const kept = await readAs(boq.who.commercial, `${bill}/items/${item?.id ?? ''}/build-up`);
    expect(kept).toMatchObject({ rateMinor: RATE, isUsed: true, rowVersion: 1 });
    expect(kept.components).toHaveLength(3);
  });

  it('has no build-up for a lump sum', async () => {
    const { buildUp } = await draft({ kind: 'lump_sum', quantity: '1' });
    const response = await boq.call(boq.who.commercial, 'PUT', buildUp, { body: body() });
    expect(errorsOf(response).code).toBe('BOQ_KIND_MISMATCH');
  });

  it.each([
    ['plant with an addition', part({ kind: 'plant' })],
    ['a quantity of nothing', part({ quantity: '0.000' })],
    ['a seventh decimal', part({ quantity: '0.0000001' })],
    ['a rate of its own', { ...part(), rateMinor: 5 }],
  ])('refuses %s', async (_name, component) => {
    const { buildUp } = await draft();
    const response = await boq.call(boq.who.commercial, 'PUT', buildUp, {
      body: body([component]),
    });
    expect(response.statusCode, response.body).toBe(400);
  });

  it.each([
    ['a rate', '1000000'],
    // The rate itself fits; ten units of it do not.
    ['an amount', '1000'],
  ])('refuses %s past what the product holds', async (_name, quantity) => {
    const { buildUp } = await draft();
    const components = [part({ quantity, unitCostMinor: 9_000_000_000_000, upliftBp: 0 })];
    const response = await boq.call(boq.who.commercial, 'PUT', buildUp, { body: body(components) });
    expect(errorsOf(response).code, response.body).toBe('BOQ_AMOUNT_TOO_LARGE');
    expect((await readAs(boq.who.commercial, buildUp)).components).toEqual([]);
  });

  it('keeps it out of the log', async () => {
    const { buildUp } = await draft();
    const from = boq.logLines.length;
    await save(buildUp, [part({ unitCostMinor: MARKED_COST, upliftBp: 0, quantity: '1' })]);
    await use(buildUp, 1);
    const said = boq.logLines.slice(from).join('');
    expect(said).not.toContain(String(MARKED_COST));
    expect(said).not.toContain('zzq');
  });
});

describe('a bill that was sent', () => {
  it('keeps its build-up, which the next revision copies', async () => {
    const { id, bill, item } = await flow.draftBill();
    const url = `${bill}/items/${item.id}/build-up`;
    await save(url);
    await use(url, 1);
    await boq.ok(boq.who.commercial, 'POST', `${bill}/submissions`);

    const sent = await boq.call(boq.who.commercial, 'PUT', url, { body: body(), version: 1 });
    expect(errorsOf(sent).code).toBe('BOQ_REVISION_NOT_DRAFT');
    // The employer reads the price that was sent, never what it is built from.
    expect((await boq.call(boq.who.director, 'GET', url)).statusCode).toBe(403);
    const [asSent] = (await boq.pricesOf(boq.who.finance, id)).prices;
    expect(asSent).toMatchObject({ rateMinor: RATE, fromBuildUp: false });

    expect((await flow.decide(boq.who.consultant, id, 'revise_and_resubmit')).statusCode).toBe(200);
    await boq.ok(boq.who.commercial, 'POST', `${bill}/revisions`);
    const [next] = await boq.itemsOf(boq.who.commercial, id);
    const copy = await readAs(boq.who.commercial, `${bill}/items/${next?.id ?? ''}/build-up`);
    expect(copy).toMatchObject({ rateMinor: RATE, isUsed: true });
    expect(copy.components).toHaveLength(3);
  });
});

describe('a component', () => {
  it('is tied to its build-up by tenant, project and item, not by the item alone', async () => {
    const found = await boq.run(
      `select pg_get_constraintdef(oid) as definition from pg_constraint
        where conname = 'boq_rate_component_build_up_fk'`,
    );
    expect(found.rows).toEqual([
      {
        definition:
          'FOREIGN KEY (tenant_id, project_id, item_id) REFERENCES boq_rate_build_up(tenant_id, project_id, item_id) ON DELETE CASCADE',
      },
    ]);
  });
});

describe('every other person', () => {
  const OTHERS: readonly BoqSeat[] = [
    'manager',
    'foreman',
    'rival',
    'finance',
    'director',
    'representative',
    'pmc',
    'consultant',
  ];

  it.each(OTHERS)('%s neither reads, writes nor uses a build-up', async (seat) => {
    const { buildUp } = await draft();
    await save(buildUp);
    const person = boq.who[seat];
    const calls = [
      await boq.call(person, 'GET', buildUp),
      await boq.call(person, 'PUT', buildUp, { body: body(), version: 1 }),
      await boq.call(person, 'PUT', `${buildUp}/rate`, { version: 1 }),
    ];
    for (const response of calls) {
      expect([403, 404], response.body).toContain(response.statusCode);
      expect(response.body).not.toContain('zzq');
      expect(response.body).not.toContain(String(RATE));
    }
  });
});
