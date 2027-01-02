import { mediaKindOf, type AttachmentResponse } from '@pm/contracts';
import { lazy, Suspense, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Heading, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal, saveFile } from '../document-control/file-access';
import { SheetRefusedError } from '../document-control/sheet-source';
import { Statement } from '../document-control/sheet-statement';
import { MediaPlayer } from '../media/media-player';
import { useFileLink } from './file-queries';
import { useMarkup } from './markup/provider';
import { useMarkupLayer } from './markup/use-markup-layer';

/** The viewer of the drawing page. The PDF library is its own chunk, fetched only when shown. */
const SheetViewer = lazy(async () => ({
  default: (await import('../document-control/sheet-viewer')).SheetViewer,
}));

/** One clean file, shown: a PDF is read here, anything else is saved to be read. */
export function FileView({
  projectId,
  file,
  pdfId,
}: {
  readonly projectId: string;
  readonly file: Pick<AttachmentResponse, 'id' | 'filename' | 'contentType'>;
  /** The PDF made of a drawing file: it is what is read and saved. */
  readonly pdfId?: string | undefined;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const link = useFileLink(user, projectId, pdfId ?? file.id);
  // A file that can be marked is read from its copy for review, which the marks are measured on.
  const marks = useMarkup()?.files.get(file.id);
  const canvasId = marks?.canvasFileId ?? pdfId ?? file.id;
  const drawn = useFileLink(user, projectId, canvasId);
  const aspect = useRef(1);
  const layer = useMarkupLayer(file.id, () => aspect.current);
  const media = mediaKindOf(file.contentType);
  const renewUrl = async (): Promise<string> => {
    const next = await drawn.refetch();
    if (next.error && isRefusal(next.error)) throw new SheetRefusedError('The link was refused.');
    if (next.error || !next.data) throw next.error ?? new Error('No new link.');
    return next.data.download.url;
  };

  return (
    <section aria-label={file.filename} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading level={2} className="text-base font-medium break-all">
          <bdi>{file.filename}</bdi>
        </Heading>
        <div className="flex gap-2">
          {link.data && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                saveFile({ url: link.data.download.url, filename: link.data.filename });
              }}
            >
              {t('submittals.files.save')}
            </Button>
          )}
        </div>
      </div>
      {marks && !marks.isPending && !marks.hasFailed && marks.canvasFileId === null && (
        <Statement>{t('markup.preparing')}</Statement>
      )}
      {drawn.error && !drawn.data ? (
        <ErrorState
          title={t('viewer.failed')}
          error={drawn.error}
          onRetry={() => void drawn.refetch()}
          headingLevel={3}
        />
      ) : !drawn.data || marks?.isPending ? (
        <Skeleton />
      ) : media !== undefined ? (
        <MediaPlayer
          url={drawn.data.download.url}
          kind={media}
          contentType={file.contentType}
          name={file.filename}
          onRetry={() => void drawn.refetch()}
        />
      ) : file.contentType !== 'application/pdf' && pdfId === undefined ? (
        <Statement>{t('viewer.notPdf', { name: file.filename })}</Statement>
      ) : (
        <Suspense fallback={<Skeleton />}>
          <SheetViewer
            url={drawn.data.download.url}
            renewUrl={renewUrl}
            refusal={t('drawing.downloadRefused')}
            label={t('submittals.files.viewerLabel', { name: file.filename })}
            canSave
            layer={
              layer && {
                ...layer,
                overlay: (page) => {
                  aspect.current = page.aspect;
                  return layer.overlay(page);
                },
              }
            }
          />
        </Suspense>
      )}
    </section>
  );
}
