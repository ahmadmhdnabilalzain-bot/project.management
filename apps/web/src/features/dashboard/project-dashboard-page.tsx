import type { DashboardWidget } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { useCurrentProject } from '../../app/current-project';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
import { briefCardOf } from './brief-widgets';
import { isRegisterWidget, RegisterWidgetCard } from './register-widget-card';
import { useDashboard } from './widget-queries';
import { isWorkList, WorkListWidgetCard } from './work-list-widget';

/** The landing page of a party on a project: the widgets the server offers this person. */
export function ProjectDashboardPage() {
  const { t } = useTranslation('dashboard');
  const { project } = useCurrentProject();
  const user = useSignedInUser();
  useDocumentTitle(t('board.title'));
  // The layout above renders this page only once the project has arrived.
  if (!project) return null;

  return (
    <>
      <PageHeader isMain title={t('board.title')} description={t('board.intro')} />
      <Widgets scope={user} projectId={project.projectId} />
    </>
  );
}

function Widgets({
  scope,
  projectId,
}: {
  readonly scope: ReturnType<typeof useSignedInUser>;
  readonly projectId: string;
}) {
  const { t } = useTranslation('dashboard');
  const dashboard = useDashboard(scope, projectId);

  if (dashboard.isPending) return <Skeleton />;
  // A role without the dashboard that typed the address: trying again would change nothing.
  if (dashboard.error instanceof ApiError && dashboard.error.status === 403) {
    return <EmptyState title={t('board.noAccessTitle')} description={t('board.noAccessBody')} />;
  }
  if (!dashboard.data) {
    return (
      <ErrorState
        title={t('board.failed')}
        error={dashboard.error}
        onRetry={() => void dashboard.refetch()}
      />
    );
  }
  // A widget without a source is not shown to anybody: no empty box, and never an example figure.
  const built = dashboard.data.widgets.filter((widget) => widget.status === 'ready');
  if (built.length === 0) {
    return <EmptyState title={t('board.emptyTitle')} description={t('board.emptyBody')} />;
  }
  return (
    <div className="grid items-start gap-8 xl:grid-cols-2">
      {built.map((widget) => {
        const { id } = widget;
        if (isWorkList(id)) {
          return <WorkListWidgetCard key={id} widget={{ ...widget, id }} projectId={projectId} />;
        }
        if (isRegisterWidget(id)) {
          return <RegisterWidgetCard key={id} widget={{ ...widget, id }} projectId={projectId} />;
        }
        const BriefCard = briefCardOf(id);
        if (BriefCard) return <BriefCard key={id} widget={widget} projectId={projectId} />;
        return <UnknownWidget key={id} widget={widget} />;
      })}
    </div>
  );
}

/** A server newer than this page: the widget is named rather than left out in silence. */
function UnknownWidget({ widget }: { readonly widget: DashboardWidget }) {
  const { t } = useTranslation('dashboard');
  const language = useLanguage();
  return (
    <Card title={widget.title[language]}>
      <p className="text-text-muted">{t('board.reload')}</p>
    </Card>
  );
}
