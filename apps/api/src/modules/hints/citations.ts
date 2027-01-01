/**
 * What a model's hint may say about a code (design §3.3, AH-4). The model gives clause ids only;
 * code, edition, number and excerpt are filled from the clauses that were supplied to the run.
 * A statement that cannot be tied to one of them is dropped, never shown unlabelled.
 */
import { createHash } from 'node:crypto';
import type { CodeClause } from './code-corpus.js';

export interface ClaimedHint {
  readonly claimKind: 'practice' | 'code_requirement';
  readonly message: string;
  readonly clauseIds: readonly string[];
}

export interface ClauseRef {
  readonly clauseId: string;
  readonly codeId: string;
  readonly edition: string;
  readonly clauseNumber: string;
  readonly excerptHash: string;
  readonly corpusVersion: string;
}

export type CitationVerdict =
  | {
      readonly kept: true;
      readonly claimKind: ClaimedHint['claimKind'];
      readonly refs: readonly ClauseRef[];
    }
  | { readonly kept: false };

/** Wording that names a code or a clause, in English or Arabic. */
const NAMES_A_CODE =
  /\b(clause|section|code|standard|article)\s+\S*\d|(?:البند|المادة|الفقرة)\s*\S*\d/iu;

export function checkCitations(
  hint: ClaimedHint,
  supplied: readonly CodeClause[],
  corpusVersion: string,
): CitationVerdict {
  const byId = new Map(supplied.map((clause) => [clause.clauseId, clause]));
  const cited = hint.clauseIds.flatMap((id) => byId.get(id) ?? []);
  if (cited.length !== hint.clauseIds.length) return { kept: false };
  if (hint.claimKind === 'code_requirement') {
    if (cited.length === 0) return { kept: false };
    return {
      kept: true,
      claimKind: 'code_requirement',
      refs: cited.map((clause) => refOf(clause, corpusVersion)),
    };
  }
  if (cited.length > 0 || NAMES_A_CODE.test(hint.message)) return { kept: false };
  return { kept: true, claimKind: 'practice', refs: [] };
}

const refOf = (clause: CodeClause, corpusVersion: string): ClauseRef => ({
  clauseId: clause.clauseId,
  codeId: clause.codeId,
  edition: clause.edition,
  clauseNumber: clause.clauseNumber,
  excerptHash: createHash('sha256').update(clause.excerpt).digest('hex'),
  corpusVersion,
});
