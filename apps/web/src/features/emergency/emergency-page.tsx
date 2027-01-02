import './locale-types';
import { EMERGENCY_KINDS } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useCurrentProject } from '../../app/current-project';
import { useSignedInUser } from '../auth/session-context';
import { ApiError } from '../../api/errors';
import { type Asked, refreshed } from './asked';
import { EmergencyList } from './emergency-list';
import { PlanSummary } from './plan-summary';
import { Poster } from './poster';
import { ProblemText } from './problem-text';
import { useEmergencyPlan, usePosterPrint, useTreeChange } from './queries';
import { Services } from './services';
import { TreeDialog } from './tree-dialog';

/** Who to call on this site, in what order, for each kind of emergency. */
export function EmergencyPage() {
  const { t, i18n } = useTranslation('emergency');
  const user = useSignedInUser();
  const projectId = useProjectId() ?? '';
  const tree = useEmergencyPlan(user, projectId);
  const change = useTreeChange(user, projectId);
  const print = usePosterPrint(user, projectId);
  const projectName = useCurrentProject().project?.name ?? '';
  const [asked, setAsked] = useState<Asked>();
  const isArabic = i18n.resolvedLanguage === 'ar';
  useDocumentTitle(t('title'));

  const view = tree.data;
  const plan = view?.plan ?? null;
  const header = (
    <PageHeader
      title={t('title')}
      description={t('description')}
      actions={
        plan && (
          <Button
            variant="secondary"
            disabled={print.isPending}
            onClick={() => {
              print.mutate();
            }}
          >
            {t('print')}
          </Button>
        )
      }
    />
  );
  if (!view) {
    return (
      <>
        {header}
        {tree.error ? (
          <ErrorState title={t('failed')} error={tree.error} onRetry={() => void tree.refetch()} />
        ) : (
          <Skeleton />
        )}
      </>
    );
  }
  // A failure inside a dialog is told there, not a second time behind it.
  const failure = asked === undefined && <ProblemText error={change.error} />;
  const close = () => {
    setAsked(undefined);
    change.reset();
  };

  return (
    <>
      {header}
      {failure}
      <ProblemText error={print.error} />
      {!plan ? (
        <>
          <EmptyState title={t('notSetUp')} description={t('notSetUpHint')} />
          {view.mayEdit && (
            <Button
              className="mt-3"
              disabled={change.isPending}
              onClick={() => {
                change.mutate({ kind: 'setUp' });
              }}
            >
              {t('setUp')}
            </Button>
          )}
        </>
      ) : (
        <div className="print:hidden">
          <PlanSummary
            plan={plan}
            mayEdit={view.mayEdit}
            isArabic={isArabic}
            isSaving={change.isPending}
            onConfirm={() => {
              change.mutate({ kind: 'confirm' });
            }}
            onEditSite={() => {
              setAsked({ kind: 'site', plan });
            }}
          />
          <div className="grid items-stretch gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {EMERGENCY_KINDS.map((kind) => (
              <EmergencyList
                key={kind}
                kind={kind}
                view={view}
                isArabic={isArabic}
                isSaving={change.isPending}
                onAsk={setAsked}
                onMove={(entryIds) => {
                  change.mutate({ kind: 'reorder', emergencyKind: kind, entryIds });
                }}
              />
            ))}
            <Services view={view} isArabic={isArabic} onAsk={setAsked} />
          </div>
        </div>
      )}
      {/* Without one line there is nothing for a wall, however the page is printed. */}
      {plan && view.entries.some(({ status }) => status === 'active') && (
        <Poster view={view} plan={plan} projectName={projectName} />
      )}
      {asked && (
        <TreeDialog
          asked={asked}
          view={view}
          isArabic={isArabic}
          isSaving={change.isPending}
          error={change.error}
          onClose={close}
          onSave={(wanted) => {
            change.mutate(wanted, {
              onSuccess: close,
              onError: (error) => {
                if (!(error instanceof ApiError) || error.code !== 'STALE_VERSION') return;
                void tree.refetch().then(({ data }) => {
                  if (data) setAsked((open) => open && refreshed(open, data));
                });
              },
            });
          }}
        />
      )}
    </>
  );
}
