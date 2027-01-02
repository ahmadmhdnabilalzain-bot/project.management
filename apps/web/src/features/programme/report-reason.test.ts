import { describe, expect, it } from 'vitest';
import { reasonKey } from './report-reason';

describe('why a file was refused', () => {
  it('has words for what the reading of a file can say', () => {
    expect(reasonKey('FILE_UNSAFE')).toBe('report.reason.FILE_UNSAFE');
  });

  it('leaves a code it does not know to be shown as it is', () => {
    expect(reasonKey('cycle')).toBeUndefined();
  });
});
