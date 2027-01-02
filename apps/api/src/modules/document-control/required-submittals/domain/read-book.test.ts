import { describe, expect, it } from 'vitest';
import { MOST_LINES, readBook } from './read-book.js';

/** As the text reader gives a page: one run of words, without line breaks. */
const page = (pageNo: number, ...lines: string[]) => ({ pageNo, text: lines.join(' ') });

const TILING = page(
  1,
  'SECTION 09 30 13 - CERAMIC TILING PART 1 - GENERAL 1.1 SUMMARY A. Section includes floor tiles.',
  '1.2 ACTION SUBMITTALS',
  'A. Product Data: For each type of product.',
  'B. Shop Drawings: Show layouts and setting details.',
  'C. Samples for Verification: Full-size tiles of each colour.',
  '1.3 QUALITY ASSURANCE A. Installer: experienced in work of this kind.',
);

const lines = (...pages: ReturnType<typeof page>[]) => readBook(pages).lines;

describe('reading what a specification book asks to be submitted', () => {
  it('gives one line for each item of the submittals article, with where it stands', () => {
    expect(
      lines(TILING).map(({ sectionNo, clause, kind, title, pageNo }) => ({
        sectionNo,
        clause,
        kind,
        title,
        pageNo,
      })),
    ).toEqual([
      { sectionNo: '09 30 13', clause: '1.2 A', kind: 'mas', title: 'Product Data', pageNo: 1 },
      {
        sectionNo: '09 30 13',
        clause: '1.2 B',
        kind: 'shop_drawing',
        title: 'Shop Drawings',
        pageNo: 1,
      },
      {
        sectionNo: '09 30 13',
        clause: '1.2 C',
        kind: 'material_sample',
        title: 'Samples for Verification',
        pageNo: 1,
      },
    ]);
    expect(lines(TILING)[1]?.excerpt).toBe('Shop Drawings: Show layouts and setting details.');
  });

  it('takes nothing from other articles', () => {
    expect(
      lines(TILING)
        .map((line) => line.excerpt)
        .join(' '),
    ).not.toMatch(/Installer|includes/);
  });

  it('keeps an initial inside a sentence in its item', () => {
    const [only, ...others] = lines(
      page(
        1,
        'SECTION 03300 1.4 SUBMITTALS A. Mix designs approved by the U. S. Bureau B. Wood. 2.1 X',
      ),
    );

    expect(only?.sectionNo).toBe('03300');
    expect(only?.excerpt).toContain('the U. S. Bureau');
    expect(only?.kind).toBeNull();
    expect(others.map((line) => line.excerpt)).toEqual(['Wood. 2.1 X']);
  });

  it('follows an article over a page break and names the page of each item', () => {
    const read = lines(
      page(3, 'SECTION 21 13 13 1.3 INFORMATIONAL SUBMITTALS A. Method statement for testing.'),
      page(4, 'B. Risk assessment for hot work. PART 2 - PRODUCTS A. Pipes.'),
    );

    expect(read.map((line) => [line.clause, line.kind, line.pageNo])).toEqual([
      ['1.3 A', 'method_statement', 3],
      ['1.3 B', 'rams', 4],
    ]);
  });

  it.each([
    ['the next numbered heading', '1.4 WARRANTY A. Ten years.'],
    ['a new part', 'PART 2 - PRODUCTS A. Tiles.'],
    ['the end of the section', 'END OF SECTION A. Stray words.'],
  ])('ends the article at %s', (_what, after) => {
    const read = lines(page(1, 'SECTION 09 30 13 1.2 SUBMITTALS A. Product data.', after));

    expect(read.map((line) => line.excerpt)).toEqual(['Product data.']);
  });

  it('gives each section its own lines', () => {
    const read = lines(
      page(1, 'SECTION 09 30 13 1.2 SUBMITTALS A. Product data. END OF SECTION'),
      page(2, 'SECTION 09 91 23 1.2 SUBMITTALS A. Product data. END OF SECTION'),
    );

    expect(read.map((line) => line.sectionNo)).toEqual(['09 30 13', '09 91 23']);
    // The same words under two sections are two lines.
    expect(new Set(read.map((line) => line.key)).size).toBe(2);
  });

  it('keeps the key of a line when the book is issued again on other pages', () => {
    const moved = { ...TILING, pageNo: 9 };

    expect(lines(moved).map((line) => line.key)).toEqual(lines(TILING).map((line) => line.key));
  });

  it('gives a line once where a page repeats it', () => {
    expect(lines(TILING, { ...TILING, pageNo: 2 })).toHaveLength(3);
  });

  it('gives no line for a book it cannot follow', () => {
    expect(lines(page(1, 'Submit product data and shop drawings as Section 013300 says.'))).toEqual(
      [],
    );
    // An article outside any section belongs to nothing.
    expect(lines(page(1, '1.2 SUBMITTALS A. Product data.'))).toEqual([]);
  });

  it('stops at its limit and says so', () => {
    const many = Array.from({ length: MOST_LINES + 1 }, (_, index) =>
      page(
        index + 1,
        `SECTION ${String(10000 + index)} 1.2 SUBMITTALS A. Product data. END OF SECTION`,
      ),
    );

    const read = readBook(many);

    expect(read.lines).toHaveLength(MOST_LINES);
    expect(read.truncated).toBe(true);
    expect(readBook(many.slice(1)).truncated).toBe(false);
  });

  it('reads a large hostile text quickly', () => {
    const hostile = page(1, 'SECTION 09 30 13 1.2 SUBMITTALS ' + 'A. B 1.1 Z '.repeat(200_000));
    const started = performance.now();

    readBook([hostile, page(2, '9'.repeat(1_000_000)), page(3, 'SECTION '.repeat(200_000))]);

    expect(performance.now() - started).toBeLessThan(5_000);
  });

  // Each article ends where the next one starts, or the work grows with their square.
  it('reads many articles that nothing else closes, each once', () => {
    const repeated = page(1, 'SECTION 09 30 13 ' + '1.1 A SUBMITTALS '.repeat(100_000));
    const started = performance.now();

    readBook([repeated]);

    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
