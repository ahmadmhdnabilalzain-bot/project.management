import type { RiskDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useCompanyName } from './company-name';
import { CostCard } from './cost-card';
import { REGISTER_PATH } from './paths';
import { useReopenRisk, useRisk, useRiskRegister } from './queries';
import { ScoreBadge, StatusBadge } from './risk-badges';
import { CloseRiskDialog, EditRiskDialog, ShareRiskDialog } from './risk-dialogs';

export function RiskPage() {
  const projectId = useProjectId() ?? '';
  const { riskId = '' }: { riskId?: string } = useParams({ strict: false });
  const { data, error, refetch } = useRisk(useSignedInUser(), projectId, riskId);
  const { t } = useTranslation('risks');

  if (data) return <RiskRecord key={data.id} projectId={projectId} risk={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState title={t('detail.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  return <Skeleton />;
}

type Open = 'edit' | 'close' | 'share' | undefined;

function RiskRecord({
  projectId,
  risk,
}: {
  readonly projectId: string;
  readonly risk: RiskDetail;
}) {
  const { t } = useTranslation('risks');
  const format = useFormatters();
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const register = useRiskRegister(user, projectId);
  const reopen = useReopenRisk(user, projectId, risk.id);
  const [open, setOpen] = useState<Open>();
  useDocumentTitle(risk.title);
  const isOpen = risk.status === 'open';
  const done = () => {
    setOpen(undefined);
  };
  const facts = [
    { label: t('field.category'), value: t(`category.${risk.category}`) },
    { label: t('field.probability'), value: format.number(risk.probability) },
    { label: t('field.impact'), value: format.number(risk.impact) },
    risk.reviewOn && { label: t('field.reviewOn'), value: format.date(new Date(risk.reviewOn)) },
    risk.closedOn && { label: t('field.closedOn'), value: format.date(new Date(risk.closedOn)) },
    { label: t('register.owner'), value: <bdi>{companyName(risk.owner)}</bdi> },
  ].filter((entry) => !!entry);
  const texts = [
    { label: t('field.description'), text: risk.description },
    { label: t('field.mitigation'), text: risk.mitigation },
    { label: t('field.closeNote'), text: risk.closeNote },
  ];

  const actions = (
    <>
      {risk.canEdit && isOpen && (
        <Button
          variant="secondary"
          onClick={() => {
            setOpen('edit');
          }}
        >
          {t('detail.edit')}
        </Button>
      )}
      {risk.canClose && isOpen && (
        <Button
          variant="secondary"
          onClick={() => {
            setOpen('close');
          }}
        >
          {t('detail.close')}
        </Button>
      )}
      {risk.canClose && !isOpen && (
        <Button
          variant="secondary"
          isLoading={reopen.isPending}
          onClick={() => {
            reopen.mutate(risk.rowVersion);
          }}
        >
          {t('detail.reopen')}
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title={risk.title}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: t('detail.number', { number: risk.riskNo }) },
        ]}
        subtitle={
          <div className="flex flex-wrap gap-4">
            <ScoreBadge score={risk.score} />
            <StatusBadge status={risk.status} />
          </div>
        }
        actions={actions}
      />
      {reopen.error ? <CommandError error={reopen.error} /> : null}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('detail.about')}>
            <dl className="flex flex-col gap-3">
              {texts.map(
                ({ label, text }) =>
                  text && (
                    <div key={label}>
                      <dt className="text-sm text-text-muted">{label}</dt>
                      <dd dir="auto" className="whitespace-pre-wrap break-words">
                        {text}
                      </dd>
                    </div>
                  ),
              )}
            </dl>
            {texts.every(({ text }) => !text) && (
              <p className="text-text-muted">{t('detail.nothingMore')}</p>
            )}
          </Card>
          {risk.own && (
            <Card title={t('share.cardTitle')}>
              {risk.sharedWith.length === 0 ? (
                <p className="text-text-muted">{t('share.private')}</p>
              ) : (
                <ul className="divide-y divide-divider">
                  {risk.sharedWith.map((company) => (
                    <li key={company.organisationId} className="py-1.5">
                      <bdi>{companyName(company)}</bdi>
                    </li>
                  ))}
                </ul>
              )}
              {risk.canEdit && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  onClick={() => {
                    setOpen('share');
                  }}
                >
                  {t('share.change')}
                </Button>
              )}
            </Card>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <Card title={t('detail.title')}>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {facts.map(({ label, value }) => (
                <div key={label} className="contents">
                  <dt className="text-sm text-text-muted">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {risk.own && (
            <CostCard projectId={projectId} riskId={risk.id} canWrite={risk.canEdit && isOpen} />
          )}
        </div>
      </div>
      {open === 'edit' && <EditRiskDialog projectId={projectId} risk={risk} onClose={done} />}
      {open === 'close' && <CloseRiskDialog projectId={projectId} risk={risk} onClose={done} />}
      {open === 'share' && (
        <ShareRiskDialog
          projectId={projectId}
          risk={risk}
          companies={register.data?.shareableCompanies ?? []}
          onClose={done}
        />
      )}
    </>
  );
}
