import { describe, expect, it } from 'vitest';
import { score, weekOf } from './weekly-plan.rules.js';

describe('the week of a day', () => {
  it.each([
    ['2027-01-04', 'a Monday'],
    ['2027-01-07', 'a Thursday'],
    ['2027-01-10', 'a Sunday'],
  ])('runs_from_monday_to_sunday_for_%s, %s', (day) => {
    expect(weekOf(day, '2027-01-04')).toMatchObject({
      weekStart: '2027-01-04',
      weekEnd: '2027-01-10',
    });
  });

  it('works_before_1970', () => {
    expect(weekOf('1969-12-31', '2027-01-04').weekStart).toBe('1969-12-29');
  });

  it.each([
    ['2027-01-03', true, false],
    ['2027-01-04', true, true],
    ['2027-01-10', true, true],
    ['2027-01-11', false, true],
  ])('on_%s_takes_commitments %s and results %s', (today, commitments, results) => {
    expect(weekOf('2027-01-04', today)).toMatchObject({
      isOpenForCommitments: commitments,
      isOpenForResults: results,
    });
  });
});

describe('percent plan complete', () => {
  const of = (...answers: (boolean | null)[]) => score(answers.map((isDone) => ({ isDone })));

  it('is_kept_over_committed_and_counts_the_unanswered_as_not_kept', () => {
    expect(of(true, true, false, null)).toEqual({ committed: 4, done: 2, percent: 50 });
  });

  it('is_100_only_when_every_one_was_kept', () => {
    expect(of(true, true, true).percent).toBe(100);
    expect(of(...Array<boolean>(199).fill(true), false).percent).toBe(99);
  });

  it('is_nothing_without_a_commitment', () => {
    expect(of()).toEqual({ committed: 0, done: 0, percent: null });
  });
});

describe('the window for answers', () => {
  it.each([
    ['2027-01-03', false],
    ['2027-01-04', true],
    ['2027-01-24', true],
    ['2027-01-25', false],
  ])('on_%s_is_open: %s', (today, isOpen) => {
    expect(weekOf('2027-01-06', today).isOpenForResults).toBe(isOpen);
  });
});
