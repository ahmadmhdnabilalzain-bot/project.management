import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import {
  defaultPattern,
  parseNumberPattern,
  type PatternPart,
  SEQUENCE_SCOPES,
  type SequenceScope,
} from './number-pattern.js';
import { NUMBERING_ERROR_REASONS, NumberingError } from './numbering.errors.js';
import { PROJECT_CODE_PATTERN } from './record-number.js';

/** How the next number of a series is to be formed. */
export interface NumberingPlan {
  readonly projectCode: string;
  /** Four-digit year in the UAE (Asia/Dubai), for `{YYYY}` and `{YY}`. */
  readonly year: string;
  readonly pattern: string;
  readonly sequenceScope: SequenceScope;
  /** The stored version of the pattern; 0 is the default. */
  readonly version: number;
  readonly parts: readonly PatternPart[];
}

interface PlanRow extends Record<string, unknown> {
  readonly project_found: boolean | null;
  readonly code: string | null;
  readonly year?: string | null;
  readonly pattern?: string | null;
  readonly sequence_scope?: string | null;
  readonly version?: string | number | null;
}

const corrupt = (detail: string): NumberingError =>
  new NumberingError(
    NUMBERING_ERROR_REASONS.storageInvariant,
    'The record number could not be formed.',
    { cause: new Error(detail) },
  );

/**
 * The project's code and its stored pattern, or the default. RLS hides other tenants' projects.
 * `override` is a pattern being previewed; `at` replaces the database clock for the year.
 */
export async function readNumberingPlan(
  tx: TenantTransaction,
  projectId: string,
  series: string,
  options: {
    readonly override?: { readonly pattern: string; readonly sequenceScope: SequenceScope };
    readonly at?: Date | undefined;
  } = {},
): Promise<NumberingPlan> {
  const { override } = options;
  const at = options.at?.toISOString() ?? null;
  const result = await tx.execute<PlanRow>(sql`
    select
      true as project_found,
      p.code,
      to_char(coalesce(${at}::timestamptz, now()) at time zone 'Asia/Dubai', 'YYYY') as year,
      s.pattern,
      s.sequence_scope,
      s.version
    from projects p
    left join lateral (
      select pattern, sequence_scope, version from record_numbering_scheme
      where tenant_id = p.tenant_id and project_id = p.id and series = ${series}
      order by version desc limit 1
    ) s on true
    where p.id = ${projectId}
  `);
  const row = result.rows[0];
  if (row?.project_found !== true) {
    throw new NumberingError(NUMBERING_ERROR_REASONS.projectNotFound, 'The project was not found.');
  }
  if (row.code === null) {
    throw new NumberingError(
      NUMBERING_ERROR_REASONS.projectCodeMissing,
      'The project has no code yet, so its records cannot be numbered.',
    );
  }
  if (!PROJECT_CODE_PATTERN.test(row.code)) throw corrupt('project code out of range');
  const pattern = override?.pattern ?? row.pattern ?? defaultPattern(series);
  const stored = override?.sequenceScope ?? row.sequence_scope ?? 'project_type';
  const sequenceScope = SEQUENCE_SCOPES.find((candidate) => candidate === stored);
  if (sequenceScope === undefined) throw corrupt(`unknown sequence scope ${stored}`);
  const parsed = parseNumberPattern(pattern, sequenceScope);
  if (!parsed.ok) {
    if (override !== undefined) {
      throw new NumberingError(
        NUMBERING_ERROR_REASONS.patternInvalid,
        `The number pattern is not valid: ${parsed.problem}.`,
      );
    }
    throw corrupt(`stored pattern refused: ${parsed.problem}`);
  }
  return {
    projectCode: row.code,
    year: row.year ?? '',
    pattern,
    sequenceScope,
    version: Number(row.version ?? 0),
    parts: parsed.parts,
  };
}
