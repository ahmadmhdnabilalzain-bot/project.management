import { describe, expect, it } from 'vitest';
import { templateTexts } from './template-text.js';

describe('templateTexts', () => {
  it('returns every string with the path a refusal names', () => {
    const document = { key: 'a.b', title: { en: 'One' }, sections: [{ help: 'Two' }] };

    expect(templateTexts(document)).toEqual({
      'document.title.en': 'One',
      'document.sections.0.help': 'Two',
    });
  });

  // A server-made key is random hex, which can spell a currency code before digits.
  it('leaves out the key of the definition, an identifier and not text', () => {
    expect(templateTexts({ key: 'org.c1e9aed27c30' })).toEqual({});
  });

  it('still checks a property called key anywhere else', () => {
    expect(templateTexts({ extra: { key: 'AED 500' } })).toEqual({
      'document.extra.key': 'AED 500',
    });
  });
});
