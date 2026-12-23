import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../../i18n/use-formatters';
import { AREAS, pagesFor } from '../areas';
import { asDate, dayFrom, uaeToday } from '../seed';
import { RecordLink, StatusPill } from '../ui';
import { useViewer } from '../viewer';
import { workingDayFrom, worksSaturday } from '../working-days';
import type { ChatData } from './data';

/** A message that became somebody's action: what, who, by when, and where it is followed up. */
export function TaskCard({ data, taskId }: { readonly data: ChatData; readonly taskId: string }) {
  const { t, i18n } = useTranslation('showcase-chat');
  const format = useFormatters();
  const viewer = useViewer();
  const action = data.operations.actions.find((a) => a.id === taskId);
  if (!action) return null;
  const owner = data.parties.personas.find((p) => p.id === action.owner);
  const register = AREAS.find((a) => a.id === 'communication');
  const hasPage =
    viewer && register && pagesFor(register, viewer).some((p) => p.slug === 'actions');
  // The same day as the register of actions: a day off moves to the next day the owner works.
  const company = data.parties.companies.find((c) => c.id === owner?.company);
  const today = uaeToday();
  const due = workingDayFrom(action.due_day, today, worksSaturday(company?.party_type));
  const state = action.status === 'closed' ? 'closed' : due < 0 ? 'overdue' : 'open';
  const tone = { closed: 'success', overdue: 'danger', open: 'info' } as const;
  return (
    <div className="flex flex-col gap-1 rounded-control border border-divider-strong bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t('task.becameTask')}</span>
        {hasPage ? (
          <RecordLink to={`communication/actions/${action.code}`}>
            <bdi dir="ltr">{action.code}</bdi>
          </RecordLink>
        ) : (
          <bdi dir="ltr" className="text-sm">
            {action.code}
          </bdi>
        )}
        <StatusPill tone={tone[state]}>{t(`task.${state}`)}</StatusPill>
      </div>
      <p dir="auto" className="w-fit text-sm">
        {i18n.resolvedLanguage === 'ar' ? (action.title_ar ?? action.title) : action.title}
      </p>
      <p className="text-xs text-text-muted">
        {t('task.owner', { name: owner?.name ?? '' })} ·{' '}
        {t('task.due', { date: format.date(asDate(dayFrom(today, due))) })}
      </p>
    </div>
  );
}
