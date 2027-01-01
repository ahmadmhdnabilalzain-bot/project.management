import { describe, expect, it } from 'vitest';
import { reviewedDrawings } from './stamped-files.js';

const files = (...roles: string[]) => roles.map((role) => ({ role }));

describe('the files a review stamp goes on', () => {
  it('are the drawings, however many, and nothing beside them', () => {
    const all = files('primary', 'datasheet', 'supporting', 'primary');
    expect(reviewedDrawings(all)).toEqual(files('primary', 'primary'));
  });

  it('are the data sheets of a material, which has no drawing', () => {
    const all = files('compliance_statement', 'datasheet', 'test_report');
    expect(reviewedDrawings(all)).toEqual(files('datasheet'));
  });

  it('are none when there is neither', () => {
    expect(reviewedDrawings(files('supporting'))).toEqual([]);
  });
});
