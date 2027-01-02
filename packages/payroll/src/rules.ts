/** Which released rule pack a figure came from (ADR-0006). Stored with every calculation. */
export interface RulePackPin {
  readonly pack_id: string;
  readonly version: string;
  readonly content_hash: string;
}

/**
 * The statutory figures a calculation uses. This package holds none: the caller resolves them from
 * a rule pack (ADR-0006) and stores the pack's pin with the result. Every figure needs
 * professional review before it pays anyone.
 */
export interface PayRules {
  /** The packs these figures were read from. */
  readonly rulePacks: readonly RulePackPin[];
  /** False while any figure comes from a source no professional has checked. */
  readonly verified: boolean;
  /** Normal daily minutes; a contract may set fewer, never more. */
  readonly normalDailyMinutes: number;
  readonly ramadanReductionMinutes: number;
  readonly overtimeDayBp: number;
  readonly overtimeNightBp: number;
  /** Minutes after midnight. An end before the start crosses midnight. */
  readonly nightWindow: { readonly startMinute: number; readonly endMinute: number };
  readonly maxDailyOvertimeMinutes: number;
  readonly maxThreeWeekMinutes: number;
  readonly restDayPremiumBp: number;
  readonly holidayPremiumBp: number;
  /** What one "day wage" is on a rest day or holiday that is worked (design §5, open). */
  readonly restDayWageBase: 'basic' | 'wage';
  readonly monthDays: number;
  readonly annualLeaveDays: number;
  readonly monthlyLeaveAccrualDays: number;
  /** Nothing is earned until more than this many months of service have passed. */
  readonly leaveAccrualAfterMonths: number;
  /** From this many months of service the yearly days apply, pro rata. */
  readonly annualLeaveAfterMonths: number;
  /** Paid share by day of sickness or maternity leave, in order. Days beyond the tiers get none. */
  readonly sickTiers: readonly LeaveTier[];
  readonly maternityTiers: readonly LeaveTier[];
  readonly gratuity: {
    readonly minServiceYears: number;
    readonly yearDays: number;
    readonly tier1Years: number;
    readonly tier1Days: number;
    readonly tier2Days: number;
    readonly capMonths: number;
  };
  readonly deductionLimits: {
    readonly overpaymentBp: number;
    readonly violationBp: number;
    readonly judgmentBp: number;
    readonly damageDays: number;
    readonly totalBp: number;
  };
}

export interface LeaveTier {
  readonly days: number;
  readonly paidBp: number;
}
