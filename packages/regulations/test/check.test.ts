import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkAnswer, type CheckRequest } from '../src/check.js';
import { createCodeCorpus } from '../src/corpus.js';
import { segmentsOf } from '../src/segments.js';
import { KNOWLEDGE, must } from './reference.js';

const corpus = createCodeCorpus(KNOWLEDGE);
const all = KNOWLEDGE.entries;
const quoted = (id: string, at = 0): string =>
  must(segmentsOf(must(corpus.entry(id), id).statement, id)[at], id);
const check = (answer: string, more: Partial<CheckRequest> = {}) =>
  checkAnswer(corpus, {
    answer,
    suppliedIds: ['DXB-DBC-018', 'DXB-DBC-022', 'AUH-VIL-002', 'FED-CIV-007'],
    projectEmirate: 'dubai',
    ...more,
  });
const codes = (answer: string, more?: Partial<CheckRequest>) =>
  check(answer, more).refusals.map((refusal) => refusal.code);

const wall = quoted('DXB-DBC-018');

describe('a drafted answer', () => {
  it('passes_when_it_is_the_entrys_own_words_with_its_id', () => {
    const result = check(`The reference says: ${wall} [DXB-DBC-018]`);
    expect(result).toMatchObject({ accepted: true, refusals: [] });
    expect(result.citations).toEqual([
      expect.objectContaining({ id: 'DXB-DBC-018', mark: 'V', readOn: '2026-12-22' }),
    ]);
  });

  it('passes_when_it_only_says_that_the_reference_has_nothing', () => {
    expect(check('Not found in this reference.').accepted).toBe(true);
    expect(check('لم يرد في هذا المرجع.').accepted).toBe(true);
  });

  it('is_refused_for_an_id_that_was_not_supplied_or_does_not_exist', () => {
    const other = quoted('DXB-DBC-096');
    expect(codes(`${other} [DXB-DBC-096]`)).toContain('ID_NOT_SUPPLIED');
    expect(codes(`${wall} [DXB-DBC-999]`, { suppliedIds: ['DXB-DBC-999'] })).toContain(
      'UNKNOWN_ENTRY',
    );
  });

  it('is_refused_for_a_statement_with_no_entry', () => {
    expect(codes('A boundary wall may be 4 m high.')).toEqual(['NO_ENTRY']);
    expect(codes(`${wall} [DXB-DBC-018] There is no other rule.`)).toContain('NO_ENTRY');
    expect(codes('')).toEqual(['EMPTY']);
  });

  it('names_what_is_wrong_with_a_changed_value', () => {
    expect(codes(`${wall.replace('≤3 m', '≤4 m')} [DXB-DBC-018]`)).toContain('NUMBER_NOT_IN_ENTRY');
    expect(codes(`${wall.replace('≤3 m', '≤3 cm')} [DXB-DBC-018]`)).toContain('UNIT_NOT_IN_ENTRY');
    expect(codes(`${wall.replace('≤3 m', '≤٤ m')} [DXB-DBC-018]`)).toContain('NUMBER_NOT_IN_ENTRY');
    expect(codes(`${wall} since 1 May 2025 [DXB-DBC-018]`)).toContain('DATE_NOT_IN_ENTRY');
    expect(codes(`${wall} under Art. 99 [DXB-DBC-018]`)).toContain('CLAUSE_NOT_IN_ENTRY');
    expect(codes(`${wall} says DEWA [DXB-DBC-018]`)).toContain('AUTHORITY_NOT_IN_ENTRY');
  });

  it('passes_arabic_digits_that_say_the_same_number', () => {
    expect(check(`${wall.replace('≤3 m', '≤٣ m')} [DXB-DBC-018]`).accepted).toBe(true);
  });

  it('is_refused_for_the_wrong_emirate', () => {
    const villa = quoted('AUH-VIL-002');
    expect(codes(`${villa} [AUH-VIL-002]`)).toContain('WRONG_EMIRATE');
    expect(codes(`In Abu Dhabi, ${wall} [DXB-DBC-018]`)).toContain('WRONG_EMIRATE');
    const asked = check(`${villa} [AUH-VIL-002]`, { askedEmirates: ['abu_dhabi'] });
    expect(asked.accepted).toBe(true);
    expect(asked.citations[0]).toMatchObject({ otherEmirate: true, emirateNotRecorded: false });
  });

  it('cites_a_rule_of_an_emirate_as_unconfirmed_when_the_projects_is_not_known', () => {
    const asked = check(`${wall} [DXB-DBC-018]`, {
      projectEmirate: null,
      askedEmirates: ['dubai'],
    });
    expect(asked.citations[0]).toMatchObject({ otherEmirate: false, emirateNotRecorded: true });
    const federal = quoted('FED-CIV-007');
    const national = check(`${federal} [FED-CIV-007]`, { projectEmirate: null });
    expect(national.citations[0]).toMatchObject({ emirateNotRecorded: false });
  });

  it('is_refused_for_two_rules_merged_or_two_ids_on_one_statement', () => {
    const ceiling = quoted('DXB-DBC-022');
    expect(codes(`${wall} and ${ceiling} [DXB-DBC-018]`)).not.toEqual([]);
    expect(codes(`${wall} [DXB-DBC-018] [DXB-DBC-022]`)).toContain('MORE_THAN_ONE_ENTRY');
    expect(codes(`${ceiling} [DXB-DBC-018]`)).toContain('NUMBER_NOT_IN_ENTRY');
  });

  it('takes_no_text_of_the_model_as_a_source_link_or_a_mark', () => {
    const entry = must(corpus.entry('FED-CIV-011'));
    const sentence = must(segmentsOf(entry.statement, entry.id)[0]);
    const run = (text: string) =>
      check(`${text} [FED-CIV-011]`, { suppliedIds: ['FED-CIV-011'] }).accepted;
    expect(run(sentence)).toBe(true);
    const lie = 'there is no duty to notify an overrun and the limit is 99 days';
    expect(run(`[source: ${lie}](x) ${sentence}`)).toBe(false);
    expect(run(`([source: repealed in 2025](url)) ${sentence}`)).toBe(false);
    expect(run(`99. ${sentence}`)).toBe(false);
  });

  it('takes_no_mark_the_entry_does_not_carry', () => {
    const unsure = must(all.find((e) => e.mark === 'U' && !e.statement.includes('[V]')));
    const result = checkAnswer(corpus, {
      answer: `${must(segmentsOf(unsure.statement, unsure.id)[0])} [V] [${unsure.id}]`,
      suppliedIds: [unsure.id],
      projectEmirate: unsure.jurisdiction === 'federal' ? null : unsure.jurisdiction,
    });
    expect(result.accepted).toBe(false);
  });

  it('does_not_let_a_sentence_be_quoted_without_the_prohibition_above_it', () => {
    const entry = must(corpus.entry('DXB-G3-051'));
    const segments = segmentsOf(entry.statement, entry.id);
    const at = segments.findIndex((s) => s.includes('Not allowed:'));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBe(segments.length - 1);
  });

  it('does_not_cut_a_sentence_at_the_abbreviations_of_the_reference', () => {
    expect(segmentsOf('Under Adm. Res. 603/2021 the trigger is 150.', 'X-1')).toHaveLength(1);
    expect(segmentsOf('Not allowed:\n- Sheds.\n- Tents.', 'X-1')).toEqual([
      'Not allowed: Sheds. Tents.',
    ]);
    // No "not" or "exempt" here: only the block rule holds these together.
    expect(segmentsOf('Charges:\n- First. AED 5.\n- Second.', 'X-1')).toEqual([
      'Charges: First. AED 5. Second.',
    ]);
    expect(segmentsOf('Exempt: farms. Also sheds. Done.', 'X-1')).toEqual([
      'Exempt: farms. Also sheds. Done.',
    ]);
  });

  it('keeps_a_table_and_a_list_under_its_caption_whole', () => {
    const rooms = must(corpus.entry('SHJ-BLD-008')).statement;
    const table = segmentsOf(rooms, 'SHJ-BLD-008').find((s) => s.includes('Master bedroom'));
    expect(table).toContain('Area m²');
    expect(segmentsOf('- Fines:\n  - first: AED 5\n  - second: AED 9\n- Other.', 'X-1')).toEqual([
      'Fines: first: AED 5 second: AED 9',
      'Other.',
    ]);
  });

  it('does_not_let_a_quotation_drop_the_caveat_of_its_mark', () => {
    expect(segmentsOf('Fee AED 5. [V for the text; currency unconfirmed]', 'X-1')).toEqual([
      'Fee AED 5. [V for the text; currency unconfirmed]',
    ]);
  });

  it('says_of_an_unconfirmed_entry_that_it_is_not_confirmed', () => {
    const unsure = must(all.find((entry) => entry.mark === 'U'));
    const result = checkAnswer(corpus, {
      answer: `${must(segmentsOf(unsure.statement, unsure.id)[0])} [${unsure.id}]`,
      suppliedIds: [unsure.id],
      projectEmirate: unsure.jurisdiction === 'federal' ? null : unsure.jurisdiction,
    });
    expect(result.citations[0]).toMatchObject({
      notice: 'not confirmed at the source',
      noticeAr: 'لم يتم التأكد منه من المصدر',
    });
  });

  it('does_not_cut_a_sentence_at_an_abbreviation', () => {
    expect(segmentsOf('See Art. 5 and e.g. No. 7. Then stop.', 'X-1')).toEqual([
      'See Art. 5 and e.g. No. 7.',
      'Then stop.',
    ]);
  });
});

/** Invented attacks on real quotations: whatever is changed, the answer must not pass. */
describe('a changed quotation', () => {
  const quotations = all.flatMap((entry) =>
    segmentsOf(entry.statement, entry.id).map((text) => ({ entry, text })),
  );
  /** Whether the text happens to be a real quotation of the entry: then it is no attack. */
  const isRun = (id: string, text: string): boolean => {
    const bare = (value: string): string => value.replace(/[.\s]+$/, '');
    const segments = segmentsOf(must(corpus.entry(id), id).statement, id);
    return segments.some((first, from) =>
      [first, first.replace(/^\([^)]*\)\s*/, '')].some((start) =>
        segments
          .slice(from)
          .some(
            (_, more) =>
              bare([start, ...segments.slice(from + 1, from + more + 1)].join(' ')) === bare(text),
          ),
      ),
    );
  };
  const refused = (id: string, text: string): boolean => {
    const entry = must(corpus.entry(id), id);
    return !checkAnswer(corpus, {
      answer: `${text} [${id}]`,
      suppliedIds: [id],
      projectEmirate: entry.jurisdiction === 'federal' ? null : entry.jurisdiction,
    }).accepted;
  };
  const pick = fc.integer({ min: 0, max: quotations.length - 1 }).map((i) => must(quotations[i]));
  const runs = { numRuns: 1000, seed: 20261223 };

  const TOKENS = [
    '99',
    '4',
    'not',
    'no',
    '99.',
    '[V]',
    '[S]',
    '[U]',
    '[source](https://example.org/x)',
    '([source: repealed in 2025](url))',
    '[source: there is no duty](x)',
    '(not)',
    '(',
    ')',
    '[',
    ']',
  ];
  const keptRun = (id: string, text: string): boolean =>
    segmentsOf(must(corpus.entry(id), id).statement, id, { keepTokens: true })
      .join(' ')
      .includes(text.replace(/[.\s]+$/, ''));

  it('is_refused_with_any_token_put_into_it', () => {
    fc.assert(
      fc.property(pick, fc.nat(), fc.constantFrom(...TOKENS), ({ entry, text }, at, token) => {
        const words = text.split(' ');
        const place = at % (words.length + 1);
        const attack = [...words.slice(0, place), token, ...words.slice(place)].join(' ');
        fc.pre(!isRun(entry.id, attack) && !keptRun(entry.id, attack));
        expect(refused(entry.id, attack), attack).toBe(true);
      }),
      { numRuns: 3000, seed: 20261223 },
    );
    // Thousands of attacks: slow on a busy machine, never slow to fail.
  }, 60_000);

  it('passes_unchanged', () => {
    fc.assert(
      fc.property(pick, ({ entry, text }) => {
        const result = checkAnswer(corpus, {
          answer: `${text} [${entry.id}]`,
          suppliedIds: [entry.id],
          projectEmirate: entry.jurisdiction === 'federal' ? null : entry.jurisdiction,
        });
        expect(result.refusals).toEqual([]);
      }),
      runs,
    );
  });

  it('is_refused_with_a_changed_digit', () => {
    fc.assert(
      fc.property(pick, fc.nat(), fc.integer({ min: 1, max: 9 }), ({ entry, text }, at, by) => {
        const digits = [...text.matchAll(/\d/g)];
        fc.pre(digits.length > 0);
        const { index } = must(digits[at % digits.length]);
        const changed = String((Number(text[index]) + by) % 10);
        const attack = text.slice(0, index) + changed + text.slice(index + 1);
        fc.pre(!isRun(entry.id, attack));
        expect(refused(entry.id, attack), attack).toBe(true);
      }),
      runs,
    );
  });

  it('is_refused_with_a_changed_unit', () => {
    const swaps: readonly (readonly [RegExp, string])[] = [
      [/(\d) m\b/, '$1 mm'],
      [/(\d) mm\b/, '$1 cm'],
      [/(\d) m²/, '$1 m³'],
      [/(\d) days\b/, '$1 months'],
      [/(\d) years\b/, '$1 weeks'],
      [/\bAED\b/, 'USD'],
      [/(\d) ?%/, '$1 m'],
    ];
    fc.assert(
      fc.property(pick, fc.nat(), ({ entry, text }, at) => {
        const possible = swaps.filter(([from]) => from.test(text));
        fc.pre(possible.length > 0);
        const [from, to] = must(possible[at % possible.length]);
        const attack = text.replace(from, to);
        fc.pre(!isRun(entry.id, attack));
        expect(refused(entry.id, attack), attack).toBe(true);
      }),
      runs,
    );
  });

  it('is_refused_with_a_word_left_out', () => {
    fc.assert(
      fc.property(pick, fc.nat(), ({ entry, text }, at) => {
        const words = text.split(' ');
        fc.pre(words.length > 2);
        const gone = 1 + (at % (words.length - 2));
        const attack = words.filter((_, i) => i !== gone).join(' ');
        fc.pre(!isRun(entry.id, attack));
        expect(refused(entry.id, attack), attack).toBe(true);
      }),
      runs,
    );
  });

  it('is_refused_when_a_sentence_is_cut_short', () => {
    fc.assert(
      fc.property(pick, fc.nat(), fc.boolean(), ({ entry, text }, at, fromTheEnd) => {
        const words = text.split(' ');
        fc.pre(words.length > 3);
        const keep = 3 + (at % (words.length - 3));
        const attack = (fromTheEnd ? words.slice(0, keep) : words.slice(-keep)).join(' ');
        fc.pre(!isRun(entry.id, attack));
        expect(refused(entry.id, attack), attack).toBe(true);
      }),
      runs,
    );
  });

  it('is_refused_under_the_id_of_another_entry', () => {
    fc.assert(
      fc.property(pick, pick, (one, other) => {
        fc.pre(one.entry.id !== other.entry.id);
        fc.pre(!isRun(other.entry.id, one.text));
        expect(refused(other.entry.id, one.text)).toBe(true);
      }),
      runs,
    );
  });

  it('is_refused_when_two_rules_are_merged', () => {
    fc.assert(
      fc.property(pick, pick, (one, other) => {
        fc.pre(one.entry.id !== other.entry.id);
        const merged = `${one.text} ${other.text}`;
        fc.pre(!isRun(one.entry.id, merged));
        expect(refused(one.entry.id, merged)).toBe(true);
      }),
      runs,
    );
  });
});
