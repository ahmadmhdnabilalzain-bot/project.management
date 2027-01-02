import type { AttachmentResponse, Delivery } from '@pm/contracts';
import { useId, useRef, useState } from 'react';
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
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { saveFile } from '../document-control/file-access';
import { DELIVERY_PERMISSIONS } from '@pm/contracts';
import { useDownload, useFiles, useUpload } from './files';

const TONE: Readonly<Record<AttachmentResponse['status'], BadgeTone>> = {
  pending_upload: 'neutral',
  quarantined: 'info',
  clean: 'success',
  infected: 'danger',
  scan_failed: 'warning',
  rejected: 'danger',
  deleted: 'neutral',
};

/** The photo or scan of the delivery note, and photos of the goods. */
export function FilesCard({
  projectId,
  delivery,
  mayRecord,
}: {
  readonly projectId: string;
  readonly delivery: Delivery;
  /** The viewer's company recorded the delivery and may still add to it. */
  readonly mayRecord: boolean;
}) {
  const { t } = useTranslation('deliveries');
  const format = useFormatters();
  const user = useSignedInUser();
  const can = useCan();
  const files = useFiles(user, projectId, delivery.id);
  const download = useDownload(projectId);

  return (
    <Card title={t('files.title')}>
      <div className="flex flex-col gap-3">
        {files.error && !files.data ? (
          <ErrorState
            title={t('files.loadFailed')}
            error={files.error}
            onRetry={() => void files.refetch()}
            headingLevel={3}
          />
        ) : !files.data ? (
          <Skeleton />
        ) : files.data.length === 0 ? (
          <p className="text-text-muted">{t('files.none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {files.data.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-all">
                  <bdi className="block">{file.filename}</bdi>
                  <span className="block text-xs text-text-muted">
                    {format.date(new Date(file.createdAt))}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <Badge tone={TONE[file.status]}>{t(`files.status.${file.status}`)}</Badge>
                  {file.status === 'clean' && (
                    <Button
                      variant="secondary"
                      size="sm"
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
        {mayRecord && can(DELIVERY_PERMISSIONS.attach) && (
          <UploadForm projectId={projectId} deliveryId={delivery.id} />
        )}
      </div>
    </Card>
  );
}

function UploadForm({
  projectId,
  deliveryId,
}: {
  readonly projectId: string;
  readonly deliveryId: string;
}) {
  const { t } = useTranslation('deliveries');
  const user = useSignedInUser();
  const upload = useUpload(user, projectId, deliveryId);
  const [file, setFile] = useState<File>();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const { step } = upload;

  return (
    <form
      noValidate
      className="flex flex-col items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!file) return;
        upload.mutate(file, {
          onSuccess: () => {
            setFile(undefined);
            if (input.current) input.current.value = '';
          },
        });
      }}
    >
      {/* The browser words its own file control in its own language, so it is drawn here. */}
      <input
        ref={input}
        id={inputId}
        type="file"
        accept="image/*,application/pdf"
        disabled={upload.isPending}
        aria-describedby={`${inputId}-name`}
        className="peer sr-only"
        onChange={(event) => {
          setFile(event.target.files?.[0]);
          upload.reset();
        }}
      />
      <label
        htmlFor={inputId}
        className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus)`}
      >
        {t('files.choose')}
      </label>
      <p id={`${inputId}-name`} className="text-sm break-all text-text-muted">
        {file ? <bdi>{file.name}</bdi> : t('files.noFile')}
      </p>
      {step && (
        <p role="status" className="text-sm">
          {step.step === 'sending'
            ? t('files.sending', { percent: Math.round(step.sent * 100) })
            : t('files.checking')}
        </p>
      )}
      {upload.error && (
        <ErrorState title={t('files.failed')} error={upload.error} headingLevel={3} />
      )}
      <Button type="submit" variant="secondary" disabled={!file} isLoading={upload.isPending}>
        {t('files.upload')}
      </Button>
    </form>
  );
}
