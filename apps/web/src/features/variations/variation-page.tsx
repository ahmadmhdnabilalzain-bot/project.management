import type { VariationDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { DecisionCard } from './decision-card';
import './locale-types';
import { REGISTER_PATH } from './paths';
import { PriceCard } from './price-card';
import { useVariation } from './queries';
import { VariationActions } from './variation-actions';
import { StatusBadge, useTitleOf } from './variation-text';

/** One variation: where it stands, what it says, its price for those who may read it. */
export function VariationPage() {
  const projectId = useProjectId() ?? '';
  const { variationId = '' }: { variationId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useVariation(user, projectId, variationId);
  const { t } = useTranslation('variations');

  if (data) return <Variation projectId={projectId} variation={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

function Variation({
  projectId,
  variation,
}: {
  readonly projectId: string;
  readonly variation: VariationDetail;
}) {
  const { t } = useTranslation('variations');
  const format = useFormatters();
  const titleOf = useTitleOf();
  const title = titleOf(variation);
  useDocumentTitle(title);
  const day = (iso: string) => format.date(new Date(iso));
  const warning = variation.earlyWarning;
  const details: readonly (readonly [string, string])[] = [
    [t('column.cause'), t(`cause.${variation.cause}`)],
    ...(variation.timeEffectDaysClaimed === null
      ? []
      : [[t('column.days'), format.number(variation.timeEffectDaysClaimed)] as const]),
    ...(variation.disciplineCode === null
      ? []
      : [[t('field.discipline'), variation.disciplineCode] as const]),
  ];
  const list = (rows: readonly (readonly [string, string])[]) => (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-sm text-text-muted">{term}</dt>
          <dd>
            <bdi>{value}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: variation.ref ?? t('noRef') },
        ]}
        mark={<StatusBadge status={variation.status} />}
        actions={<VariationActions projectId={projectId} variation={variation} />}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <DecisionCard projectId={projectId} variation={variation} />
          <Card title={t('description')}>
            <p dir="auto" lang={variation.lang} className="whitespace-pre-wrap">
              {variation.description === '' ? '–' : variation.description}
            </p>
            {variation.affectsCompletion && <p className="mt-2 font-medium">{t('affectsYes')}</p>}
          </Card>
          {warning !== null && (
            <Card title={t('earlyWarning')}>
              {list([
                [t('aware'), day(warning.awarenessDate)],
                [t('served'), day(warning.servedOn)],
                [t('servedTo'), t(`recipient.${warning.servedTo}`)],
              ])}
            </Card>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <PriceCard projectId={projectId} variation={variation} />
          <Card title={t('details')}>{list(details)}</Card>
        </div>
      </div>
    </>
  );
}
