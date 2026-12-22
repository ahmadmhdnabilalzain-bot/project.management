import { describe, expect, it } from 'vitest';
import { isLeftOutReport, isPictureLeftOut, PICTURE_LEFT_OUT } from './sheet-dropped';

describe('a picture left out', () => {
  it.each([
    'Warning: Image exceeded maximum allowed size and was removed.',
    'Warning: Unable to decode image "img_p0_1": "JpxError".',
  ])('is_told_from_the_warning_%s', (warning) => {
    expect(isPictureLeftOut(warning)).toBe(true);
  });

  it('is_not_read_into_other_warnings_or_messages', () => {
    expect(isPictureLeftOut('Warning: TT: undefined function: 21')).toBe(false);
    expect(isPictureLeftOut(undefined)).toBe(false);
    expect(isLeftOutReport({ type: 'something-else' })).toBe(false);
    expect(isLeftOutReport(null)).toBe(false);
  });

  it('is_known_from_our_workers_report', () => {
    expect(isLeftOutReport({ type: PICTURE_LEFT_OUT })).toBe(true);
  });
});
