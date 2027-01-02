import { describe, expect, it } from 'vitest';
import { defaultReviewDays, derivedDates, type PlannedDates } from './plan-dates.js';

const item: PlannedDates = {
  plannedSubmitDate: '2027-03-01',
  reviewDays: 14,
  leadTimeDays: 30,
  requiredOnSiteDate: '2027-05-01',
  submitted: false,
  unseen: false,
  withdrawn: false,
};
const on = (today: string, more: Partial<PlannedDates> = {}) =>
  derivedDates({ ...item, ...more }, today);

describe('the latest day to submit', () => {
  it('is required on site, less lead time, less two reviews', () => {
    // 1 May, less 30 days, less 28 days.
    expect(on('2027-01-01').latestSubmitDate).toBe('2027-03-04');
  });

  it('is unknown without a day on site', () => {
    expect(on('2027-01-01', { requiredOnSiteDate: null })).toMatchObject({
      latestSubmitDate: null,
      plannedTooLate: false,
    });
  });

  it('warns when the plan is after it, not on it', () => {
    expect(on('2027-01-01', { plannedSubmitDate: '2027-03-04' }).plannedTooLate).toBe(false);
    expect(on('2027-01-01', { plannedSubmitDate: '2027-03-05' }).plannedTooLate).toBe(true);
  });

  it('warns about nothing that is submitted or withdrawn', () => {
    const late = { plannedSubmitDate: '2027-04-01' };

    expect(on('2027-01-01', { ...late, submitted: true }).plannedTooLate).toBe(false);
    expect(on('2027-01-01', { ...late, withdrawn: true }).plannedTooLate).toBe(false);
  });
});

describe('the progress of a planned submission', () => {
  it.each([
    ['2027-02-21', null],
    ['2027-02-22', 'due_soon'],
    ['2027-03-01', 'due_soon'],
    ['2027-03-02', 'late'],
  ])('on %s is %s', (today, progress) => {
    expect(on(today).progress).toBe(progress);
  });

  it('is submitted once it is, however late', () => {
    expect(on('2027-06-01', { submitted: true }).progress).toBe('submitted');
  });

  it('claims nothing about a submittal the reader may not see', () => {
    expect(on('2027-06-01', { unseen: true })).toMatchObject({
      progress: null,
      plannedTooLate: false,
    });
  });

  it('is nothing for a withdrawn row', () => {
    expect(on('2027-06-01', { withdrawn: true }).progress).toBeNull();
  });
});

describe('the review period of a kind', () => {
  it('is 7 days for method statements and risk assessments, else 14', () => {
    const kinds = ['method_statement', 'rams', 'mas', 'shop_drawing'] as const;

    expect(kinds.map(defaultReviewDays)).toEqual([7, 7, 14, 14]);
  });
});
