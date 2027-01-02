import type { MeetingActionResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';

const TONE = {
  open: 'neutral',
  sent_back: 'warning',
  reported_done: 'info',
  accepted: 'success',
  cancelled: 'neutral',
} as const satisfies Record<MeetingActionResponse['status'], BadgeTone>;

/** Where the action stands, with what is wrong with it beside it. */
export function ActionBadges({ action }: { readonly action: MeetingActionResponse }) {
  const { t } = useTranslation('meeting-actions');
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge tone={TONE[action.status]}>{t(`status.${action.status}`)}</Badge>
      {action.overdue && <Badge tone="danger">{t('overdue')}</Badge>}
      {action.flagged && <Badge tone="danger">{t('flagged')}</Badge>}
    </span>
  );
}

/** Text and company names in the reader's language, the other one where only that was written. */
export function useActionText() {
  const { i18n } = useTranslation();
  const pick = (en: string | null, ar: string | null) =>
    (i18n.resolvedLanguage === 'ar' ? (ar ?? en) : (en ?? ar)) ?? '';
  return {
    text: (action: MeetingActionResponse) => pick(action.textEn, action.textAr),
    company: (name: { readonly nameEn: string; readonly nameAr: string | null }) =>
      pick(name.nameEn, name.nameAr),
  };
}
