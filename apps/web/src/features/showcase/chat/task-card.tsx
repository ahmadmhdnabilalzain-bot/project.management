import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../../i18n/use-formatters';
import { useActions } from '../communication/common';
import { asDate, dayFrom, uaeToday } from '../seed';
import { StatusPill } from '../ui';
import type { ChatData } from './data';

/** A message that became somebody's action: what, who, by when. */
export function TaskCard({ data, taskId }: { readonly data: ChatData; readonly taskId: string }) {
  const { t, i18n } = useTranslation('showcase-chat');
  const format = useFormatters();
  // The register itself, so that the two cannot disagree.
  const action = useActions().find((a) => a.code === taskId);
  if (!action) return null;
  const owner = data.parties.personas.find((p) => p.id === action.owner);
  const state = action.state === 'accepted' ? 'closed' : action.isOverdue ? 'overdue' : 'open';
  const tone = { closed: 'success', overdue: 'danger', open: 'info' } as const;
  return (
    <div className="flex flex-col gap-1 rounded-control border border-divider-strong bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t('task.becameTask')}</span>
        <bdi dir="ltr" className="text-sm">
          {action.code}
        </bdi>
        <StatusPill tone={tone[state]}>{t(`task.${state}`)}</StatusPill>
      </div>
      <p dir="auto" className="w-fit text-sm">
        {i18n.resolvedLanguage === 'ar' ? action.titleAr : action.title}
      </p>
      <p className="text-xs text-text-muted">
        {t('task.owner', { name: owner?.name ?? '' })} ·{' '}
        {t('task.due', { date: format.date(asDate(dayFrom(uaeToday(), action.dueDay))) })}
      </p>
    </div>
  );
}
