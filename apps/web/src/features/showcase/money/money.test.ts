import seed05 from 'demo-seed:05-money-and-permits.yaml';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { viewerFor } from '../viewer';
import {
  claimViews,
  contractViews,
  costForecast,
  developerMoney,
  fineViews,
  ownMoney,
  quantityRows,
  seesSecurity,
  variationViews,
} from './access';
import { loadMoney } from './data';
import { moneyLinks } from './links';
import { everything } from './money.fixture';

const data = everything();
const sum = <T>(rows: readonly T[], of: (row: T) => number) =>
  rows.reduce((total, row) => total + of(row), 0);
const agreed = z
  .object({ contracts: z.array(z.object({ id: z.string(), amount_aed: z.number() })) })
  .parse(seed05).contracts;
const agreedSum = (id: string) => agreed.find((c) => c.id === id)?.amount_aed ?? 0;
const CONTRACTORS = [
  { id: 'gc-ironbark', contract: 'con-main' },
  { id: 'mep-palmcool', contract: 'con-mep' },
];
const SUBCONTRACTS = data.subcontracts.map((s) => s.contract);
const contractorViewer = (id: string) =>
  ({ side: 'contractor', partyType: 'main_contractor', companyId: id }) as const;
const viewerOf = (partyType: string) => {
  const viewer = viewerFor(partyType, undefined);
  if (!viewer) throw new Error('no viewer');
  return viewer;
};

it('states_the_contract_and_subcontract_sums_of_the_example_data', () => {
  for (const contract of data.contracts) {
    expect(contract.sum?.sum_aed).toBe(agreedSum(contract.id));
  }
  expect(SUBCONTRACTS).toHaveLength(9);
  for (const sub of data.subcontracts) expect(sub.amount_aed).toBe(agreedSum(sub.contract));
});

describe.each(CONTRACTORS)('the sums of $id', ({ id, contract }) => {
  const mine = <T extends { contractor: string }>(rows: readonly T[]) =>
    rows.filter((row) => row.contractor === id);
  const claims = [...mine(data.claims)].sort((a, b) => a.month - b.month);
  const amounts = claims.map((claim) => {
    if (!claim.amounts) throw new Error(`no amounts for ${claim.id}`);
    return { ...claim.amounts, stage: claim.stage };
  });
  const lines = mine(data.cost_lines);
  const before = amounts[0]?.previous_aed ?? 0;
  const claimed = before + sum(amounts, (a) => a.gross_aed);
  const certifiedToDate =
    before +
    sum(
      amounts.filter((a) => a.stage !== 'submitted'),
      (a) => a.gross_aed,
    );
  const total = agreedSum(contract);

  it('nets_each_claim_and_carries_it_on_from_the_one_before', () => {
    amounts.forEach((claim, index) => {
      expect(claim.net_aed).toBe(
        claim.gross_aed - claim.retention_aed - claim.advance_recovery_aed,
      );
      const last = amounts[index - 1];
      if (last) expect(claim.previous_aed).toBe(last.previous_aed + last.gross_aed);
    });
  });

  it('holds_retention_of_10_percent_up_to_5_percent_of_the_contract', () => {
    const cap = total * 0.05;
    const held = Math.min(before * 0.1, cap) + sum(amounts, (a) => a.retention_aed);
    expect(held).toBe(Math.min(claimed * 0.1, cap));
  });

  it('splits_the_contract_sum_over_the_cost_lines_and_certifies_none_above_its_budget', () => {
    expect(sum(lines, (l) => l.budget_aed)).toBe(total);
    expect(lines.filter((l) => l.certified_aed > l.budget_aed)).toEqual([]);
  });

  it('commits_exactly_its_subcontracts_and_orders', () => {
    expect(sum(lines, (l) => l.subcontract_aed)).toBe(
      sum(mine(data.subcontracts), (s) => s.amount_aed),
    );
    expect(sum(lines, (l) => l.orders_aed)).toBe(sum(mine(data.orders), (o) => o.value_aed));
  });

  it('shows_the_same_certified_value_in_claims_cost_lines_and_cash_flow', () => {
    expect(sum(lines, (l) => l.certified_aed)).toBe(certifiedToDate);
    const actual = mine(data.cash_flow).filter((month) => month.actual_aed !== null);
    expect(actual.at(-1)?.actual_aed).toBe(certifiedToDate);
    expect(mine(data.cash_flow).at(-1)?.planned_aed).toBe(total);
  });

  it('keeps_the_advance_guarantee_above_what_is_not_yet_recovered', () => {
    const guarantee = mine(data.securities).find((s) => s.kind === 'advance_guarantee');
    expect(guarantee?.amount_aed).toBeGreaterThanOrEqual(total * 0.1 - claimed * 0.1);
  });

  it('covers_performance_and_all_risks_to_completion_and_the_defects_period', () => {
    const view = contractViews(viewerOf('developer'), data).find((c) => c.id === contract);
    const coverUntil = new Date(`${view?.newEnd ?? ''}T00:00:00Z`);
    coverUntil.setUTCFullYear(coverUntil.getUTCFullYear() + 1);
    const covers = mine(data.securities).filter(
      (s) =>
        s.held_for === 'developer' &&
        ['performance_bond', 'contractors_all_risks', 'third_party'].includes(s.kind),
    );
    expect(covers.length).toBeGreaterThan(1);
    for (const cover of covers) {
      expect(cover.expiry_date >= coverUntil.toISOString().slice(0, 10)).toBe(true);
    }
  });

  it('bills_no_more_than_each_order_and_certifies_no_more_than_each_subcontract', () => {
    for (const order of mine(data.orders)) {
      const billed = sum(
        data.invoices.filter((i) => i.order === order.id),
        (i) => i.amount_aed,
      );
      expect(billed).toBeLessThanOrEqual(order.value_aed);
    }
    for (const sub of mine(data.subcontracts)) {
      expect(sub.paid_aed).toBeLessThanOrEqual(sub.certified_aed);
      expect(sub.certified_aed).toBeLessThanOrEqual(sub.amount_aed);
    }
  });
});

it('places_one_order_before_its_approval_and_says_which', () => {
  expect(data.orders.filter((o) => o.before_approval).map((o) => o.description)).toEqual([
    'Natural stone, lobby floor',
  ]);
});

describe.each(['developer', 'pmc', 'cost_consultant', 'lead_consultant', 'supervision_consultant'])(
  'what a %s gets',
  (partyType) => {
    const viewer = viewerOf(partyType);

    it('is_loaded_without_a_claim_amount_or_a_subcontract_sum (L-062, L-055)', async () => {
      const loaded = await loadMoney(viewer, '2026-12-23');
      expect(loaded.claims).toHaveLength(data.claims.length);
      expect(loaded.claims.filter((claim) => claim.amounts)).toEqual([]);
      expect([
        ...loaded.subcontracts,
        ...loaded.orders,
        ...loaded.invoices,
        ...loaded.cost_lines,
        ...loaded.cash_flow,
      ]).toEqual([]);
    });

    it('shows_none_even_when_given_everything', () => {
      expect(claimViews(viewer, data).filter((claim) => claim.money)).toEqual([]);
      expect(Object.values(ownMoney(viewer, data)).flat()).toEqual([]);
      expect(quantityRows(viewer, data)).toHaveLength(data.quantities.length);
      expect(
        data.securities.filter((s) => seesSecurity(viewer, s) && s.held_for !== 'developer'),
      ).toEqual([]);
    });

    it('follows_every_claim_and_variation_and_who_has_to_act', () => {
      expect(claimViews(viewer, data).some((claim) => claim.daysLate > 0)).toBe(true);
      const views = variationViews(viewer, data);
      expect(views).toHaveLength(data.variations.length);
      const holderOf = (status: string) => [
        ...new Set(views.filter((v) => v.status === status).map((v) => v.holder)),
      ];
      expect(holderOf('awaiting_owner')).toEqual(['developer']);
      expect(holderOf('under_assessment')).toEqual(['consultant']);
      expect(holderOf('approved')).toEqual(['none']);
    });

    it('has_links_to_no_order_and_no_subcontract', async () => {
      const linked = JSON.stringify(await moneyLinks(viewer));
      expect(linked).not.toContain('money/orders/');
      for (const id of SUBCONTRACTS) expect(linked).not.toContain(id);
    });
  },
);

describe('the_developers_money', () => {
  const developer = viewerOf('developer');
  const { budget, plan } = developerMoney(developer, data);
  const committed = sum(budget, (line) => line.committed);

  it('commits_each_contract_at_its_sum_and_stays_within_the_budget', () => {
    for (const line of budget) {
      if (line.contract) expect(line.committed).toBe(agreedSum(line.contract));
      expect(line.committed).toBeLessThanOrEqual(line.budget);
    }
  });

  it('plans_to_pay_exactly_what_is_committed_month_by_month', () => {
    expect(sum(plan, (month) => month.planned_aed)).toBe(committed);
    let running = 0;
    for (const month of plan) {
      running += month.planned_aed;
      expect(month.cumulative_aed).toBe(running);
    }
  });

  it('has_nothing_made_from_a_claim_in_its_plan_or_budget (RULINGS 14)', () => {
    const numbers = new Set([
      ...plan.flatMap((m) => [m.planned_aed, m.cumulative_aed]),
      ...budget.flatMap((l) => [l.budget, l.committed]),
    ]);
    const claimed = data.claims.flatMap((c) =>
      c.amounts ? [c.amounts.gross_aed, c.amounts.net_aed, c.amounts.previous_aed] : [],
    );
    expect(claimed.filter((amount) => numbers.has(amount))).toEqual([]);
  });

  it('forecasts_the_final_cost_from_its_own_file_alone', () => {
    const forecast = costForecast(developer, data);

    expect(forecast).toEqual({
      budget: 143_450_000,
      contracts: 125_450_000,
      appointments: 6_130_000,
      approved: 1_976_000,
      pending: 2_646_000,
      toSpend: 4_470_000,
      final: 140_672_000,
      underBudget: 2_778_000,
      contingencyLeft: -472_000,
    });
    // The same commitments as the budget's own total.
    expect((forecast?.contracts ?? 0) + (forecast?.appointments ?? 0)).toBe(committed);
  });

  it('counts_the_17_days_the_variations_page_counts', () => {
    const days = contractViews(developer, data)
      .filter((c) => c.kind === 'main_contract')
      .reduce((total, c) => total + c.daysApproved, 0);

    expect(days).toBe(17);
  });

  it('states_the_terms_of_the_main_contract_with_the_days_and_sums_approved', () => {
    const main = contractViews(developer, data).find((c) => c.id === 'con-main');
    expect(main?.terms).toEqual({
      sum: 84_000_000,
      approved: 1_234_000,
      revised: 85_234_000,
      advance: 8_400_000,
      bond: 8_400_000,
      retentionCap: 4_200_000,
      damagesPerDay: 42_000,
      damagesCap: 8_400_000,
      vat: 4_261_700,
    });
    expect(main?.daysApproved).toBe(11);
  });

  it('reads_the_price_of_every_variation_on_its_own_contracts (L-086)', async () => {
    for (const given of [await loadMoney(developer, '2026-12-23'), data]) {
      const views = variationViews(developer, given);
      expect(views).toHaveLength(data.variations.length);
      expect(views.filter((v) => !v.money)).toEqual([]);
      expect(views.find((v) => v.id === 'var-001')?.money).toEqual({
        quoted: 186_000,
        assessed: 162_000,
        approved: 162_000,
      });
    }
  });

  it('reads_no_price_of_a_variation_under_a_subcontract (L-055)', () => {
    const below = {
      ...data,
      variations: data.variations.map((v) => ({ ...v, contract: 'con-glasswing' })),
    };
    expect(variationViews(developer, below).filter((v) => v.money)).toEqual([]);
  });

  it('sees_every_fine_with_its_amount', () => {
    expect(fineViews(developer, data).every((f) => f.amount !== undefined)).toBe(true);
  });
});

describe.each(['pmc', 'cost_consultant', 'lead_consultant', 'supervision_consultant'])(
  'the_project_money_and_a_%s',
  (partyType) => {
    const viewer = viewerOf(partyType);

    it('is_not_shown: no budget, no terms, no price, no fine amount', async () => {
      const loaded = await loadMoney(viewer, '2026-12-23');
      expect(developerMoney(viewer, loaded)).toEqual({ budget: [], plan: [] });
      expect(costForecast(viewer, data)).toBeUndefined();
      for (const given of [loaded, data]) {
        const contracts = contractViews(viewer, given);
        expect(contracts.length).toBeGreaterThan(0);
        expect(contracts.filter((c) => c.terms)).toEqual([]);
        expect(variationViews(viewer, given).filter((v) => v.money)).toEqual([]);
        expect(fineViews(viewer, given).filter((f) => f.amount !== undefined)).toEqual([]);
      }
    });
  },
);

describe.each(CONTRACTORS)('what $id gets', ({ id, contract }) => {
  const viewer = contractorViewer(id);

  it('is_its_own_money_and_nothing_of_the_other_contractor', async () => {
    const loaded = await loadMoney(viewer, '2026-12-23');
    for (const given of [loaded, data]) {
      const claims = claimViews(viewer, given);
      expect(claims.length).toBeGreaterThan(0);
      expect(claims.every((c) => c.contractor === id && c.money)).toBe(true);
      const own = ownMoney(viewer, given);
      for (const rows of [own.costLines, own.subcontracts, own.orders, own.cashFlow]) {
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((row) => row.contractor === id)).toBe(true);
      }
      expect(variationViews(viewer, given).every((v) => v.contractor === id && v.money)).toBe(true);
      expect(contractViews(viewer, given).map((c) => c.id)).toEqual([contract]);
      expect(fineViews(viewer, given).every((f) => f.responsible === id)).toBe(true);
      expect(developerMoney(viewer, given)).toEqual({ budget: [], plan: [] });
    }
    expect(loaded.claims.filter((c) => c.contractor !== id && c.amounts)).toEqual([]);
  });
});

describe('the_dates_of_the_money', () => {
  // Seven days running, so that every offset meets every weekday.
  it.each([21, 22, 23, 24, 25, 26, 27])(
    'fall_on_office_days_and_keep_their_order_from_December_%i',
    (date) => {
      const read = everything(`2026-12-${String(date)}`);
      const days = [
        ...read.claims.flatMap((c) => [c.submitted_date, c.certified_date, c.paid_date]),
        ...read.variations.flatMap((v) => [v.raised_date, v.decided_date]),
        ...read.fines.map((f) => f.issued_date),
        ...read.invoices.flatMap((i) => [i.received_date, i.paid_date]),
      ].filter((day) => day !== undefined);
      expect(days.filter((day) => [0, 6].includes(new Date(day).getUTCDay()))).toEqual([]);
      for (const claim of read.claims) {
        expect(claim.submitted_date <= (claim.certified_date ?? claim.due_date)).toBe(true);
        expect((claim.certified_date ?? '') <= (claim.paid_date ?? '9999')).toBe(true);
      }
    },
  );
});
