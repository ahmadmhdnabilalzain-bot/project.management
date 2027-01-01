/**
 * The catalogue of checks a hint run may carry out (design `docs/design/ai-review-hints.md` §2.1).
 * It is data: a check is added or changed by editing the file, and its hash is recorded on every
 * run. Classes (c) and (d) are not built, so the schema does not accept them.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import catalogueFile from './seed/check-catalogue.v1.json' with { type: 'json' };

export const HINT_CATEGORIES = [
  'dimension',
  'scale',
  'title_block',
  'revision',
  'cross_sheet_reference',
  'schedule_mismatch',
  'boq_arithmetic',
  'specification_mismatch',
  'code_requirement',
  'practice',
  'other',
] as const;

const checkSchema = z
  .strictObject({
    checkId: z.string().regex(/^R1-\d{2}$/),
    researchNo: z.int().positive(),
    class: z.enum(['a', 'b']),
    title: z.strictObject({ en: z.string().min(1), ar: z.string().min(1).nullable() }),
    disciplines: z.array(z.string().min(1)).min(1),
    category: z.enum(HINT_CATEGORIES),
    claimKind: z.enum(['practice', 'code_requirement']),
    clauseIds: z.array(z.string().min(1)),
    input: z.array(z.enum(['text_layer', 'page_image'])).min(1),
    severity: z.enum(['low', 'medium', 'high']),
    releaseStage: z.enum(['demo', 'R1', 'R2_plus']),
    demo: z.boolean(),
  })
  .refine((check) => check.claimKind === 'code_requirement' || check.clauseIds.length === 0, {
    error: 'A practice check cites no clause.',
    path: ['clauseIds'],
  });

const catalogueSchema = z
  .strictObject({ schema: z.literal(1), checks: z.array(checkSchema).min(1) })
  .refine(({ checks }) => new Set(checks.map((check) => check.checkId)).size === checks.length, {
    message: 'A check id is used twice.',
    path: ['checks'],
  });

export type HintCheck = z.infer<typeof checkSchema>;

export interface CheckCatalogue {
  readonly checks: readonly HintCheck[];
  /** SHA-256 of the content, so that a run says which checks it was given. */
  readonly hash: string;
}

/** Fails at start-up on a catalogue that does not hold the rules above. */
export function loadCatalogue(source: unknown = catalogueFile): CheckCatalogue {
  const { checks } = catalogueSchema.parse(source);
  return { checks, hash: createHash('sha256').update(JSON.stringify(checks)).digest('hex') };
}
