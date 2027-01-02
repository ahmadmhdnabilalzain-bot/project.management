import { describe, expect, it } from 'vitest';
import { findTitleBlock, paperName, titleBlockValues, type Word } from '@pm/contracts/title-block';
import { readDxf } from './read-dxf';

const word = (text: string, x: number, y: number, more: Partial<Word> = {}): Word => ({
  text,
  x,
  y,
  size: 2,
  ...more,
});

const block = (number: string, x = 0) => [word('DWG No.', x, 10), word(number, x + 16, 10)];

describe('a title that begins with the word date', () => {
  it('is read as the title, not taken for the label of the date', () => {
    const words = [
      { text: 'Title', x: 700, y: 60, size: 8 },
      { text: 'DATE PALM PLANTING PLAN', x: 760, y: 60, size: 12 },
      { text: 'Date', x: 700, y: 20, size: 8 },
      { text: '12/11/2026', x: 760, y: 20, size: 8 },
    ];

    expect(titleBlockValues(words, ['title', 'date'])).toEqual({
      title: ['DATE PALM PLANTING PLAN'],
      date: ['12/11/2026'],
    });
  });
});

describe('finding a title block', () => {
  it('takes the value beside a label, below it, or in one piece with it', () => {
    expect(
      findTitleBlock([
        ...block('A-101'),
        word('SCALE @ A1', 100, 34),
        word('1:50 / 1:20', 100, 29.5),
        word('Rev: C', 200, 10),
      ]),
    ).toEqual({ number: 'A-101', scale: '1:50 / 1:20', revision: 'C' });
  });

  it('joins the lines of a title, and stops at the next label', () => {
    const found = findTitleBlock([
      word('DRAWING TITLE', 0, 75),
      word('LEVEL 5 PLAN', 0, 68, { size: 3 }),
      word('AND SECTIONS', 0, 62, { size: 3 }),
      word('SCALE', 0, 57),
    ]);

    expect(found.title).toBe('LEVEL 5 PLAN AND SECTIONS');
  });

  it('reads Arabic labels', () => {
    expect(
      findTitleBlock([
        word('رقم اللوحة', 0, 20),
        word('A-101', 0, 15),
        word('عنوان اللوحة', 0, 50),
        word('مسقط الدور الأرضي', 0, 44),
        word('مقياس الرسم', 60, 20),
        word('1:100', 60, 15),
      ]),
    ).toEqual({ number: 'A-101', title: 'مسقط الدور الأرضي', scale: '1:100' });
  });

  it('reads a title block that is turned on its side', () => {
    // Text that runs up the sheet: beside the label is further up.
    const turned = [word('DWG No.', 10, 0, { turn: 1 }), word('A-101', 10, 16, { turn: 1 })];

    expect(findTitleBlock(turned)).toEqual({ number: 'A-101' });
  });

  it('offers nothing where two title blocks disagree, and the value where they agree', () => {
    expect(findTitleBlock([...block('A-101'), ...block('A-102', 300)])).toEqual({});
    expect(findTitleBlock([...block('A-101'), ...block('A-101', 300)])).toEqual({
      number: 'A-101',
    });
  });

  it('does not take the heading of the table of revisions for the revision', () => {
    const table = [
      word('REV', 0, 182),
      word('DATE', 12, 182),
      word('DESCRIPTION', 34, 182),
      word('A', 0, 178),
      word('B', 0, 173),
    ];

    expect(findTitleBlock(table)).toEqual({});
  });

  it('takes a value only where it looks like one', () => {
    expect(
      findTitleBlock([
        ...block('SEE NOTES'),
        word('SCALE', 0, 34),
        word('DRAWN', 0, 30),
        word('REV', 100, 10),
        word('ISSUED', 116, 10),
      ]),
    ).toEqual({});
  });

  it('offers nothing where there is no title block, or no text', () => {
    expect(
      findTitleBlock([word('LOBBY', 0, 0), word('1:50', 40, 0), word('A-101', 80, 0)]),
    ).toEqual({});
    expect(findTitleBlock([])).toEqual({});
  });

  it('prefers the attributes of a title block over the words on the sheet', () => {
    expect(
      findTitleBlock([
        word('GROUND FLOOR', 0, 0, { tag: 'TITLE1' }),
        word('PLAN', 0, 0, { tag: 'TITLE2' }),
        word('A-101', 0, 0, { tag: 'DWG_NO' }),
        ...block('OLD-999'),
      ]),
    ).toEqual({ title: 'GROUND FLOOR PLAN', number: 'A-101' });
  });

  it('names the size of a sheet', () => {
    expect(paperName(841, 594)).toBe('A1');
    expect(paperName(297.2, 419.9)).toBe('A3');
    expect(paperName(900, 600)).toBe('900 × 600 mm');
  });
});

/** Group codes and values, as a DXF file writes them. */
const dxf = (...pairs: (string | number)[]) => pairs.join('\n') + '\n';
const text = (value: string, x: number, more: (string | number)[] = []) => [
  0,
  'TEXT',
  ...more,
  10,
  x,
  20,
  0,
  40,
  2,
  1,
  value,
];

describe('the words of a DXF', () => {
  it('are those of the paper where the drawing has one, without their formatting', () => {
    const source = dxf(
      0,
      'SECTION',
      2,
      'ENTITIES',
      ...text('MODEL NOTE', 0),
      ...text('DWG No.', 0, [67, 1]),
      0,
      'MTEXT',
      67,
      1,
      10,
      16,
      20,
      0,
      40,
      2,
      1,
      '{\\fArial|b1;A-101}',
      0,
      'ENDSEC',
    );

    expect(readDxf(source).words.map((w) => w.text)).toEqual(['DWG No.', 'A-101']);
  });

  it('keep the name of an attribute', () => {
    const source = dxf(0, 'ATTRIB', 10, 0, 20, 0, 40, 2, 1, 'A-101', 2, 'DWG_NO');

    expect(findTitleBlock(readDxf(source).words)).toEqual({ number: 'A-101' });
  });

  it('are none for a file that is not one, however it looks', () => {
    for (const source of ['', 'AutoCAD Binary DXF\r\n\x1a\0\0\0', '%PDF-1.7', '0\n'.repeat(5000)]) {
      expect(readDxf(source).words).toEqual([]);
    }
  });
});

describe('the codes AutoCAD writes into a text', () => {
  const read = (value: string) => readDxf(dxf(...text(value, 0))).words.map((w) => w.text);

  it('are turned into what they stand for, or taken out', () => {
    expect(read('%%UGROUND FLOOR %%OPLAN')).toEqual(['GROUND FLOOR PLAN']);
    expect(read('%%c200 45%%d %%p0.00 100%%%')).toEqual(['⌀200 45° ±0.00 100%']);
    expect(read('CAF\\U+00C9 \\U+0627')).toEqual(['CAFÉ ا']);
  });
});

describe('values the file names itself', () => {
  const tagged = (tag: string, value: string) => word(value, 0, 0, { tag });

  it('are taken only where they look like their field', () => {
    expect(
      findTitleBlock([
        tagged('DWG_NO', 'see the note on the other sheet about numbering '.repeat(20)),
        tagged('TITLE', 'x'.repeat(100_000)),
        tagged('REV', 'issued for construction'),
        tagged('SCALE', 'A-101'),
      ]),
    ).toEqual({});
  });
});

describe('a sheet with many places for one field', () => {
  it('has that field left empty after twenty', () => {
    const places = (count: number) =>
      Array.from({ length: count }, (_, i) => [...block('A-101', i * 300)]).flat();

    expect(findTitleBlock(places(20))).toEqual({ number: 'A-101' });
    expect(findTitleBlock(places(21))).toEqual({});
  });

  it('is answered quickly when they are all table headings', () => {
    const words = Array.from({ length: 20_000 }, (_, i) => word('REV', i * 3, i));
    const before = performance.now();

    expect(findTitleBlock(words)).toEqual({});
    expect(performance.now() - before).toBeLessThan(1000);
  });
});
