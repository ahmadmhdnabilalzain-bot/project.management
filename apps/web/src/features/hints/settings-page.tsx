import { useTranslation } from 'react-i18next';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
import { useRegisteredProjects } from '../setup/queries';
import { ChecksCard } from './checks-card';
import { InstallationSettings } from './installation-settings';
import { ProjectSwitch } from './project-switch';
import { useHintSettings } from './settings-queries';

export function HintSettingsPage() {
  const { t } = useTranslation('hints');
  useDocumentTitle(t('settings.title'));
  const mayEdit = useCompanyCan()('hint_settings:edit');
  const user = useSignedInUser();
  const settings = useHintSettings(user);
  const projects = useRegisteredProjects(user);
  const isLocked = settings.data?.governmentLocked === true;

  return (
    <>
      <PageHeader title={t('settings.title')} isMain />
      {settings.error && settings.data === undefined ? (
        <ErrorState
          title={t('failed')}
          error={settings.error}
          onRetry={() => void settings.refetch()}
        />
      ) : settings.data === undefined ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-6">
          <InstallationSettings
            // A saved change, or someone else's, starts the form again from what is stored.
            key={settings.data.rowVersion}
            settings={settings.data}
            mayEdit={mayEdit}
          />
          <ChecksCard mayEdit={mayEdit} />
          <Card title={t('settings.projects')}>
            <p className="mb-2 text-sm text-text-muted">{t('settings.projectsNext')}</p>
            {projects.error && projects.data === undefined && (
              <ErrorState
                title={t('failed')}
                error={projects.error}
                headingLevel={3}
                onRetry={() => void projects.refetch()}
              />
            )}
            {projects.data?.length === 0 && (
              <EmptyState title={t('settings.noProjects')} headingLevel={3} />
            )}
            <ul>
              {projects.data?.map((project) => (
                <ProjectSwitch
                  key={project.id}
                  projectId={project.id}
                  name={project.name}
                  mayEdit={mayEdit && !isLocked}
                />
              ))}
            </ul>
          </Card>
        </div>
      )}
    </>
  );
}
