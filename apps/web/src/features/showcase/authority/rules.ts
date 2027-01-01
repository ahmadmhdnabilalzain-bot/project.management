/** What follows from the records: states, what waits on what, and who reads a fee. */
import type { Viewer } from '../viewer';
import type { Approval, Inspection, Remark } from './model';

/** A permit that ends within these days is shown as expiring. */
export const EXPIRY_WARNING_DAYS = 30;

export const STATES = [
  'returned',
  'expired',
  'expiring',
  'submitted',
  'not_started',
  'obtained',
] as const;
export type State = (typeof STATES)[number];

export function stateOf({ status, valid_until_day }: Approval): State {
  if (status !== 'obtained' || valid_until_day === null) return status;
  if (valid_until_day < 0) return 'expired';
  return valid_until_day <= EXPIRY_WARNING_DAYS ? 'expiring' : 'obtained';
}

const isHeld = (approval: Approval) => approval.status === 'obtained';

/** The approvals this one still waits for. */
export function waitingOn(approval: Approval, all: readonly Approval[]): Approval[] {
  if (isHeld(approval)) return [];
  return all.filter((other) => approval.needs.includes(other.id) && !isHeld(other));
}

/** The approvals that cannot be had until this one is. */
export function blockedBy(approval: Approval, all: readonly Approval[]): Approval[] {
  if (isHeld(approval)) return [];
  return all.filter((other) => !isHeld(other) && other.needs.includes(approval.id));
}

/** Everything that has to be held before `id`, however far back. */
export function requiredFor(id: string, all: readonly Approval[]): Approval[] {
  const byId = new Map(all.map((approval) => [approval.id, approval]));
  const found = new Set<string>();
  const visit = (next: string) => {
    for (const need of byId.get(next)?.needs ?? []) {
      if (found.has(need)) continue;
      found.add(need);
      visit(need);
    }
  };
  visit(id);
  return all.filter((approval) => found.has(approval.id));
}

/** Needed by the programme, and not held by then. */
export const isLate = (approval: Approval): boolean => !isHeld(approval) && approval.needed_day < 0;

/** What somebody has to do something about now: sent back, running out, or past its date. */
export function needsAction(approval: Approval): boolean {
  const state = stateOf(approval);
  return state === 'returned' || state === 'expiring' || state === 'expired' || isLate(approval);
}

/** The day that matters: when a held permit ends, or when an open one is needed. */
const actionDay = (approval: Approval): number =>
  approval.status === 'obtained'
    ? (approval.valid_until_day ?? approval.needed_day)
    : approval.needed_day;

export const urgentFirst = (approvals: readonly Approval[]): Approval[] =>
  [...approvals].sort((a, b) => actionDay(a) - actionDay(b));

/** The company that has to act next, or `authority`. */
export function actsNext(approval: Approval): string | null {
  const state = stateOf(approval);
  if (state === 'obtained') return null;
  return state === 'submitted' ? 'authority' : approval.obtained_by;
}

/**
 * A fee is the payer's own figure. The client side reads what the developer pays; every other
 * party sees only whether it is paid (L-039, L-055).
 */
export function feeFor(approval: Approval, viewer: Viewer): number | undefined {
  if (approval.fee_aed === null) return undefined;
  const isOwn = viewer.companyId === approval.fee_paid_by;
  const isDevelopers = approval.fee_paid_by === 'dev-cedar-plateau' && viewer.side === 'client';
  return isOwn || isDevelopers ? approval.fee_aed : undefined;
}

export const openRemarks = (remarks: readonly Remark[]) =>
  remarks.filter((remark) => remark.status === 'open');

/** A failed inspection that no later one has passed. */
export function needsReinspection(inspection: Inspection, all: readonly Inspection[]): boolean {
  return (
    inspection.result === 'failed' &&
    !all.some((later) => later.reinspection_of === inspection.id && later.result === 'passed')
  );
}
