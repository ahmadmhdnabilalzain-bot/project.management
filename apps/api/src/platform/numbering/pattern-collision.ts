import { asc, desc, eq } from 'drizzle-orm';
import { recordNumberingScheme } from '../database/schema/record-numbering-scheme.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { defaultPattern, parseNumberPattern, type PatternPart } from './number-pattern.js';
import { NUMBERING_ERROR_REASONS, NumberingError } from './numbering.errors.js';
import { patternsOverlap } from './pattern-overlap.js';
import { SERIES_TOKENS } from './series-tokens.js';

export interface PatternChange {
  readonly projectId: string;
  readonly projectCode: string;
  readonly series: string;
  readonly parts: readonly PatternPart[];
}

/**
 * Refuses a pattern that could print what another series of the project prints, by its stored
 * pattern or else its default. The caller holds the project's pattern lock.
 */
export async function assertNoCollision(
  tx: TenantTransaction,
  { projectId, projectCode, series, parts }: PatternChange,
): Promise<void> {
  const rows = await tx
    .selectDistinctOn([recordNumberingScheme.series])
    .from(recordNumberingScheme)
    .where(eq(recordNumberingScheme.projectId, projectId))
    .orderBy(asc(recordNumberingScheme.series), desc(recordNumberingScheme.version));
  const stored = new Map(rows.map((row) => [row.series, row.pattern]));
  for (const other of new Set([...Object.keys(SERIES_TOKENS), ...stored.keys()])) {
    if (other === series) continue;
    const inForce = parseNumberPattern(stored.get(other) ?? defaultPattern(other), 'project_type');
    if (inForce.ok && patternsOverlap(parts, inForce.parts, projectCode)) {
      throw new NumberingError(
        NUMBERING_ERROR_REASONS.patternCollision,
        `That pattern could print the same reference as series ${other}. Give each series its own text.`,
      );
    }
  }
}
