import type { DashboardWidget } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrentProject } from '../../app/current-project';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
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
  if (!dashboard.data) {
    return (
      <ErrorState
        title={t('board.failed')}
        error={dashboard.error}
        onRetry={() => void dashboard.refetch()}
      />
    );
  }
  const { widgets } = dashboard.data;
  if (widgets.length === 0) {
    return <EmptyState title={t('board.emptyTitle')} description={t('board.emptyBody')} />;
  }
  const built = widgets.filter((widget) => widget.status === 'ready');
  const notBuilt = widgets.filter((widget) => widget.status === 'not_built');
  return (
    <div className="flex flex-col gap-10">
      <div className="grid items-start gap-8 xl:grid-cols-2">
        {built.map((widget) => {
          const { id } = widget;
          return isWorkList(id) ? (
            <WorkListWidgetCard key={id} widget={{ ...widget, id }} projectId={projectId} />
          ) : (
            <UnknownWidget key={id} widget={widget} />
          );
        })}
      </div>
      {notBuilt.length > 0 && <NotBuilt widgets={notBuilt} />}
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

/** One quiet index, not a wall of empty boxes, and never a figure. */
function NotBuilt({ widgets }: { readonly widgets: readonly DashboardWidget[] }) {
  const { t } = useTranslation('dashboard');
  const language = useLanguage();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-lg">
        {t('board.notBuiltTitle')}
      </h2>
      <p className="text-sm text-text-muted">{t('board.notBuiltBody')}</p>
      <ul className="grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
        {widgets.map((widget) => (
          <li key={widget.id} className="border-b border-divider py-3 text-text-muted">
            {widget.title[language]}
          </li>
        ))}
      </ul>
    </section>
  );
}
