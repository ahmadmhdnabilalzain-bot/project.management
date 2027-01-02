import type { ProCaseResponse, ProCaseStatus } from '@pm/contracts';
import { LIVE_PRO_CASE_STATUSES } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui';
import { daysUntil } from './paper-state';

export const STATUS_TONE: Readonly<Record<ProCaseStatus, BadgeTone>> = {
  open: 'neutral',
  in_progress: 'info',
  submitted_to_authority: 'info',
  blocked: 'danger',
  completed: 'success',
  cancelled: 'neutral',
};

export const isLiveCase = (status: ProCaseStatus) =>
  (LIVE_PRO_CASE_STATUSES as readonly string[]).includes(status);

/** Still to be done, and past the day it was wanted by. */
export const isOverdue = (found: Pick<ProCaseResponse, 'status' | 'targetDate'>) =>
  found.targetDate !== null && isLiveCase(found.status) && daysUntil(found.targetDate) < 0;

export const companyNameOf = (
  found: Pick<ProCaseResponse, 'companyName' | 'companyNameAr'>,
  isArabic: boolean,
) => (isArabic ? (found.companyNameAr ?? found.companyName) : found.companyName);
