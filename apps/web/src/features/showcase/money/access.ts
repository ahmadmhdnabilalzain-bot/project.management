/**
 * Who sees what of the money, as the product's rules say (rule 3 of `demo-showcase.md`;
 * `docs/design/RULINGS.md` §14). The pages show only what these views give them.
 */
import type { Viewer } from '../viewer';
import type { Claim, MoneyData, Security, Variation } from './data';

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
  'id' | 'number' | 'contractor' | 'title' | 'status' | 'days_claimed' | 'days_assessed'
> {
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
