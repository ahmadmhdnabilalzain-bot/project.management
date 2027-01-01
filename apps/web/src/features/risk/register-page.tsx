import type { RiskList } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyName } from './company-name';
import { RISK_PATH } from './paths';
import { useRiskRegister } from './queries';
import { ScoreBadge, StatusBadge } from './risk-badges';
import { CreateRiskDialog } from './risk-dialogs';

type Risk = RiskList['items'][number];

/** The risks of the reader's company, and those another company chose to show them. */
export function RegisterPage() {
  const { t } = useTranslation('risks');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const register = useRiskRegister(useSignedInUser(), projectId);
  const navigate = useNavigate();
  const [isCreating, setCreating] = useState(false);
  const create = register.data?.canCreate && (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      {t('new')}
    </Button>
  );

  return (
    <>
      <PageHeader title={t('title')} description={t('register.intro')} actions={create} />
      {register.error ? (
        <ErrorState
          title={t('register.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      ) : null}
      {(!register.error || register.data) && (
        <RiskTable
          projectId={projectId}
          risks={register.data?.items ?? []}
          isLoading={register.isPending}
        />
      )}
      {register.data?.truncated && (
        <p role="status" className="mt-2 text-sm text-text-muted">
          {t('register.truncated', { count: register.data.items.length })}
        </p>
      )}
      {isCreating && (
        <CreateRiskDialog
          projectId={projectId}
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(risk) => {
            void navigate({ to: RISK_PATH, params: { projectId, riskId: risk.id } });
          }}
        />
      )}
    </>
  );
}

/** A table from tablet width up; on a phone a list with the same facts. */
function RiskTable({
  projectId,
  risks,
  isLoading,
}: {
  readonly projectId: string;
  readonly risks: readonly Risk[];
  readonly isLoading: boolean;
}) {
  const { t } = useTranslation('risks');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const companyName = useCompanyName();
  const empty = (
    <EmptyState
      headingLevel={2}
      title={t('register.emptyTitle')}
      description={t('register.emptyBody')}
    />
  );
  const title = (risk: Risk) => (
    <Link
      to={RISK_PATH}
      params={{ projectId, riskId: risk.id }}
      className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{risk.title}</bdi>
    </Link>
  );
  const owner = (risk: Risk) =>
    risk.own ? t('register.yours', { number: risk.riskNo }) : <bdi>{companyName(risk.owner)}</bdi>;

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (risks.length === 0) return empty;
    return (
      <ul
        aria-label={t('register.caption')}
        className="overflow-hidden rounded-card border border-card-line bg-surface"
      >
        {risks.map((risk) => (
          <li key={risk.id} className="border-b border-divider p-3 last:border-b-0">
            {title(risk)}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <ScoreBadge score={risk.score} />
              <StatusBadge status={risk.status} />
              <span className="text-sm text-text-muted">{t(`category.${risk.category}`)}</span>
              <span className="text-sm text-text-muted">{owner(risk)}</span>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const columns: readonly DataTableColumn<Risk>[] = [
    { key: 'title', header: t('field.title'), cell: title },
    { key: 'category', header: t('field.category'), cell: (r) => t(`category.${r.category}`) },
    { key: 'score', header: t('field.score'), cell: (r) => <ScoreBadge score={r.score} /> },
    { key: 'status', header: t('field.status'), cell: (r) => <StatusBadge status={r.status} /> },
    { key: 'owner', header: t('register.owner'), cell: owner },
  ];
  return (
    <DataTable
      caption={t('register.caption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={risks}
      getRowId={(risk) => risk.id}
      isLoading={isLoading}
      emptyState={empty}
    />
  );
}
