/**
 * The guards of a bill's prices and of what a file may bring in (slice BOQ-1), through real
 * sessions: each test fails when its guard is taken away.
 */
import type { BoqPriceList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BoqAccess } from '../src/modules/boq/boq.access.js';
import {
  BILLS,
  type BoqApp,
  errorsOf,
  file,
  HEAD,
  ITEM_INPUT,
  startBoqApp,
} from './support/boq-app.js';

/** The largest amount the product holds, in minor units. */
const LIMIT = 9_000_000_000_000_000;
const RATE = 987_654_321;
let boq: BoqApp;

beforeAll(async () => {
  boq = await startBoqApp();
}, 240_000);

afterAll(() => boq.stop());

async function pricedBill(rateMinor = RATE) {
  const { id } = await boq.newBill(boq.who.commercial);
  const bill = `${BILLS}/${id}`;
  const item = await boq.addItem(boq.who.commercial, id);
  const price = `${bill}/items/${item.id}/price`;
  await boq.ok(boq.who.commercial, 'PUT', price, { body: { currency: 'AED', rateMinor } });
  return { id, bill, item, price };
}

const ratesOf = async (billId: string) =>
  (await boq.pricesOf(boq.who.commercial, billId)).prices.map((one) => one.rateMinor);

// No role holds `boq:edit` without `boq:view_price` today (the policy's own test), so the person
// is made by taking that one permission away.
describe('who may change a bill and may not see its prices', () => {
  const blind = () => {
    const may = Reflect.get<BoqAccess, 'may'>(BoqAccess.prototype, 'may');
    return vi.spyOn(BoqAccess.prototype, 'may').mockImplementation(function (
      this: BoqAccess,
      caller,
      permission,
    ) {
      return permission !== 'boq:view_price' && may.call(this, caller, permission);
    });
  };

  it('moves no quantity of a priced line, and learns nothing of the rate by trying', async () => {
    const { bill, item } = await pricedBill();
    const url = `${bill}/items/${item.id}`;
    const put = (quantity: string, descriptionEn = 'Blinding concrete') =>
      boq.call(boq.who.commercial, 'PUT', url, {
        body: { ...ITEM_INPUT, quantity, descriptionEn },
        version: item.rowVersion,
      });
    const spy = blind();
    try {
      // A quantity that would pass and one past the largest amount answer the same.
      expect([(await put('13')).statusCode, (await put('999999999999')).statusCode]).toEqual([
        403, 403,
      ]);
      const load = (quantity: string) =>
        boq.call(boq.who.commercial, 'POST', `${bill}/import`, {
          body: file(HEAD, `A1,Blinding concrete,m³,${quantity},,`),
        });
      expect((await load('13')).statusCode).toBe(403);
      expect((await load('12.5000')).statusCode).toBeLessThan(300);
    } finally {
      spy.mockRestore();
    }
  });

  it('still changes the words of a priced line', async () => {
    const { bill, item } = await pricedBill();
    const spy = blind();
    try {
      const changed = await boq.call(boq.who.commercial, 'PUT', `${bill}/items/${item.id}`, {
        body: { ...ITEM_INPUT, descriptionEn: 'Blinding, 50 thick' },
        version: item.rowVersion,
      });
      expect(changed.statusCode, changed.body).toBe(200);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('another company that holds a grant on the bill', () => {
  it('reads no price of it and writes none', async () => {
    const { id, bill, item, price } = await pricedBill();
    const rival = boq.who.rival;
    const added = await boq.addItem(boq.who.commercial, id, { ...ITEM_INPUT, itemNo: 'A2' });
    await boq.run(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       select tenant_id, project_id, record_type, record_id, $2, 'reviewer', org_id
         from record_party_grant where record_id = $1`,
      [id, rival.organisationId],
    );
    // A draft is its owner's alone, so the revision is marked as sent, past the rules of sending.
    await boq.run(`begin; set local session_replication_role = replica;
      update boq_revision set status = 'submitted', private_to_org_id = null
       where bill_id = '${id}'; commit`);
    await boq.ok(rival, 'GET', bill);

    const read = await boq.call(rival, 'GET', `${bill}/prices`);
    expect(read.json<BoqPriceList>()).toMatchObject({ prices: [], totalMinor: '0' });
    const body = { currency: 'AED', rateMinor: 1 };
    expect((await boq.call(rival, 'PUT', price, { body })).statusCode).toBe(403);
    const other = price.replace(item.id, added.id);
    expect((await boq.call(rival, 'PUT', other, { body })).statusCode).toBe(403);
    const imported = await boq.call(rival, 'POST', `${bill}/prices/import`, {
      body: file(HEAD, 'A2,x,m³,1,1,'),
    });
    expect(imported.statusCode).toBe(403);
    // Nor does it change or send the bill: its role would, on a bill of its own.
    const another = await boq.call(rival, 'POST', `${bill}/items`, { body: ITEM_INPUT });
    expect(another.statusCode).toBe(403);
    expect((await boq.call(rival, 'POST', `${bill}/submissions`)).statusCode).toBe(403);
    expect((await boq.call(rival, 'POST', `${bill}/revisions`)).statusCode).toBe(403);
    expect(await ratesOf(id)).toEqual([RATE]);
  });
});

describe('a colleague whose role reads quantities only', () => {
  it('neither reads, writes nor imports a price', async () => {
    const { id, bill, price } = await pricedBill();
    const manager = boq.who.manager;
    await boq.ok(manager, 'GET', bill);

    const calls = [
      await boq.call(manager, 'GET', `${bill}/prices`),
      await boq.call(manager, 'PUT', price, {
        version: 1,
        body: { currency: 'AED', rateMinor: 1 },
      }),
      await boq.call(manager, 'POST', `${bill}/prices/import`, {
        body: file(HEAD, 'A1,x,m³,1,1,'),
      }),
    ];

    expect(calls.map((response) => response.statusCode)).toEqual([403, 403, 403]);
    expect(await ratesOf(id)).toEqual([RATE]);
  });
});

describe('a section heading of a file', () => {
  it.each([
    ['title', '1,Earth\u0000works,,,,'],
    ['code', '1\u0000,Earthworks,,,,'],
  ])('is refused with its row when its %s holds a character nobody sees', async (_, heading) => {
    const { id } = await boq.newBill(boq.who.commercial);

    const response = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(HEAD, heading, 'A1,Soil,m³,1,,'),
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(errorsOf(response).errors).toEqual([
      { path: 'rows.2.section', message: 'TEXT_INVALID' },
    ]);
  });
});

describe('a description typed with a character nobody sees', () => {
  it('is refused at the route, not by the database', async () => {
    const { id } = await boq.newBill(boq.who.commercial);

    const response = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${id}/items`, {
      body: { ...ITEM_INPUT, descriptionEn: 'Earth\u0000works' },
    });

    expect(response.statusCode, response.body).toBe(400);
  });
});

describe('a quantity times a rate past the largest amount', () => {
  const huge = { ...ITEM_INPUT, quantity: '2' };
  const overLimit = LIMIT / 2 + 1;

  const stillReads = async (billId: string) => {
    expect(
      (await boq.call(boq.who.commercial, 'GET', `${BILLS}/${billId}/prices`)).statusCode,
    ).toBe(200);
  };

  it('is refused when the rate is typed', async () => {
    const { id } = await boq.newBill(boq.who.commercial);
    const item = await boq.addItem(boq.who.commercial, id, huge);

    const response = await boq.call(
      boq.who.commercial,
      'PUT',
      `${BILLS}/${id}/items/${item.id}/price`,
      { body: { currency: 'AED', rateMinor: overLimit } },
    );

    expect(response.statusCode, response.body).toBe(422);
    expect(errorsOf(response).code).toBe('BOQ_AMOUNT_TOO_LARGE');
    await stillReads(id);
  });

  it('is refused when the rates come from a file', async () => {
    const { id } = await boq.newBill(boq.who.commercial);
    await boq.addItem(boq.who.commercial, id, huge);

    const response = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${id}/prices/import`, {
      body: file(HEAD, `A1,x,m³,2,${String(overLimit / 100)},`),
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(errorsOf(response).errors).toEqual([
      { path: 'rows.2.rate', message: 'AMOUNT_TOO_LARGE' },
    ]);
    await stillReads(id);
  });

  it('is refused when the quantity of a priced item grows', async () => {
    const { id, bill, item } = await pricedBill(LIMIT / 20);

    const response = await boq.call(boq.who.commercial, 'PUT', `${bill}/items/${item.id}`, {
      version: item.rowVersion,
      body: { ...ITEM_INPUT, quantity: '1000' },
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(errorsOf(response).code).toBe('BOQ_AMOUNT_TOO_LARGE');
    await stillReads(id);
  });

  it('is refused when a file of quantities brings it about', async () => {
    const { id, bill } = await pricedBill(LIMIT / 20);

    const response = await boq.call(boq.who.commercial, 'POST', `${bill}/import`, {
      body: file(HEAD, 'A1,Blinding,m³,1000,,'),
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(errorsOf(response).errors).toEqual([
      { path: 'rows.2.quantity', message: 'AMOUNT_TOO_LARGE' },
    ]);
    expect((await boq.itemsOf(boq.who.commercial, id))[0]?.quantity).toBe('12.5');
    await stillReads(id);
  });
});
