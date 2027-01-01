/**
 * A corpus of invented text, for tests and for walking the product. No code, authority or clause
 * named here exists; real texts load only with a recorded written permission (ADR-0008 H1).
 */
import { createHash } from 'node:crypto';
import type { CodeBasisEntry, CodeClause, CodeCorpusPort } from './code-corpus.js';

export const FIXTURE_CLAUSES: readonly CodeClause[] = [
  {
    clauseId: 'fx-fire-2021-4.2',
    codeId: 'FX-FIRE',
    edition: '2021',
    clauseNumber: '4.2',
    excerpt: 'Invented: an external wall panel states its fire rating on the drawing.',
  },
  {
    clauseId: 'fx-fire-2018-4.2',
    codeId: 'FX-FIRE',
    edition: '2018',
    clauseNumber: '4.2',
    excerpt: 'Invented: an external wall panel states its fire class.',
  },
  {
    clauseId: 'fx-struct-2020-2.1',
    codeId: 'FX-STRUCT',
    edition: '2020',
    clauseNumber: '2.1',
    excerpt: 'Invented: the design basis notes state the loads that were used.',
  },
];

export class FixtureCodeCorpus implements CodeCorpusPort {
  readonly version: string;

  constructor(private readonly clauses: readonly CodeClause[] = FIXTURE_CLAUSES) {
    this.version = createHash('sha256').update(JSON.stringify(clauses)).digest('hex');
  }

  clausesFor(
    basis: readonly CodeBasisEntry[],
    clauseIds: readonly string[],
  ): Promise<readonly CodeClause[]> {
    const inForce = new Map(basis.map((entry) => [entry.codeId, entry.editionInForce]));
    const wanted = new Set(clauseIds);
    return Promise.resolve(
      this.clauses.filter(
        (clause) => wanted.has(clause.clauseId) && inForce.get(clause.codeId) === clause.edition,
      ),
    );
  }
}
