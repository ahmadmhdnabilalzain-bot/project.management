import type { AttachmentResponse, BlockerDetail, BlockerDirectory } from '@pm/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  FileField,
  Skeleton,
  type BadgeTone,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { saveFile } from '../document-control/file-access';
import { useDownload, useFiles, useUpload } from './file-queries';
import { useNames } from './names';
import { BLOCKER_PERMISSIONS } from './permissions';

const TONE: Readonly<Record<AttachmentResponse['status'], BadgeTone>> = {
  pending_upload: 'neutral',
  quarantined: 'info',
  clean: 'success',
  infected: 'danger',
  scan_failed: 'warning',
  rejected: 'danger',
  deleted: 'neutral',
};

/** Photos and files of what holds the work up, each with who added it and when. */
export function FilesCard({
  projectId,
  blocker,
  directory,
}: {
  readonly projectId: string;
  readonly blocker: BlockerDetail;
  readonly directory: BlockerDirectory | undefined;
}) {
  const { t } = useTranslation('blockers');
  const format = useFormatters();
  const names = useNames(directory);
  const blockerId = blocker.id;
  const isShut = blocker.status === 'closed' || blocker.status === 'cancelled';
  const addedBy = new Map(blocker.files.map((one) => [one.attachmentId, one.byOrgId]));
  const user = useSignedInUser();
  const can = useCan();
  const files = useFiles(user, projectId, blockerId);
  const download = useDownload(projectId);
  const mayAdd = can(BLOCKER_PERMISSIONS.attach) && can(BLOCKER_PERMISSIONS.create);

  const companyOf = (attachmentId: string) => {
    const id = addedBy.get(attachmentId);
    return id ? `${names.company(id)} · ` : '';
  };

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
                    <bdi>{companyOf(file.id)}</bdi>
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
        {mayAdd && isShut && <p className="text-sm text-text-muted">{t('files.closed')}</p>}
        {mayAdd && !isShut && <UploadForm projectId={projectId} blockerId={blockerId} />}
      </div>
    </Card>
  );
}

function UploadForm({
  projectId,
  blockerId,
}: {
  readonly projectId: string;
  readonly blockerId: string;
}) {
  const { t } = useTranslation('blockers');
  const user = useSignedInUser();
  const upload = useUpload(user, projectId, blockerId);
  const [file, setFile] = useState<File>();
  const [isTried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const percent = upload.sent === undefined ? undefined : Math.round(upload.sent * 100);

  return (
    <form
      noValidate
      className="flex flex-col items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!file) return;
        upload.mutate(file, {
          onSuccess: () => {
            setFile(undefined);
            setTried(false);
            if (input.current) input.current.value = '';
          },
        });
      }}
    >
      <FileField
        label={t('files.choose')}
        fileName={file?.name}
        noFile={t('files.noFile')}
        error={isTried && !file ? t('files.needed') : undefined}
        disabled={upload.isPending}
        inputRef={input}
        onChoose={(chosen) => {
          setFile(chosen);
          upload.reset();
        }}
      />
      {percent !== undefined && (
        <div role="status" className="flex w-full flex-col gap-1 text-sm">
          <span>{percent < 100 ? t('files.sending', { percent }) : t('files.confirming')}</span>
          <progress
            aria-label={t('files.progress')}
            className="h-2 w-full accent-accent"
            max={100}
            value={percent}
          />
        </div>
      )}
      {upload.error && (
        <ErrorState
          title={t('files.failed')}
          description={t('files.failedBody')}
          error={upload.error}
          headingLevel={3}
        />
      )}
      <Button type="submit" variant="secondary" isLoading={upload.isPending}>
        {t('files.upload')}
      </Button>
    </form>
  );
}
