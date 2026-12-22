import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REQUIREMENT_SERIES } from '../src/modules/authority-approvals/authority-requirement.repository.js';
import { DOCUMENT_CONTROL_RECORD_TYPES } from '../src/modules/document-control/document-control.numbering.js';
import { QUALITY_SERIES } from '../src/modules/quality/quality.numbering.js';
import { defaultPattern, parseNumberPattern } from '../src/platform/numbering/number-pattern.js';
import { patternsOverlap } from '../src/platform/numbering/pattern-overlap.js';
import { SERIES_TOKENS, unsuppliedTokens } from '../src/platform/numbering/series-tokens.js';

const registered = [
  ...Object.values(QUALITY_SERIES),
  REQUIREMENT_SERIES,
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

  it.each(DOCUMENT_CONTROL_RECORD_TYPES)(
    '$series can supply what its registered default prints',
    ({ series, defaultPattern: pattern, scope }) => {
      const parsed = parseNumberPattern(pattern, scope);
      expect(parsed.ok).toBe(true);
      expect(unsuppliedTokens(series, parsed.ok ? parsed.parts : [])).toEqual([]);
    },
  );

  it.each(['DWG', 'SUB'])(
    '%s can print the ISO 19650 field order, zone and level included',
    (series) => {
      const parsed = parseNumberPattern(
        '{PROJ}-{ORG}-{ZONE}-{LEVEL}-{TYPE}-{DISC}-{SEQ:4}',
        'project_type',
      );
      expect(unsuppliedTokens(series, parsed.ok ? parsed.parts : [])).toEqual([]);
      expect(parsed.ok).toBe(true);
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
