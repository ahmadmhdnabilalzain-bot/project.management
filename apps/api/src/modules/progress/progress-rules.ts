import type { RecordProgressEntry } from '@pm/contracts';
import { computeLeafProgress, type LeafInput, type LeafProgress } from '@pm/progress';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { EntryRow, LeafCurrentRow, LeafConfig } from './progress.repository.js';

export type Measure = Pick<RecordProgressEntry, 'quantityMilli' | 'stepsDone' | 'manualBp'>;

const MEASURE_FIELDS = ['quantityMilli', 'stepsDone', 'manualBp'] as const;

const FIELD_OF_METHOD: Readonly<Record<LeafConfig['method'], (typeof MEASURE_FIELDS)[number]>> = {
  quantity_measured: 'quantityMilli',
  units_complete: 'quantityMilli',
  milestone_steps: 'stepsDone',
  manual_percent: 'manualBp',
};

function invalid(path: string, message: string): RequestValidationError {
  return new RequestValidationError([{ path, message }]);
}

/** The method's own field must be given, and no other. */
export function leafInput(
  config: LeafConfig,
  steps: readonly { readonly ordinal: number; readonly weightBp: number }[],
  measure: Measure,
): LeafInput {
  const wanted = FIELD_OF_METHOD[config.method];
  for (const field of MEASURE_FIELDS) {
    if (field !== wanted && measure[field] !== undefined) {
      throw invalid(field, `A ${config.method} leaf takes ${wanted}.`);
    }
  }
  const value = measure[wanted];
  if (value === undefined) throw invalid(wanted, `A ${config.method} leaf needs ${wanted}.`);
  switch (config.method) {
    case 'quantity_measured':
    case 'units_complete': {
      const quantityMilli = measure.quantityMilli ?? 0;
      const totalQuantityMilli = config.totalQuantityMilli ?? 0;
      if (config.method === 'units_complete' && quantityMilli % 1000 !== 0) {
        throw invalid('quantityMilli', 'Units are whole: a multiple of 1000.');
      }
      return { method: config.method, quantityMilli, totalQuantityMilli };
    }
    case 'milestone_steps': {
      const done = measure.stepsDone ?? [];
      if (done.some((ordinal) => !steps.some((step) => step.ordinal === ordinal))) {
        throw invalid('stepsDone', 'A ticked ordinal is not a step of this node.');
      }
      return {
        method: config.method,
        steps,
        doneOrdinals: done,
        sequential: config.isSequential,
      };
    }
    case 'manual_percent':
      return { method: config.method, manualBp: measure.manualBp ?? 0 };
  }
}

export function leafProgress(
  config: LeafConfig,
  steps: readonly { readonly ordinal: number; readonly weightBp: number }[],
  measure: Measure,
): LeafProgress {
  return computeLeafProgress(leafInput(config, steps, measure));
}

/** Is the entry at (`asOf`, `seq`) later than, or the same as, the one held? (design §2.3) */
export function supersedes(
  asOf: string,
  seq: number,
  held: { readonly asOf: string; readonly seq: number } | null,
): boolean {
  return held === null || asOf > held.asOf || (asOf === held.asOf && seq >= held.seq);
}

/** The `as_of_date` and order of the certified entry of a leaf, or null when none is certified. */
export function certifiedPosition(
  current: LeafCurrentRow | null,
): { readonly asOf: string; readonly seq: number } | null {
  const asOf = current?.certifiedAsOf ?? null;
  const seq = current?.certifiedEntrySeq ?? null;
  return asOf === null || seq === null ? null : { asOf, seq };
}

/** No claim is older than this. The project's start date replaces the bound once projects have one. */
export const EARLIEST_AS_OF_DATE = '2000-01-01';

/** Today's calendar date on a UAE site. */
export function siteDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The derived row after a claim: the newest `as_of_date` wins, the later entry on a tie. */
export function withClaim(
  tenantId: string,
  projectId: string,
  current: LeafCurrentRow | null,
  entry: EntryRow,
): LeafCurrentRow {
  if (current === null) {
    return {
      tenantId,
      projectId,
      wbsNodeId: entry.wbsNodeId,
      claimedEntryId: entry.id,
      claimedPpm: entry.claimedPpm,
      claimedAsOf: entry.asOfDate,
      certifiedVerificationId: null,
      certifiedPpm: null,
      certifiedAsOf: null,
      certifiedEntrySeq: null,
      rowVersion: 1,
    };
  }
  const newest = entry.asOfDate >= current.claimedAsOf;
  return {
    ...current,
    ...(newest
      ? { claimedEntryId: entry.id, claimedPpm: entry.claimedPpm, claimedAsOf: entry.asOfDate }
      : {}),
    rowVersion: current.rowVersion + 1,
  };
}
