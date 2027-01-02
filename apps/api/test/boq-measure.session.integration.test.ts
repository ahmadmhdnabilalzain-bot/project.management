/**
 * Measuring on a drawing (slice BOQ-3) through real sessions: the quantity surveyor measures, the
 * bill takes the quantity, and no other company sees a line or a figure of it.
 */
import {
  BOQ_MEASUREMENTS_MAX,
  type BoqMeasured,
  type BoqMeasurement,
  type BoqScale,
  type BoqSheetMeasures,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BILLS, type BoqApp, errorsOf, ITEM_INPUT, startBoqApp } from './support/boq-app.js';
import type { Sheet } from './support/boq-drawings.js';
import type { Person } from './support/seats.js';

let boq: BoqApp;
let qs: Person;
let sheet: Sheet;
let billId: string;
let itemId: string;
/** The revision published after the one first measured on. */
let next: Sheet;

/** 1000 page points across are 10 m, so one point is 10 mm. */
const SCALE = { page: 1, method: 'points', points: [pt(0, 0), pt(1000, 0)], distanceMm: 10_000 };
/** A room of 400 by 300 points: 4 m by 3 m. */
const ROOM = [pt(100, 100), pt(500, 100), pt(500, 400), pt(100, 400)];
const MARKER = 'Room 7 floor zzq';

function pt(x: number, y: number) {
  return { x, y };
}

const url = (of: Sheet, tail = '') =>
  `/api/v1/projects/${boq.projectId}/boq-measure/drawings/${of.drawingId}/revisions/${of.revisionId}${tail}`;
const room = (over: object = {}) => ({
  page: 1,
  kind: 'area',
  points: ROOM,
  multiplier: null,
  isDeduction: false,
  label: MARKER,
  link: null,
  ...over,
});
const fields = (over: object) => ({
  multiplier: null,
  isDeduction: false,
  label: MARKER,
  link: null,
  ...over,
});
const sheetOf = async (person: Person, of = sheet) =>
  (await boq.ok(person, 'GET', url(of, '?page=1'))).json<BoqSheetMeasures>();
const measuredOf = async (person: Person, bill = billId) =>
  (await boq.ok(person, 'GET', `${BILLS}/${bill}/measured`)).json<BoqMeasured>().items;
const add = async (body: object, of = sheet) =>
  (await boq.ok(qs, 'POST', url(of, '/measurements'), { body })).json<BoqMeasurement>();
const codeOf = async (person: Person, method: 'POST' | 'PUT', path: string, body: object) => {
  const response = await boq.call(person, method, path, { body, version: 1 });
  expect(response.statusCode, response.body).toBe(422);
  return errorsOf(response).code;
};

beforeAll(async () => {
  boq = await startBoqApp();
  qs = boq.who.surveyor;
  const { consultant, commercial, rival, director } = boq.who;
  sheet = await boq.sheet(consultant, [commercial, rival, director]);
  billId = (await boq.newBill(boq.who.commercial)).id;
  itemId = (await boq.addItem(qs, billId, { ...ITEM_INPUT, unit: 'm²', quantity: '0' })).id;
}, 240_000);

afterAll(() => boq.stop());

describe('the quantity surveyor measures a room', () => {
  let floor: BoqMeasurement;

  it('has no length or area before the page has a scale, and may count', async () => {
    expect(await codeOf(qs, 'POST', url(sheet, '/measurements'), room())).toBe('BOQ_NO_SCALE');
    const doors = await add(room({ kind: 'count', points: [pt(1, 1), pt(2, 2)], label: 'Doors' }));
    expect(doors).toMatchObject({ value: '2.0000', unit: 'nr' });
    await boq.ok(qs, 'DELETE', url(sheet, `/measurements/${doors.id}`), { version: 1 });
  });

  it('sets the scale from two points, and the server computes the area', async () => {
    const scale = (await boq.ok(qs, 'PUT', url(sheet, '/scale'), { body: SCALE })).json<BoqScale>();
    expect(scale).toMatchObject({ mmPerPoint: 10, rowVersion: 1 });

    floor = await add(room({ link: { billId, itemId } }));

    expect(floor).toMatchObject({ value: '12.0000', unit: 'm2', item: { itemId, itemNo: 'A1' } });
    expect(await sheetOf(qs)).toMatchObject({
      size: { width: 2384, height: 1684 },
      mayMeasure: true,
      measurements: [{ id: floor.id }],
    });
  });

  it('takes no result from the caller', async () => {
    const response = await boq.call(qs, 'POST', url(sheet, '/measurements'), {
      body: room({ value: '999.0000' }),
    });
    expect(response.statusCode, response.body).toBe(400);
  });

  it.each([
    ['a crossing outline', { points: [pt(0, 0), pt(9, 9), pt(9, 0), pt(0, 9)] }, 'BOQ_BAD_OUTLINE'],
    ['a point off the sheet', { points: [pt(0, 0), pt(2400, 0), pt(9, 9)] }, 'BOQ_OFF_SHEET'],
    ['a page the file has not', { page: 2 }, 'BOQ_OFF_SHEET'],
  ])('refuses %s', async (_name, over, code) => {
    expect(await codeOf(qs, 'POST', url(sheet, '/measurements'), room(over))).toBe(code);
  });

  it('carries the sum, less the deductions, into the item', async () => {
    await add(
      room({
        label: 'Column',
        points: [pt(0, 0), pt(100, 0), pt(100, 100), pt(0, 100)],
        isDeduction: true,
        link: { billId, itemId },
      }),
    );
    expect(await measuredOf(qs)).toMatchObject([
      { itemId, measurements: 2, total: '11.0000', sources: [{ isSuperseded: false }] },
    ]);

    const item = (await boq.itemsOf(qs, billId))[0];
    const carried = await boq.ok(
      qs,
      'PUT',
      `${BILLS}/${billId}/items/${itemId}/measured-quantity`,
      {
        version: item?.rowVersion ?? 0,
      },
    );

    expect(carried.json()).toMatchObject({ quantity: '11' });
    expect((await boq.itemsOf(qs, billId))[0]?.quantity).toBe('11');
  });

  it('computes anew when the scale is corrected, and leaves the item until carried', async () => {
    const twice = { page: 1, method: 'points', points: SCALE.points, distanceMm: 20_000 };
    const stale = await boq.call(qs, 'PUT', url(sheet, '/scale'), { body: twice });
    expect(stale.statusCode, stale.body).toBe(409);

    await boq.ok(qs, 'PUT', url(sheet, '/scale'), { body: twice, version: 1 });

    expect((await sheetOf(qs)).measurements.map((each) => each.value)).toEqual([
      '48.0000',
      '4.0000',
    ]);
    expect((await boq.itemsOf(qs, billId))[0]?.quantity).toBe('11');
    await boq.ok(qs, 'PUT', url(sheet, '/scale'), { body: SCALE, version: 2 });
  });

  it('refuses to carry a unit that does not fit the item', async () => {
    const metres = await boq.addItem(qs, billId, { ...ITEM_INPUT, itemNo: 'A2', unit: 'm' });
    await add(room({ link: { billId, itemId: metres.id } }));

    const path = `${BILLS}/${billId}/items/${metres.id}/measured-quantity`;
    const refused = await boq.call(qs, 'PUT', path, { version: metres.rowVersion });

    expect(errorsOf(refused).code).toBe('BOQ_UNIT_MISMATCH');
    expect((await measuredOf(qs)).find((each) => each.itemId === metres.id)?.total).toBeNull();
  });

  it('marks the item and the sheet when a newer revision is published', async () => {
    const { consultant, commercial } = boq.who;
    next = await boq.sheet(consultant, [commercial], sheet.drawingId);
    await boq.ok(qs, 'PUT', url(next, '/scale'), { body: SCALE });

    expect((await sheetOf(qs)).isSuperseded).toBe(true);
    const [item] = await measuredOf(qs);
    expect(item).toMatchObject({ total: '11.0000', sources: [{ isSuperseded: true }] });
    expect(floor.value).toBe('12.0000');
  });
});

describe('what the others see of it', () => {
  it.each(['rival', 'director'] as const)(
    'shows the %s, who holds the sheet, no scale and no measurement',
    async (name) => {
      const seen = await sheetOf(boq.who[name]);
      expect(seen).toMatchObject({ scale: null, measurements: [] });
    },
  );

  it('lets the rival measure the same sheet for itself, unseen', async () => {
    const { rival } = boq.who;
    await boq.ok(rival, 'PUT', url(sheet, '/scale'), { body: { ...SCALE, distanceMm: 5000 } });
    const own = await boq.ok(rival, 'POST', url(sheet, '/measurements'), {
      body: room({ label: 'Rival room' }),
    });
    expect(own.json<BoqMeasurement>().value).toBe('3.0000');
    expect((await sheetOf(qs)).measurements.map((each) => each.label)).not.toContain('Rival room');
    expect((await sheetOf(qs)).scale?.mmPerPoint).toBe(10);
  });

  it('refuses the rival a link to another company’s item', async () => {
    const response = await boq.call(boq.who.rival, 'POST', url(sheet, '/measurements'), {
      body: room({ link: { billId, itemId } }),
    });
    expect(response.statusCode, response.body).toBe(404);
  });

  it.each(['rival', 'pmc', 'consultant', 'director', 'representative', 'finance'] as const)(
    'has no bill route of it for the %s',
    async (name) => {
      const person = boq.who[name];
      for (const [method, path] of [
        ['GET', `${BILLS}/${billId}/measured`],
        ['PUT', `${BILLS}/${billId}/items/${itemId}/measured-quantity`],
      ] as const) {
        const response = await boq.call(person, method, path, { version: 1 });
        expect(response.statusCode, `${method} ${path} ${response.body}`).toBe(404);
      }
    },
  );

  it.each([
    // A role that edits no bill, though the company's own.
    ['manager', 403],
    ['foreman', 403],
    // Reads bills, writes none.
    ['director', 403],
    ['finance', 403],
    ['representative', 403],
    ['pmc', 403],
    ['consultant', 403],
  ] as const)('lets the %s set no scale and measure nothing', async (name, status) => {
    const person = boq.who[name];
    const scale = await boq.call(person, 'PUT', url(sheet, '/scale'), { body: SCALE });
    const made = await boq.call(person, 'POST', url(sheet, '/measurements'), { body: room() });
    expect([scale.statusCode, made.statusCode]).toEqual([status, status]);
  });

  it('does not show a sheet to a person who reads bills and may not open drawings', async () => {
    const response = await boq.call(boq.who.consultant, 'GET', url(sheet, '?page=1'));
    expect(response.statusCode, response.body).toBe(403);
  });

  it('keeps the link of a sent bill and makes no new one', async () => {
    const { commercial } = boq.who;
    const contractId = await boq.mainContract();
    const body = { title: 'Superstructure', contractId };
    const sent = (await boq.ok(commercial, 'POST', BILLS, { body })).json<{ id: string }>();
    const slab = await boq.addItem(qs, sent.id, { ...ITEM_INPUT, unit: 'm²' });
    const other = await boq.addItem(qs, sent.id, { ...ITEM_INPUT, itemNo: 'A2', unit: 'm²' });
    const held = await add(room({ link: { billId: sent.id, itemId: slab.id } }), next);
    await boq.ok(commercial, 'POST', `${BILLS}/${sent.id}/submissions`, { body: {} });

    const renamed = await boq.ok(qs, 'PUT', url(next, `/measurements/${held.id}`), {
      version: held.rowVersion,
      body: fields({ label: 'Renamed', link: { billId: sent.id, itemId: slab.id } }),
    });
    const moved = fields({ link: { billId: sent.id, itemId: other.id } });
    const version = renamed.json<BoqMeasurement>().rowVersion;
    const refused = await boq.call(qs, 'PUT', url(next, `/measurements/${held.id}`), {
      version,
      body: moved,
    });

    expect(errorsOf(refused).code).toBe('BOQ_REVISION_NOT_DRAFT');
    const made = await boq.call(qs, 'POST', url(next, '/measurements'), {
      body: room({ link: { billId: sent.id, itemId: other.id } }),
    });
    expect(errorsOf(made).code).toBe('BOQ_REVISION_NOT_DRAFT');
  });

  it('is not there for a company that does not hold the revision', async () => {
    const other = await boq.sheet(boq.who.consultant, []);
    const response = await boq.call(qs, 'GET', url(other, '?page=1'));
    expect(response.statusCode, response.body).toBe(404);
  });

  it('leaves the label and the figures out of the log and the audit', async () => {
    const { rows } = await boq.run(
      `select coalesce(string_agg(row_to_json(a)::text, ' '), '') as everything from audit_event a`,
    );
    expect(JSON.stringify(rows)).not.toContain(MARKER);
    expect(JSON.stringify(rows)).toContain('boq.quantity_carried');
    expect(boq.logLines.join('\n')).not.toContain(MARKER);
  });
});

describe('the edges', () => {
  it('finds no sheet under another drawing’s address, and no measurement under another sheet’s', async () => {
    const other = await boq.sheet(boq.who.consultant, [boq.who.commercial]);
    const crossed = { drawingId: other.drawingId, revisionId: next.revisionId };
    const seen = await boq.call(qs, 'GET', url(crossed, '?page=1'));
    expect(seen.statusCode, seen.body).toBe(404);
    const held = await add(room({ kind: 'count', label: 'Doors' }), next);

    const gone = await boq.call(qs, 'DELETE', url(other, `/measurements/${held.id}`), {
      version: held.rowVersion,
    });
    const stale = await boq.call(qs, 'DELETE', url(next, `/measurements/${held.id}`), {
      version: held.rowVersion + 1,
    });

    expect([gone.statusCode, stale.statusCode]).toEqual([404, 409]);
  });

  it('does not measure a sum', async () => {
    const sum = await boq.addItem(qs, billId, {
      ...ITEM_INPUT,
      itemNo: 'S1',
      unit: 'nr',
      quantity: '1',
      kind: 'lump_sum',
    });
    await add(room({ kind: 'count', link: { billId, itemId: sum.id } }), next);
    const path = `${BILLS}/${billId}/items/${sum.id}/measured-quantity`;

    const refused = await boq.call(qs, 'PUT', path, { version: sum.rowVersion });

    expect(errorsOf(refused).code).toBe('BOQ_KIND_MISMATCH');
  });

  it('holds so many measurements on a page and no more', async () => {
    const full = await boq.sheet(boq.who.consultant, [boq.who.commercial]);
    await add(room({ kind: 'count' }), full);
    await boq.run(
      `insert into boq_measurement
         (id, tenant_id, project_id, owner_org_id, drawing_id, revision_id, file_sha256, page_no,
          kind, points, label, value, unit, created_by)
       select gen_random_uuid(), tenant_id, project_id, owner_org_id, drawing_id, revision_id,
              file_sha256, page_no, kind, points, label, value, unit, created_by
         from boq_measurement, generate_series(1, $2) where revision_id = $1`,
      [full.revisionId, BOQ_MEASUREMENTS_MAX - 1],
    );

    expect(await codeOf(qs, 'POST', url(full, '/measurements'), room({ kind: 'count' }))).toBe(
      'BOQ_SHEET_FULL',
    );
  });
});
