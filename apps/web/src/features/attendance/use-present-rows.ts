import type { Present } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import type { Names } from './names';
import type { PersonRow } from './person-list';

/** People recorded at a gate, as lines. A worker of another company has no name. */
export function usePresentRows(names: Names) {
  const { t } = useTranslation('attendance');
  const format = useFormatters();
  return (people: readonly (Present & { readonly reason?: string | null })[]): PersonRow[] =>
    people.map((person) => ({
      key: person.eventId,
      name: person.person?.fullName ?? null,
      unnamed: t('names.unnamed'),
      details: [
        names.company(person.employerOrganisationId),
        person.deviceName ?? t('names.byHand'),
        t('names.since', { time: format.time(new Date(person.since)) }),
        ...(person.reason ? [person.reason] : []),
      ],
    }));
}
