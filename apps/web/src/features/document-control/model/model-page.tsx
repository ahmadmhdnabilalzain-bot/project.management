import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useCan } from '../../../shell/permissions';
import { ApiError } from '../../../api/errors';
import { Button, buttonStyles, ErrorState, PageHeader, Skeleton } from '../../../components/ui';
import { NotFoundPage } from '../../../routes/not-found-page';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { useProjectId } from '../../../shell/use-project-id';
import { useSignedInUser } from '../../auth/session-context';
import { ModelViewer } from './model-viewer';
import { useModel, usePrepareAgain } from './use-model';

/** The 3D model of one revision of a drawing. */
export function ModelPage() {
  const projectId = useProjectId() ?? '';
  const { drawingId = '', revisionId = '' }: { drawingId?: string; revisionId?: string } =
    useParams({ strict: false });
  const of = { projectId, drawingId, revisionId };
  const user = useSignedInUser();
  const { model, error, refetch } = useModel(user, of);
  const again = usePrepareAgain(user, of);
  const { t } = useTranslation('document-control');
  const can = useCan();
  useDocumentTitle(t('model.title'));

  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }

  // The server says whose file it is; whether this person may add drawings is their own role.
  const prepareAgain =
    model?.mayPrepareAgain && can('drawing:create') ? (
      <Button
        variant="secondary"
        size="sm"
        disabled={again.isPending}
        onClick={() => {
          again.mutate();
        }}
      >
        {t('model.prepareAgain')}
      </Button>
    ) : null;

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
      {again.error && (
        <p role="alert" className="mb-3">
          {t('model.prepareAgainFailed')}
        </p>
      )}
      {error ? (
        <ErrorState title={t('model.errorTitle')} error={error} onRetry={() => void refetch()} />
      ) : model === undefined ? (
        <Skeleton />
      ) : model === null ? (
        <p>{t('model.none')}</p>
      ) : model.status === 'ready' && model.manifest ? (
        <ModelViewer
          key={revisionId}
          of={of}
          manifest={model.manifest}
          onPartFailed={prepareAgain}
        />
      ) : model.status === 'failed' ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert">{t('model.failed')}</p>
          {prepareAgain}
        </div>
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
