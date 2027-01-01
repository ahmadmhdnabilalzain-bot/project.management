import type { AttachmentResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ErrorState,
  Skeleton,
  type BadgeTone,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { saveFile } from '../document-control/file-access';
import { useAddFile, useDownloadFile, useRecordFiles, type RecordFiles } from './file-queries';

const TONE: Readonly<Record<AttachmentResponse['status'], BadgeTone>> = {
  pending_upload: 'neutral',
  quarantined: 'info',
  clean: 'success',
  infected: 'danger',
  scan_failed: 'warning',
  rejected: 'danger',
  deleted: 'neutral',
};

/** The photos of a record, and a way to add one from the camera. */
export function RecordFilesCard({ mayAdd, ...record }: RecordFiles & { readonly mayAdd: boolean }) {
  const { t } = useTranslation('defects');
  const format = useFormatters();
  const files = useRecordFiles(record);
  const add = useAddFile(record);
  const download = useDownloadFile(record.projectId);
  const percent = add.sent === undefined ? undefined : Math.round(add.sent * 100);

  return (
    <Card title={t('files.title')}>
      <div className="flex flex-col gap-3">
        {files.error && !files.data && (
          <ErrorState
            title={t('files.loadFailed')}
            error={files.error}
            onRetry={() => void files.refetch()}
            headingLevel={3}
          />
        )}
        {files.isPending && <Skeleton />}
        {files.data?.length === 0 && <p className="text-text-muted">{t('files.none')}</p>}
        {files.data && files.data.length > 0 && (
          <ul className="flex flex-col divide-y divide-divider">
            {files.data.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-all">
                  <bdi className="block">{file.filename}</bdi>
                  <span className="block text-xs text-text-muted">
                    {format.dateTime(new Date(file.createdAt))}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <Badge tone={TONE[file.status]}>{t(`files.status.${file.status}`)}</Badge>
                  {file.status === 'clean' && (
                    <Button
                      variant="secondary"
                      aria-label={t('files.downloadName', { name: file.filename })}
                      onClick={() => {
                        download.mutate(file.id, { onSuccess: saveFile });
                      }}
                    >
                      {t('files.download')}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {download.error && (
          <ErrorState title={t('files.downloadFailed')} error={download.error} headingLevel={3} />
        )}
        {mayAdd && (
          // The browser words its own file control in its own language, so it is drawn here.
          <label
            className={`${buttonStyles('secondary')} cursor-pointer self-start focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-(--color-focus)`}
          >
            {t('files.add')}
            <input
              type="file"
              accept="image/jpeg,image/png"
              capture="environment"
              className="sr-only"
              disabled={add.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                // The same photo can be picked again after a failure.
                event.target.value = '';
                if (file) add.mutate(file);
              }}
            />
          </label>
        )}
        {percent !== undefined && (
          <div role="status" className="flex flex-col gap-1 text-sm">
            <span>{percent < 100 ? t('files.sending', { percent }) : t('files.confirming')}</span>
            <progress
              aria-label={t('files.progress')}
              className="h-2 w-full accent-accent"
              max={100}
              value={percent}
            />
          </div>
        )}
        {add.error && (
          <ErrorState
            title={t('files.failed')}
            description={t('files.failedBody')}
            error={add.error}
            headingLevel={3}
          />
        )}
      </div>
    </Card>
  );
}
