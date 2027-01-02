import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { RECORD_PATH, REGISTER_PATH } from './paths';
import { FORM_PERMISSIONS } from './permissions';
import { useChoices, useStart } from './queries';
import { useWords } from './words';

/** Which form to fill in. Choosing one starts a draft and opens it. */
export function NewFormPage() {
  const { t } = useTranslation('forms');
  useDocumentTitle(t('new.title'));
  const words = useWords();
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const navigate = useNavigate();
  const choices = useChoices(user, projectId);
  const start = useStart(user, projectId);

  const open = (versionId: string) => {
    start.mutate(versionId, {
      onSuccess: ({ id }) => {
        void navigate({ to: RECORD_PATH, params: { projectId, submissionId: id } });
      },
    });
  };

  return (
    <>
      <PageHeader
        title={t('new.title')}
        {...(can(FORM_PERMISSIONS.view) && {
          breadcrumbs: [
            { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
            { label: t('new.title') },
          ],
        })}
      />
      {start.error && <ErrorState title={t('new.failed')} error={start.error} className="mb-4" />}
      {choices.error ? (
        <ErrorState
          title={t('new.errorTitle')}
          error={choices.error}
          onRetry={() => void choices.refetch()}
        />
      ) : !choices.data ? (
        <Skeleton className="h-64" />
      ) : choices.data.items.length === 0 ? (
        <EmptyState headingLevel={2} title={t('new.none')} description={t('new.noneBody')} />
      ) : (
        <ul className="flex max-w-3xl flex-col gap-2">
          {choices.data.items.map((choice) => (
            <li key={choice.versionId}>
              <Button
                variant="secondary"
                className="w-full justify-start py-3 text-start"
                isLoading={start.isPending && start.variables === choice.versionId}
                disabled={start.isPending}
                onClick={() => {
                  open(choice.versionId);
                }}
              >
                {words(choice.title)}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
