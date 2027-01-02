/**
 * Filling a bill of quantities (slice BOQ-1): a file is taken whole or not at all, a price stays
 * with its item, and a change needs the version it was read at.
 */
import type { BoqBillList, BoqBillDetail, BoqItem, BoqItemList, BoqItemPrice } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BILLS,
  type BoqApp,
  errorsOf,
  file,
  HEAD,
  ITEM_INPUT,
  startBoqApp,
} from './support/boq-app.js';

let boq: BoqApp;

beforeAll(async () => {
  boq = await startBoqApp();
}, 240_000);

afterAll(() => boq.stop());

describe('a file of quantities', () => {
  const rows = (bad: boolean) => [
    HEAD,
    'A,Concrete works',
    ...Array.from({ length: 500 }, (_, index) => {
      const quantity = bad && index === 250 ? 'twelve' : '2';
      return `A.${String(index + 1)},Column ${String(index + 1)},m3,${quantity},,`;
    }),
  ];

  it('is saved not at all with one bad row, which is named, and whole once fixed', async () => {
    const { id } = await boq.newBill(boq.who.commercial, 'Frame');
    const refused = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(...rows(true)),
    });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(errorsOf(refused)).toMatchObject({
      code: 'BOQ_IMPORT_REFUSED',
      errors: [{ path: 'rows.253.quantity', message: 'QUANTITY_INVALID' }],
    });
    expect(await boq.itemsOf(boq.who.commercial, id)).toEqual([]);

    const loaded = await boq.ok(boq.who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(...rows(false)),
    });
    // The status the contract names: the screen takes any other for a load that failed.
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json<object>()).toEqual({ sectionCount: 1, itemCount: 500 });
    const detail = (
      await boq.ok(boq.who.commercial, 'GET', `${BILLS}/${id}`)
    ).json<BoqBillDetail>();
    const first = (
      await boq.ok(boq.who.commercial, 'GET', `${BILLS}/${id}/items`)
    ).json<BoqItemList>();
    const second = (
      await boq.ok(
        boq.who.commercial,
        'GET',
        `${BILLS}/${id}/items?after=${String(first.nextAfter)}`,
      )
    ).json<BoqItemList>();
    expect(detail).toMatchObject({ itemCount: 500, sections: [{ code: 'A' }] });
    expect([first.items.length, second.items[0]?.itemNo]).toEqual([200, 'A.201']);
    expect(first.items[0]?.sectionId).toBe(detail.sections[0]?.id);
  });

  it('is refused for an amount or unseen characters in a shared text', async () => {
    const { id } = await boq.newBill(boq.who.commercial, 'Texts');
    const refused = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(HEAD, '1,Allow AED 5000 for signage,m,1,,', '2,Wall\u200bpaint,m,1,,'),
    });
    expect(errorsOf(refused).errors?.map((error) => [error.path, error.message])).toEqual([
      ['rows.2.descriptionEn', 'AMOUNT_IN_TEXT'],
    ]);
    expect(await boq.itemsOf(boq.who.commercial, id)).toEqual([]);
  });

  it('keeps the price of a hand-added item that the file spells its unit otherwise', async () => {
    const { id } = await boq.newBill(boq.who.commercial, 'Substructure');
    await boq.ok(boq.who.commercial, 'POST', `${BILLS}/${id}/items`, {
      body: {
        itemNo: '1',
        descriptionEn: 'Wall',
        descriptionAr: '',
        unit: 'm3',
        quantity: '10',
        kind: 'measured',
        sectionId: null,
      },
    });
    await boq.ok(boq.who.commercial, 'POST', `${BILLS}/${id}/prices/import`, {
      body: file(HEAD, '1,x,m3,10,25,'),
    });

    await boq.ok(boq.who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(HEAD, '1,Wall,m3,12,,'),
    });

    const prices = await boq.ok(boq.who.commercial, 'GET', `${BILLS}/${id}/prices`);
    expect(prices.json<{ totalMinor: string }>().totalMinor).toBe('30000');
  });

  it('keeps the price of an item whose number and unit stay, and drops the others', async () => {
    const { id } = await boq.newBill(boq.who.commercial, 'Again');
    const load = (...items: string[]) =>
      boq.ok(boq.who.commercial, 'POST', `${BILLS}/${id}/import`, { body: file(HEAD, ...items) });
    await load('1,Wall,m2,10,,', '2,Floor,m2,20,,');
    const priced = await boq.ok(boq.who.commercial, 'POST', `${BILLS}/${id}/prices/import`, {
      body: file(HEAD, '1,x,m2,10,25.50,', '2,x,m2,20,30,', '9,x,m2,1,1,'),
    });
    expect(priced.statusCode).toBe(200);
    expect(priced.json<object>()).toEqual({ priced: 2, unmatched: 1 });

    await load('2,Floor screed,m2,40,,', '1,Wall,m3,10,,');

    const [floor, wall] = await boq.itemsOf(boq.who.commercial, id);
    expect((await boq.pricesOf(boq.who.commercial, id)).prices).toEqual([
      expect.objectContaining({ itemId: floor?.id, rateMinor: 3000, amountMinor: 120_000 }),
    ]);
    expect(wall?.unit).toBe('m³');
  });

  it('refuses a price file that puts a sum on measured work', async () => {
    const { id } = await boq.newBill(boq.who.commercial, 'Sums');
    await boq.ok(boq.who.commercial, 'POST', `${BILLS}/${id}/import`, {
      body: file(HEAD, '1,Wall,m2,10,,'),
    });
    const refused = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${id}/prices/import`, {
      body: file(HEAD, '1,x,LS,1,,500'),
    });
    expect(errorsOf(refused).errors).toEqual([{ path: 'rows.2.rate', message: 'KIND_MISMATCH' }]);
    expect((await boq.pricesOf(boq.who.commercial, id)).prices).toEqual([]);
  });
});

describe('changing an item', () => {
  let billId: string;
  let item: BoqItem;

  beforeAll(async () => {
    billId = (await boq.newBill(boq.who.commercial, 'Changes')).id;
    item = await boq.addItem(boq.who.commercial, billId);
  });

  const priceUrl = () => `${BILLS}/${billId}/items/${item.id}/price`;

  it('needs the version it was read at, for the item and for its price', async () => {
    const price = (
      await boq.ok(boq.who.commercial, 'PUT', priceUrl(), {
        body: { currency: 'AED', rateMinor: 100 },
      })
    ).json<BoqItemPrice>();
    const blind = await boq.call(boq.who.commercial, 'PUT', priceUrl(), {
      body: { currency: 'AED', rateMinor: 200 },
    });
    const stale = await boq.call(boq.who.commercial, 'PUT', `${BILLS}/${billId}/items/${item.id}`, {
      body: ITEM_INPUT,
      version: item.rowVersion + 1,
    });

    expect([blind.statusCode, stale.statusCode]).toEqual([409, 409]);
    await boq.ok(boq.who.commercial, 'PUT', priceUrl(), {
      body: { currency: 'AED', rateMinor: 200 },
      version: price.rowVersion,
    });
  });

  it('takes no sum while it is measured, and loses its rate when it becomes a sum', async () => {
    const wrong = await boq.call(boq.who.commercial, 'PUT', priceUrl(), {
      body: { currency: 'AED', lumpSumMinor: 100 },
    });
    expect(errorsOf(wrong).code).toBe('BOQ_KIND_MISMATCH');

    await boq.ok(boq.who.commercial, 'PUT', `${BILLS}/${billId}/items/${item.id}`, {
      body: { ...ITEM_INPUT, kind: 'lump_sum', quantity: '1' },
      version: item.rowVersion,
    });

    expect((await boq.pricesOf(boq.who.commercial, billId)).prices).toEqual([]);
  });

  it('makes one bill of a request that is sent again', async () => {
    const sent = { body: { title: 'Once' }, key: randomUUID() };
    const first = await boq.ok(boq.who.commercial, 'POST', BILLS, sent);
    const again = await boq.ok(boq.who.commercial, 'POST', BILLS, sent);
    expect(again.json()).toEqual(first.json());
    expect(again.headers['idempotent-replayed']).toBe('true');
    const listed = (await boq.ok(boq.who.commercial, 'GET', BILLS)).json<BoqBillList>().items;
    expect(listed.filter((bill) => bill.title === 'Once')).toHaveLength(1);
  });

  it('takes a sum only with a quantity of one', async () => {
    const response = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${billId}/items`, {
      body: { ...ITEM_INPUT, itemNo: 'S1', kind: 'lump_sum', quantity: '2' },
    });
    expect(errorsOf(response).code).toBe('BOQ_KIND_MISMATCH');
  });

  it('takes no section of another bill', async () => {
    const other = await boq.newBill(boq.who.commercial, 'Sectioned');
    await boq.ok(boq.who.commercial, 'POST', `${BILLS}/${other.id}/import`, {
      body: file(HEAD, 'A,Works', 'A.1,Wall,m2,1,,'),
    });
    const [item] = await boq.itemsOf(boq.who.commercial, other.id);
    const response = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${billId}/items`, {
      body: { ...ITEM_INPUT, itemNo: 'S2', sectionId: item?.sectionId },
    });
    expect(response.statusCode, response.body).toBe(404);
  });

  it('refuses a replay to a person who has since lost the permission', async () => {
    const sent = { body: { title: 'Replayed' }, key: randomUUID() };
    await boq.ok(boq.who.surveyor, 'POST', BILLS, sent);
    const setRole = (role: string) =>
      boq.run(
        `update project_member_roles set role_key = $2
          where project_member_id = (select id from project_members where user_id = $1)`,
        [boq.who.surveyor.userId, role],
      );
    await setRole('foreman');
    const replay = await boq.call(boq.who.surveyor, 'POST', BILLS, sent);
    await setRole('quantity_surveyor');
    expect(replay.statusCode, replay.body).toBe(403);
  });

  it('refuses a number another item has', async () => {
    const again = await boq.call(boq.who.commercial, 'POST', `${BILLS}/${billId}/items`, {
      body: ITEM_INPUT,
    });
    expect(errorsOf(again).code).toBe('BOQ_ITEM_NO_TAKEN');
  });

  it('takes a bill under a contract only from a company that is a party to it', async () => {
    const response = await boq.call(boq.who.commercial, 'POST', BILLS, {
      body: { title: 'x', contractId: randomUUID() },
    });
    expect(errorsOf(response).code).toBe('BOQ_CONTRACT_INVALID');
  });
});
