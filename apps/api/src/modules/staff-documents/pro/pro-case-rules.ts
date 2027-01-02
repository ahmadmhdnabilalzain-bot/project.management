import type { ProCaseAction, ProCaseCommand, ProCaseStatus } from '@pm/contracts';
import { addDays, civilDate } from '../../../platform/calendar/civil-date.js';

/** The rules of a PRO case that need no database (staff documents design sections 6.2 and 6.3). */

/** Days before a paper expires by which its renewal should be done. A planning default. */
export const CASE_BUFFER_DAYS = 14;

export const LIVE_STATUSES = [
  'open',
  'in_progress',
  'submitted_to_authority',
  'blocked',
] as const satisfies readonly ProCaseStatus[];

export const isLive = (status: string): boolean =>
  (LIVE_STATUSES as readonly string[]).includes(status);

interface Transition {
  /** Who may: the PRO working the case, or the company's people who asked for it. */
  readonly by: 'pro' | 'company';
  readonly from: readonly ProCaseStatus[];
  readonly to: ProCaseStatus;
  readonly needsNote?: true;
}

export const TRANSITIONS: Readonly<Record<ProCaseCommand, Transition>> = {
  start: { by: 'pro', from: ['open'], to: 'in_progress' },
  'submit-to-authority': { by: 'pro', from: ['in_progress'], to: 'submitted_to_authority' },
  block: {
    by: 'pro',
    from: ['open', 'in_progress', 'submitted_to_authority'],
    to: 'blocked',
    needsNote: true,
  },
  resume: { by: 'pro', from: ['blocked'], to: 'in_progress' },
  complete: { by: 'pro', from: ['in_progress', 'submitted_to_authority'], to: 'completed' },
  cancel: { by: 'company', from: LIVE_STATUSES, to: 'cancelled', needsNote: true },
};

const ACTION_BY_TYPE: Readonly<Record<string, ProCaseAction>> = {
  'P-RESVISA': 'renew_residence_visa',
  'P-WORKPERMIT': 'renew_labour_card',
  'P-EID': 'renew_emirates_id',
  'P-ILOE': 'renew_iloe',
  'O-TRADE': 'renew_trade_licence',
};

export function defaultAction(type: {
  readonly code: string;
  readonly domain: string;
  readonly subjectKind: string;
}): ProCaseAction {
  const byCode = ACTION_BY_TYPE[type.code];
  if (byCode !== undefined) return byCode;
  if (type.subjectKind === 'company') return 'renew_company_document';
  return type.domain === 'competency' ? 'renew_certificate' : 'other';
}

/** A renewal is done only when a renewed paper is on record. */
export const needsRenewal = (action: ProCaseAction): boolean => action.startsWith('renew_');

export const defaultTargetDate = (expiryDate: string | null): string | null =>
  expiryDate === null ? null : addDays(civilDate(expiryDate), -CASE_BUFFER_DAYS);
