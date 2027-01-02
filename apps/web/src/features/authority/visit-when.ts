import type { AuthorityVisit } from '@pm/contracts';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useSlotTime } from '../quality/slot-time';

/** The exact time the authority gave, the period it gave, or that there is none yet. */
export function useVisitWhen() {
  const { t } = useTranslation('authority');
  const slotTime = useSlotTime();
  const format = useFormatters();
  return useCallback(
    (visit: AuthorityVisit) => {
      if (visit.scheduledStart) {
        return slotTime(visit.scheduledStart, visit.scheduledEnd ?? undefined);
      }
      if (visit.windowStart && visit.windowEnd) {
        return t('visit.period', {
          from: format.date(new Date(visit.windowStart)),
          to: format.date(new Date(visit.windowEnd)),
        });
      }
      return t('visits.noDate');
    },
    [t, slotTime, format],
  );
}
