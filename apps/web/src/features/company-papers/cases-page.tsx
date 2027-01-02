import { PRO_CASE_STATUSES, type ProCaseStatus } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { companyNameOf, isOverdue, STATUS_TONE } from './case-words';
import { ShowMore, Stack } from './parts';
import { CASE_PATH } from './paths';
import { useProCases } from './pro-case-queries';
import { useCompany } from './queries';
import { useTypeWords } from './words';

export function CasesPage() {
  const { may } = useCompany();
  return may('pro_case:view') ? <Cases /> : <NotFoundPage />;
}

function Cases() {
  const { t } = useTranslation('company-papers');
  useDocumentTitle(t('cases.title'));
  const [status, setStatus] = useState<ProCaseStatus | ''>('');
  const cases = useProCases(status);
  const words = useTypeWords();
  return (
    <Stack>
      <PageHeader isMain title={t('cases.title')} description={t('cases.description')} />
      <div className="max-w-xs">
        <Select
          label={t('cases.filter')}
          placeholder={t('cases.all')}
          value={status}
          options={PRO_CASE_STATUSES.map((each) => ({
            value: each,
            label: t(`cases.status.${each}`),
          }))}
          onChange={(event) => {
            setStatus(PRO_CASE_STATUSES.find((each) => each === event.target.value) ?? '');
          }}
        />
      </div>
      {cases.isPending ? (
        <Skeleton />
      ) : cases.data === undefined ? (
        <ErrorState
          title={t('loadFailed')}
          error={cases.error}
          onRetry={() => void cases.refetch()}
        />
      ) : cases.rows.length === 0 ? (
        <EmptyState headingLevel={2} title={t('cases.empty')} />
      ) : (
        <>
          <DataTable
            caption={t('cases.title')}
            isCaptionHidden
            rows={cases.rows}
            getRowId={(found) => found.id}
            columns={[
              {
                key: 'whose',
                header: t('cases.whose'),
                cell: (found) => (
                  <>
                    <Link
                      to={CASE_PATH}
                      params={{ caseId: found.id }}
                      className="font-medium underline"
                    >
                      <bdi>{found.personName ?? companyNameOf(found, words.isArabic)}</bdi>
                    </Link>
                    {found.personName !== null && (
                      <bdi className="block text-xs text-text-muted">
                        {companyNameOf(found, words.isArabic)}
                      </bdi>
                    )}
                  </>
                ),
              },
              {
                key: 'action',
                header: t('cases.action'),
                cell: (found) => t(`cases.actions.${found.requestedAction}`),
              },
              {
                key: 'target',
                header: t('cases.target'),
                cell: (found) => (
                  <span className="flex flex-wrap items-center gap-2">
                    {words.day(found.targetDate)}
                    {isOverdue(found) && <Badge tone="danger">{t('cases.overdue')}</Badge>}
                  </span>
                ),
              },
              {
                key: 'status',
                header: t('paper.state'),
                cell: (found) => (
                  <Badge tone={STATUS_TONE[found.status]}>
                    {t(`cases.status.${found.status}`)}
                  </Badge>
                ),
              },
              {
                key: 'pro',
                header: t('cases.pro'),
                cell: (found) => <bdi>{found.assignedProName ?? t('cases.nobody')}</bdi>,
              },
            ]}
          />
          <ShowMore list={cases} />
        </>
      )}
    </Stack>
  );
}
