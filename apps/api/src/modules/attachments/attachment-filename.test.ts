import { describe, expect, it } from 'vitest';
import {
  attachmentContentDisposition,
  MAX_FILENAME_LENGTH,
  normaliseContentType,
  normaliseFilename,
} from './attachment-filename.js';

describe('normaliseFilename', () => {
  it.each([
    ['report.pdf', 'report.pdf'],
    ['  spaced   out.pdf ', 'spaced out.pdf'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\me\\plan.dwg', 'plan.dwg'],
    ['.hidden.txt', 'hidden.txt'],
    ['..', undefined],
    ['   ', undefined],
    ['/', undefined],
  ])('turns %j into %j', (raw, expected) => {
    expect(normaliseFilename(raw)).toBe(expected);
  });

  it('removes control and bidi-override characters that disguise an extension', () => {
    expect(normaliseFilename('invoice\u202Efdp.exe\u0000')).toBe('invoicefdp.exe');
  });

  it('composes to NFC so one visible name has one stored form', () => {
    expect(normaliseFilename('cafe\u0301.pdf')).toBe('caf\u00e9.pdf');
  });

  it('truncates long names to the limit and keeps the extension', () => {
    const result = normaliseFilename(`${'a'.repeat(400)}.pdf`);

    expect(Array.from(result ?? '')).toHaveLength(MAX_FILENAME_LENGTH);
    expect(result?.endsWith('.pdf')).toBe(true);
  });

  it('counts characters, not UTF-16 units, so the database CHECK cannot fail', () => {
    const result = normaliseFilename('\u{1F4C4}'.repeat(300));

    expect(Array.from(result ?? '')).toHaveLength(MAX_FILENAME_LENGTH);
  });
});

describe('attachmentContentDisposition', () => {
  it('forces download with an ASCII fallback and a UTF-8 name', () => {
    expect(attachmentContentDisposition('مخطط.pdf')).toBe(
      `attachment; filename="____.pdf"; filename*=UTF-8''%D9%85%D8%AE%D8%B7%D8%B7.pdf`,
    );
  });

  it('cannot be broken out of by quotes, semicolons, percent signs or newlines', () => {
    const header = attachmentContentDisposition('a";x=1;%0d\n.pdf');

    expect(header).toBe(
      `attachment; filename="a__x=1__0d_.pdf"; filename*=UTF-8''a%22%3Bx%3D1%3B%250d%0A.pdf`,
    );
    expect(header).not.toMatch(/[\r\n]/);
  });

  it('percent-encodes the characters encodeURIComponent leaves alone', () => {
    expect(attachmentContentDisposition("it's (1)*.pdf")).toContain(
      "UTF-8''it%27s%20%281%29%2A.pdf",
    );
  });
});

describe('normaliseContentType', () => {
  it.each([
    ['application/pdf', 'application/pdf'],
    ['Image/PNG', 'image/png'],
    ['text/plain; charset=utf-8', 'text/plain'],
    ['not a type', undefined],
    ['', undefined],
    ['*/*', undefined],
  ])('turns %j into %j', (raw, expected) => {
    expect(normaliseContentType(raw)).toBe(expected);
  });
});
