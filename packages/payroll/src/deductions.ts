import { assertWhole } from './errors.js';
import { fraction, toFils, WHOLE_BP } from './money.js';
import type { PayRules } from './rules.js';

/** The lawful bases of Art. 25(1) (spec 06 R-27). */
export type DeductionBasis =
  | 'loan'
  | 'overpayment'
  | 'contribution'
  | 'ministry_fund'
  | 'approved_service'
  | 'violation_fine'
  | 'judgment'
  | 'alimony'
  | 'damage';

export interface Deduction {
  readonly id: string;
  readonly basis: DeductionBasis;
  readonly fils: number;
  /** The consent, decision or judgment that the basis needs is on file. */
  readonly hasEvidence: boolean;
}

export type DeductionViolation =
  | { readonly rule: 'evidence_missing'; readonly deductionId: string }
  | {
      readonly rule: 'over_basis_limit';
      readonly basis: DeductionBasis;
      readonly limitFils: number;
    }
  | { readonly rule: 'over_total_limit'; readonly limitFils: number };

export interface DeductionWage {
  /** Basic plus allowances of the paid days: the percentage limits are of this. */
  readonly periodFils: number;
  /** The whole monthly wage: a day's wage comes from this, in a part month too. */
  readonly monthlyFils: number;
}

function basisLimit(
  basis: DeductionBasis,
  { periodFils, monthlyFils }: DeductionWage,
  rules: PayRules,
): number | undefined {
  const { overpaymentBp, violationBp, judgmentBp, damageDays } = rules.deductionLimits;
  const share = (bp: number): number => toFils(fraction([periodFils, bp], [WHOLE_BP]));
  if (basis === 'overpayment') return share(overpaymentBp);
  if (basis === 'violation_fine') return share(violationBp);
  if (basis === 'judgment') return share(judgmentBp);
  if (basis === 'damage') return toFils(fraction([monthlyFils, damageDays], [rules.monthDays]));
  return undefined;
}

/**
 * Checks a period's deductions against the wage. Nothing is ever cut to
 * fit: a line with any violation is blocked until a person removes or defers something.
 */
export function checkDeductions(
  deductions: readonly Deduction[],
  wage: DeductionWage,
  rules: PayRules,
): DeductionViolation[] {
  assertWhole(wage.periodFils, 'wage.periodFils');
  assertWhole(wage.monthlyFils, 'wage.monthlyFils');
  const violations: DeductionViolation[] = [];
  const byBasis = new Map<DeductionBasis, number>();
  let total = 0;
  for (const { id, basis, fils, hasEvidence } of deductions) {
    assertWhole(fils, 'deduction.fils');
    if (!hasEvidence) violations.push({ rule: 'evidence_missing', deductionId: id });
    byBasis.set(basis, (byBasis.get(basis) ?? 0) + fils);
    total += fils;
  }
  for (const [basis, fils] of byBasis) {
    const limitFils = basisLimit(basis, wage, rules);
    if (limitFils !== undefined && fils > limitFils) {
      violations.push({ rule: 'over_basis_limit', basis, limitFils });
    }
  }
  const totalLimit = toFils(fraction([wage.periodFils, rules.deductionLimits.totalBp], [WHOLE_BP]));
  if (total > totalLimit) violations.push({ rule: 'over_total_limit', limitFils: totalLimit });
  return violations;
}
