import { describe, expect, it } from 'vitest';
import { viewerFor } from '../viewer';
import { claimViews, ownMoney, seesSecurity, variationViews } from './access';
import { contractOf, contracts, readMoney } from './data';
import { moneyLinks } from './links';

const data = readMoney('2026-12-23');
const sum = <T>(rows: readonly T[], of: (row: T) => number) =>
  rows.reduce((total, row) => total + of(row), 0);
const CONTRACTORS = [
  { id: 'gc-ironbark', contract: 'con-main' },
  { id: 'mep-palmcool', contract: 'con-mep' },
];
const SUBCONTRACT_KINDS = ['con-sentinel', 'con-skyhollow', 'con-meadowlark', 'con-glasswing'];

describe.each(CONTRACTORS)('the sums of $id', ({ id, contract }) => {
  const mine = <T extends { contractor: string }>(rows: readonly T[]) =>
    rows.filter((row) => row.contractor === id);
  const claims = mine(data.claims).sort((a, b) => a.month - b.month);
  const lines = mine(data.cost_lines);
  const certified = claims.filter((claim) => claim.stage !== 'submitted');
  const certifiedToDate =
    (claims[0]?.previous_aed ?? 0) + sum(certified, (claim) => claim.gross_aed);

  it('nets_each_claim_of_its_retention_and_advance_recovery', () => {
    for (const claim of claims) {
      expect(claim.net_aed).toBe(
        claim.gross_aed - claim.retention_aed - claim.advance_recovery_aed,
      );
    }
  });

  it('carries_each_claim_on_from_the_one_before', () => {
    claims.slice(1).forEach((claim, index) => {
      const before = claims[index];
      expect(claim.previous_aed).toBe((before?.previous_aed ?? 0) + (before?.gross_aed ?? 0));
    });
  });

  it('splits_the_contract_sum_over_the_cost_lines', () => {
    expect(sum(lines, (l) => l.budget_aed)).toBe(contractOf(contract)?.amount_aed);
  });

  it('commits_exactly_its_subcontracts_and_orders', () => {
    expect(sum(lines, (l) => l.subcontract_aed)).toBe(
      sum(mine(data.subcontracts), (s) => contractOf(s.contract)?.amount_aed ?? 0),
    );
    expect(sum(lines, (l) => l.orders_aed)).toBe(sum(mine(data.orders), (o) => o.value_aed));
  });

  it('shows_the_same_certified_value_in_claims_cost_lines_and_cash_flow', () => {
    expect(sum(lines, (l) => l.certified_aed)).toBe(certifiedToDate);
    const actual = mine(data.cash_flow).filter((month) => month.actual_aed !== null);
    expect(actual.at(-1)?.actual_aed).toBe(certifiedToDate);
    expect(mine(data.cash_flow).at(-1)?.planned_aed).toBe(contractOf(contract)?.amount_aed);
  });

  it('pays_and_certifies_no_more_than_each_subcontract', () => {
    for (const sub of mine(data.subcontracts)) {
      expect(sub.paid_aed).toBeLessThanOrEqual(sub.certified_aed);
      expect(sub.certified_aed).toBeLessThanOrEqual(contractOf(sub.contract)?.amount_aed ?? 0);
    }
  });
});

describe('every_reference', () => {
  it('leads_to_a_record', () => {
    const variations = new Set(data.variations.map((v) => v.id));
    const orders = new Set(data.orders.map((o) => o.id));
    expect(data.claims.flatMap((c) => c.variations).filter((v) => !variations.has(v))).toEqual([]);
    expect(data.invoices.filter((i) => !orders.has(i.order))).toEqual([]);
    expect(data.subcontracts.filter((s) => !contractOf(s.contract))).toEqual([]);
    expect(contracts.length).toBeGreaterThan(0);
  });

  it('bills_no_more_than_the_order', () => {
    for (const order of data.orders) {
      const billed = sum(
        data.invoices.filter((i) => i.order === order.id),
        (i) => i.amount_aed,
      );
      expect(billed).toBeLessThanOrEqual(order.value_aed);
    }
  });
});

describe.each(['developer', 'pmc', 'cost_consultant', 'lead_consultant', 'supervision_consultant'])(
  'what a %s sees',
  (partyType) => {
    const viewer = viewerFor(partyType, undefined);
    if (!viewer) throw new Error('no viewer');

    it('follows_every_claim_without_a_single_amount (L-062)', () => {
      const claims = claimViews(viewer, data);
      expect(claims).toHaveLength(data.claims.length);
      expect(claims.filter((claim) => claim.money)).toEqual([]);
      const text = JSON.stringify(claims);
      for (const claim of data.claims) {
        expect(text).not.toContain(String(claim.gross_aed));
        expect(text).not.toContain(String(claim.net_aed));
      }
      expect(claims.some((claim) => claim.daysLate > 0)).toBe(true);
    });

    it('sees_variations_without_prices', () => {
      expect(variationViews(viewer, data).filter((v) => v.money)).toEqual([]);
    });

    it('has_nothing_of_a_contractor_cost_or_subcontract (L-055)', () => {
      const own = ownMoney(viewer, data);
      expect(Object.values(own).flat()).toEqual([]);
      const linked = JSON.stringify(moneyLinks(viewer));
      expect(linked).not.toContain('money/orders/');
      for (const id of SUBCONTRACT_KINDS) expect(linked).not.toContain(id);
    });

    it('sees_bonds_only_as_the_developer_and_never_a_subcontractor_one', () => {
      const seen = data.securities.filter((s) => seesSecurity(viewer, s));
      expect(seen.length > 0).toBe(partyType === 'developer');
      expect(seen.filter((s) => s.held_for === 'subcontractor')).toEqual([]);
    });
  },
);

describe.each(CONTRACTORS)('what $id sees', ({ id }) => {
  const viewer = { side: 'contractor', partyType: 'main_contractor', companyId: id } as const;

  it('has_its_own_money_and_nothing_of_the_other_contractor', () => {
    const claims = claimViews(viewer, data);
    expect(claims.every((c) => c.contractor === id && c.money)).toBe(true);
    expect(claims.length).toBeGreaterThan(0);
    const own = ownMoney(viewer, data);
    for (const rows of [own.costLines, own.subcontracts, own.orders, own.cashFlow]) {
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.contractor === id)).toBe(true);
    }
    expect(variationViews(viewer, data).every((v) => v.contractor === id && v.money)).toBe(true);
    expect(
      data.securities.filter((s) => seesSecurity(viewer, s)).every((s) => s.contractor === id),
    ).toBe(true);
  });
});
