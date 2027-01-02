import type { DecisionResponse, DecisionState } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';

const TONES: Record<DecisionState, BadgeTone> = {
  draft: 'neutral',
  open: 'info',
  returned: 'warning',
  // Not green: an answer is not decided until it is signed.
  decided: 'warning',
  withdrawn: 'neutral',
};

export function DecisionStateBadge({ status }: { readonly status: DecisionState }) {
  const { t } = useTranslation('decisions');
  return <Badge tone={TONES[status]}>{t(`state.${status}`)}</Badge>;
}

/** Said only while nothing is decided and at least one working day has passed. */
export function LateBadge({
  decision,
}: {
  readonly decision: Pick<DecisionResponse, 'overdue' | 'daysLate'>;
}) {
  const { t } = useTranslation('decisions');
  if (!decision.overdue) return null;
  return <Badge tone="danger">{t('lateBy', { count: decision.daysLate })}</Badge>;
}

/** What was written in the reader's language, or in the other one when that is all there is. */
export function useBilingual() {
  const language = useLanguage();
  return (en: string | null, ar: string | null): string =>
    (language === 'ar' ? (ar ?? en) : (en ?? ar)) ?? '';
}

/** The language a person wrote in, for the reader's screen. */
export const languageOf = (text: string): 'en' | 'ar' =>
  /\p{Script=Arabic}/u.test(text) ? 'ar' : 'en';
