import { describe, expect, it } from 'vitest';
import { languageOfQuestion } from './question-language';

describe('the language of an answer', () => {
  it.each([
    ['ما العوائق المفتوحة؟', 'en', 'ar'],
    ['Which blockers are open?', 'ar', 'en'],
    ['ما حالة RFI-1 الآن؟', 'en', 'ar'],
    ['12 / 2027 ?', 'ar', 'ar'],
    ['12 / 2027 ?', 'en', 'en'],
  ] as const)('of %s on a screen in %s is %s', (question, screen, expected) => {
    expect(languageOfQuestion(question, screen)).toBe(expected);
  });
});
