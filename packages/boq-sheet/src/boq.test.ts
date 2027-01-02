import { describe, expect, expectTypeOf, it } from 'vitest';
import { parseBoqQuantities, parseBoqRates, type BoqQuantityItem } from './boq.js';
import type { SheetRow } from './read.js';

const sheet = (...rows: string[][]): SheetRow[] =>
  rows.map((cells, index) => ({ line: index + 1, cells }));

const HEAD = ['Item No', 'Description', 'Unit', 'Qty', 'Rate', 'Amount'];

describe('parseBoqQuantities', () => {
  it('reads sections and items below a heading row found after titles', () => {
    const result = parseBoqQuantities(
      sheet(
        ['Tower A'],
        HEAD,
        ['A', 'Concrete works'],
        ['A.1', 'Substructure'],
        ['A.1.1', 'Blinding', 'm2', '120.5', '35', '4217.5'],
        ['', 'Total carried to summary', '', '', '', '4217.5'],
        ['B', 'Masonry'],
        ['B.1', 'Block wall', 'm²', '40', '', ''],
      ),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        sections: [
          { row: 3, key: 0, parent: null, code: 'A', title: 'Concrete works' },
          { row: 4, key: 1, parent: 0, code: 'A.1', title: 'Substructure' },
          { row: 7, key: 2, parent: null, code: 'B', title: 'Masonry' },
        ],
        items: [
          {
            row: 5,
            section: 1,
            itemNo: 'A.1.1',
            descriptionEn: 'Blinding',
            descriptionAr: '',
            unit: 'm²',
            quantity: '120.5',
            kind: 'measured',
          },
          {
            row: 8,
            section: 2,
            itemNo: 'B.1',
            descriptionEn: 'Block wall',
            descriptionAr: '',
            unit: 'm²',
            quantity: '40',
            kind: 'measured',
          },
        ],
      },
    });
  });

  it('reads Arabic headings, Arabic digits and an Arabic-only description', () => {
    const result = parseBoqQuantities(
      sheet(['رقم البند', 'الوصف بالعربية', 'الوحدة', 'الكمية'], ['١', 'خرسانة', 'م3', '١٠']),
    );
    expect(result.ok && result.value.items[0]).toMatchObject({
      itemNo: '١',
      descriptionAr: 'خرسانة',
      descriptionEn: '',
      unit: 'm³',
      quantity: '10',
    });
  });

  it('has no price on its result and never reads the price columns', () => {
    expectTypeOf<BoqQuantityItem>().not.toHaveProperty('rateMinor');
    const result = parseBoqQuantities(sheet(HEAD, ['1', 'x', 'm', '1', 'not a number', '??']));
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain('not a number');
  });

  it('treats a lump sum with no quantity as one, and PS as provisional', () => {
    const result = parseBoqQuantities(
      sheet(HEAD, ['1', 'Mobilise', 'L.S.', ''], ['2', 'Signage', 'P.S.', '']),
    );
    expect(result.ok && result.value.items.map(({ kind, quantity }) => [kind, quantity])).toEqual([
      ['lump_sum', '1'],
      ['provisional', '1'],
    ]);
  });

  it('returns every fault and no item when any row is wrong, without the cell values', () => {
    const result = parseBoqQuantities(
      sheet(
        HEAD,
        ['1', 'good', 'm', '1'],
        ['', 'no number', 'm', '1'],
        ['1', 'again', 'm', '2'],
        ['3', 'bad qty', 'm', 'SEKRIT'],
        ['4', 'no qty', 'm', ''],
        ['5', 'no unit', '', '3'],
        ['6', '', 'm', '3'],
        ['7', 'x'.repeat(2001), 'm', '3'],
        ['9'.repeat(41), 'long no', 'm', '3'],
      ),
    );
    expect(result).toEqual({
      ok: false,
      faults: [
        { row: 3, column: 'itemNo', code: 'ITEM_NO_MISSING' },
        { row: 4, column: 'itemNo', code: 'ITEM_NO_TWICE' },
        { row: 5, column: 'quantity', code: 'QUANTITY_INVALID' },
        { row: 6, column: 'quantity', code: 'QUANTITY_MISSING' },
        { row: 7, column: 'unit', code: 'UNIT_MISSING' },
        { row: 8, column: 'description', code: 'DESCRIPTION_MISSING' },
        { row: 9, column: 'description', code: 'TOO_LONG' },
        { row: 10, column: 'itemNo', code: 'TOO_LONG' },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('SEKRIT');
  });

  it('refuses a file with no heading row or no item', () => {
    expect(parseBoqQuantities(sheet(['a', 'b']))).toEqual({
      ok: false,
      faults: [{ row: 1, column: null, code: 'HEADINGS_NOT_FOUND' }],
    });
    expect(parseBoqQuantities(sheet(HEAD, ['A', 'Only a section']))).toEqual({
      ok: false,
      faults: [{ row: 1, column: null, code: 'NO_ITEMS' }],
    });
  });

  it('follows a mapping given by the caller instead of the headings', () => {
    const result = parseBoqQuantities(sheet(['x', 'y', 'z', 'w'], ['1', 'Wall', 'm', '2']), {
      headerRow: 1,
      itemNo: 0,
      descriptionEn: 1,
      unit: 2,
      quantity: 3,
    });
    expect(result.ok && result.value.items).toHaveLength(1);
  });
});

describe('parseBoqRates', () => {
  it('reads whole minor units per item number and leaves an unpriced item out', () => {
    expect(
      parseBoqRates(
        sheet(HEAD, ['A', 'Section'], ['1', 'x', 'm', '1', '1,250.5'], ['2', 'y', 'm', '1', '']),
      ),
    ).toEqual({ ok: true, value: [{ row: 3, itemNo: '1', rateMinor: 125050n }] });
  });

  it('refuses a rate finer than a fils, a negative one and a repeated item', () => {
    expect(
      parseBoqRates(
        sheet(
          HEAD,
          ['1', 'x', 'm', '1', '0.005'],
          ['2', 'y', 'm', '1', '-3'],
          ['2', 'y', 'm', '1', '3'],
        ),
      ),
    ).toEqual({
      ok: false,
      faults: [
        { row: 2, column: 'rate', code: 'RATE_INVALID' },
        { row: 3, column: 'rate', code: 'RATE_INVALID' },
        { row: 4, column: 'itemNo', code: 'ITEM_NO_TWICE' },
      ],
    });
  });

  it('refuses a file with no rate column', () => {
    expect(parseBoqRates(sheet(['Item No', 'Description', 'Unit', 'Qty']))).toMatchObject({
      ok: false,
      faults: [{ code: 'HEADINGS_NOT_FOUND' }],
    });
  });
});

describe('sections', () => {
  const sectionsOf = (...rows: string[][]) => {
    const result = parseBoqQuantities(sheet(HEAD, ...rows, ['9', 'x', 'm', '1']));
    return result.ok ? result.value.sections.map(({ code, parent }) => [code, parent]) : result;
  };

  it('puts a heading without a code under the last coded one, beside its sibling', () => {
    expect(sectionsOf(['', 'Loose'], ['A', 'Works'], ['', 'Walls'], ['', 'Floors'])).toEqual([
      ['', null],
      ['A', null],
      ['', 1],
      ['', 1],
    ]);
  });

  it('nests no deeper than five levels', () => {
    const codes = ['1', '1.1', '1.1.1', '1.1.1.1', '1.1.1.1.1', '1.1.1.1.1.1'];
    expect(sectionsOf(...codes.map((code) => [code, 'title']))).toEqual(
      codes.map((code, index) => [code, index === 0 ? null : Math.min(index - 1, 3)]),
    );
  });

  it('refuses a heading past the length of a description', () => {
    expect(sectionsOf(['A', 'x'.repeat(2001)])).toMatchObject({
      faults: [{ row: 2, column: 'description', code: 'TOO_LONG' }],
    });
  });

  it('refuses a unit past its length', () => {
    expect(parseBoqQuantities(sheet(HEAD, ['1', 'x', 'u'.repeat(21), '1']))).toMatchObject({
      faults: [{ column: 'unit', code: 'TOO_LONG' }],
    });
  });

  it('prices a lump sum from its amount column', () => {
    expect(parseBoqRates(sheet(HEAD, ['1', 'x', 'LS', '', '', '5000']))).toEqual({
      ok: true,
      value: [{ row: 2, itemNo: '1', lumpSumMinor: 500000n }],
    });
  });
});

describe('a total is never taken for a rate', () => {
  const priced = (...row: string[]) => parseBoqRates(sheet(HEAD, row));
  const unpriced = { ok: false, faults: [{ row: 1, column: null, code: 'NO_ITEMS' }] };
  const faulted = (column: string, code: string) => ({
    ok: false,
    faults: [{ row: 2, column, code }],
  });

  it('reads no amount on a measured line', () => {
    expect(priced('1', 'x', 'm', '4', '', '5000')).toEqual(unpriced);
  });

  it.each(['', '1', '1.0'])('reads an item of quantity "%s" as a sum', (quantity) => {
    expect(priced('1', 'x', 'item', quantity, '', '5000')).toMatchObject({
      value: [{ lumpSumMinor: 500000n }],
    });
  });

  it('reads a counted item by its rate, never by its amount', () => {
    expect(priced('1', 'x', 'item', '4', '', '5000')).toEqual(unpriced);
    expect(priced('1', 'x', 'item', '4', '1250', '5000')).toMatchObject({
      value: [{ itemNo: '1', rateMinor: 125000n }],
    });
    expect(parseBoqQuantities(sheet(HEAD, ['1', 'x', 'item', '4']))).toMatchObject({
      value: { items: [{ kind: 'measured', quantity: '4' }] },
    });
  });

  it('reads no amount of an item when the file does not say how many', () => {
    const head = ['Item No', 'Description', 'Unit', 'Rate', 'Amount'];

    expect(parseBoqRates(sheet(head, ['1', 'x', 'item', '', '5000']))).toEqual(unpriced);
    expect(parseBoqRates(sheet(head, ['1', 'x', 'LS', '', '5000']))).toMatchObject({
      value: [{ lumpSumMinor: 500000n }],
    });
  });

  it.each(['LS', 'sum', 'PS'])('refuses a quantity other than one on %s', (unit) => {
    const fault = faulted('quantity', 'QUANTITY_INVALID');

    expect(parseBoqQuantities(sheet(HEAD, ['1', 'x', unit, '3']))).toEqual(fault);
    expect(priced('1', 'x', unit, '3', '', '5000')).toEqual(fault);
  });

  it('refuses a sum whose rate and amount differ', () => {
    expect(priced('1', 'x', 'LS', '1', '4000', '5000')).toEqual(faulted('rate', 'RATE_INVALID'));
    expect(priced('1', 'x', 'LS', '1', '5,000', '5000.00')).toMatchObject({
      value: [{ lumpSumMinor: 500000n }],
    });
  });
});
