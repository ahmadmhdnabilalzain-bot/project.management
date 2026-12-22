import { describe, expect, it } from 'vitest';
import { chairTag, meetingRef } from './meeting-generator.js';

const CHAIR = '11111111-1111-4111-8111-111111111111';
const OTHER_CHAIR = '22222222-2222-4222-8222-222222222222';
const series = { numberingPrefix: 'M123456789', code: 'PRG', ownerOrgId: CHAIR };

describe('meetingRef', () => {
  it('names_the_project_the_chair_the_series_and_the_sequence', () => {
    expect(meetingRef('M123456789-DXB1-0007', series)).toBe(`MOM-DXB1-${chairTag(CHAIR)}-PRG-0007`);
  });

  it('differs_between_two_chairs_that_use_the_same_code', () => {
    const other = { ...series, ownerOrgId: OTHER_CHAIR };
    expect(meetingRef('M123456789-DXB1-0007', other)).not.toBe(
      meetingRef('M123456789-DXB1-0007', series),
    );
  });
});
