import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CodeCorpusPort } from '../corpus/code-corpus.port.js';
import { CATALOGUE_V1 } from './catalogue.v1.js';

export const HINT_CATEGORIES = [
  'dimension',
  'scale',
  'title_block',
  'revision',
  'cross_sheet_reference',
  'schedule_mismatch',
  'boq_arithmetic',
  'specification_mismatch',
  'other',
] as const;

const checkSchema = z.strictObject({
  checkId: z.string().regex(/^R1-\d{2}$/u),
  checkClass: z.literal('a'),
  title: z.string().min(1).max(200),
  titleAr: z.string().min(1).max(200),
  category: z.enum(HINT_CATEGORIES),
  clauseIds: z.array(z.string().min(1)).min(1),
});
export type HintCheck = z.infer<typeof checkSchema>;

const catalogueSchema = z
  .array(checkSchema)
  .min(1)
  .refine(
    (checks) => new Set(checks.map(({ checkId }) => checkId)).size === checks.length,
    'two checks share an id',
  );

export interface Catalogue {
  /** A hash of the whole content, recorded on every run. */
  readonly hash: string;
  readonly checks: readonly HintCheck[];
}

/** Throws on a catalogue that is not well formed, so a bad change stops the process at startup. */
export function loadCatalogue(entries: unknown = CATALOGUE_V1): Catalogue {
  const checks = catalogueSchema.parse(entries);
  return { checks, hash: createHash('sha256').update(JSON.stringify(checks)).digest('hex') };
}

/**
 * The checks that may run: every clause held by the corpus, so that their hints could be shown,
 * and none of the checks switched off.
 */
export function runnableChecks(
  catalogue: Catalogue,
  corpus: CodeCorpusPort,
  ...off: readonly ReadonlySet<string>[]
): HintCheck[] {
  return catalogue.checks.filter(
    ({ checkId, clauseIds }) =>
      !off.some((set) => set.has(checkId)) &&
      clauseIds.every((id) => corpus.find(id) !== undefined),
  );
}
