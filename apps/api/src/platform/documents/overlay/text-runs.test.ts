import { describe, expect, it } from 'vitest';
import { visualRuns } from './text-runs.js';

const shown = (text: string) => visualRuns(text).map((run) => run.text);

describe('a line of a name, left to right as it is drawn', () => {
  it('leaves a Latin line as one run', () => {
    expect(shown('Sara Khan, Acme LLC')).toEqual(['Sara Khan, Acme LLC']);
  });

  it('keeps an Arabic name as one run for the font to shape', () => {
    expect(visualRuns('محمد عبد الله')).toEqual([{ text: 'محمد عبد الله', arabic: true }]);
  });

  it('puts the digits of an Arabic name to the left, unreversed', () => {
    expect(shown('شركة البناء 24')).toEqual(['24', ' ', 'شركة البناء']);
  });

  it('keeps reading order where the line starts in Latin', () => {
    expect(shown('Acme شركة')).toEqual(['Acme ', 'شركة']);
  });
});
