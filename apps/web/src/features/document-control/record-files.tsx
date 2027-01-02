import { PROBLEM_CODES, type AttachmentResponse } from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { projectQueryKeys } from '../../api/query-keys';
import { Badge, Button, buttonStyles, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useRecordUpload, useRevisionFiles, useWatchChecks } from '../submittals/file-queries';
import { FileView } from '../submittals/file-view';
import { isRefusal } from './file-access';
import { isStillComing } from './still-coming';

export interface FileRecord {
  readonly recordType: string;
  readonly recordId: string;
}

/**
 * The files of one record: opened once they passed their check, added while `canAdd`. A place that
 * may also take a file off passes `removal`.
 */
export function RecordFileList({
  projectId,
  record,
  canAdd,
  removal,
}: {
  readonly projectId: string;
  readonly record: FileRecord;
  readonly canAdd: boolean;
  readonly removal?: (file: AttachmentResponse) => ReactNode;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const { recordId, recordType } = record;
  const files = useRevisionFiles(user, projectId, recordId, recordType);
  useWatchChecks(user, projectId, recordId, recordType);
  const [shown, setShown] = useState<AttachmentResponse>();
  const list = (files.data ?? []).filter((file) => canAdd || file.status === 'clean');

  return (
    <>
      {files.error && !files.data ? (
        isRefusal(files.error) ? (
          <p className="text-text-muted">{t('submittals.files.notOpen')}</p>
        ) : (
          <ErrorState
            title={t('submittals.files.loadFailed')}
            error={files.error}
            onRetry={() => void files.refetch()}
            headingLevel={3}
          />
        )
      ) : !files.data ? (
        <Skeleton />
      ) : list.length === 0 ? (
        <p className="text-text-muted">{t('recordFiles.noFiles')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {list.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 text-sm break-all">
                <bdi>{file.filename}</bdi>
              </span>
              {file.status === 'clean' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-pressed={shown?.id === file.id}
                  onClick={() => {
                    setShown(shown?.id === file.id ? undefined : file);
                  }}
                >
                  {t('recordFiles.openFile')}
                </Button>
              ) : (
                <Badge tone={isStillComing(file) ? 'info' : 'danger'}>
                  {t(isStillComing(file) ? 'recordFiles.checking' : 'recordFiles.refusedFile')}
                </Badge>
              )}
              {removal?.(file)}
            </li>
          ))}
        </ul>
      )}
      {shown && <FileView projectId={projectId} file={shown} />}
      {canAdd && <Upload projectId={projectId} record={record} />}
    </>
  );
}

function Upload({
  projectId,
  record,
}: {
  readonly projectId: string;
  readonly record: FileRecord;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const queries = useQueryClient();
  const upload = useRecordUpload(
    projectId,
    record,
    () => Promise.resolve(),
    // The list of files is kept under the key the submittal screens use for theirs.
    () =>
      queries.invalidateQueries({
        queryKey: [...projectQueryKeys.detail(user, projectId), 'submittals', 'files'],
      }),
  );
  const [file, setFile] = useState<File>();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const isLocked =
    upload.error instanceof ApiError && upload.error.code === PROBLEM_CODES.attachmentEncrypted;

  return (
    <form
      noValidate
      className="flex flex-col items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!file) return;
        upload.mutate(
          { file },
          {
            onSuccess: () => {
              setFile(undefined);
              if (input.current) input.current.value = '';
            },
          },
        );
      }}
    >
      {/* The browser words its own file control in its own language, so it is drawn here. */}
      <input
        ref={input}
        id={inputId}
        type="file"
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
        className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus) peer-disabled:cursor-not-allowed peer-disabled:opacity-60`}
      >
        {t('recordFiles.chooseFile')}
      </label>
      <p id={`${inputId}-name`} className="text-sm break-all text-text-muted">
        {file ? <bdi>{file.name}</bdi> : t('recordFiles.noFileChosen')}
      </p>
      {upload.progress && <p role="status">{t('recordFiles.uploading')}</p>}
      {upload.error && (
        <ErrorState
          title={t('recordFiles.uploadFailed')}
          description={t(isLocked ? 'submittals.files.refusedBody' : 'submittals.files.failedBody')}
          error={upload.error}
          headingLevel={3}
        />
      )}
      <Button type="submit" disabled={!file} isLoading={upload.isPending}>
        {t('recordFiles.upload')}
      </Button>
    </form>
  );
}
