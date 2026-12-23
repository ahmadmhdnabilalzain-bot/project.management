import type { AttachmentResponse, RfiDetail, RfiResponse, RfiState } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { DaysLeft } from '../submittals/review-due';
import { reviewDaysLeft } from '../submittals/timing';

const TONES: Record<RfiState, BadgeTone> = {
  draft: 'neutral',
  open: 'info',
  clarification_requested: 'warning',
  answered: 'success',
  closed: 'neutral',
  voided: 'neutral',
};

export function RfiStateBadge({ state }: { readonly state: RfiState }) {
  const { t } = useTranslation('document-control');
  return <Badge tone={TONES[state]}>{t(`rfi.state.${state}`)}</Badge>;
}

/** The company whose turn it is; nobody's once the request is closed or withdrawn. */
export function holderOf(rfi: RfiResponse): string | null {
  if (rfi.toBeSentAgain) return rfi.ownerOrganisationName;
  if (rfi.state === 'open') return rfi.addressedOrganisationName;
  if (rfi.state === 'closed' || rfi.state === 'voided') return null;
  return rfi.ownerOrganisationName;
}

/** How far the due date is, while an answer is awaited. */
export function DueIn({ rfi }: { readonly rfi: Pick<RfiDetail, 'state' | 'dueDate'> }) {
  if (rfi.state !== 'open' || rfi.dueDate === null) return null;
  // The same count as a review's: days of the calendar in the UAE.
  const left = reviewDaysLeft({ state: 'in_review', reviewDueOn: rfi.dueDate }, new Date());
  return left === undefined ? null : <DaysLeft days={left} />;
}

/** The language a person wrote in, for the reader's screen and the printed sheet. */
export const languageOf = (text: string): 'en' | 'ar' =>
  /\p{Script=Arabic}/u.test(text) ? 'ar' : 'en';

/** An answer is due by the end of its day in the UAE, as the server counts it. */
export const dueMoment = (date: string): Date => new Date(`${date}T23:59:59+04:00`);

/** The attachment record type of the files of one answer. */
export const ANSWER_RECORD_TYPE = 'rfi_answer';

/** A file in one of these states may still turn out clean by itself. */
export const isStillComing = (file: Pick<AttachmentResponse, 'status'>): boolean =>
  file.status === 'pending_upload' || file.status === 'quarantined';
