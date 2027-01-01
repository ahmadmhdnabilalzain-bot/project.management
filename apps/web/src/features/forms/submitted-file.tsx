import type { AttachmentResponse } from '@pm/contracts';
import { useCallback, useState } from 'react';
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

/** True once the element has come near the screen, and from then on. */
function useSeen() {
  const [isSeen, setSeen] = useState(false);
  const watch = useCallback((element: Element | null) => {
    if (!element) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { isSeen, watch };
}

function Picture({
  projectId,
  file,
}: {
  readonly projectId: string;
  readonly file: AttachmentResponse;
}) {
  const { t } = useTranslation('forms');
  const { isSeen, watch } = useSeen();
  const picture = usePicture(useSignedInUser(), projectId, file, isSeen);
  const blob = picture.data;
  // The address lives as long as the element: a revoked one keeps no photo in memory.
  const show = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || !blob) return undefined;
      const address = URL.createObjectURL(blob);
      image.src = address;
      return () => {
        URL.revokeObjectURL(address);
      };
    },
    [blob],
  );
  if (picture.isError) {
    return <p className="text-sm text-text-muted">{t('files.noPicture')}</p>;
  }
  if (blob === undefined) {
    return (
      <div ref={watch}>
        <Skeleton className="h-28 w-40" />
      </div>
    );
  }
  return (
    <img
      ref={show}
      alt={file.filename}
      className="h-28 w-40 rounded-control border border-card-line object-cover"
    />
  );
}
