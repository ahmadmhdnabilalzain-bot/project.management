import { describe, expect, it } from 'vitest';
import { completionDateProblem } from './completion-date.js';

const WINDOW = { today: '2027-01-01', projectStart: '2026-01-01' };

describe('the date of completion a consultant records (design 2.6)', () => {
  it.each([
    ['2027-01-01', null],
    ['2026-01-01', null],
    ['2027-01-02', 'future'],
    ['2025-12-31', 'before_project_start'],
  ])('%s', (date, reason) => {
    expect(completionDateProblem(date, WINDOW)).toBe(reason);
  });

  it('only refuses the future while the project has no start date', () => {
    expect(completionDateProblem('1999-01-01', { ...WINDOW, projectStart: null })).toBeNull();
  });
});
