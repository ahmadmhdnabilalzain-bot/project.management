import { dayNumber, type IsoDate } from './dates.js';
import { assertWhole, PayrollError } from './errors.js';
import { fraction, toFils } from './money.js';
import type { PayRules, RulePackPin } from './rules.js';

export interface GratuityInput {
  readonly startDate: IsoDate;
  /** Last day of service, counted. */
  readonly endDate: IsoDate;
  readonly unpaidDays: number;
  /** The last basic wage only, without allowances. */
  readonly lastBasicFils: number;
}

export interface Gratuity {
  /** Pins of the rule packs the figures came from. */
  readonly rulePacks: readonly RulePackPin[];
  /** Shown wherever the figures are: false while any rule behind them is unchecked. */
  readonly rulesVerified: boolean;
  readonly serviceDays: number;
  /** Days of service that earn at the first and at the later rate. */
  readonly tier1ServiceDays: number;
  readonly tier2ServiceDays: number;
  readonly amountFils: number;
  readonly capped: boolean;
  readonly belowMinimumService: boolean;
}

/**
 * End-of-service gratuity of a foreign full-time worker (design §7, spec 06 R-35). Nationals come
 * under pension law and must not be passed here.
 */
export function gratuity(input: GratuityInput, rules: PayRules): Gratuity {
  const { minServiceYears, yearDays, tier1Years, tier1Days, tier2Days, capMonths } = rules.gratuity;
  assertWhole(input.unpaidDays, 'unpaidDays');
  assertWhole(input.lastBasicFils, 'lastBasicFils');
  const calendarDays = dayNumber(input.endDate) - dayNumber(input.startDate) + 1;
  const serviceDays = calendarDays - input.unpaidDays;
  if (calendarDays < 1 || serviceDays < 0) {
    throw new PayrollError('service', 'ends before it starts or has more unpaid days than days');
  }
  const belowMinimumService = serviceDays < minServiceYears * yearDays;
  const tier1ServiceDays = belowMinimumService ? 0 : Math.min(serviceDays, tier1Years * yearDays);
  const tier2ServiceDays = belowMinimumService ? 0 : serviceDays - tier1ServiceDays;
  const uncapped = toFils(
    fraction(
      [tier1ServiceDays * tier1Days + tier2ServiceDays * tier2Days, input.lastBasicFils],
      [yearDays, rules.monthDays],
    ),
  );
  const cap = capMonths * input.lastBasicFils;
  return {
    rulePacks: rules.rulePacks,
    rulesVerified: rules.verified,
    serviceDays,
    tier1ServiceDays,
    tier2ServiceDays,
    amountFils: Math.min(uncapped, cap),
    capped: uncapped > cap,
    belowMinimumService,
  };
}
