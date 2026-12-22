import { describe, expect, it } from 'vitest';
import { meetingRef } from './meeting-generator.js';

const series = { numberingPrefix: 'M123456789', code: 'PRG' };

describe('meetingRef', () => {
  it('names_the_project_the_chair_the_series_and_the_sequence', () => {
    expect(meetingRef('M123456789-DXB1-0007', series, 'ICL')).toBe('MOM-DXB1-ICL-PRG-0007');
  });
});
