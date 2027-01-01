/**
 * What a sentence says about codes: the clause numbers it names and the codes it names. It errs
 * towards finding one, because a code statement nobody can tie to a clause is never shown.
 */
export interface CodeMentions {
  readonly clauseNumbers: readonly string[];
  readonly codes: readonly { readonly name: string; readonly year: string | null }[];
}

const NUMBER = String.raw`(\p{Nd}+(?:[.\-]\p{Nd}+)*)`;

const CLAUSE_WORDS = [
  String.raw`\b(?:clauses?|sections?|articles?|paragraphs?|codes?|standards?)\b`,
  String.raw`\b(?:cl|sec|sect|art|para)\b\.?`,
  '§+',
  String.raw`(?:ال|لل)?(?:بند|مادة|ماده|فقرة|فقره|قسم|كود|معيار|مواصفة)`,
].join('|');

/** A word for a clause, then perhaps "no.", "رقم" or punctuation, then the number. */
const CLAUSE = new RegExp(
  String.raw`(?:${CLAUSE_WORDS})\s*(?:(?:no|number)\b\.?|رقم|#)?[\s:.(\-]*${NUMBER}`,
  'giu',
);

/** Bodies whose standards are quoted by a number; a drawing's own sheet numbers are not these. */
const BODIES = 'ACI|AISC|ASCE|ASHRAE|ASTM|AWS|BS|BS EN|CIBSE|DIN|EN|IBC|IEC|IEEE|ISO|NEC|NFPA|UL';
const STANDARD = new RegExp(String.raw`(?<![\p{L}\p{N}])((?:${BODIES})[\s\-]?\p{Nd}+)`, 'gu');

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Compatibility forms folded, and invisible characters removed, so that neither hides a word. */
const plain = (message: string) => message.normalize('NFKC').replace(/\p{Cf}/gu, '');

export function codeMentions(message: string, knownCodeIds: readonly string[]): CodeMentions {
  const text = plain(message);
  const known = knownCodeIds.flatMap((codeId) => {
    const pattern = new RegExp(
      String.raw`(?<![\p{L}\p{N}])${escaped(codeId)}(?![\p{L}\p{N}])(?:[\s:,(\-]*((?:19|20)\d\d))?`,
      'giu',
    );
    return [...text.matchAll(pattern)].map((match) => ({ name: codeId, year: match[1] ?? null }));
  });
  const standards = [...text.matchAll(STANDARD)].map((match) => ({
    name: match[1] ?? '',
    year: null,
  }));
  return {
    clauseNumbers: [...text.matchAll(CLAUSE)].map((match) => match[1] ?? ''),
    codes: [...known, ...standards],
  };
}
