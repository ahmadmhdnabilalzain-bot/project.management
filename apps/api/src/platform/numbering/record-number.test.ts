import { describe, expect, it } from 'vitest';
import {
  allocateNumberInputSchema,
  formatRecordNumber,
  PROJECT_CODE_PATTERN,
  SERIES_PATTERN,
} from './record-number.js';

const PROJECT_ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';

describe('formatRecordNumber', () => {
  it.each([
    ['WIR', 'DXB123', 1, 'WIR-DXB123-0001'],
    ['WIR', 'DXB123', 42, 'WIR-DXB123-0042'],
    ['NCR', 'P1', 9999, 'NCR-P1-9999'],
  ])('formats %s %s %i as %s', (series, code, value, expected) => {
    expect(formatRecordNumber(series, code, value)).toBe(expected);
  });

  it('never truncates a sequence longer than four digits', () => {
    expect(formatRecordNumber('RFI', 'DXB123', 10_000)).toBe('RFI-DXB123-10000');
    expect(formatRecordNumber('RFI', 'DXB123', 1_234_567)).toBe('RFI-DXB123-1234567');
  });
});

describe('series validation', () => {
  it.each(['WIR', 'NCR', 'MOM', 'A1', 'ABCDEFGHI0'])('accepts %s', (series) => {
    expect(SERIES_PATTERN.test(series)).toBe(true);
    expect(allocateNumberInputSchema.safeParse({ projectId: PROJECT_ID, series }).success).toBe(
      true,
    );
  });

  it.each([
    ['empty', ''],
    ['one character', 'W'],
    ['starts with a digit', '1WIR'],
    ['lower case', 'wir'],
    ['too long (11)', 'ABCDEFGHIJK'],
    ['has a hyphen', 'W-IR'],
    ['has a space', 'WI R'],
    ['non-ASCII letter', 'WİR'],
    ['trailing newline', 'WIR\n'],
  ])('rejects %s', (_label, series) => {
    expect(allocateNumberInputSchema.safeParse({ projectId: PROJECT_ID, series }).success).toBe(
      false,
    );
  });

  it('rejects a project id that is not a UUID and unknown keys', () => {
    expect(allocateNumberInputSchema.safeParse({ projectId: 'p1', series: 'WIR' }).success).toBe(
      false,
    );
    expect(
      allocateNumberInputSchema.safeParse({ projectId: PROJECT_ID, series: 'WIR', tenantId: 'x' })
        .success,
    ).toBe(false);
  });
});

describe('project code pattern', () => {
  it.each(['DXB123', 'P1', 'ABCDEFGHIJKLMNOP'])('accepts %s', (code) => {
    expect(PROJECT_CODE_PATTERN.test(code)).toBe(true);
  });

  it.each(['', 'A', 'dxb123', 'DXB-123', 'ABCDEFGHIJKLMNOPQ', 'DXB123\n'])('rejects %j', (code) => {
    expect(PROJECT_CODE_PATTERN.test(code)).toBe(false);
  });
});
