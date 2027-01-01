import { describe, expect, it } from 'vitest';
import { maskDocumentNumber } from './person-document-number.js';

describe('the mask of a document number', () => {
  it.each([
    ['784-1990-1234567-1', '••••67-1'],
    ['A1234567', '••••4567'],
    ['A12345', '••••345'],
    ['AB', '••••B'],
    ['A', '••••'],
    ['٠١٢٣٤٥٦٧', '••••٤٥٦٧'],
  ])('shows of %s only %s', (number, mask) => {
    expect(maskDocumentNumber(number)).toBe(mask);
  });
});
