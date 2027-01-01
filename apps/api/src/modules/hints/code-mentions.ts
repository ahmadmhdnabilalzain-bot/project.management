/**
 * Whether a sentence names a code, a clause or a standard. The words of a hint never do: the
 * reference shown with it is filled from the corpus. So nothing here reads which clause is meant
 * (lists, ranges, suffixes and editions would each be a way through); naming one is enough to
 * drop the hint. It errs towards finding one.
 */

/** The particles Arabic writes onto a word: "and", "then", "in", "as", "for" and "the". */
const PROCLITICS = '(?:[وف]?(?:لل|[بكل]?(?:ال)?))';

/** Words that are about a code by themselves. */
const ALONE = String.raw`(?<![\p{L}])(?:(?:clause|article|paragraph|code)s?|${PROCLITICS}(?:بند|بنود|فقرة|فقره|كود|معيار|معايير))(?![\p{L}])|§`;

/** Words with other meanings too (a drawing's section, a material), so a number must follow. */
const WITH_NUMBER = String.raw`(?<![\p{L}])(?:(?:section|standard)s?|sect|sec|cl|art|para|${PROCLITICS}(?:قسم|مادة|ماده|مواصفة))(?![\p{L}])`;

/** Bodies whose standards are quoted by a number; a drawing's own sheet numbers are not these. */
const BODIES =
  'ACI|ADIBC|AISC|ASCE|ASHRAE|ASTM|AWS|BS EN|BS|CIBSE|DIN|EN|IBC|IEC|IEEE|ISO|NEC|NFPA|QCS|SBC|UL';

/** Punctuation and "no." between a word and its number, and letters joined to the number. */
const SEPARATOR = String.raw`[\s\p{P}\p{S}]*`;
const NUMBER = String.raw`${SEPARATOR}(?:(?:(?:no|number)(?![\p{L}])|رقم)${SEPARATOR})?(?:\p{L}{1,3}[\-.]?)?\p{Nd}`;

const NAMING = new RegExp(
  [ALONE, `${WITH_NUMBER}${NUMBER}`, String.raw`(?<![\p{L}\p{N}])(?:${BODIES})${NUMBER}`].join('|'),
  'iu',
);

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * One form of the text: compatibility characters folded, every dash a hyphen, and what is not
 * seen or does not change the word (marks, vowels, stretching) removed.
 */
const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\p{Mn}\p{Cf}\u0640]/gu, '')
    .replace(/[\p{Pd}\u2212]/gu, '-');

export function namesACode(message: string, knownCodeIds: readonly string[]): boolean {
  const text = plain(message);
  return (
    NAMING.test(text) ||
    knownCodeIds.some((codeId) =>
      new RegExp(String.raw`(?<![\p{L}\p{N}])${escaped(plain(codeId))}(?![\p{L}\p{N}])`, 'iu').test(
        text,
      ),
    )
  );
}
