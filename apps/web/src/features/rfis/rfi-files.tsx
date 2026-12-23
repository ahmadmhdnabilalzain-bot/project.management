import { PROBLEM_CODES, type AttachmentResponse, type RfiDetail } from '@pm/contracts';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { useQueryClient } from '@tanstack/react-query';
import { projectQueryKeys } from '../../api/query-keys';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ErrorState,
  Heading,
  Skeleton,
} from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal } from '../document-control/file-access';
import { useRecordUpload, useRevisionFiles, useWatchChecks } from '../submittals/file-queries';
import { FileView } from '../submittals/file-view';

const RECORD_TYPE = 'rfi';

/** The sketches and photographs of the question. Added while a draft, fixed once it is sent. */
export function RfiFiles({
  projectId,
  rfi,
}: {
  readonly projectId: string;
  readonly rfi: RfiDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const files = useRevisionFiles(user, projectId, rfi.id, RECORD_TYPE);
  useWatchChecks(user, projectId, rfi.id, RECORD_TYPE);
  const [shown, setShown] = useState<AttachmentResponse>();
  // The server lists `edit` only for a draft of the caller's own company.
  const canAdd = rfi.actions.includes('edit');
  const list = (files.data ?? []).filter((file) => canAdd || file.status === 'clean');

  return (
    <Card className="flex flex-col gap-3 print:hidden">
      <Heading level={2} className="text-lg">
        {t('rfi.files')}
      </Heading>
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
        <p className="text-text-muted">{t('rfi.noFiles')}</p>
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
                  {t('rfi.openFile')}
                </Button>
              ) : (
                <Badge tone={file.status === 'quarantined' ? 'info' : 'danger'}>
                  {t(file.status === 'quarantined' ? 'rfi.checking' : 'rfi.refusedFile')}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      {shown && <FileView projectId={projectId} file={shown} />}
      {canAdd ? (
        <Upload projectId={projectId} rfiId={rfi.id} />
      ) : (
        rfi.state !== 'draft' && <p className="text-sm text-text-muted">{t('rfi.filesFixed')}</p>
      )}
    </Card>
  );
}

function Upload({ projectId, rfiId }: { readonly projectId: string; readonly rfiId: string }) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const queries = useQueryClient();
  const upload = useRecordUpload(
    projectId,
    { recordType: RECORD_TYPE, recordId: rfiId },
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
        {t('rfi.chooseFile')}
      </label>
      <p id={`${inputId}-name`} className="text-sm break-all text-text-muted">
        {file ? <bdi>{file.name}</bdi> : t('rfi.noFileChosen')}
      </p>
      {upload.progress && <p role="status">{t('rfi.uploading')}</p>}
      {upload.error && (
        <ErrorState
          title={t('rfi.uploadFailed')}
          description={t(isLocked ? 'submittals.files.refusedBody' : 'submittals.files.failedBody')}
          error={upload.error}
          headingLevel={3}
        />
      )}
      <Button type="submit" disabled={!file} isLoading={upload.isPending}>
        {t('rfi.upload')}
      </Button>
    </form>
  );
}
