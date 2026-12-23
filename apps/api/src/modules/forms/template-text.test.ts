import { describe, expect, it } from 'vitest';
import { templateTexts } from './template-text.js';

const found = (document: unknown) =>
  [...templateTexts(document)].map((item) => [item.path(), item.text]);

describe('templateTexts', () => {
  it('yields every string and property name with the path a refusal names', () => {
    expect(found({ title: { en: 'One' }, sections: [{ help: 'Two' }] })).toEqual([
      ['document', 'title'],
      ['document.title', 'en'],
      ['document.title.en', 'One'],
      ['document', 'sections'],
      ['document.sections.0', 'help'],
      ['document.sections.0.help', 'Two'],
    ]);
  });

  it('yields both of two values whose dotted paths are the same', () => {
    const texts = found({ 'a.b': 'first', a: { b: 'second' } }).map(([, text]) => text);

    expect(texts).toEqual(expect.arrayContaining(['first', 'second']));
  });

  // A server-made key is random hex, which can spell a currency code before digits.
  it('leaves out the value of the definition key, an identifier and not text', () => {
    expect(found({ key: 'org.c1e9aed27c30' })).toEqual([['document', 'key']]);
  });

  it('still yields the value of a property called key anywhere else', () => {
    expect(found({ extra: { key: 'AED 500' } })).toContainEqual(['document.extra.key', 'AED 500']);
  });
});
