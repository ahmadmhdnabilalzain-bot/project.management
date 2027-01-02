import type { CorrespondenceResponse, CorrespondenceState } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';

const TONES: Record<CorrespondenceState, BadgeTone> = {
  draft: 'neutral',
  sent: 'info',
  acknowledged: 'info',
  replied: 'success',
  closed: 'neutral',
  voided: 'neutral',
};

export function StateBadge({ state }: { readonly state: CorrespondenceState }) {
  const { t } = useTranslation('document-control');
  return <Badge tone={TONES[state]}>{t(`correspondence.state.${state}`)}</Badge>;
}

/** The day the record waits on: receipt first, then the answer asked for. None once settled. */
export function dueOf(
  record: CorrespondenceResponse,
): { readonly what: 'receipt' | 'answer'; readonly day: string; readonly isLate: boolean } | null {
  if (record.state === 'sent' && record.acknowledgeBy !== null) {
    return { what: 'receipt', day: record.acknowledgeBy, isLate: record.acknowledgementLate };
  }
  const isAwaited = record.state === 'sent' || record.state === 'acknowledged';
  return isAwaited && record.replyBy !== null
    ? { what: 'answer', day: record.replyBy, isLate: record.replyLate }
    : null;
}

/** The language a person wrote in, for the reader's screen. */
export const languageOf = (text: string): 'en' | 'ar' =>
  /\p{Script=Arabic}/u.test(text) ? 'ar' : 'en';

/** A day of the calendar, shown the same everywhere: noon, so no time zone moves it. */
export const dayMoment = (date: string): Date => new Date(`${date}T12:00:00+04:00`);
