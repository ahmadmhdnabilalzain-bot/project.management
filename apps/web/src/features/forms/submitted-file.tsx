import type { AttachmentResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { saveFile } from '../document-control/file-access';
import { useDownload, usePicture } from './file-queries';

/** A file of a submitted answer: a photo is shown, and every file can be taken. */
export function SubmittedFile({
  projectId,
  file,
}: {
  readonly projectId: string;
  readonly file: AttachmentResponse;
}) {
  const { t } = useTranslation('forms');
  const download = useDownload(projectId);
  return (
    <li className="flex w-40 flex-col items-start gap-2">
      {file.contentType.startsWith('image/') && <Picture projectId={projectId} file={file} />}
      <bdi className="max-w-full text-sm break-all">{file.filename}</bdi>
      <Button
        variant="secondary"
        size="sm"
        isLoading={download.isPending}
        aria-label={t('files.downloadName', { name: file.filename })}
        onClick={() => {
          download.mutate(file.id, { onSuccess: saveFile });
        }}
      >
        {t('files.download')}
      </Button>
      {download.error && (
        <ErrorState title={t('files.downloadFailed')} error={download.error} headingLevel={4} />
      )}
    </li>
  );
}

function Picture({
  projectId,
  file,
}: {
  readonly projectId: string;
  readonly file: AttachmentResponse;
}) {
  const { t } = useTranslation('forms');
  const picture = usePicture(useSignedInUser(), projectId, file);
  if (picture.isError) {
    return <p className="text-sm text-text-muted">{t('files.noPicture')}</p>;
  }
  if (picture.data === undefined) return <Skeleton className="h-28 w-40" />;
  return (
    <img
      src={picture.data}
      alt={file.filename}
      className="h-28 w-40 rounded-control border border-card-line object-cover"
    />
  );
}
