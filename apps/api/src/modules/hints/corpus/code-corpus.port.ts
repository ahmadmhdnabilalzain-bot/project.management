/**
 * Where the text of a cited rule comes from (ADR-0008 H1). A hint is shown only with its clause,
 * and the words shown are read from here by id: they are never what a model wrote. Real texts load
 * only with a recorded written permission; until then there is only the invented corpus.
 */
export interface Clause {
  readonly clauseId: string;
  readonly codeId: string;
  readonly edition: string;
  readonly number: string;
  readonly excerpt: string;
}

export interface CodeCorpusPort {
  /** A hash of the whole content: a run records which texts it was given. */
  readonly version: string;
  /** Invented texts are for tests and the fake model, and never for a real installation. */
  readonly kind: 'invented' | 'licensed';
  find(clauseId: string): Clause | undefined;
}
