import type { PayRules } from '../src/index.js';

/** The candidate federal figures of spec 06 §7. Unverified: for tests only. */
export const RULES: PayRules = {
  verified: false,
  rulePacks: [{ pack_id: 'test', version: '0.0.1', content_hash: 'sha256:test' }],
  normalDailyMinutes: 480,
  ramadanReductionMinutes: 120,
  overtimeDayBp: 12_500,
  overtimeNightBp: 15_000,
  nightWindow: { startMinute: 1320, endMinute: 240 },
  maxDailyOvertimeMinutes: 120,
  maxThreeWeekMinutes: 8640,
  restDayPremiumBp: 5000,
  holidayPremiumBp: 5000,
  restDayWageBase: 'basic',
  monthDays: 30,
  annualLeaveDays: 30,
  monthlyLeaveAccrualDays: 2,
  leaveAccrualAfterMonths: 6,
  annualLeaveAfterMonths: 12,
  sickTiers: [
    { days: 15, paidBp: 10_000 },
    { days: 30, paidBp: 5000 },
  ],
  maternityTiers: [
    { days: 45, paidBp: 10_000 },
    { days: 15, paidBp: 5000 },
  ],
  gratuity: {
    minServiceYears: 1,
    yearDays: 365,
    tier1Years: 5,
    tier1Days: 21,
    tier2Days: 30,
    capMonths: 24,
  },
  deductionLimits: {
    overpaymentBp: 2000,
    violationBp: 500,
    judgmentBp: 2500,
    damageDays: 5,
    totalBp: 5000,
  },
};
