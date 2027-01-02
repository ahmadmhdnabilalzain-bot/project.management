import { describe, expect, it } from 'vitest';
import { fileNameConvention, revisionScheme, type Sheet, titleBlockPresent } from './checks.js';
import { nextMarkings } from './revision-scheme.js';
import { followsPattern } from './file-name-pattern.js';

const word = (text: string, x: number, y: number) => ({ text, x, y, size: 8 });
const labelled = (label: string, value: string, y: number) => [
  word(label, 700, y),
  word(value, 760, y),
];
const sheet = (rev = 'B', extra: Sheet['words'] = []): Sheet => ({
  width: 1000,
  height: 700,
  words: [
    ...labelled('Drawing No.', 'A-101', 80),
    ...labelled('Title', 'Level five plan', 60),
    ...(rev === '' ? [] : labelled('Rev', rev, 40)),
    ...labelled('Date', '12/11/2026', 20),
    ...extra,
  ],
});
const STRIP = [{ x0: 0.6, y0: 0, x1: 1, y1: 0.25 }];
const ALL = ['number', 'title', 'revision', 'date'] as const;
const scheme = { scheme: 'alphabetic', registered: null, previous: null } as const;

describe('title block presence', () => {
  it('passes a sheet that says every field', () => {
    expect(titleBlockPresent([sheet()], ALL, STRIP).result).toBe('pass');
  });

  it('names the sheet and the fields that are missing', () => {
    expect(titleBlockPresent([sheet(), sheet('')], ALL, STRIP)).toMatchObject({
      result: 'fail',
      detailCode: 'TITLE_BLOCK_FIELD_MISSING',
      sheetRef: '2',
      expected: 'revision',
    });
  });

  it('does not count a field written outside the title block', () => {
    const away = sheet('', [word('Rev', 40, 600), word('B', 90, 600)]);
    expect(titleBlockPresent([away], ALL, STRIP).result).toBe('fail');
  });

  it('cannot check a scan, or no sheet at all', () => {
    expect(titleBlockPresent([{ words: [], width: 10, height: 10 }], ALL, STRIP).result).toBe(
      'not_checkable',
    );
    expect(titleBlockPresent([], ALL, STRIP).result).toBe('not_checkable');
  });
});

describe('revision marking', () => {
  it('passes a marking of the scheme and keeps it', () => {
    expect(revisionScheme([sheet('B')], scheme, STRIP)).toMatchObject({
      result: 'pass',
      found: 'B',
    });
  });

  it('refuses a marking of another scheme', () => {
    expect(revisionScheme([sheet('02')], scheme, STRIP).detailCode).toBe('REVISION_NOT_IN_SCHEME');
  });

  it('refuses D where the register expects C', () => {
    expect(revisionScheme([sheet('D')], { ...scheme, registered: 'B' }, STRIP)).toMatchObject({
      detailCode: 'REVISION_UNEXPECTED',
      found: 'D',
      expected: 'C',
    });
  });

  it('refuses the marking sent before when the register has nothing', () => {
    expect(revisionScheme([sheet('B')], { ...scheme, previous: 'b' }, STRIP).detailCode).toBe(
      'REVISION_UNEXPECTED',
    );
  });

  it.each([
    ['numeric', '09', ['10']],
    ['alphabetic', 'Z', ['AA']],
    ['alphabetic', 'AZ', ['BA']],
    ['preliminary_contract', 'P02', ['P03', 'C01']],
    ['preliminary_contract', 'C01', ['C02']],
    ['numeric', 'B', []],
  ] as const)('follows %s %s with %j', (kind, now, next) => {
    expect(nextMarkings(kind, now)).toEqual(next);
  });
});

describe('file name pattern', () => {
  const parts = { PROJ: 'MT', ORG: 'ABC', DISC: 'AR', TYPE: 'SHD' };
  const pattern = '{PROJ}-{ORG}-{DISC}-{TYPE}-{SEQ:4}-{REV}{ANY}';

  it.each([
    ['MT-ABC-AR-SHD-0012-B.pdf', true],
    ['mt-abc-ar-shd-0012-P01 ground floor.pdf', true],
    ['MT-ABC-ST-SHD-0012-B.pdf', false],
    ['MT-ABC-AR-SHD-012-B.pdf', false],
    ['scan0001.pdf', false],
  ])('reads %s as %s', (name, follows) => {
    expect(followsPattern(pattern, name, parts)).toBe(follows);
  });

  it('takes a regular expression as plain text', () => {
    expect(followsPattern('(a+)+$', 'aaaa.pdf', parts)).toBe(false);
    expect(followsPattern('(a+)+$', '(a+)+$.pdf', parts)).toBe(true);
  });

  it('stays quick on a pattern that would backtrack', () => {
    const started = performance.now();
    followsPattern(`${'{ANY}'.repeat(20)}x`, 'a'.repeat(255), parts);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('reports the name it refused', () => {
    expect(fileNameConvention(pattern, 'scan.pdf', parts)).toMatchObject({
      result: 'fail',
      detailCode: 'FILE_NAME_PATTERN_MISMATCH',
      found: 'scan.pdf',
    });
  });
});

describe('a file with one page that cannot be read', () => {
  const scan: Sheet = { words: [], width: 10, height: 10 };

  it('still fails for what a readable page lacks', () => {
    expect(titleBlockPresent([scan, sheet('')], ALL, STRIP)).toMatchObject({
      result: 'fail',
      sheetRef: '2',
    });
    expect(revisionScheme([scan, sheet('3')], scheme, STRIP)).toMatchObject({
      result: 'fail',
      sheetRef: '2',
    });
  });

  it('is not passed on the pages that can', () => {
    expect(titleBlockPresent([sheet(), scan], ALL, STRIP).result).toBe('not_checkable');
    expect(revisionScheme([sheet(), scan], scheme, STRIP).result).toBe('not_checkable');
  });
});
