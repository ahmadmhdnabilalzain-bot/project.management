import { describe, expect, it } from 'vitest';
import { createCodeCorpus } from '../src/corpus.js';
import { QUESTIONS } from './questions.js';
import { KNOWLEDGE, SOURCES, must } from './reference.js';

const corpus = createCodeCorpus(KNOWLEDGE);
const asked = QUESTIONS.map((question) => ({
  ...question,
  found: corpus.search({
    text: question.q,
    projectEmirate: question.emirate as 'dubai' | null,
    limit: 5,
  }),
}));
const known = asked.filter((question) => question.answers.length > 0);
const unknown = asked.filter((question) => question.answers.length === 0);
const answered = known.filter((question) =>
  question.found.results.some((r) => question.answers.includes(r.entry.id)),
);

describe('fifty questions', () => {
  it('has_fifty_questions_of_which_fifteen_or_more_have_no_answer', () => {
    expect(QUESTIONS.length).toBe(50);
    expect(unknown.length).toBeGreaterThanOrEqual(15);
  });

  it('knows_that_each_expected_entry_holds_its_fact', () => {
    for (const question of known) {
      for (const id of question.answers) {
        expect(must(corpus.entry(id), id).statement, `${id}: ${question.q}`).toContain(
          must(question.fact),
        );
      }
    }
  });

  it('shows_nothing_that_its_entry_does_not_hold', () => {
    let wrong = 0;
    for (const { found } of asked) {
      for (const { entry } of found.results) {
        if (!must(SOURCES.get(entry.file)).includes(entry.statement)) wrong += 1;
      }
    }
    expect(wrong).toBe(0);
  });

  it('never_shows_an_entry_of_another_emirate_unasked', () => {
    for (const { found, emirate, q } of asked) {
      for (const { entry } of found.results) {
        expect([emirate, 'federal'], `${q}: ${entry.id}`).toContain(entry.jurisdiction);
      }
    }
  });

  it('reports_what_it_finds_and_what_it_does_not', () => {
    const missed = known.filter((question) => !answered.includes(question));
    const silent = unknown.filter((question) => question.found.outcome === 'not_in_reference');
    process.stdout.write(
      [
        `answerable: ${String(known.length)}, found in the first five: ${String(answered.length)}`,
        ...missed.map(
          (m) =>
            `  missed (${m.found.outcome}): ${m.q} -> ${m.found.results.map((r) => r.entry.id).join(' ')}`,
        ),
        `unanswerable: ${String(unknown.length)}, said "not in the reference": ${String(silent.length)}`,
        ...unknown
          .filter((question) => !silent.includes(question))
          .map((m) => `  showed: ${m.q} -> ${m.found.results.map((r) => r.entry.id).join(' ')}`),
        '',
      ].join('\n'),
    );
    // The floor is what the search does today, so that a change that finds less is noticed.
    expect(answered.length).toBeGreaterThanOrEqual(24);
    expect(silent.length).toBeGreaterThanOrEqual(15);
  });
});
