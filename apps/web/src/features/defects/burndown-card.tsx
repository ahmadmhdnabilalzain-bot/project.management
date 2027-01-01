import { useTranslation } from 'react-i18next';
import { Card, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useBurndown } from './snag-queries';

/** The last days of a round that are worth a glance. */
const DAYS_SHOWN = 14;

/** Open snags of a round day by day: a table, so that it is read as well as seen. */
export function BurndownCard({
  projectId,
  snagListId,
}: {
  readonly projectId: string;
  readonly snagListId: string;
}) {
  const { t } = useTranslation('defects');
  const format = useFormatters();
  const burndown = useBurndown(useSignedInUser(), projectId, snagListId);
  const days = burndown.data?.days.slice(-DAYS_SHOWN) ?? [];
  const most = Math.max(1, ...days.map((day) => day.open));

  return (
    <Card title={t('burndown.title')} className="mb-4">
      {burndown.isPending && <Skeleton />}
      {burndown.error && !burndown.data && (
        <ErrorState
          title={t('burndown.loadFailed')}
          error={burndown.error}
          onRetry={() => void burndown.refetch()}
          headingLevel={3}
        />
      )}
      {burndown.data && days.length === 0 && (
        <p className="text-text-muted">{t('burndown.none')}</p>
      )}
      {days.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th scope="col" className="text-start font-medium">
                {t('burndown.day')}
              </th>
              <th scope="col" className="text-start font-medium">
                {t('burndown.open')}
              </th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.day}>
                <th scope="row" className="w-32 text-start font-normal">
                  {format.date(new Date(day.day))}
                </th>
                <td>
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-2 rounded-full bg-accent"
                      style={{ inlineSize: `${String((day.open / most) * 100)}%` }}
                    />
                    <span>{day.open}</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
