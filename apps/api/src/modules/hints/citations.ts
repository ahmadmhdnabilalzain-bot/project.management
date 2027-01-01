/**
 * What a model's hint may say about a code (design §3.3, AH-4). The model gives clause ids only;
 * code, edition, number and excerpt are filled from the clauses that were supplied to the run.
 * Stricter than the design, which allows a message to name what it cites: the words name nothing,
 * so they can never name something else.
 */
import { createHash } from 'node:crypto';
import { namesACode } from './code-mentions.js';
import type { CodeBasisEntry, CodeClause } from './code-corpus.js';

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

export interface CitationContext {
  /** The clauses that were given to this run. */
  readonly supplied: readonly CodeClause[];
  readonly basis: readonly CodeBasisEntry[];
  readonly corpusVersion: string;
}

export function checkCitations(hint: ClaimedHint, context: CitationContext): CitationVerdict {
  const { supplied, corpusVersion } = context;
  const byId = new Map(supplied.map((clause) => [clause.clauseId, clause]));
  const cited = hint.clauseIds.flatMap((id) => byId.get(id) ?? []);
  if (cited.length !== hint.clauseIds.length) return { kept: false };
  // A practice hint cites nothing and a code claim cites something.
  if ((hint.claimKind === 'code_requirement') !== cited.length > 0) return { kept: false };
  const knownCodeIds = [...context.basis, ...supplied].map((entry) => entry.codeId);
  if (namesACode(hint.message, knownCodeIds)) return { kept: false };
  return {
    kept: true,
    claimKind: hint.claimKind,
    refs: cited.map((clause) => refOf(clause, corpusVersion)),
  };
}

const refOf = (clause: CodeClause, corpusVersion: string): ClauseRef => ({
  clauseId: clause.clauseId,
  codeId: clause.codeId,
  edition: clause.edition,
  clauseNumber: clause.clauseNumber,
  excerptHash: createHash('sha256').update(clause.excerpt).digest('hex'),
  corpusVersion,
});
