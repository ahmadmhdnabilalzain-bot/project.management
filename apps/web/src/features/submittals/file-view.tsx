import type { AttachmentResponse } from '@pm/contracts';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Heading, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal, saveFile } from '../document-control/file-access';
import { SheetRefusedError } from '../document-control/sheet-source';
import { Statement } from '../document-control/sheet-statement';
import { useFileLink } from './file-queries';

/** The viewer of the drawing page. The PDF library is its own chunk, fetched only when shown. */
const SheetViewer = lazy(async () => ({
  default: (await import('../document-control/sheet-viewer')).SheetViewer,
}));

/** One clean file, open: a PDF is read here, anything else is saved to be read. */
export function FileView({
  projectId,
  file,
  onClose,
}: {
  readonly projectId: string;
  readonly file: AttachmentResponse;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const link = useFileLink(user, projectId, file.id);
  const renewUrl = async (): Promise<string> => {
    const next = await link.refetch();
    if (next.error && isRefusal(next.error)) throw new SheetRefusedError('The link was refused.');
    if (next.error || !next.data) throw next.error ?? new Error('No new link.');
    return next.data.download.url;
  };

  return (
    <section aria-label={file.filename} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading level={3} className="text-base font-semibold break-all">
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
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('submittals.files.close')}
          </Button>
        </div>
      </div>
      {link.error && !link.data ? (
        <ErrorState
          title={t('viewer.failed')}
          error={link.error}
          onRetry={() => void link.refetch()}
          headingLevel={3}
        />
      ) : !link.data ? (
        <Skeleton />
      ) : file.contentType !== 'application/pdf' ? (
        <Statement>{t('viewer.notPdf', { name: file.filename })}</Statement>
      ) : (
        <Suspense fallback={<Skeleton />}>
          <SheetViewer
            url={link.data.download.url}
            renewUrl={renewUrl}
            refusal={t('drawing.downloadRefused')}
            label={t('submittals.files.viewerLabel', { name: file.filename })}
            canSave
          />
        </Suspense>
      )}
    </section>
  );
}
