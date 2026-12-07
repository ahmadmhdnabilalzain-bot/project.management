import { ProgressError, type ProgressWarning, inputInvalid } from './errors.js';
import { assertInt, assertIntInRange, mulDivRound } from './int.js';
import { SIBLING_WEIGHT_TOTAL_BP } from './weights.js';

/** 100% of one node, in ppm (design §2.1). */
export const PPM_FULL = 1_000_000;
const PPM_PER_BP = 100;
const MILLI_PER_UNIT = 1000;

export interface MilestoneStep {
  readonly ordinal: number;
  readonly weightBp: number;
}

/** The four leaf methods of design §2.3. The client never sends a ppm: the server derives it. */
export type LeafInput =
  | {
      readonly method: 'quantity_measured';
      readonly quantityMilli: number;
      readonly totalQuantityMilli: number;
    }
  | {
      readonly method: 'units_complete';
      readonly quantityMilli: number;
      readonly totalQuantityMilli: number;
    }
  | {
      readonly method: 'milestone_steps';
      readonly steps: readonly MilestoneStep[];
      readonly doneOrdinals: readonly number[];
      readonly sequential: boolean;
    }
  | { readonly method: 'manual_percent'; readonly manualBp: number };

export interface LeafProgress {
  readonly ppm: number;
  readonly warnings: readonly ProgressWarning[];
}

function quantityProgress(
  quantityMilli: number,
  totalQuantityMilli: number,
  wholeUnitsOnly: boolean,
): LeafProgress {
  assertInt(quantityMilli, 'quantityMilli');
  assertInt(totalQuantityMilli, 'totalQuantityMilli');
  if (quantityMilli < 0) throw inputInvalid('quantityMilli', 'must not be negative');
  if (totalQuantityMilli < 1) throw inputInvalid('totalQuantityMilli', 'must be positive');
  if (
    wholeUnitsOnly &&
    (quantityMilli % MILLI_PER_UNIT !== 0 || totalQuantityMilli % MILLI_PER_UNIT !== 0)
  ) {
    throw inputInvalid(
      'quantityMilli',
      'must be whole units (a multiple of 1000) for units_complete',
    );
  }
  if (quantityMilli > totalQuantityMilli) {
    return {
      ppm: PPM_FULL,
      warnings: [
        { code: 'PROGRESS_QUANTITY_CAPPED', context: { quantityMilli, totalQuantityMilli } },
      ],
    };
  }
  return { ppm: mulDivRound(quantityMilli, PPM_FULL, totalQuantityMilli), warnings: [] };
}

function validatedSteps(steps: readonly MilestoneStep[]): MilestoneStep[] {
  if (steps.length === 0) throw inputInvalid('steps', 'must not be empty');
  const ordinals = new Set<number>();
  let sum = 0;
  for (const step of steps) {
    assertIntInRange(step.ordinal, 'step ordinal', 1, Number.MAX_SAFE_INTEGER);
    assertInt(step.weightBp, 'step weightBp');
    if (ordinals.has(step.ordinal)) throw inputInvalid('steps', `repeat ordinal ${step.ordinal}`);
    ordinals.add(step.ordinal);
    if (step.weightBp < 1 || step.weightBp > SIBLING_WEIGHT_TOTAL_BP) {
      throw new ProgressError('PROGRESS_WEIGHT_NOT_POSITIVE', 'step weights must be 1 to 10,000', {
        ordinal: step.ordinal,
      });
    }
    sum += step.weightBp;
  }
  if (sum !== SIBLING_WEIGHT_TOTAL_BP) {
    throw new ProgressError('PROGRESS_WEIGHT_SUM_INVALID', 'step weights must sum to 10,000', {
      kind: 'steps',
      actualSum: sum,
    });
  }
  return [...steps].sort((a, b) => a.ordinal - b.ordinal);
}

function milestoneProgress(
  steps: readonly MilestoneStep[],
  doneOrdinals: readonly number[],
  sequential: boolean,
): LeafProgress {
  const ordered = validatedSteps(steps);
  const done = new Set<number>();
  for (const ordinal of doneOrdinals) {
    assertInt(ordinal, 'doneOrdinals[]');
    if (!ordered.some((step) => step.ordinal === ordinal)) {
      throw inputInvalid('doneOrdinals', `ordinal ${ordinal} is not a step`);
    }
    done.add(ordinal);
  }
  if (sequential) {
    const firstOpen = ordered.find((step) => !done.has(step.ordinal));
    const skipped = ordered.find(
      (step) =>
        done.has(step.ordinal) && firstOpen !== undefined && step.ordinal > firstOpen.ordinal,
    );
    if (firstOpen !== undefined && skipped !== undefined) {
      throw new ProgressError(
        'PROGRESS_STEP_ORDER_INVALID',
        'a step was ticked before an earlier one',
        {
          firstOpenOrdinal: firstOpen.ordinal,
          tickedOrdinal: skipped.ordinal,
        },
      );
    }
  }
  const doneBp = ordered.reduce(
    (acc, step) => acc + (done.has(step.ordinal) ? step.weightBp : 0),
    0,
  );
  return { ppm: doneBp * PPM_PER_BP, warnings: [] };
}

/** Leaf ppm from the method's inputs (design §2.3). Rounds once, half up. */
export function computeLeafProgress(input: LeafInput): LeafProgress {
  switch (input.method) {
    case 'quantity_measured':
      return quantityProgress(input.quantityMilli, input.totalQuantityMilli, false);
    case 'units_complete':
      return quantityProgress(input.quantityMilli, input.totalQuantityMilli, true);
    case 'milestone_steps':
      return milestoneProgress(input.steps, input.doneOrdinals, input.sequential);
    case 'manual_percent':
      assertIntInRange(input.manualBp, 'manualBp', 0, SIBLING_WEIGHT_TOTAL_BP);
      return { ppm: input.manualBp * PPM_PER_BP, warnings: [] };
  }
}
