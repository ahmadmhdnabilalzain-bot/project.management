import type { Project } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { ProjectDialog } from './project-dialog';
import { useCompanies, useRegisteredProjects } from './queries';
import { SetupTabs } from './setup-tabs';
import { NotFoundPage } from '../../routes/not-found-page';

export function ProjectsPage() {
  const { t } = useTranslation('setup');
  const can = useCompanyCan();
  const user = useSignedInUser();
  const projects = useRegisteredProjects(user);
  useRefusableTitle(t('projects.title'), projects.error);
  const companies = useCompanies(user);
  const [isAdding, setAdding] = useState(false);
  const host = companies.data?.find((company) => company.isHost);

  const columns: readonly DataTableColumn<Project>[] = [
    {
      key: 'name',
      header: t('projects.name'),
      cell: (project) => (
        <Link to={`/set-up/projects/${project.id}`} className="underline">
          <bdi>{project.name}</bdi>
        </Link>
      ),
    },
    {
      key: 'code',
      header: t('projects.code'),
      cell: (project) => <bdi dir="ltr">{project.code}</bdi>,
    },
  ];

  if (isRefusal(projects.error)) return <NotFoundPage />;

  return (
    <>
      <SetupTabs />
      <PageHeader
        title={t('projects.title')}
        isMain
        actions={
          can('project:create') && (
            <Button
              disabled={host === undefined}
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('projects.add')}
            </Button>
          )
        }
      />
      {can('project:create') && companies.error && companies.data === undefined && (
        <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />
      )}
      {projects.error && projects.data === undefined ? (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      ) : (
        <DataTable
          caption={t('projects.caption')}
          isCaptionHidden
          columns={columns}
          rows={projects.data ?? []}
          getRowId={(project) => project.id}
          isLoading={projects.isPending}
          emptyState={<EmptyState title={t('projects.empty')} headingLevel={2} />}
        />
      )}
      {isAdding && (
        <ProjectDialog
          host={host}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </>
  );
}
