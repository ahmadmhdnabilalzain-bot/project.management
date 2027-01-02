/**
 * Who reads a bill of quantities (slice BOQ-1): only the company that owns it, and a price appears
 * in the price routes alone. One test through a real session for every party.
 */
import type { BoqBillList } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BILLS,
  type BoqApp,
  file,
  HEAD,
  ITEM_INPUT,
  type Method,
  startBoqApp,
} from './support/boq-app.js';

const OTHERS = ['rival', 'finance', 'representative', 'pmc', 'consultant'] as const;
/** Digits that occur nowhere else, so that a search of logs and tables can find them. */
const RATE = 987_654_321;
let boq: BoqApp;

beforeAll(async () => {
  boq = await startBoqApp();
}, 240_000);

afterAll(() => boq.stop());

describe('a bill of one company', () => {
  let billId: string;

  beforeAll(async () => {
    billId = (await boq.newBill(boq.who.commercial)).id;
    const item = await boq.addItem(boq.who.commercial, billId);
    await boq.ok(boq.who.commercial, 'PUT', `${BILLS}/${billId}/items/${item.id}/price`, {
      body: { currency: 'AED', rateMinor: RATE },
    });
  });

  it('is read by a colleague, with quantities apart from prices', async () => {
    const [item] = await boq.itemsOf(boq.who.surveyor, billId);
    const prices = await boq.pricesOf(boq.who.surveyor, billId);

    expect(item).toMatchObject({ itemNo: 'A1', quantity: '12.5' });
    expect(JSON.stringify(item)).not.toContain(String(RATE));
    // 12.5 m³ at the rate, rounded half up to one minor unit.
    expect(prices).toMatchObject({
      prices: [{ itemId: item?.id, rateMinor: RATE, amountMinor: 12_345_679_013 }],
      totalMinor: '12345679013',
    });
  });

  it('asks that no price be kept on the way to the caller', async () => {
    const response = await boq.call(boq.who.commercial, 'GET', `${BILLS}/${billId}/prices`);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it.each(OTHERS)('does not exist for the %s, on every route', async (name) => {
    const person = boq.who[name];
    const item = (await boq.itemsOf(boq.who.commercial, billId))[0];
    const bill = `${BILLS}/${billId}`;
    const routes: [Method, string, object?][] = [
      ['GET', bill],
      ['GET', `${bill}/items`],
      ['POST', `${bill}/items`, ITEM_INPUT],
      ['PUT', `${bill}/items/${String(item?.id)}`, ITEM_INPUT],
      ['DELETE', `${bill}/items/${String(item?.id)}`],
      ['POST', `${bill}/import`, file(HEAD, '1,x,m,1,,')],
      ['GET', `${bill}/prices`],
      ['PUT', `${bill}/items/${String(item?.id)}/price`, { currency: 'AED', rateMinor: 1 }],
      ['POST', `${bill}/prices/import`, file(HEAD, 'A1,x,m³,1,1,')],
    ];
    for (const [method, url, body] of routes) {
      const response = await boq.call(person, method, url, {
        version: 1,
        ...(body === undefined ? {} : { body }),
      });
      expect(response.statusCode, `${method} ${url} ${response.body}`).toBe(404);
    }
    const listed = await boq.call(person, 'GET', BILLS);
    if (listed.statusCode === 200) expect(listed.json<BoqBillList>().items).toEqual([]);
    else expect(listed.statusCode).toBe(403);
  });

  it('is closed to a person of the company whose role holds no permission of it', async () => {
    for (const url of [BILLS, `${BILLS}/${billId}`, `${BILLS}/${billId}/prices`]) {
      expect((await boq.call(boq.who.foreman, 'GET', url)).statusCode, url).toBe(403);
    }
    expect(
      (await boq.call(boq.who.foreman, 'POST', BILLS, { body: { title: 'x' } })).statusCode,
    ).toBe(403);
  });

  it('leaves no price in a log, an audit entry or an event', async () => {
    const { rows } = await boq.run(
      `select coalesce(string_agg(t.row, ' '), '') as everything from (
         select row_to_json(a)::text as row from audit_event a
         union all select row_to_json(o)::text from outbox_event o) t`,
    );
    expect(JSON.stringify(rows)).not.toContain(String(RATE));
    expect(boq.logLines.join('\n')).not.toContain(String(RATE));
  });
});
