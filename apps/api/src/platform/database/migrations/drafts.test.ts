import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareSliceIds,
  isSliceId,
  readDrafts,
  SLICE_ID_PATTERN,
  splitStatements,
} from './drafts.js';

describe('slice ids', () => {
  it.each(['P-MIG', 'P-HOT', 'P-CAT2', 'M02-4a', 'M02-4b', 'M10-12', 'M21-1'])(
    'accepts %s',
    (id) => {
      expect(isSliceId(id)).toBe(true);
    },
  );

  it.each([
    '',
    'p-mig',
    'P-',
    'P-mig',
    'M2-4a',
    'M02-4c',
    'M02-',
    'M02-4a ',
    'M02-4a.sql',
    '../M02-4a',
    'm02-4a',
    'M02-4aa',
    'X-ABC',
  ])('rejects %j', (id) => {
    expect(isSliceId(id)).toBe(false);
  });

  it('has an anchored pattern, so a prefix or a suffix does not match', () => {
    expect(SLICE_ID_PATTERN.source.startsWith('^')).toBe(true);
    expect(SLICE_ID_PATTERN.source.endsWith('$')).toBe(true);
  });
});

describe('compareSliceIds', () => {
  it('compares digits as numbers', () => {
    expect(['M02-10', 'M02-4a', 'M02-4', 'M02-4b', 'M01-9'].sort(compareSliceIds)).toEqual([
      'M01-9',
      'M02-4',
      'M02-4a',
      'M02-4b',
      'M02-10',
    ]);
  });

  it('orders platform slices before module slices and by name', () => {
    expect(['M01-1', 'P-MIG', 'P-HOT'].sort(compareSliceIds)).toEqual(['M01-1', 'P-HOT', 'P-MIG']);
  });

  it('is zero for equal ids and antisymmetric', () => {
    expect(compareSliceIds('P-HOT', 'P-HOT')).toBe(0);
    expect(Math.sign(compareSliceIds('M02-4', 'M02-10'))).toBe(
      -Math.sign(compareSliceIds('M02-10', 'M02-4')),
    );
  });
});

describe('splitStatements', () => {
  it('splits on the drizzle breakpoint marker, as the migrator does', () => {
    expect(splitStatements('a;\n--> statement-breakpoint\nb;')).toEqual(['a;\n', '\nb;']);
    expect(splitStatements('only one;')).toEqual(['only one;']);
  });
});

describe('readDrafts', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'drafts-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns no drafts for a missing folder or one holding only the README', () => {
    expect(readDrafts(join(dir, 'missing'))).toEqual([]);
    writeFileSync(join(dir, 'README.md'), '# drafts');
    expect(readDrafts(dir)).toEqual([]);
  });

  it('returns drafts in slice-id order with their statements', () => {
    writeFileSync(join(dir, 'M02-10.sql'), 'select 10;');
    writeFileSync(join(dir, 'M02-4a.sql'), 'select 1;\n--> statement-breakpoint\nselect 2;');
    const drafts = readDrafts(dir);
    expect(drafts.map((draft) => draft.sliceId)).toEqual(['M02-4a', 'M02-10']);
    expect(drafts[0]?.statements).toEqual(['select 1;\n', '\nselect 2;']);
  });

  it.each(['notes.sql', 'M02-4a.txt', 'random.md', 'm02-4a.sql'])('rejects the file %s', (name) => {
    writeFileSync(join(dir, name), 'x');
    expect(() => readDrafts(dir)).toThrow(/is not a draft/);
  });

  it('rejects a sub-folder', () => {
    mkdirSync(join(dir, 'M02-4a.sql'));
    expect(() => readDrafts(dir)).toThrow();
  });
});
