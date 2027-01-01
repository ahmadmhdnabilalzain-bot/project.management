/**
 * Clauses of construction codes, by reference (design §3.3, ADR-0008 H1). The texts are not kept
 * in the database: an adapter reads a snapshot, and returns only clauses of codes in the project's
 * basis, at the edition in force there.
 */
export interface CodeBasisEntry {
  readonly codeId: string;
  readonly editionInForce: string;
}

export interface CodeClause {
  readonly clauseId: string;
  readonly codeId: string;
  readonly edition: string;
  readonly clauseNumber: string;
  readonly excerpt: string;
}

export interface CodeCorpusPort {
  /** A content hash of the snapshot that answers. */
  readonly version: string;
  clausesFor(
    basis: readonly CodeBasisEntry[],
    clauseIds: readonly string[],
  ): Promise<readonly CodeClause[]>;
}
