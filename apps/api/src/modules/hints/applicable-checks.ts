/** Which checks a run carries out for one project and one file (design §2.2, §3.3). */
import type { CheckCatalogue, HintCheck } from './catalogue.js';
import type { CodeBasisEntry, CodeClause, CodeCorpusPort } from './code-corpus.js';

export interface CheckContext {
  readonly discipline: string;
  readonly basis: readonly CodeBasisEntry[];
  /** Class (b) is on only where its gate record allows it (design §2.3). */
  readonly classes: ReadonlySet<HintCheck['class']>;
}

export interface ApplicableCheck {
  readonly check: HintCheck;
  readonly clauses: readonly CodeClause[];
}

/** A check that cites a code is off where the project's basis supplies none of its clauses. */
export async function applicableChecks(
  catalogue: CheckCatalogue,
  corpus: CodeCorpusPort,
  { discipline, basis, classes }: CheckContext,
): Promise<readonly ApplicableCheck[]> {
  const candidates = catalogue.checks.filter(
    (check) =>
      classes.has(check.class) &&
      check.releaseStage !== 'R2_plus' &&
      (check.disciplines.includes('all') || check.disciplines.includes(discipline)),
  );
  const resolved = await Promise.all(
    candidates.map(async (check) => ({
      check,
      clauses: await corpus.clausesFor(basis, check.clauseIds),
    })),
  );
  return resolved.filter(
    ({ check, clauses }) => check.claimKind === 'practice' || clauses.length > 0,
  );
}
