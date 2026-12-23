import { describe, expect, it } from 'vitest';
import { readPage } from './read.js';
import { page, text } from './test-pages.js';

const values = (result: ReturnType<typeof readPage>) =>
  Object.fromEntries(
    Object.entries(result).map(([field, found]) => [field, [found.value, ...found.doubts]]),
  );

describe('other layouts than our own', () => {
  it('reads labels with their values behind a colon in a strip at the bottom', () => {
    const result = readPage(
      page(
        text('TITLE: GROUND FLOOR PLAN', 0.1, 0.9, 10),
        text('DRG NO: A-101', 0.4, 0.9, 10),
        text('REV: 02', 0.55, 0.9, 10),
        text('SCALE: 1:100', 0.65, 0.9, 10),
        text('DATE: 05/11/2026', 0.8, 0.9, 10),
      ),
    );
    expect(values(result)).toEqual({
      title: ['GROUND FLOOR PLAN'],
      number: ['A-101'],
      revision: ['02'],
      scale: ['1:100'],
      date: ['05/11/2026', 'ambiguous_date'],
    });
    expect(result.date?.isoDate).toBe('2026-11-05');
  });

  it('reads values that stand beside their labels', () => {
    const result = readPage(
      page(
        text('Drawing Number', 0.7, 0.85),
        text('P07-ST-DR-0012', 0.78, 0.85, 14),
        text('Revision', 0.7, 0.9),
        text('P03', 0.78, 0.9, 14),
        text('Scale (A1)', 0.7, 0.95),
        text('NTS', 0.78, 0.95),
      ),
    );
    expect(values(result)).toEqual({
      number: ['P07-ST-DR-0012'],
      revision: ['P03'],
      scale: ['NTS'],
    });
  });

  it('reads Arabic labels, their values to the left or under them, in Arabic digits', () => {
    const result = readPage(
      page(
        text('رقم المخطط', 0.9, 0.84),
        text('ع-١٠١', 0.83, 0.84, 14),
        text('مقياس الرسم', 0.9, 0.88),
        text('١:٥٠', 0.9, 0.895, 10),
        text('التاريخ', 0.9, 0.93),
        text('٢٣ ديسمبر ٢٠٢٦', 0.8, 0.93, 10),
        text('عنوان اللوحة', 0.9, 0.78),
        text('مسقط الدور الأرضي', 0.86, 0.795, 12),
      ),
    );
    expect(values(result)).toEqual({
      number: ['ع-101'],
      title: ['مسقط الدور الأرضي'],
      scale: ['1:50'],
      date: ['٢٣ ديسمبر ٢٠٢٦'],
    });
    expect(result.date?.isoDate).toBe('2026-12-23');
  });

  it('takes a bilingual label as one label', () => {
    const result = readPage(
      page(text('DRAWING No. / رقم المخطط', 0.75, 0.9), text('MEP-001', 0.75, 0.915, 14)),
    );
    expect(values(result)).toEqual({ number: ['MEP-001'] });
  });

  it('joins a label and a number written letter by letter', () => {
    const letters = (word: string, x: number, y: number, size: number) =>
      Array.from(word, (letter, index) => text(letter, x + (index * size * 0.55) / 2384, y, size));
    const result = readPage(
      page(...letters('DWG No', 0.7, 0.9, 8), ...letters('A-701', 0.75, 0.9, 14)),
    );
    expect(values(result)).toEqual({ number: ['A-701'] });
  });

  it('shows where each value was found', () => {
    const value = text('A-101', 0.75, 0.915, 14);
    const result = readPage(page(text('DWG No', 0.75, 0.9), value));
    expect(result.number?.box).toEqual(value.box);
  });
});

describe('what is in doubt is said', () => {
  it('prefers the label of the title block to the same word under a view', () => {
    const result = readPage(
      page(
        text('SCALE 1:20', 0.1, 0.4),
        text('SCALE', 0.1, 0.41),
        text('1:20', 0.1, 0.425),
        text('SCALE', 0.7, 0.9),
        text('1:100', 0.7, 0.915),
      ),
    );
    expect(values(result)).toEqual({ scale: ['1:100'] });
  });

  it('doubts a value found only outside the title block', () => {
    const result = readPage(page(text('Scale', 0.1, 0.4), text('1:20', 0.1, 0.415)));
    expect(values(result)).toEqual({ scale: ['1:20', 'outside_title_block'] });
  });

  it('doubts when two labels of a field say different things, and takes the lower one', () => {
    const result = readPage(
      page(
        text('DATE', 0.7, 0.8),
        text('01 JAN 2026', 0.7, 0.815),
        text('DATE', 0.7, 0.9),
        text('23 DEC 2026', 0.7, 0.915),
      ),
    );
    expect(values(result)).toEqual({ date: ['23 DEC 2026', 'several_values'] });
  });

  it('doubts a revision that the revision table is past, and reads no table header as a label', () => {
    const table = [
      text('REV', 0.7, 0.6),
      text('DATE', 0.73, 0.6),
      text('DESCRIPTION', 0.77, 0.6),
      text('A', 0.7, 0.613),
      text('B', 0.7, 0.626),
      text('C', 0.7, 0.639),
    ];
    const block = (revision: string) => [text('REV', 0.9, 0.95), text(revision, 0.93, 0.95, 16)];
    expect(values(readPage(page(...table, ...block('C'))))).toEqual({ revision: ['C'] });
    expect(values(readPage(page(...table, ...block('B'))))).toEqual({
      revision: ['B', 'revision_table_differs'],
    });
    expect(readPage(page(...table))).toEqual({});
  });

  it('proposes a number without a label as doubtful', () => {
    const result = readPage(
      page(text('TOWER', 0.7, 0.8, 14), text('MT-AR-014', 0.85, 0.95, 16), text('2026', 0.7, 0.9)),
    );
    expect(values(result)).toEqual({ number: ['MT-AR-014', 'no_label'] });
  });

  it.each([
    ['a date that is no date', 'DATE', '31/02/2026'],
    ['a revision that is a word', 'REV', 'ISSUED'],
    ['a scale that is a sentence', 'SCALE', 'do not scale 1:1 from this'],
    ['a number that is a sentence', 'DWG No', 'see the register'],
    ['a number that is a date', 'DWG No', '23/12/2026'],
  ])('leaves %s empty', (_what, label, value) => {
    expect(readPage(page(text(label, 0.7, 0.9), text(value, 0.7, 0.915)))).toEqual({});
  });

  it.each([
    ['23-12-26', '2026-12-23'],
    ['2026.12.23', '2026-12-23'],
    ['12/23/2026', '2026-12-23'],
    ['5 May 2026', '2026-05-05'],
    ['07/07/2026', '2026-07-07'],
  ])('reads the date %s', (written, isoDate) => {
    const result = readPage(page(text('Issue Date', 0.7, 0.9), text(written, 0.7, 0.915)));
    expect(result.date).toMatchObject({ isoDate, certainty: 'certain' });
  });
});

describe('a page made to be slow', () => {
  const many = (words: string, place: (index: number) => [number, number]) =>
    Array.from({ length: 20_000 }, (_, index) => text(words, ...place(index)));
  it.each([
    ['pieces on one baseline', many('x', (index) => [(index % 900) / 1000, 0.5])],
    ['labels', many('REV', (index) => [(index % 40) / 50, 0.01 + (index % 500) / 510])],
    ['table headers', [...many('REV', (i) => [(i % 40) / 50, (i % 500) / 510]), text('BY', 2, 2)]],
  ])('of many %s is still answered quickly', (_what, pieces) => {
    const started = performance.now();
    readPage(page(...pieces));
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
