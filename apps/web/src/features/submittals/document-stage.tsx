import type { AttachmentResponse, SubmittalDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Card, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal } from '../document-control/file-access';
import { useRevisionFiles } from './file-queries';
import { FileView } from './file-view';

/** What a reviewer reads first: the drawing, else the first ready document of the submittal. */
function firstToShow(
  submittal: SubmittalDetail,
  ready: readonly AttachmentResponse[],
): AttachmentResponse | undefined {
  const named = [...submittal.files]
    .sort((a, b) => Number(b.role === 'primary') - Number(a.role === 'primary'))
    .flatMap(({ attachmentId }) => ready.find((file) => file.id === attachmentId) ?? []);
  return named.find((file) => file.contentType === 'application/pdf') ?? named[0];
}

/** The document being reviewed, beside everything that is said and decided about it. */
export function DocumentStage({
  projectId,
  submittal,
  chosenId,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  /** A file the person asked for; without one, the document under review. */
  readonly chosenId: string | undefined;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const files = useRevisionFiles(user, projectId, submittal.revisionId);
  const ready = (files.data ?? []).filter((file) => file.status === 'clean');
  const shown = ready.find((file) => file.id === chosenId) ?? firstToShow(submittal, ready);

  if (shown) return <FileView key={shown.id} projectId={projectId} file={shown} />;
  return (
    <Card className="flex min-h-64 flex-col items-center justify-center gap-3 text-center">
      {files.error && !files.data ? (
        isRefusal(files.error) ? (
          <p className="text-text-muted">{t('submittals.files.notOpen')}</p>
        ) : (
          <ErrorState
            title={t('submittals.files.loadFailed')}
            error={files.error}
            onRetry={() => void files.refetch()}
          />
        )
      ) : !files.data ? (
        <Skeleton />
      ) : (
        <p className="text-text-muted">
          {t(submittal.files.length === 0 ? 'submittals.stage.none' : 'submittals.stage.notReady')}
        </p>
      )}
    </Card>
  );
}
