import type { AttachmentResponse, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  ErrorState,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
} from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal } from '../document-control/file-access';
import { useRevisionFiles, useWatchChecks } from './file-queries';
import { FileView } from './file-view';

/** The PDF made of this file, when it is a drawing file under review. */
const pdfOf = (submittal: SubmittalDetail, fileId: string): string | undefined =>
  submittal.files.find((file) => file.attachmentId === fileId)?.drawing?.pdfAttachmentId ??
  undefined;

/** What a reviewer reads first: the drawing, else the first ready document of the submittal. */
function firstToShow(
  submittal: SubmittalDetail,
  ready: readonly AttachmentResponse[],
): AttachmentResponse | undefined {
  const named = [...submittal.files]
    .sort((a, b) => Number(b.role === 'primary') - Number(a.role === 'primary'))
    .flatMap(({ attachmentId }) => ready.find((file) => file.id === attachmentId) ?? []);
  return (
    named.find(
      (file) => file.contentType === 'application/pdf' || pdfOf(submittal, file.id) !== undefined,
    ) ?? named[0]
  );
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
  useWatchChecks(user, projectId, submittal.revisionId);
  const ready = (files.data ?? []).filter((file) => file.status === 'clean');
  const chosen = ready.find((file) => file.id === chosenId);
  const shown = chosen ?? firstToShow(submittal, ready);
  // As on the drawing page: a dense sheet is slow on a phone, so there it is drawn when asked
  // for, and its link is not fetched before. Once shown it stays.
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [isAsked, setAsked] = useState(!isPhone);
  if (!isAsked && (!isPhone || chosen)) setAsked(true);

  if (shown && !isAsked) {
    return (
      <Button
        variant="secondary"
        className="w-full"
        onClick={() => {
          setAsked(true);
        }}
      >
        {t('submittals.stage.show', { name: shown.filename })}
      </Button>
    );
  }
  if (shown) {
    return (
      <FileView
        key={shown.id}
        projectId={projectId}
        file={shown}
        pdfId={pdfOf(submittal, shown.id)}
      />
    );
  }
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
