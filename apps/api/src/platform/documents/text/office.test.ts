import { beforeAll, describe, expect, it } from 'vitest';
import { buildTextReader } from '../../../../test/support/text-build.js';
import { zipOf } from '../../../../test/support/zip.js';
import { createTextReader, DEFAULT_TEXT_LIMITS, type TextReader } from './reader.js';

let entry: URL;
let reader: TextReader;

beforeAll(async () => {
  entry = await buildTextReader('office-test');
  reader = createTextReader({ entry });
});

const word = (...paragraphs: string[]) =>
  zipOf({
    'word/document.xml': `<w:document><w:body>${paragraphs
      .map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`)
      .join('')}</w:body></w:document>`,
  });

describe('the text of a Word file', () => {
  it('is its paragraphs, with entities as the characters they stand for', async () => {
    const file = word('Podium &amp; roof', 'واجهة &#x627;&#1604;');

    const read = await reader.read(file, { type: 'docx' });

    expect(read.pages).toEqual([{ pageNo: 1, text: 'Podium & roof واجهة ال' }]);
  });

  it('is cut into pieces of the page limit, up to the total', async () => {
    const limited = createTextReader({
      entry,
      limits: { ...DEFAULT_TEXT_LIMITS, maxPageChars: 4, maxTotalChars: 6 },
    });

    const read = await limited.read(word('abcdefghij'), { type: 'docx' });

    expect(read.truncated).toBe(true);
    expect(read.pages.map((page) => page.text)).toEqual(['abcd', 'ef']);
  });

  it('is refused when it unpacks to more than the limit', async () => {
    const limited = createTextReader({
      entry,
      limits: { ...DEFAULT_TEXT_LIMITS, maxUnpackedBytes: 1_000 },
    });

    await expect(limited.read(word('a'.repeat(100_000)), { type: 'docx' })).rejects.toMatchObject({
      code: 'SOURCE_TOO_LARGE',
    });
  });

  it.each([
    ['no zip', Buffer.from('plain words')],
    ['a zip without a document', zipOf({ 'other.xml': '<a/>' })],
    ['a zip cut short', word('abc').subarray(0, 40)],
  ])('refuses %s', async (_name, file) => {
    await expect(reader.read(file, { type: 'docx' })).rejects.toMatchObject({ code: 'UNREADABLE' });
  });
});

describe('the text of a spreadsheet', () => {
  it('is its shared and its inline strings', async () => {
    const file = zipOf({
      'xl/sharedStrings.xml': '<sst><si><t>Basalt</t></si><si><t>cladding</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><c t="inlineStr"><is><t>parapet</t></is></c><c><v>42</v></c></worksheet>',
    });

    const read = await reader.read(file, { type: 'xlsx' });

    expect(read.pages).toEqual([{ pageNo: 1, text: 'Basalt cladding parapet' }]);
  });
});
