import type { AlertsWidget, HandoverWidget } from '@pm/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectScope } from '../../api/query-keys';
import { Badge, Card, ErrorState, Skeleton } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { BAND_TONE } from './band';
import { useProgressFormat } from './format';
import { useTile } from './oversight-queries';
import { isRefusal } from './refusal';

const SEVERITY_TONE = {
  watch: 'info',
  at_risk: 'warning',
  missed: 'danger',
} as const satisfies Record<AlertsWidget['items'][number]['severity'], string>;

/** A tile somebody may not see is no fault of the page: it is left out. */
function Tile<Data>({
  title,
  query,
  children,
}: {
  readonly title: string;
  readonly query: {
    readonly data: Data | null | undefined;
    readonly error: unknown;
    readonly refetch: () => unknown;
  };
  readonly children: (data: Data) => ReactNode;
}) {
  const { t } = useTranslation('progress');
  if (isRefusal(query.error) || query.data === null) return null;
  return (
    <Card title={title}>
      {query.data !== undefined ? (
        children(query.data)
      ) : query.error ? (
        <ErrorState
          title={t('oversight.failed')}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <Skeleton />
      )}
    </Card>
  );
}

function Countdown({ data }: { readonly data: HandoverWidget }) {
  const { t } = useTranslation('progress');
  const format = useProgressFormat();
  const { handover } = data;
  return (
    <div className="flex flex-col gap-1">
      {!data.handoverHidden &&
        (handover === null ? (
          <p className="text-xl">{t('oversight.dateNotSet')}</p>
        ) : handover.calendarDays === null ? (
          <p className="text-xl">
            {t('oversight.handedOver', { date: format.date(handover.certifiedDate ?? '') })}
          </p>
        ) : (
          <>
            <p className="flex flex-wrap items-baseline gap-2">
              <span className="text-3xl font-medium tabular-nums">
                {format.count(Math.abs(handover.calendarDays))}
              </span>
              <span>
                {t(handover.calendarDays < 0 ? 'oversight.daysOverdue' : 'oversight.daysLeft')}
              </span>
            </p>
            <p className="text-text-muted">
              {t('oversight.workingDays', { count: Math.abs(handover.workingDays ?? 0) })}
            </p>
            <p className="text-text-muted">
              {t('oversight.planned', { date: format.date(handover.plannedDate) })}
              {handover.forecastDate &&
                ` · ${t('oversight.forecast', { date: format.date(handover.forecastDate) })}`}
            </p>
          </>
        ))}
      <p className="flex flex-wrap items-center gap-2">
        {data.adherenceBp !== null && (
          <span>{t('oversight.adherence', { value: format.percent(data.adherenceBp) })}</span>
        )}
        {data.band && <Badge tone={BAND_TONE[data.band]}>{t(`band.${data.band}`)}</Badge>}
      </p>
    </div>
  );
}

function Alerts({ data }: { readonly data: AlertsWidget }) {
  const { t } = useTranslation('progress');
  const format = useProgressFormat();
  if (data.items.length === 0) return <p className="text-text-muted">{t('oversight.none')}</p>;
  return (
    <>
      <ul className="divide-y divide-divider">
        {data.items.map((alert) => (
          <li key={alert.id} className="py-2">
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone={SEVERITY_TONE[alert.severity]}>{t(`rule.${alert.ruleKey}`)}</Badge>
              <bdi className="font-medium">{alert.subjectName ?? t('wholeProject')}</bdi>
            </p>
            <p className="text-sm text-text-muted">
              {[
                alert.workingDaysLate !== undefined &&
                  t(
                    // Float used up is judged ahead of the finish date: the days are a forecast.
                    alert.ruleKey === 'activity.float_consumed'
                      ? 'oversight.forecastLate'
                      : 'oversight.late',
                    { count: alert.workingDaysLate },
                  ),
                alert.plannedDate &&
                  t('oversight.planned', { date: format.date(alert.plannedDate) }),
                alert.forecastDate &&
                  t('oversight.forecast', { date: format.date(alert.forecastDate) }),
                alert.company,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </li>
        ))}
      </ul>
      {data.hasMore && <p className="text-sm text-text-muted">{t('oversight.more')}</p>}
    </>
  );
}

/** W36 and W37 (design §7.1): how far the handover is, and what is running late. */
export function Oversight({
  user,
  projectId,
}: {
  readonly user: ProjectScope;
  readonly projectId: string;
}) {
  const { t } = useTranslation('progress');
  const may = useCan()('dashboard:view');
  const handover = useTile(user, projectId, 'W36', may);
  const alerts = useTile(user, projectId, 'W37', may);
  if (!may) return null;
  return (
    <div className="mb-6 grid gap-4 md:grid-cols-2">
      <Tile title={t('oversight.handover')} query={handover}>
        {(data) => <Countdown data={data} />}
      </Tile>
      <Tile title={t('oversight.alerts')} query={alerts}>
        {(data) => <Alerts data={data} />}
      </Tile>
    </div>
  );
}
