import { describe, expect, it } from 'vitest';
import { recognisedText } from './recognised-text.js';

describe('the text read from a picture', () => {
  it('drops direction marks and line breaks', () => {
    expect(recognisedText('\u200Eسطح\u200F\n\nroof  \f')).toBe('سطح roof');
  });

  it('turns presentation forms into ordinary letters', () => {
    expect(recognisedText('\uFEFB')).toBe('لا');
  });
});
