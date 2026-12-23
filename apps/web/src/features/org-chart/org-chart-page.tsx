import './locale-types';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, Heading, PageHeader, Skeleton } from '../../components/ui';
import { useProjectId } from '../../shell/use-project-id';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
import { ChartDialog, type Asked } from './chart-dialog';
import { ChartTable } from './chart-table';
import { CompanyCard } from './company-card';
import { grouped } from './groups';
import { useChartChange, useOrgChart } from './org-chart-queries';

/** Who is who on the project: companies from the client down, their seats and the people in them. */
export function OrgChartPage() {
  const { t, i18n } = useTranslation('org-chart');
  const user = useSignedInUser();
  const projectId = useProjectId() ?? '';
  const chart = useOrgChart(user, projectId);
  const change = useChartChange(user, projectId);
  const [asked, setAsked] = useState<Asked>();
  const [isTable, setTable] = useState(false);
  const isArabic = i18n.resolvedLanguage === 'ar';
  useDocumentTitle(t('title'));

  const header = <PageHeader title={t('title')} description={t('description')} />;
  if (!chart.data) {
    return (
      <>
        {header}
        {chart.error ? (
          <ErrorState
            title={t('failed')}
            error={chart.error}
            onRetry={() => void chart.refetch()}
          />
        ) : (
          <Skeleton />
        )}
      </>
    );
  }

  const { companies, roles } = chart.data;
  return (
    <>
      {header}
      {change.isError && (
        <p role="alert" className="mb-4 text-sm text-critical">
          {t('changeFailed')}
        </p>
      )}
      {companies.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <>
          <Button
            variant="secondary"
            className="mb-4"
            onClick={() => {
              setTable((shown) => !shown);
            }}
          >
            {isTable ? t('asChart') : t('asTable')}
          </Button>
          {isTable ? (
            <ChartTable companies={companies} isArabic={isArabic} />
          ) : (
            <div className="flex flex-col gap-8">
              {grouped(companies).map(({ group, companies: members }) => (
                // The level's name stands beside its companies, so the page reads as a chart.
                <section
                  key={group}
                  aria-labelledby={`org-${group}`}
                  className="grid gap-3 border-t border-divider pt-4 lg:grid-cols-[11rem_1fr] lg:gap-6"
                >
                  <Heading level={2} id={`org-${group}`}>
                    {t(`group.${group}`)}
                  </Heading>
                  <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                    {members.map((company) => (
                      <li key={company.participantId}>
                        <CompanyCard company={company} isArabic={isArabic} onAsk={setAsked} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
      {asked && (
        <ChartDialog
          asked={asked}
          roles={roles}
          isArabic={isArabic}
          isSaving={change.isPending}
          onClose={() => {
            setAsked(undefined);
          }}
          onSave={(wanted) => {
            change.mutate(wanted, {
              onSettled: () => {
                setAsked(undefined);
              },
            });
          }}
        />
      )}
    </>
  );
}
