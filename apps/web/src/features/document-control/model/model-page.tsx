import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../../api/errors';
import { Button, buttonStyles, ErrorState, PageHeader, Skeleton } from '../../../components/ui';
import { NotFoundPage } from '../../../routes/not-found-page';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { useProjectId } from '../../../shell/use-project-id';
import { useSignedInUser } from '../../auth/session-context';
import { ModelViewer } from './model-viewer';
import { useModel } from './use-model';

/** The 3D model of one revision of a drawing. */
export function ModelPage() {
  const projectId = useProjectId() ?? '';
  const { drawingId = '', revisionId = '' }: { drawingId?: string; revisionId?: string } =
    useParams({ strict: false });
  const of = { projectId, drawingId, revisionId };
  const { model, error, refetch } = useModel(useSignedInUser(), of);
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('model.title'));

  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }

  return (
    <>
      <PageHeader
        title={t('model.title')}
        breadcrumbs={[
          { label: t('register.title'), to: `/projects/${projectId}/document-control` },
        ]}
        actions={
          <Link
            to="/projects/$projectId/document-control/drawings/$drawingId"
            params={{ projectId, drawingId }}
            search={{ rev: revisionId }}
            className={buttonStyles('secondary', 'sm')}
          >
            {t('model.back')}
          </Link>
        }
      />
      {error ? (
        <ErrorState title={t('model.errorTitle')} error={error} onRetry={() => void refetch()} />
      ) : model === undefined ? (
        <Skeleton />
      ) : model === null ? (
        <p>{t('model.none')}</p>
      ) : model.status === 'ready' && model.manifest ? (
        <ModelViewer key={revisionId} of={of} manifest={model.manifest} />
      ) : model.status === 'failed' ? (
        <p role="alert">{t('model.failed')}</p>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p role="status">{t('model.preparing')}</p>
          <Button variant="secondary" size="sm" onClick={() => void refetch()}>
            {t('model.checkAgain')}
          </Button>
        </div>
      )}
    </>
  );
}
