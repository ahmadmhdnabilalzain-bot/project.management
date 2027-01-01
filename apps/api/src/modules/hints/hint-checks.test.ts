import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applicableChecks } from './applicable-checks.js';
import { type HintCheck, loadCatalogue } from './catalogue.js';
import { checkCitations } from './citations.js';
import { FIXTURE_CLAUSES, FixtureCodeCorpus } from './fixture-code-corpus.js';

const catalogue = loadCatalogue();
const corpus = new FixtureCodeCorpus();
const basis = [{ codeId: 'FX-FIRE', editionInForce: '2021' }];

const present = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('The fixture is empty.');
  return value;
};
const first = present(catalogue.checks[0]);
const check = (over: Partial<HintCheck>): HintCheck => ({ ...first, ...over });
const citing = check({
  checkId: 'R1-10',
  claimKind: 'code_requirement',
  clauseIds: ['fx-fire-2021-4.2', 'fx-fire-2018-4.2'],
});
const ids = (found: readonly { check: HintCheck }[]) => found.map((entry) => entry.check.checkId);

describe('the check catalogue', () => {
  it('holds the fifteen checks of release 1, classes a and b', () => {
    expect(catalogue.checks).toHaveLength(15);
    expect(catalogue.checks.filter((entry) => entry.class === 'b')).toHaveLength(5);
    expect(catalogue.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a check id used twice', () => {
    expect(() => loadCatalogue({ schema: 1, checks: [check({}), check({})] })).toThrow(/twice/);
  });

  it('refuses a practice check that names a clause, and a class that is not built', () => {
    expect(() => loadCatalogue({ schema: 1, checks: [check({ clauseIds: ['x'] })] })).toThrow();
    expect(() => loadCatalogue({ schema: 1, checks: [{ ...check({}), class: 'c' }] })).toThrow();
  });
});

describe('the checks of a run', () => {
  const both = { schema: 1, checks: [check({}), citing] };
  const run = (context: Partial<Parameters<typeof applicableChecks>[2]>) =>
    applicableChecks(loadCatalogue(both), corpus, {
      discipline: 'AR',
      basis,
      classes: new Set(['a']),
      ...context,
    });

  it('supplies a citing check only the clauses of the edition in force', async () => {
    const found = await run({});

    expect(ids(found)).toEqual(['R1-01', 'R1-10']);
    expect(found[1]?.clauses.map((clause) => clause.clauseId)).toEqual(['fx-fire-2021-4.2']);
  });

  it('switches a citing check off where the project has no code basis', async () => {
    expect(ids(await run({ basis: [] }))).toEqual(['R1-01']);
  });

  it('runs no class that is not switched on, and no check of another discipline', async () => {
    expect(ids(await run({ classes: new Set() }))).toEqual([]);
    const structural = { schema: 1, checks: [check({ disciplines: ['ST'] })] };
    const none = await applicableChecks(loadCatalogue(structural), corpus, {
      discipline: 'AR',
      basis,
      classes: new Set(['a']),
    });
    expect(none).toEqual([]);
  });
});

describe('what a hint may say about a code', () => {
  const supplied = FIXTURE_CLAUSES.slice(0, 1);
  const judge = (
    claimKind: 'practice' | 'code_requirement',
    message: string,
    clauseIds: string[],
  ) => checkCitations({ claimKind, message, clauseIds }, supplied, corpus.version);

  it('fills a citation from the supplied clause, never from the model', () => {
    const verdict = judge('code_requirement', 'The panel states no fire rating.', [
      'fx-fire-2021-4.2',
    ]);

    expect(verdict).toMatchObject({
      kept: true,
      refs: [
        {
          codeId: 'FX-FIRE',
          edition: '2021',
          clauseNumber: '4.2',
          excerptHash: createHash('sha256').update(present(supplied[0]).excerpt).digest('hex'),
          corpusVersion: corpus.version,
        },
      ],
    });
  });

  it.each([
    [
      'a clause that was not supplied',
      'code_requirement',
      'Fire rating missing.',
      ['fx-fire-2018-4.2'],
    ],
    [
      'one supplied clause beside one that was not',
      'code_requirement',
      'Fire rating missing.',
      ['fx-fire-2021-4.2', 'made-up'],
    ],
    ['a code claim with no clause', 'code_requirement', 'Fire rating missing.', []],
    ['a practice hint that cites', 'practice', 'Fire rating missing.', ['fx-fire-2021-4.2']],
    ['a practice hint naming a clause', 'practice', 'Clause 9.9 asks for a rating.', []],
    ['the same in Arabic', 'practice', 'البند 9 يتطلب تصنيفًا.', []],
  ] as const)('drops %s', (_name, claimKind, message, clauseIds) => {
    expect(judge(claimKind, message, [...clauseIds])).toEqual({ kept: false });
  });

  it('keeps a plain practice hint', () => {
    expect(judge('practice', 'Sheet 4 is called out and is not in the set.', [])).toEqual({
      kept: true,
      claimKind: 'practice',
      refs: [],
    });
  });
});
