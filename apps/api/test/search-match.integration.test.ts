/** The authoritative match, on the database: what ranks first, and what a long record keeps. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rankRecords, SEARCH_LIMITS, type SearchRecord } from '../src/platform/search/index.js';
import { IDS, startGrantsFixture, type GrantsFixture } from './grants/grants-fixture.js';

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
});

afterAll(async () => {
  await fixture.stop();
});

const record = (id: string, body: readonly string[], extra: Partial<SearchRecord> = {}) => ({
  id,
  reference: null,
  titleEn: null,
  titleAr: null,
  body,
  updatedAt: new Date('2026-05-01T00:00:00Z'),
  ...extra,
});

const ranked = async (q: string, ...records: SearchRecord[]) => {
  const found = await fixture.asParty(IDS.contractor, (tx) => rankRecords(tx, q, records));
  return found.map((hit) => hit.record.id);
};

/** Runs with records longer than one part, without writing hundreds of thousands of letters. */
async function inShortParts<T>(work: () => Promise<T>): Promise<T> {
  const { indexedCharacters, indexedParts } = SEARCH_LIMITS;
  Object.assign(SEARCH_LIMITS, { indexedCharacters: 60, indexedParts: 20 });
  try {
    return await work();
  } finally {
    Object.assign(SEARCH_LIMITS, { indexedCharacters, indexedParts });
  }
}

describe('the order of the hits', () => {
  it('puts the record with the reference before one that repeats the word', async () => {
    const byReference = record('ref', [], { reference: 'RFI-0042', titleEn: 'Pump' });
    const byRepetition = record('often', [], {
      reference: 'RFI-0007',
      titleEn: Array.from({ length: 200 }, () => '0042').join(' '),
    });

    expect(await ranked('0042', byRepetition, byReference)).toEqual(['ref', 'often']);
  });
});

describe('a record longer than one part', () => {
  const filler = (from: number) =>
    Array.from({ length: 8 }, (_, i) => `entry${String(from + i)}`).join(' ');
  const long = record('long', [
    'alpha membrane at the start',
    filler(100),
    'fire door closer',
    filler(200),
    'a red door and a red lamp',
    filler(300),
    'omega flashing at the very end',
  ]);

  it.each([
    ['a word of the last entry', 'omega'],
    ['words of the first and the last', 'alpha omega'],
    ['a phrase as it was written', '"fire door closer"'],
    ['a phrase of the last entry', '"omega flashing"'],
  ])('is found by %s', async (_, q) => {
    expect(await inShortParts(() => ranked(q, long))).toEqual(['long']);
  });

  it.each([
    ['a phrase nobody wrote', '"door lamp"'],
    ['a left-out word from a later part', 'alpha -omega'],
    ['a word it does not hold', 'alpha zinc'],
  ])('is not found by %s', async (_, q) => {
    expect(await inShortParts(() => ranked(q, long))).toEqual([]);
  });
});

/** `count` different Arabic words from `from`: two bytes a letter, the worst case for a vector. */
const arabicWords = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) =>
    Array.from(String(from + i).padStart(7, '0'), (digit) =>
      'بتثجحخدذرز'.charAt(Number(digit)),
    ).join(''),
  ).join(' ');

describe('a record with more different words than one search vector holds', () => {
  it('is still judged over all of them', async () => {
    const long = record('long', ['alpha', arabicWords(0, 100_000), 'omega']);

    expect(await ranked('alpha omega', long)).toEqual(['long']);
  });
});
