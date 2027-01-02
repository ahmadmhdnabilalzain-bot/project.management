import { describe, expect, it } from 'vitest';
import { compareDocument } from './compare.js';

const entered = { number: '784-1990-1234567-1', issueDate: '2025-03-07', expiryDate: '2027-03-06' };
const page = (...lines: string[]) => lines.join('\n');
const matching = page(
  'United Arab Emirates Identity Card',
  'ID Number 784 1990 1234567 1',
  'Issuing Date 07/03/2025',
  'Expiry Date 06/03/2027',
);

describe('what the file says against what was entered', () => {
  it('finds nothing to note when every field stands in the file', () => {
    expect(compareDocument(entered, matching)).toEqual({ read: true, differs: [] });
  });

  it.each([
    ['number', matching.replace('1234567', '1234576')],
    ['issue_date', matching.replace('07/03/2025', '08/03/2025')],
    ['expiry_date', matching.replace('06/03/2027', '06/03/2028')],
  ])('names the %s that the file does not show', (field, text) => {
    expect(compareDocument(entered, text)).toEqual({ read: true, differs: [field] });
  });

  it('does not find a number inside a longer one', () => {
    const text = 'Passport number N1234567 of the holder of this document';
    expect(compareDocument({ number: '123456' }, text)).toEqual({
      read: true,
      differs: ['number'],
    });
  });

  it.each([
    ['the ending is there', '784 1990 1234567 1', '5671', []],
    ['the ending is not there', '784 1990 1234567 1', '9999', ['number']],
    ['the ending stands inside a number only', 'Reference 56719 of the file', '5671', ['number']],
    ['too little of the number is kept to compare', 'Reference of the file held', '71', []],
  ])(
    'compares the last characters of a sealed number: %s',
    (_case, line, numberEnding, differs) => {
      const text = `Identity card of the holder, ${line}`;

      expect(compareDocument({ numberEnding }, text)).toEqual({ read: true, differs });
    },
  );

  it.each([
    '2027-03-06',
    '6-3-2027',
    '06.03.2027',
    '06 / 03 / 2027',
    '6 March 2027',
    '06-Mar-2027',
    '٠٦/٠٣/٢٠٢٧',
    '٦ مارس ٢٠٢٧',
  ])('reads the date written as %s', (written) => {
    const text = `Valid until ${written} for the named holder`;
    expect(compareDocument({ expiryDate: '2027-03-06' }, text)).toEqual({
      read: true,
      differs: [],
    });
  });

  it('reads a day-first date only, as the UAE writes it', () => {
    const text = 'Valid until 03/06/2027 for the named holder';
    expect(compareDocument({ expiryDate: '2027-03-06' }, text).read).toBe(true);
    expect(compareDocument({ expiryDate: '2027-03-06' }, text)).toMatchObject({
      differs: ['expiry_date'],
    });
  });

  it('compares nothing that was not entered', () => {
    expect(compareDocument({ number: null, issueDate: null }, matching)).toEqual({
      read: true,
      differs: [],
    });
  });

  it.each(['', '  \n ', '~ . | 1'])('does not pass a file with no words (%j)', (text) => {
    expect(compareDocument(entered, text)).toEqual({ read: false });
  });
});
