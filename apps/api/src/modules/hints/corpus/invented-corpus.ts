import { createHash } from 'node:crypto';
import type { Clause, CodeCorpusPort } from './code-corpus.port.js';

const CODE = { codeId: 'ZZ-INVENTED', edition: '2000' } as const;
const NOTE = 'Invented example, not a real rule.';

const clause = (number: string, text: string): Clause => ({
  ...CODE,
  clauseId: `${CODE.codeId}-${number}`,
  number,
  excerpt: `${NOTE} ${text}`,
});

const CLAUSES: readonly Clause[] = [
  clause('1.1', 'The title block gives the drawing number, the title, the scale and the revision.'),
  clause('1.2', 'The revision table names the revision that the title block shows.'),
  clause(
    '1.3',
    'Every sheet of the index is in the set, and every sheet of the set is in the index.',
  ),
  clause('1.4', 'A section or detail mark names a sheet that is in the set.'),
  clause('1.5', 'Every symbol used on a sheet is explained in its legend.'),
  clause('1.6', 'A material note agrees with the specification section it names.'),
  clause('1.8', 'An approval stamp block is left on every sheet.'),
  clause('2.1', 'A note that cites a standard cites the edition in force.'),
  clause('2.2', 'The structural notes state the design basis and the loads.'),
  clause('2.3', 'A facade drawing states the fire rating of the cladding.'),
];

export function inventedCorpus(): CodeCorpusPort {
  const byId = new Map(CLAUSES.map((one) => [one.clauseId, one]));
  return {
    version: createHash('sha256').update(JSON.stringify(CLAUSES)).digest('hex'),
    kind: 'invented',
    find: (clauseId) => byId.get(clauseId),
  };
}
