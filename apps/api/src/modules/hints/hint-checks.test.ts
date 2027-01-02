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

  it('leaves out a check of a later release', async () => {
    const later = check({ checkId: 'R1-11', releaseStage: 'R2_plus' });
    const found = await applicableChecks(
      loadCatalogue({ schema: 1, checks: [check({}), later] }),
      corpus,
      { discipline: 'AR', basis, classes: new Set(['a']) },
    );

    expect(ids(found)).toEqual(['R1-01']);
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
  ) =>
    checkCitations(
      { claimKind, message, clauseIds },
      { supplied, basis, corpusVersion: corpus.version },
    );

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

  it.each([
    'Clause 9.9 asks for a rating.',
    'Clauses 9.9 ask for a rating.',
    'See cl. 9.9.',
    'See Sec 9.',
    'Art. 12 applies.',
    'Section no. 5 applies.',
    'Per § 4 of it.',
    'NFPA 13 asks for sprinklers.',
    'Not to BS9999.',
    'FX-FIRE asks for a rating.',
    'Cla\u200Buse 9 applies.',
    'Ｃlause 9 applies.',
    'بند 9 يتطلب تصنيفًا.',
    'المادة رقم ٩ تنطبق.',
    'راجع للبند 9.',
    'البند أ-5 ينطبق.',
    'Section R302.5 applies.',
    'Section A4.2 applies.',
    'Sections 4.2, 9.9 and 12 apply.',
    'See code SBC-201.',
    'Required by the fire code.',
    'Per nfpa no. 13.',
    'BS-EN 1366 is not met.',
    'ASTM E119 rating missing.',
    'المادة رقم (٩) تنطبق.',
    'وفقًا لبند العزل.',
    'وبند العزل ينطبق.',
    'ورد ببند العزل.',
    'فالبند ينطبق.',
    'وللبند ملحق.',
    'وللمادة 9 ملحق.',
    'المَادَّة 9 تنطبق.',
    'البـــند ينطبق.',
    'FX\u2010FIRE asks for a rating.',
    'FX\u2011FIRE asks for a rating.',
    'FX\u2013FIRE asks for a rating.',
    'FX\u2212FIRE asks for a rating.',
    'NFPA\u201313 asks for sprinklers.',
    'Section \u2014 5 applies.',
  ])('drops a practice hint that names a code: %s', (message) => {
    expect(judge('practice', message, [])).toEqual({ kept: false });
  });

  it.each([
    'Sheet AR-101 is called out and is not in the set.',
    'Door D 12 has no schedule entry.',
    'The wall is 200 mm on plan and 150 mm in the cut.',
    'The section of the slab is 200 mm.',
    'The external wall material is not named in the legend.',
    'المادة غير مذكورة في مفتاح الرسم.',
  ])('keeps a practice hint about the drawing itself: %s', (message) => {
    expect(judge('practice', message, []).kept).toBe(true);
  });

  it.each([
    'Clause 9.9 asks for a fire rating.',
    'Clauses 4.2, 9.9 ask for a fire rating.',
    'Section 4.2a asks for a fire rating.',
    'NFPA 285 asks for a fire rating.',
    '2018 edition of FX-FIRE asks for a fire rating.',
    'FX-FIRE 2021, clause 4.2: the panel states no fire rating.',
  ])('drops a code claim whose words name a code, even the cited one: %s', (message) => {
    expect(judge('code_requirement', message, ['fx-fire-2021-4.2'])).toEqual({ kept: false });
  });
});
