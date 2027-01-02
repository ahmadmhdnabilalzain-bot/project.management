import type { EotClaimDetail } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { RECORD_PATH as VARIATION_PATH } from '../variations/paths';
import { useTitleOf } from '../variations/variation-text';
import { ClaimActions } from './claim-actions';
import { ClaimStatusBadge } from './claim-text';
import { DecisionCard } from './decision-card';
import './locale-types';
import { REGISTER_PATH } from './paths';
import { useClaim } from './queries';

/** One claim for time: where it stands, the days at each stage, its notice and its basis. */
export function ClaimPage() {
  const projectId = useProjectId() ?? '';
  const { eotClaimId = '' }: { eotClaimId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useClaim(user, projectId, eotClaimId);
  const { t } = useTranslation('eot');

  if (data) return <Claim projectId={projectId} claim={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

type Rows = readonly (readonly [string, string | null])[];

function Terms({ rows }: { readonly rows: Rows }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-sm text-text-muted">{term}</dt>
          <dd>{value === null ? '–' : <bdi>{value}</bdi>}</dd>
        </div>
      ))}
    </dl>
  );
}

function Claim({
  projectId,
  claim,
}: {
  readonly projectId: string;
  readonly claim: EotClaimDetail;
}) {
  const { t } = useTranslation('eot');
  const format = useFormatters();
  const titleOf = useTitleOf();
  const title = titleOf(claim);
  useDocumentTitle(title);
  const days = (value: number | null) => (value === null ? null : format.number(value));
  const cause =
    claim.neutralCause === null
      ? t(`cause.${claim.causeParty}`)
      : t(`neutral.${claim.neutralCause}`);

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: claim.ref ?? t('noRef') },
        ]}
        mark={<ClaimStatusBadge status={claim.status} />}
        actions={<ClaimActions projectId={projectId} claim={claim} />}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <DecisionCard projectId={projectId} claim={claim} />
          <Card title={t('days')}>
            <Terms
              rows={[
                [t('field.daysClaimed'), days(claim.daysClaimed)],
                [t('field.daysDetermined'), days(claim.daysDetermined)],
                [t('field.daysAccepted'), days(claim.daysAccepted)],
              ]}
            />
            {claim.hasCost && <p className="mt-3 text-text-muted">{t('hasCost')}</p>}
          </Card>
          {claim.variationLinks.length > 0 && (
            <Card title={t('variations')}>
              <ul>
                {claim.variationLinks.map((link) => (
                  <li key={link.variationId}>
                    <Link
                      to={VARIATION_PATH}
                      params={{ projectId, variationId: link.variationId }}
                      className="inline-flex min-h-11 items-center text-accent-text underline-offset-4 hover:underline"
                    >
                      {t(`relation.${link.relation}`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('details')}>
            <Terms
              rows={[
                [t('column.cause'), cause],
                [t('field.entitlement'), claim.entitlementClauseRef],
                [t('field.climatic'), claim.climaticDataRef],
              ]}
            />
          </Card>
          <Card title={t('notice')}>
            {claim.noticeServedOn === null ? (
              <p className="text-text-muted">{t('noNotice')}</p>
            ) : (
              <Terms
                rows={[
                  [
                    t('field.noticeOn'),
                    format.date(new Date(`${claim.noticeServedOn}T00:00:00.000Z`)),
                  ],
                  [
                    t('field.noticeTo'),
                    claim.noticeServedTo === null ? null : t(`recipient.${claim.noticeServedTo}`),
                  ],
                  [t('field.noticeClause'), claim.noticeClauseRef],
                ]}
              />
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
