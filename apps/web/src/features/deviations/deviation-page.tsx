import type { DeviationDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useTitleOf } from '../variations/variation-text';
import { CostCard } from './cost-card';
import { DecisionCard } from './decision-card';
import { DeviationActions } from './deviation-actions';
import { DeviationStatusBadge } from './deviation-text';
import './locale-types';
import { REGISTER_PATH } from './paths';
import { useDeviation } from './queries';

/** One deviation: where it stands, what departs, its cost for those who may read it. */
export function DeviationPage() {
  const projectId = useProjectId() ?? '';
  const { deviationId = '' }: { deviationId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useDeviation(user, projectId, deviationId);
  const { t } = useTranslation('deviations');

  if (data) return <Deviation projectId={projectId} deviation={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

function Deviation({
  projectId,
  deviation,
}: {
  readonly projectId: string;
  readonly deviation: DeviationDetail;
}) {
  const { t } = useTranslation('deviations');
  const titleOf = useTitleOf();
  const title = titleOf(deviation);
  useDocumentTitle(title);
  const owner = deviation.ownerApprovalRequired;
  const details: readonly (readonly [string, string])[] = [
    [t('column.source'), t(`source.${deviation.sourceKind}`)],
    [t('field.category'), t(`category.${deviation.category}`)],
    [t('column.severity'), t(`severity.${deviation.severity}`)],
    ...(deviation.specSectionRef === null
      ? []
      : [[t('field.clause'), deviation.specSectionRef] as const]),
    ...(deviation.disciplineCode === null
      ? []
      : [[t('field.discipline'), deviation.disciplineCode] as const]),
    ...(owner === null ? [] : [[t('owner.title'), t(owner ? 'owner.yes' : 'owner.no')] as const]),
  ];

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: deviation.ref ?? t('noRef') },
        ]}
        mark={<DeviationStatusBadge status={deviation.status} />}
        actions={<DeviationActions projectId={projectId} deviation={deviation} />}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <DecisionCard projectId={projectId} deviation={deviation} />
          <Card title={t('field.description')}>
            <p dir="auto" lang={deviation.lang} className="whitespace-pre-wrap">
              {deviation.description === '' ? '–' : deviation.description}
            </p>
            {deviation.affectsAuthorityApproval && (
              <p className="mt-2 font-medium">{t('field.affects')}</p>
            )}
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <CostCard projectId={projectId} deviation={deviation} />
          <Card title={t('details')}>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {details.map(([term, value]) => (
                <div key={term} className="contents">
                  <dt className="text-sm text-text-muted">{term}</dt>
                  <dd>
                    <bdi>{value}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
