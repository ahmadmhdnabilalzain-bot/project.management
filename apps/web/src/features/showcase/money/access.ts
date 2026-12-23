/**
 * Who sees what of the money, as the product's rules say (rule 3 of `demo-showcase.md`;
 * `docs/design/RULINGS.md` §14). The pages show only what these views give them.
 */
import type { Viewer } from '../viewer';
import {
  contracts,
  type Claim,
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
  readonly holder: 'consultant' | 'client' | 'none';
  readonly submitted: string;
  readonly certified: string | undefined;
  /** For a submitted claim, the day the certificate is due; afterwards, the payment. */
  readonly due: string;
  readonly paid: string | undefined;
  readonly daysLate: number;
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
            ? 'client'
            : 'none',
      submitted: claim.submitted_date,
      certified: claim.certified_date,
      due: claim.due_date,
      paid: claim.paid_date,
      daysLate: daysLate(claim.due_day, claim.paid_day),
      variations: claim.variations,
      ...(isOwn(viewer, claim.contractor)
        ? {
            money: {
              previous: claim.previous_aed,
              gross: claim.gross_aed,
              retention: claim.retention_aed,
              recovery: claim.advance_recovery_aed,
              net: claim.net_aed,
              certificate: claim.certificate_number,
            },
          }
        : {}),
    }));
}

export interface VariationView extends Pick<
  Variation,
  'id' | 'number' | 'contractor' | 'title' | 'cause' | 'status' | 'days_claimed' | 'days_assessed'
> {
  /** Who has to act now. */
  readonly holder: 'consultant' | 'client' | 'none';
  readonly raised: string;
  readonly decided: string | undefined;
  /** Prices are the raising contractor's to see here; the others see status and days. */
  readonly money?: { quoted: number; assessed: number | null; approved: number | null };
}

export function variationViews(viewer: Viewer, data: MoneyData): readonly VariationView[] {
  return data.variations
    .filter((variation) => seesClaim(viewer, variation.contractor))
    .map((v) => ({
      id: v.id,
      number: v.number,
      contractor: v.contractor,
      title: v.title,
      cause: v.cause,
      holder:
        v.status === 'under_assessment'
          ? 'consultant'
          : v.status === 'awaiting_owner'
            ? 'client'
            : 'none',
      status: v.status,
      days_claimed: v.days_claimed,
      days_assessed: v.days_assessed,
      raised: v.raised_date,
      decided: v.decided_date,
      ...(isOwn(viewer, v.contractor)
        ? { money: { quoted: v.quoted_aed, assessed: v.assessed_aed, approved: v.approved_aed } }
        : {}),
    }));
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
      budget: line.budget_aed,
      committed:
        contracts.find((c) => c.id === line.contract)?.amount_aed ?? line.other_committed_aed,
      contract: line.contract,
    })),
    plan: data.payment_plan,
  };
}

export interface ContractView {
  readonly id: string;
  readonly title: string;
  readonly company: string;
  readonly kind: string;
  readonly start: string;
  readonly end: string;
  readonly retention: number;
  readonly defectsMonths: number;
  /** The contract sum: for its two parties, and never for a consultant. */
  readonly value?: number;
}

/**
 * The developer's own contracts. The consultants and the rest of the client side follow the
 * works contracts and their own, without a sum; a contractor has its own.
 */
export function contractViews(viewer: Viewer, data: MoneyData): readonly ContractView[] {
  if (viewer.side === 'other') return [];
  return data.contract_terms.flatMap((term): ContractView[] => {
    const contract = contracts.find((c) => c.id === term.contract);
    const company = contract?.parties[1];
    if (!contract || !company) return [];
    const isParty = viewer.companyId !== undefined && contract.parties.includes(viewer.companyId);
    const follows = contract.kind === 'main_contract' && viewer.side !== 'contractor';
    if (!isDeveloper(viewer) && !isParty && !follows) return [];
    const seesValue = isDeveloper(viewer) || (isParty && viewer.side === 'contractor');
    return [
      {
        id: contract.id,
        title: contract.title,
        company,
        kind: contract.kind,
        start: term.start_date,
        end: term.end_date,
        retention: term.retention_pct,
        defectsMonths: term.defects_months,
        ...(seesValue ? { value: contract.amount_aed } : {}),
      },
    ];
  });
}

export interface FineView extends Pick<Fine, 'id' | 'number' | 'authority' | 'cause' | 'status'> {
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
      status: fine.status,
      responsible: fine.responsible,
      issued: fine.issued_date,
      due: fine.due_date,
      daysLate: fine.status === 'to_pay' ? daysLate(fine.due_day, null) : 0,
      ...(isDeveloper(viewer) || isOwn(viewer, fine.responsible)
        ? { amount: fine.amount_aed }
        : {}),
    }));
}

/** Quantities of the bills, never a rate: there is none in the data. */
export const quantityRows = (viewer: Viewer, data: MoneyData) =>
  data.quantities.filter((row) => seesClaim(viewer, row.contractor));
