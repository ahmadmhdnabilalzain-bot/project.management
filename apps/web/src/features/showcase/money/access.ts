/**
 * Who sees what of the money, as the product's rules say (rule 3 of `demo-showcase.md`;
 * `docs/design/RULINGS.md` §14). The pages show only what these views give them.
 */
import type { Viewer } from '../viewer';
import {
  type Claim,
  type Contract,
  type Fine,
  type MoneyData,
  type Security,
  type Variation,
} from './data';

/** A contractor's own money: claim amounts, cost, subcontracts, orders, variation prices. */
export const isOwn = (viewer: Viewer, contractor: string): boolean =>
  viewer.side === 'contractor' && viewer.companyId === contractor;

/** The client side and the consultants follow every claim; a contractor only its own. */
export const seesClaim = (viewer: Viewer, contractor: string): boolean =>
  viewer.side === 'client' || viewer.side === 'consultant' || isOwn(viewer, contractor);

/** Bonds and insurances: the contractor's own, and the developer's as the party they protect. */
export const seesSecurity = (viewer: Viewer, security: Security): boolean =>
  isOwn(viewer, security.contractor) ||
  (viewer.partyType === 'developer' && security.held_for === 'developer');

export interface ClaimMoney {
  readonly previous: number;
  readonly gross: number;
  readonly retention: number;
  readonly recovery: number;
  readonly net: number;
  readonly certificate: string | null;
}

export interface ClaimView {
  readonly id: string;
  readonly number: string;
  readonly contractor: string;
  readonly month: number;
  readonly stage: Claim['stage'];
  /** Who has to act now. */
  readonly holder: 'consultant' | 'developer' | 'none';
  readonly submitted: string;
  readonly certified: string | undefined;
  /** For a submitted claim, the day the certificate is due; afterwards, the payment. */
  readonly due: string;
  readonly paid: string | undefined;
  readonly daysLate: number;
  /** Days a paid claim was settled ahead of its due day. */
  readonly daysEarly: number;
  readonly variations: readonly string[];
  /** Absent for anyone but the contractor that raised the claim (L-062). */
  readonly money?: ClaimMoney;
}

/** Days past the due day: to today while open, to the payment once paid. */
export const daysLate = (due: number, done: number | null): number =>
  Math.max(0, (done ?? 0) - due);

export function claimViews(viewer: Viewer, data: MoneyData): readonly ClaimView[] {
  return data.claims
    .filter((claim) => seesClaim(viewer, claim.contractor))
    .map((claim) => ({
      id: claim.id,
      number: claim.number,
      contractor: claim.contractor,
      month: claim.month,
      stage: claim.stage,
      holder:
        claim.stage === 'submitted'
          ? 'consultant'
          : claim.stage === 'certified'
            ? 'developer'
            : 'none',
      submitted: claim.submitted_date,
      certified: claim.certified_date,
      due: claim.due_date,
      paid: claim.paid_date,
      daysLate: daysLate(claim.due_day, claim.paid_day),
      daysEarly: claim.paid_day === null ? 0 : Math.max(0, claim.due_day - claim.paid_day),
      variations: claim.variations,
      ...(claim.amounts && isOwn(viewer, claim.contractor)
        ? {
            money: {
              previous: claim.amounts.previous_aed,
              gross: claim.amounts.gross_aed,
              retention: claim.amounts.retention_aed,
              recovery: claim.amounts.advance_recovery_aed,
              net: claim.amounts.net_aed,
              certificate: claim.amounts.certificate_number,
            },
          }
        : {}),
    }));
}

export interface VariationView extends Pick<
  Variation,
  | 'id'
  | 'number'
  | 'contractor'
  | 'title'
  | 'title_ar'
  | 'cause'
  | 'status'
  | 'days_claimed'
  | 'days_assessed'
> {
  /** Who has to act now. */
  readonly holder: 'consultant' | 'developer' | 'none';
  readonly raised: string;
  readonly decided: string | undefined;
  /**
   * The two parties to the contract read its prices: the raising contractor, and the developer
   * (ledger L-086). Everyone else, the consultants and the project manager included, learns only
   * that there is one.
   */
  readonly money?: { quoted: number; assessed: number | null; approved: number | null };
}

/** `ownContracts` are the works contracts the developer let: never a subcontract. */
function priceFor(
  viewer: Viewer,
  variation: Variation,
  ownContracts: ReadonlySet<string>,
): VariationView['money'] {
  const { price } = variation;
  const isParty =
    isOwn(viewer, variation.contractor) ||
    (isDeveloper(viewer) && ownContracts.has(variation.contract));
  return price && isParty
    ? { quoted: price.quoted_aed, assessed: price.assessed_aed, approved: price.approved_aed }
    : undefined;
}

export function variationViews(viewer: Viewer, data: MoneyData): readonly VariationView[] {
  const works = new Set(data.contracts.filter((c) => c.kind === 'main_contract').map((c) => c.id));
  return data.variations
    .filter((variation) => seesClaim(viewer, variation.contractor))
    .map((v) => {
      const money = priceFor(viewer, v, works);
      return {
        id: v.id,
        number: v.number,
        contractor: v.contractor,
        title: v.title,
        title_ar: v.title_ar,
        cause: v.cause,
        holder:
          v.status === 'under_assessment'
            ? 'consultant'
            : v.status === 'awaiting_owner'
              ? 'developer'
              : 'none',
        status: v.status,
        days_claimed: v.days_claimed,
        days_assessed: v.days_assessed,
        raised: v.raised_date,
        decided: v.decided_date,
        ...(money ? { money } : {}),
      };
    });
}

/** Everything that is one contractor's own: nothing for anyone else. */
export function ownMoney(viewer: Viewer, data: MoneyData) {
  const mine = <T extends { readonly contractor: string }>(rows: readonly T[]) =>
    rows.filter((row) => isOwn(viewer, row.contractor));
  const orders = mine(data.orders);
  return {
    costLines: mine(data.cost_lines),
    subcontracts: mine(data.subcontracts),
    orders,
    invoices: data.invoices.filter((invoice) => orders.some((o) => o.id === invoice.order)),
    cashFlow: mine(data.cash_flow),
  };
}

/** The developer alone holds the project's money: its budget, its contracts' sums, its plan. */
export const isDeveloper = (viewer: Viewer): boolean => viewer.partyType === 'developer';

export function developerMoney(viewer: Viewer, data: MoneyData) {
  if (!isDeveloper(viewer)) return { budget: [], plan: [] };
  return {
    budget: data.project_budget.map((line) => ({
      id: line.id,
      heading: line.heading,
      heading_ar: line.heading_ar,
      budget: line.budget_aed,
      committed:
        data.contracts.find((c) => c.id === line.contract)?.sum?.sum_aed ??
        line.other_committed_aed,
      contract: line.contract,
    })),
    plan: data.payment_plan,
  };
}

/**
 * What the building will cost the developer in the end, from the developer's file alone: what is
 * committed, the variations approved and still open, and what the budget keeps for work not under
 * a contract. No payment claim and no subcontract takes part.
 */
export function costForecast(viewer: Viewer, data: MoneyData) {
  if (!isDeveloper(viewer)) return undefined;
  const { budget } = developerMoney(viewer, data);
  const total = (rows: typeof budget, of: (line: (typeof budget)[number]) => number) =>
    rows.reduce((sum, line) => sum + of(line), 0);
  const isContingency = (line: { heading: string }) => line.heading === 'Contingency';
  const underContract = budget.filter((line) => line.contract);
  const outside = budget.filter((line) => !line.contract && !isContingency(line));
  const approved = data.contracts.reduce(
    (sum, contract) => sum + (contract.sum?.approved_variations_aed ?? 0),
    0,
  );
  const pending = variationViews(viewer, data)
    .filter((v) => v.status === 'awaiting_owner' || v.status === 'under_assessment')
    .reduce((sum, v) => sum + (v.money?.assessed ?? v.money?.quoted ?? 0), 0);
  const contracts = total(underContract, (line) => line.committed);
  const appointments = total(outside, (line) => line.committed);
  const toSpend = total(outside, (line) => line.budget - line.committed);
  const whole = total(budget, (line) => line.budget);
  const final = contracts + appointments + approved + pending + toSpend;
  return {
    budget: whole,
    contracts,
    appointments,
    approved,
    pending,
    toSpend,
    final,
    underBudget: whole - final,
    contingencyLeft:
      total(budget.filter(isContingency), (line) => line.budget) - approved - pending,
  };
}

export const VAT_PCT = 5;

export interface Terms {
  readonly sum: number;
  readonly approved: number;
  readonly revised: number;
  readonly advance: number | null;
  readonly bond: number | null;
  readonly retentionCap: number;
  readonly damagesPerDay: number | null;
  readonly damagesCap: number | null;
  readonly vat: number;
}

export interface ContractView extends Pick<
  Contract,
  'id' | 'title' | 'title_ar' | 'company' | 'kind'
> {
  readonly start: string;
  readonly end: string;
  readonly daysApproved: number;
  readonly newEnd: string;
  readonly retention: number;
  readonly retentionCapPct: number;
  readonly defectsMonths: number;
  /** The money terms: for the developer and the contractor under the contract, never a consultant. */
  readonly terms?: Terms;
}

function termsOf(contract: Contract): Terms | undefined {
  const { sum } = contract;
  if (!sum) return undefined;
  const share = (pct: number | null) => (pct === null ? null : (sum.sum_aed * pct) / 100);
  const revised = sum.sum_aed + sum.approved_variations_aed;
  return {
    sum: sum.sum_aed,
    approved: sum.approved_variations_aed,
    revised,
    advance: share(contract.advance_pct),
    bond: share(contract.bond_pct),
    retentionCap: (sum.sum_aed * contract.retention_cap_pct) / 100,
    damagesPerDay: contract.damages_per_day_aed,
    damagesCap: share(contract.damages_cap_pct),
    vat: (revised * VAT_PCT) / 100,
  };
}

const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The developer's own contracts. The consultants and the rest of the client side follow the
 * works contracts and their own, without a sum; a contractor has its own.
 */
export function contractViews(viewer: Viewer, data: MoneyData): readonly ContractView[] {
  if (viewer.side === 'other') return [];
  return data.contracts.flatMap((contract): ContractView[] => {
    const isParty = contract.company === viewer.companyId;
    const follows = contract.kind === 'main_contract' && viewer.side !== 'contractor';
    if (!isDeveloper(viewer) && !isParty && !follows) return [];
    const daysApproved = data.variations
      .filter((v) => v.contract === contract.id && v.status === 'approved')
      .reduce((total, v) => total + (v.days_assessed ?? 0), 0);
    const terms =
      isDeveloper(viewer) || (isParty && viewer.side === 'contractor')
        ? termsOf(contract)
        : undefined;
    return [
      {
        id: contract.id,
        title: contract.title,
        title_ar: contract.title_ar,
        company: contract.company,
        kind: contract.kind,
        start: contract.start_date,
        end: contract.end_date,
        daysApproved,
        newEnd: addDays(contract.end_date, daysApproved),
        retention: contract.retention_pct,
        retentionCapPct: contract.retention_cap_pct,
        defectsMonths: contract.defects_months,
        ...(terms ? { terms } : {}),
      },
    ];
  });
}

export interface FineView extends Pick<
  Fine,
  'id' | 'number' | 'authority' | 'cause' | 'cause_ar' | 'status'
> {
  readonly responsible: string;
  readonly issued: string;
  readonly due: string;
  readonly daysLate: number;
  /** Not for the consultants (RULINGS §14). */
  readonly amount?: number;
}

export function fineViews(viewer: Viewer, data: MoneyData): readonly FineView[] {
  return data.fines
    .filter((fine) => seesClaim(viewer, fine.responsible))
    .map((fine) => ({
      id: fine.id,
      number: fine.number,
      authority: fine.authority,
      cause: fine.cause,
      cause_ar: fine.cause_ar,
      status: fine.status,
      responsible: fine.responsible,
      issued: fine.issued_date,
      due: fine.due_date,
      daysLate: fine.status === 'to_pay' ? daysLate(fine.due_day, null) : 0,
      ...(fine.amount_aed !== undefined && (isDeveloper(viewer) || isOwn(viewer, fine.responsible))
        ? { amount: fine.amount_aed }
        : {}),
    }));
}

/** Quantities of the bills, never a rate: there is none in the data. */
export const quantityRows = (viewer: Viewer, data: MoneyData) =>
  data.quantities.filter((row) => seesClaim(viewer, row.contractor));
