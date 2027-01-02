import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REQUIREMENT_SERIES } from '../src/modules/authority-approvals/authority-requirement.repository.js';
import { DOCUMENT_CONTROL_RECORD_TYPES } from '../src/modules/document-control/document-control.numbering.js';
import { TRAINING_SERIES } from '../src/modules/hse-training/vocabulary.js';
import { QUALITY_SERIES } from '../src/modules/quality/quality.numbering.js';
import { defaultPattern, parseNumberPattern } from '../src/platform/numbering/number-pattern.js';
import { assertNoCollision } from '../src/platform/numbering/pattern-collision.js';
import { patternsOverlap } from '../src/platform/numbering/pattern-overlap.js';
import { SERIES_TOKENS, unsuppliedTokens } from '../src/platform/numbering/series-tokens.js';

const registered = [
  ...Object.values(QUALITY_SERIES),
  REQUIREMENT_SERIES,
  ...Object.values(TRAINING_SERIES),
  // Blockers and contracts number their records with a series of their own.
  'BLK',
  'CTR',
  'VAR',
  ...DOCUMENT_CONTROL_RECORD_TYPES.map((type) => type.series),
];

const partsOf = (pattern: string) => {
  const parsed = parseNumberPattern(pattern, 'project_type');
  if (!parsed.ok) throw new Error(`${pattern}: ${parsed.problem}`);
  return parsed.parts;
};

describe('record series', () => {
  it('declares the codes of every series a module numbers, and no other', () => {
    expect(Object.keys(SERIES_TOKENS).sort()).toEqual([...registered].sort());
  });

  // The other series have no caller yet, so they supply nothing until one passes a code.
  it.each(DOCUMENT_CONTROL_RECORD_TYPES.filter(({ series }) => ['DWG', 'SUB'].includes(series)))(
    '$series can supply what its registered default prints',
    ({ series, defaultPattern: pattern, scope }) => {
      const parsed = parseNumberPattern(pattern, scope);
      expect(parsed.ok).toBe(true);
      expect(unsuppliedTokens(series, parsed.ok ? parsed.parts : [])).toEqual([]);
    },
  );

  // No record has a zone or a level of its own yet, so neither can be printed.
  it.each(['DWG', 'SUB'])('%s prints the company, type and discipline, and no place', (series) => {
    const parsed = parseNumberPattern(
      '{PROJ}-{ORG}-{ZONE}-{LEVEL}-{TYPE}-{DISC}-{SEQ:4}',
      'project_type',
    );
    expect(unsuppliedTokens(series, parsed.ok ? parsed.parts : [])).toEqual(['ZONE', 'LEVEL']);
  });

  it.each(['BLK', 'CTR'])(
    'refuses another series a pattern that prints %s numbers',
    async (other) => {
      const nothingStored = {
        selectDistinctOn: () => ({
          from: () => ({ where: () => ({ orderBy: () => Promise.resolve([]) }) }),
        }),
      } as unknown as Parameters<typeof assertNoCollision>[0];

      await expect(
        assertNoCollision(nothingStored, {
          projectId: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
          projectCode: 'AZR',
          series: 'WIR',
          parts: partsOf(`${other}-{PROJ}-{SEQ:4}`),
        }),
      ).rejects.toThrow(`series ${other}`);
    },
  );

  it.each([
    [
      'the defaults the service applies',
      registered.map((series) => [series, defaultPattern(series)]),
    ],
    [
      'the defaults document control registers',
      DOCUMENT_CONTROL_RECORD_TYPES.map((type) => [type.series, type.defaultPattern]),
    ],
  ] as const)('%s never print the same reference twice', (_label, defaults) => {
    const clashes = defaults.flatMap(([series, pattern], index) =>
      defaults
        .slice(index + 1)
        .filter(([, other]) => patternsOverlap(partsOf(pattern ?? ''), partsOf(other ?? ''), 'AZR'))
        .map(([other]) => `${String(series)} and ${String(other)}`),
    );

    expect(clashes).toEqual([]);
  });
});

// Allocate before audit: the audit chain is one lock per tenant, and a pattern change holds the
// series lock while it writes its audit entry, so the opposite order can deadlock (40P01).
describe('record numbers are allocated before the audit entry', () => {
  const root = fileURLToPath(new URL('../src/modules', import.meta.url));
  const callers = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => ({ file, source: readFileSync(`${root}/${file}`, 'utf8') }))
    .filter(({ source }) => /\.allocate(Number)?\(/.test(source));

  it('finds the callers', () => {
    expect(callers.map((caller) => caller.file)).toContain(
      'authority-approvals/authority-requirement.generator.ts',
    );
  });

  it.each(callers)('$file', ({ source }) => {
    const audit = source.search(/audit\w*\.record\(/);
    const allocation = source.search(/\.allocate(Number)?\(/);
    expect(audit === -1 || allocation < audit).toBe(true);
  });
});
