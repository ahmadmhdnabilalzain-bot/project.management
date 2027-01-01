import { describe, expect, it } from 'vitest';
import { createCodeCorpus } from '../src/corpus.js';
import { wordsOf } from '../src/words.js';
import { KNOWLEDGE, must } from './reference.js';

const corpus = createCodeCorpus(KNOWLEDGE);
const dubai = { projectEmirate: 'dubai' } as const;
const ids = (q: string, more: object = {}) =>
  corpus.search({ text: q, ...dubai, ...more }).results.map((r) => r.entry.id);

describe('the search', () => {
  it('finds_an_entry_by_its_words', () => {
    expect(ids('boundary wall height')).toContain('DXB-DBC-018');
  });

  it('reads_plurals_verb_endings_and_times_of_day', () => {
    expect(wordsOf('recordings record stairs')).toEqual(['record', 'record', 'stair']);
    expect(ids('construction hours 07:00 Circular 613')).toContain('DXB-DDA-008');
  });

  it('searches_the_project_emirate_and_the_federal_rules_only', () => {
    const found = corpus.search({ text: 'villa setback', ...dubai, limit: 20 });
    expect(found.emirates).toEqual(['dubai']);
    expect(new Set(found.results.map((r) => r.entry.jurisdiction))).not.toContain('abu_dhabi');
    expect(found.results.every((r) => !r.otherEmirate)).toBe(true);
  });

  it('searches_another_emirate_only_when_asked_and_says_so', () => {
    for (const asked of [{ emirate: 'abu_dhabi' as const }, {}]) {
      const text = 'emirate' in asked ? 'villa setback' : 'villa setback in Abu Dhabi';
      const found = corpus.search({ text, ...dubai, ...asked, limit: 20 });
      expect(found.emirates).toEqual(['abu_dhabi']);
      const others = found.results.filter((r) => r.entry.jurisdiction === 'abu_dhabi');
      expect(others.length).toBeGreaterThan(0);
      expect(others.every((r) => r.otherEmirate)).toBe(true);
      expect(found.results.map((r) => r.entry.jurisdiction)).not.toContain('dubai');
    }
  });

  it('searches_the_federal_rules_alone_when_the_project_has_no_known_emirate', () => {
    const found = corpus.search({ text: 'decennial liability', projectEmirate: null });
    expect(found.emirates).toEqual([]);
    expect(found.results.every((r) => r.entry.jurisdiction === 'federal')).toBe(true);
  });

  it('calls_no_emirate_the_other_one_when_the_projects_is_not_known', () => {
    const found = corpus.search({
      text: 'villa setback',
      projectEmirate: null,
      emirate: 'abu_dhabi',
      limit: 20,
    });
    const local = found.results.filter((r) => r.entry.jurisdiction !== 'federal');
    expect(local.length).toBeGreaterThan(0);
    expect(local.every((r) => !r.otherEmirate && r.emirateNotRecorded)).toBe(true);
    expect(
      found.results.filter((r) => r.entry.jurisdiction === 'federal' && r.emirateNotRecorded),
    ).toEqual([]);
  });

  it('reads_an_arabic_question', () => {
    expect(ids('هل يلزم تصريح لتركيب الرافعة البرجية؟', { emirate: 'abu_dhabi' })).toContain(
      'AUH-HSE-001',
    );
  });

  it('says_not_in_reference_for_words_the_reference_does_not_have', () => {
    const found = corpus.search({ text: 'zorbing permit for unicorns', ...dubai });
    expect(found).toMatchObject({ outcome: 'not_in_reference', results: [] });
    expect(ids('')).toEqual([]);
    expect(ids('what is the')).toEqual([]);
  });

  it('filters_by_topic_and_authority', () => {
    const fire = corpus.search({ text: 'exit', ...dubai, topic: 'FIRE', limit: 20 });
    expect(fire.results.length).toBeGreaterThan(0);
    for (const { entry } of fire.results) {
      expect(`${entry.topicCode} ${entry.topic}`.toUpperCase(), entry.id).toContain('FIRE');
    }
    const sewa = corpus.search({
      text: 'electrical installation',
      projectEmirate: 'sharjah',
      authority: 'sewa',
    });
    expect(sewa.results.length).toBeGreaterThan(0);
    expect(sewa.results.every((r) => r.entry.authorities.includes('SEWA'))).toBe(true);
  });

  it('gives_the_same_answer_every_time_and_no_more_than_asked', () => {
    expect(ids('scaffold ties', { limit: 3 })).toEqual(ids('scaffold ties', { limit: 3 }));
    expect(ids('permit', { limit: 3 })).toHaveLength(3);
  });
});

describe('the code corpus port', () => {
  it('gives_clauses_by_id_within_the_projects_code_basis', () => {
    const got = corpus.getClauses(['FED-CIV-007', 'DXB-DBC-018', 'AUH-VIL-001', 'NO-ID-1'], dubai);
    expect(got.map((entry) => entry.id)).toEqual(['FED-CIV-007', 'DXB-DBC-018']);
  });

  it('links_an_entry_to_the_rule_data_that_cites_it_without_copying_it', () => {
    const cited = must(corpus.entry('DXB-DDA-002'));
    expect(cited.ruleKeys).toContain('authority.requirement.dxb_dda_preliminary_design');
    expect(must(corpus.entry('FED-CIV-007')).ruleKeys).toEqual(expect.any(Array));
    expect(corpus.entry('NO-ID-1')).toBeUndefined();
    expect(corpus.version).toBe(KNOWLEDGE.version);
  });
});

describe('a notice that an entry was removed', () => {
  it('is_not_an_answer_but_can_still_be_read_by_its_id', () => {
    const corpus = createCodeCorpus(KNOWLEDGE);
    const notice = must(corpus.entry('FED-TEL-002'));
    const found = corpus.search({
      text: notice.title,
      projectEmirate: 'dubai',
      limit: 20,
    });
    expect(found.results.map(({ entry }) => entry.id)).not.toContain('FED-TEL-002');
    expect(notice.statement).toContain('removed');
  });

  it('is_shown_for_the_dubai_faq_only_to_dubai_or_as_another_emirates', () => {
    const corpus = createCodeCorpus(KNOWLEDGE);
    const ids = (projectEmirate: 'dubai' | 'sharjah', emirate?: 'dubai') =>
      corpus
        .search({ text: 'private hydrant spacing', projectEmirate, emirate, limit: 20 })
        .results.map(({ entry, otherEmirate }) => `${entry.id}:${String(otherEmirate)}`);
    expect(ids('dubai')).toContain('FED-FIRE-061:false');
    expect(ids('sharjah').join()).not.toContain('FED-FIRE-061');
    expect(ids('sharjah', 'dubai')).toContain('FED-FIRE-061:true');
  });
});
