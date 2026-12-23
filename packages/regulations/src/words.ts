import type { EmirateCode } from '@pm/rules';
import { latinDigits } from './quantities.js';

const ARABIC = /[؀-ۿ]/;
const ARABIC_MARKS = /[ً-ٰٟـ]/g;

const arabic = (word: string): string => {
  const folded = word.replace(/[أإآ]/g, 'ا').replaceAll('ة', 'ه').replaceAll('ى', 'ي');
  const bare = folded.replace(/^(وال|بال|كال|فال|لل|ال)(?=.{2})/, '');
  // "and" and "for" are written onto the word.
  if (bare.startsWith('و') && bare.length > 3) return bare.slice(1);
  return bare.startsWith('ل') && bare.length > 4 ? bare.slice(1) : bare;
};

const singular = (word: string): string => {
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (/(ss|x|ch|sh)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith('s') && !/(ss|us|is)$/.test(word) ? word.slice(0, -1) : word;
};

/** The plural first, then the verb ending: "recordings" and "record" are one word. */
const english = (word: string): string => {
  if (word.length <= 3 || /\d/.test(word)) return word;
  const one = singular(word);
  if (!/(ing|ed)$/.test(one) || one.length <= 5) return one;
  return one.replace(/(ing|ed)$/, '').replace(/([^aeiouls])\1$/, '$1');
};

/** One spelling per word, the same for a question and for the reference. */
export const normalise = (word: string): string =>
  ARABIC.test(word) ? arabic(word) : english(word);

export const wordsOf = (text: string): string[] =>
  latinDigits(text)
    .toLowerCase()
    .replace(ARABIC_MARKS, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
    .map(normalise);

const listed = (words: string): ReadonlySet<string> => new Set(wordsOf(words));

/** Words that carry a question and name nothing. */
export const STOP_WORDS = listed(
  `a an the is are was be been it its this that these those there here
   what when where why how which who whose whom do does did can could may might must shall should will would
   i we you they he she my our your their me us them
   of to in on at by for with and or from as than then if so not no
   need needed require required requirement allow allowed apply applies keep kept get give
   many much long far big any some all each per before after about under over one
   uae emirate federal rule rules please tell
   ما ماذا متي اين كيف كم هل هو هي هم في من الي علي عن مع او و ثم ان اذا لا
   يلزم يجب يمكن مده حد ادني اقصي المسموحه مسموح هذا هذه ذلك التي الذي يكون`,
);

/** The ways each emirate is named in a question. Matching a phrase, not a word. */
const EMIRATE_NAMED: Readonly<Record<EmirateCode, RegExp>> = {
  abu_dhabi: /abu[\s_-]?dhabi|\bal ain\b|(?:أبو|ابو)\s?ظبي/gi,
  dubai: /\bdubai\b|دبي/gi,
  sharjah: /\bsharjah\b|الشارقة|الشارقه/gi,
  ajman: /\bajman\b|عجمان/gi,
  umm_al_quwain: /umm al[\s-]quwain|\buaq\b|(?:أم|ام) القيوين/gi,
  ras_al_khaimah: /ras al[\s-]khaimah|\brak\b|(?:رأس|راس) الخيمة/gi,
  fujairah: /\bfujairah\b|الفجيرة|الفجيره/gi,
};

/** The emirates a question names, and the question without those names. */
export function emiratesNamed(text: string): { emirates: EmirateCode[]; rest: string } {
  let rest = text;
  const emirates: EmirateCode[] = [];
  for (const [emirate, named] of Object.entries(EMIRATE_NAMED) as [EmirateCode, RegExp][]) {
    const without = rest.replace(named, ' ');
    if (without !== rest) emirates.push(emirate);
    rest = without;
  }
  return { emirates, rest };
}
