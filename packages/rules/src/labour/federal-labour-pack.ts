/**
 * The federal labour figures that pay is calculated from (design payroll.md), as a rule pack
 * (ADR-0006). Keys and values are the seed entries of docs/research/rule-pack-sources.md §8.3.
 *
 * Every figure needs a professional check. No source is marked verified, so a production registry
 * refuses this pack: no installation can run real pay on it before a person has recorded the check.
 */
import { sealPack } from '../content-hash.js';
import type { PackManifest, RuleEntry, RuleValue } from '../manifest.js';

const LABOUR_LAW = 'fed-dl-33-2021';
const REGULATION = 'fed-cr-1-2022';
const LAW_URL =
  'https://www.mohre.gov.ae/assets/download/7b5f3974/Federal%20Decree-Law%20No.%2033%20of%202021%20Regarding%20the%20Regulation%20of%20Employment%20Relationship%20and%20its%20amendments_638990571068264034.pdf.aspx';

const source = (id: string, title: string) => ({
  id,
  title,
  issuer: 'MoHRE',
  url: LAW_URL,
  retrieved_on: '2026-12-07',
  verified: false,
});

const statutory = (
  key: string,
  value: RuleValue,
  note: string,
  from: string = LABOUR_LAW,
): RuleEntry => ({
  key,
  value,
  kind: 'statutory',
  source: from,
  note: `${note}. Needs a professional check`,
});

const count = (value: number, unit: string): RuleValue => ({ type: 'number', value, unit });
const share = (basisPoints: number): RuleValue => ({
  type: 'percentage_bp',
  basis_points: basisPoints,
});

const HOURS = [
  statutory('labour.hours.normal_daily', count(8, 'hours'), 'UR-1, Art. 17(1)'),
  statutory(
    'labour.hours.ramadan_reduction',
    count(2, 'hours'),
    'UR-2, Implementing Regulation Art. 15(2)',
    REGULATION,
  ),
  statutory(
    'labour.hours.max_per_three_weeks',
    count(144, 'hours'),
    'UR-3, all work in three weeks',
    REGULATION,
  ),
  statutory('labour.overtime.day_premium_bp', share(2500), 'UR-3, Art. 19(2)'),
  statutory('labour.overtime.night_premium_bp', share(5000), 'UR-3, Art. 19(3)'),
  statutory(
    'labour.overtime.night_window',
    { type: 'parameters', value: { from: '22:00', to: '04:00' } },
    'UR-3, Art. 19(3)',
  ),
  statutory('labour.overtime.max_daily', count(2, 'hours'), 'UR-3, Art. 19(1)'),
  statutory('labour.restday.premium_bp', share(5000), 'UR-4, Art. 19(4)'),
  statutory('labour.holiday.premium_bp', share(5000), 'UR-5, Art. 28(2)'),
  statutory(
    'labour.restday.day_wage_base',
    { type: 'string', value: 'basic' },
    'Open: the law says "wage of that day". "basic" is the reading of spec 06 R-29, not of the law',
  ),
];

const LEAVE = [
  statutory('labour.leave.annual.days_per_year', count(30, 'days'), 'UR-6, Art. 29'),
  statutory('labour.leave.annual.days_per_month_partial', count(2, 'days'), 'UR-6, Art. 29'),
  statutory('labour.leave.annual.partial_after_months', count(6, 'months'), 'UR-6, Art. 29'),
  statutory('labour.leave.annual.full_after_months', count(12, 'months'), 'UR-6, Art. 29'),
  statutory(
    'labour.leave.sick.pay_tiers',
    { type: 'parameters', value: { full_pay_days: 15, half_pay_days: 30, rest: 'unpaid' } },
    'UR-7, Art. 31',
  ),
  statutory(
    'labour.leave.maternity.pay_tiers',
    { type: 'parameters', value: { total_days: 60, full_pay_days: 45, half_pay_days: 15 } },
    'UR-8, Art. 30',
  ),
];

const END_OF_SERVICE = [
  statutory('labour.calendar.days_per_month', count(30, 'days'), 'Art. 67'),
  statutory('labour.calendar.days_per_year', count(365, 'days'), 'Art. 67'),
  statutory('labour.eosb.min_service_years', count(1, 'years'), 'UR-9, Art. 51'),
  statutory('labour.eosb.first_tier_years', count(5, 'years'), 'UR-9, Art. 51'),
  statutory('labour.eosb.days_per_year_first_five', count(21, 'days of wage'), 'UR-9, Art. 51'),
  statutory('labour.eosb.days_per_year_after_five', count(30, 'days of wage'), 'UR-9, Art. 51'),
  statutory('labour.eosb.cap_wage_years', count(2, 'years of wage'), 'UR-9, Art. 51'),
];

const DEDUCTIONS = [
  statutory('labour.deduction.overpayment_recovery_max_bp', share(2000), 'UR-23, Art. 25(1)'),
  statutory('labour.deduction.penalty_max_bp', share(500), 'UR-23, Art. 25(1)'),
  statutory('labour.deduction.judgment_debt_max_bp', share(2500), 'UR-23, Art. 25(1)'),
  statutory(
    'labour.deduction.damage_max_days_per_month',
    count(5, 'days of wage'),
    'UR-23, Art. 25(1)',
  ),
  statutory(
    'labour.deduction.total_max_bp',
    share(5000),
    'UR-23, Art. 25(2) by spec 06; the research pass did not re-check this overall cap',
  ),
];

export const FEDERAL_LABOUR_PACK_ID = 'federal-labour';

/** Decree-Law 33 of 2021 and its regulation apply from this day. */
export const FEDERAL_LABOUR_PACK: PackManifest = sealPack({
  pack_id: FEDERAL_LABOUR_PACK_ID,
  title: 'UAE federal labour rules: draft, needs a professional check',
  jurisdiction: { level: 'federal' },
  version: '0.1.0',
  effective_from: '2022-02-02',
  sources: [
    source(LABOUR_LAW, 'Federal Decree-Law No. 33 of 2021 on labour relations, with amendments'),
    source(
      REGULATION,
      'Cabinet Resolution No. 1 of 2022, Implementing Regulation of the labour law',
    ),
  ],
  rules: [...HOURS, ...LEAVE, ...END_OF_SERVICE, ...DEDUCTIONS],
});
