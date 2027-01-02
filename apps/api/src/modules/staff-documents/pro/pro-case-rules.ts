import { LIVE_PRO_CASE_STATUSES, PRO_CASE_MOVES, type ProCaseAction } from '@pm/contracts';
import { addDays, civilDate } from '../../../platform/calendar/civil-date.js';

/** The rules of a PRO case that need no database (staff documents design sections 6.2 and 6.3). */

/** Days before a paper expires by which its renewal should be done. A planning default. */
export const CASE_BUFFER_DAYS = 14;

export { LIVE_PRO_CASE_STATUSES as LIVE_STATUSES, PRO_CASE_MOVES as TRANSITIONS };

export const isLive = (status: string): boolean =>
  (LIVE_PRO_CASE_STATUSES as readonly string[]).includes(status);

const ACTION_BY_TYPE: Readonly<Record<string, ProCaseAction>> = {
  'P-PASSPORT': 'renew_passport',
  'P-HEALTHINS': 'renew_health_insurance',
  'P-MEDFIT': 'renew_medical_fitness',
  'P-DRVLIC': 'renew_driving_licence',
  'P-RESVISA': 'renew_residence_visa',
  'P-WORKPERMIT': 'renew_labour_card',
  'P-EID': 'renew_emirates_id',
  'P-ILOE': 'renew_iloe',
  'O-TRADE': 'renew_trade_licence',
};

/** A paper is sent to be renewed: the company names anything else when it sends it. */
export function defaultAction(type: {
  readonly code: string;
  readonly domain: string;
  readonly subjectKind: string;
}): ProCaseAction {
  const byCode = ACTION_BY_TYPE[type.code];
  if (byCode !== undefined) return byCode;
  if (type.subjectKind === 'company') return 'renew_company_document';
  return type.domain === 'competency' ? 'renew_certificate' : 'renew_person_document';
}

/** A renewal is done only when a renewed paper is on record. */
export const needsRenewal = (action: ProCaseAction): boolean => action.startsWith('renew_');

export const defaultTargetDate = (expiryDate: string | null): string | null =>
  expiryDate === null ? null : addDays(civilDate(expiryDate), -CASE_BUFFER_DAYS);
