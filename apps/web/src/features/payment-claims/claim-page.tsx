import type { PaymentClaimDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Card, ErrorState, Heading, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { AmountCard } from './amount-card';
import { ClaimActions } from './claim-actions';
import { companyName, Delay, StageBadge, useDay, useHolderName } from './claim-text';
import { REGISTER_PATH } from './paths';
import { useClaim } from './queries';

/** One claim: where it stands, whose turn it is, every step, and what the caller may do. */
export function ClaimPage() {
  const projectId = useProjectId() ?? '';
  const { claimId = '' }: { claimId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useClaim(user, projectId, claimId);
  const { t } = useTranslation('payment-claims');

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

function Claim({
  projectId,
  claim,
}: {
  readonly projectId: string;
  readonly claim: PaymentClaimDetail;
}) {
  const { t, i18n } = useTranslation('payment-claims');
  const day = useDay();
  const holderName = useHolderName();
  const title = t('claimRef', { contract: claim.contractReference, number: claim.claimNo });
  useDocumentTitle(title);

  const facts: readonly (readonly [string, string])[] = [
    [t('column.contractor'), companyName(claim.contractor, i18n.resolvedLanguage)],
    [t('column.period'), t('period', { from: day(claim.periodFrom), to: day(claim.periodTo) })],
    [t('column.due'), claim.dueOn === null ? '–' : day(claim.dueOn)],
    ...(claim.paidOn === null ? [] : [[t('paidOn'), day(claim.paidOn)] as const]),
  ];

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: title },
        ]}
        mark={<StageBadge stage={claim.stage} />}
        actions={<ClaimActions projectId={projectId} claim={claim} />}
      />
      {/* Whose turn it is and how late, before anything else. */}
      <p className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        {claim.holder !== null && (
          <span className="font-medium">{t('with', { company: holderName(claim.holder) })}</span>
        )}
        <Delay days={claim.daysLate} />
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Steps claim={claim} />
        <div className="flex min-w-0 flex-col gap-4">
          <AmountCard projectId={projectId} claimId={claim.id} />
          <Card>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {facts.map(([term, value]) => (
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

function Steps({ claim }: { readonly claim: PaymentClaimDetail }) {
  const { t, i18n } = useTranslation('payment-claims');
  const format = useFormatters();
  const day = useDay();
  return (
    <Card className="flex min-w-0 flex-col gap-3">
      <Heading level={2} className="text-lg">
        {t('history')}
      </Heading>
      <ol className="flex flex-col divide-y divide-divider">
        {claim.steps.map((step) => (
          <li key={step.seq} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
            <p className="font-medium">
              {t(`step.${step.kind}`)}
              {step.dueOn !== null && ` · ${t('dueDay', { day: day(step.dueOn) })}`}
            </p>
            <p className="text-sm text-text-muted">
              <bdi>{companyName(step, i18n.resolvedLanguage)}</bdi>
              {/* The server tells a person's name to their own company only. */}
              {step.userName !== null && (
                <>
                  {' · '}
                  <bdi>{step.userName}</bdi>
                </>
              )}
              {' · '}
              <bdi>{format.dateTime(new Date(step.at))}</bdi>
            </p>
            {step.note !== null && (
              <p dir="auto" className="whitespace-pre-wrap">
                {step.note}
              </p>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
