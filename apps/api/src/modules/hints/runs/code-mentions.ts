/**
 * Whether a sentence names a code, a clause or a standard. The words of a hint never do: the
 * reference shown with it is filled from the corpus. So nothing here reads which clause is meant
 * (lists, ranges, suffixes and editions would each be a way through); naming one is enough to
 * drop the hint. It errs towards finding one.
 */

/** The particles Arabic writes onto a word: "and", "then", "in", "as", "for" and "the". */
const PROCLITICS = '(?:[وف]?(?:لل|[بكل]?(?:ال)?))';

/**
 * One form of the text: compatibility characters folded, every dash a hyphen, and what is not
 * seen or does not change the word (marks, vowels, stretching) removed.
 */
const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\p{Mn}\p{Cf}\u0640]/gu, '')
    .replace(/[\p{Pd}\u2212]/gu, '-');

/** "Regulation" in Arabic. Folded like the text, which takes the hamza off its third letter. */
const ARABIC_REGULATION = plain('لائحة|لائحه|لوائح');

/** Words that are about a code by themselves. */
const ALONE = String.raw`(?<![\p{L}])(?:(?:clause|article|paragraph|code)s?|${PROCLITICS}(?:بند|بنود|فقرة|فقره|كود|معيار|معايير|${ARABIC_REGULATION}))(?![\p{L}])|§`;

/** Words with other meanings too (a drawing's section, a table on site), so a number must follow. */
const WITH_NUMBER = String.raw`(?<![\p{L}])(?:(?:section|standard|chapter|table|regulation|appendix|annex)s?|appendices|annexes|sect|sec|cl|art|para|${PROCLITICS}(?:قسم|مادة|ماده|مواصفة))(?![\p{L}])`;

/** Bodies that write codes: their name is enough. */
const BODY_ALONE = String.raw`(?<![\p{L}\p{N}])(?:ADIBC|ASHRAE|ASTM|CIBSE|IBC|IEC|IEEE|NFPA)(?![\p{L}])`;

/** Short names with other meanings, so a number must follow; a drawing's sheet numbers are not these. */
const BODIES = 'ACI|AISC|ASCE|AWS|BS EN|BS|DIN|EN|ISO|NEC|QCS|SBC|UL';

/** Punctuation and "no." between a word and its number, and letters joined to the number. */
const SEPARATOR = String.raw`[\s\p{P}\p{S}]*`;
const NUMBER = String.raw`${SEPARATOR}(?:(?:(?:no|number)(?![\p{L}])|رقم)${SEPARATOR})?(?:\p{L}{1,3}[\-.]?)?\p{Nd}`;

const NAMING = new RegExp(
  [
    ALONE,
    BODY_ALONE,
    `${WITH_NUMBER}${NUMBER}`,
    String.raw`(?<![\p{L}\p{N}])(?:${BODIES})${NUMBER}`,
  ].join('|'),
  'iu',
);

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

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
