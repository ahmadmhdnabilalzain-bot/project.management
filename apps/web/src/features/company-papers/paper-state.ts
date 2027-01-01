import { EXPIRY_HORIZON_DAYS } from '@pm/contracts';
import type { BadgeTone } from '../../components/ui';

export type PaperState =
  'draft' | 'valid' | 'soon' | 'expired' | 'undated' | 'superseded' | 'archived';

const DAY_MS = 86_400_000;
const inDubai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' });

/** Calendar days from today in the UAE to `date` (`YYYY-MM-DD`); negative once it has passed. */
export const daysUntil = (date: string, now = new Date()): number =>
  Math.round((Date.parse(date) - Date.parse(inDubai.format(now))) / DAY_MS);

/** A submitted paper is judged by its expiry date; anything else is what the server says. */
export function paperState(
  paper: { readonly state: string; readonly expiryDate: string | null },
  now = new Date(),
): PaperState {
  if (paper.state !== 'submitted') return paper.state as PaperState;
  if (paper.expiryDate === null) return 'valid';
  const days = daysUntil(paper.expiryDate, now);
  if (days < 0) return 'expired';
  return days <= EXPIRY_HORIZON_DAYS ? 'soon' : 'valid';
}

/**
 * A paper whose expiry is kept on the company's record (a trade licence). Without a date there
 * nothing is claimed: it is never shown as valid.
 */
export function companyDatedState(
  state: string,
  licenceExpiry: string | null,
  now = new Date(),
): PaperState {
  if (state === 'submitted' && licenceExpiry === null) return 'undated';
  return paperState({ state, expiryDate: licenceExpiry }, now);
}

export const STATE_TONE: Readonly<Record<PaperState, BadgeTone>> = {
  draft: 'neutral',
  valid: 'success',
  soon: 'warning',
  expired: 'danger',
  undated: 'neutral',
  superseded: 'neutral',
  archived: 'neutral',
};
