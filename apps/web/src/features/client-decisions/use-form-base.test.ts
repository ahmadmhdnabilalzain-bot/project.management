import { describe, expect, it } from 'vitest';
import { rebased } from './use-form-base';

const before = { title: 'Floor', text: 'Two stones.', areas: ['programme'] };

describe('taking the new version of a record', () => {
  it('keeps_what_the_person_changed_and_reads_the_rest_again', () => {
    const typed = { ...before, title: 'Lobby floor' };
    const latest = { title: 'Their title', text: 'Their text.', areas: ['cost'] };

    expect(rebased(typed, before, latest)).toEqual({
      title: 'Lobby floor',
      text: 'Their text.',
      areas: ['cost'],
    });
  });

  it('compares_lists_by_what_they_hold', () => {
    const typed = { ...before, areas: ['programme'] };

    expect(rebased(typed, before, { ...before, areas: ['cost'] }).areas).toEqual(['cost']);
  });
});
