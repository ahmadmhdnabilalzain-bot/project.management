import type { AttachmentResponse } from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { projectQueryKeys } from '../../api/query-keys';
import { Badge, Button, buttonStyles, ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useRecordUpload, useRevisionFiles, useWatchChecks } from '../submittals/file-queries';
import { FileView } from '../submittals/file-view';

/** The attachment record type of a certificate. */
const RECORD_TYPE = 'plant_certificate';

export function useCertificateFiles(projectId: string, certificateId: string) {
  return useRevisionFiles(useSignedInUser(), projectId, certificateId, RECORD_TYPE);
}

const isComing = (file: AttachmentResponse) =>
  file.status === 'pending_upload' || file.status === 'quarantined';

export function CertificateFiles({
  projectId,
  certificateId,
  canAdd,
}: {
  readonly projectId: string;
  readonly certificateId: string;
  readonly canAdd: boolean;
}) {
  const { t } = useTranslation('plant');
  const files = useCertificateFiles(projectId, certificateId);
  useWatchChecks(useSignedInUser(), projectId, certificateId, RECORD_TYPE);
  const [shown, setShown] = useState<AttachmentResponse>();
  const list = files.data ?? [];

  return (
    <div className="flex flex-col gap-2">
      {files.error && !files.data && (
        <ErrorState
          title={t('files.loadFailed')}
          error={files.error}
          onRetry={() => void files.refetch()}
          headingLevel={3}
        />
      )}
      {files.data && list.length === 0 && (
        <p className="text-sm text-text-muted">{t('files.none')}</p>
      )}
      {list.length > 0 && (
        <ul className="flex flex-col gap-1">
          {list.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-2">
              <bdi className="min-w-0 text-sm break-all">{file.filename}</bdi>
              {file.status === 'clean' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-pressed={shown?.id === file.id}
                  onClick={() => {
                    setShown(shown?.id === file.id ? undefined : file);
                  }}
                >
                  {t('files.open')}
                </Button>
              ) : (
                <Badge tone={isComing(file) ? 'info' : 'danger'}>
                  {t(isComing(file) ? 'files.checking' : 'files.refused')}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      {shown && <FileView projectId={projectId} file={shown} />}
      {canAdd && <Upload projectId={projectId} certificateId={certificateId} />}
    </div>
  );
}

function Upload({
  projectId,
  certificateId,
}: {
  readonly projectId: string;
  readonly certificateId: string;
}) {
  const { t } = useTranslation('plant');
  const user = useSignedInUser();
  const queries = useQueryClient();
  const inputId = useId();
  const upload = useRecordUpload(
    projectId,
    { recordType: RECORD_TYPE, recordId: certificateId },
    () => Promise.resolve(),
    () => queries.invalidateQueries({ queryKey: projectQueryKeys.detail(user, projectId) }),
  );
  return (
    <div className="flex flex-col gap-1">
      {/* The browser words its own file control in its own language, so it is drawn here. */}
      <input
        id={inputId}
        type="file"
        accept="application/pdf,image/*"
        disabled={upload.isPending}
        className="peer sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) upload.mutate({ file });
          event.target.value = '';
        }}
      />
      <label
        htmlFor={inputId}
        className={`${buttonStyles('secondary')} cursor-pointer self-start peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus)`}
      >
        {t('files.attach')}
      </label>
      {upload.isPending && (
        <p role="status" className="text-sm text-text-muted">
          {t('files.sending')}
        </p>
      )}
      {upload.error && (
        <ErrorState title={t('files.failed')} error={upload.error} headingLevel={3} />
      )}
    </div>
  );
}
