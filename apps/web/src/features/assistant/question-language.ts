import type { Language } from '../../i18n/resources';

const ARABIC = /\p{Script=Arabic}/gu;
const LETTER = /\p{L}/gu;

/**
 * The language an answer is shown in: that of the question, by its script, with the language of
 * the screen where the question has no letters to tell by (design §3.4).
 */
export function languageOfQuestion(question: string, screen: Language): Language {
  const letters = question.match(LETTER)?.length ?? 0;
  if (letters === 0) return screen;
  const arabic = question.match(ARABIC)?.length ?? 0;
  if (arabic * 2 === letters) return screen;
  return arabic * 2 > letters ? 'ar' : 'en';
}
