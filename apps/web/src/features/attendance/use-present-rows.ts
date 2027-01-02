import type { Present, UnverifiedReason } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import type { Names } from './names';
import type { PersonRow } from './person-list';

/** People recorded at a gate, as lines. A worker of another company has no name. */
export function usePresentRows(names: Names) {
  const { t } = useTranslation('attendance');
  const format = useFormatters();
  return (
    people: readonly (Present & {
      readonly reason?: UnverifiedReason | null;
    })[],
    /** `noExitSince` names the day too: the arrival was not today. */
    since: 'since' | 'noExitSince' = 'since',
  ): PersonRow[] =>
    people.map((person) => ({
      key: person.eventId,
      name: person.person?.fullName ?? null,
      unnamed: t('names.unnamed'),
      details: [
        names.company(person.employerOrganisationId),
        person.deviceName ?? t('names.byHand'),
        since === 'since'
          ? t('names.since', { time: format.time(new Date(person.since)) })
          : t('names.noExitSince', { time: format.dateTime(new Date(person.since)) }),
        ...(person.reason ? [t(`unverified.${person.reason}`)] : []),
      ],
    }));
}
