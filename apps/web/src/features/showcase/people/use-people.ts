import { useQuery } from '@tanstack/react-query';
import { useFormatters } from '../../../i18n/use-formatters';
import { asDate, dayFrom, uaeToday } from '../seed';
import { onWorkingDay, type Calendar } from './calendar';
import { useViewer } from '../viewer';
import { documentState, type DocumentState } from './model';
import { loadPeopleView, type PeopleView } from './views';

/** What the signed-in company may see, or `undefined` while it loads. */
export function usePeople(): (PeopleView & { readonly companyId: string }) | undefined {
  const companyId = useViewer()?.companyId;
  const query = useQuery({
    queryKey: ['showcase-people', companyId],
    queryFn: () => loadPeopleView(companyId ?? ''),
    enabled: companyId !== undefined,
    staleTime: Infinity,
  });
  return query.data && companyId ? { ...query.data, companyId } : undefined;
}

export const STATE_TONE = { valid: 'success', expiring: 'warning', expired: 'danger' } as const;

export const worstState = (days: readonly number[]): DocumentState =>
  documentState(days.length === 0 ? Number.MAX_SAFE_INTEGER : Math.min(...days));

/**
 * A day of the data (whole days from today) as the date the reader sees. Something somebody did or
 * will do falls on one of their working days; a paper may expire on any day.
 */
export function useDayText(): (day: number, calendar?: Calendar) => string {
  const format = useFormatters();
  return (day, calendar) => {
    const date = dayFrom(uaeToday(), day);
    return format.date(asDate(calendar ? onWorkingDay(date, calendar) : date));
  };
}
