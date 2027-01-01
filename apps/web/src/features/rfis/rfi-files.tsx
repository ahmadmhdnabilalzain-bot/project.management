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
import { CommandError } from '../submittals/command-error';
import { useRecordUpload, useRevisionFiles, useWatchChecks } from '../submittals/file-queries';
import { FileView } from '../submittals/file-view';
import { useAnswerFiles, useRemoveAnswerFile } from './queries';
import { ANSWER_RECORD_TYPE, isStillComing } from './rfi-text';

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
  // The server lists `edit` only for a draft of the caller's own company.
  const canAdd = rfi.actions.includes('edit');
  return (
    <Card className="flex flex-col gap-3 print:hidden">
      <Heading level={2} className="text-lg">
        {t('rfi.files')}
      </Heading>
      <FileList
        projectId={projectId}
        record={{ recordType: RECORD_TYPE, recordId: rfi.id }}
        canAdd={canAdd}
      />
      {!canAdd && rfi.state !== 'draft' && (
        <p className="text-sm text-text-muted">{t('rfi.filesFixed')}</p>
      )}
    </Card>
  );
}

/**
 * The files of the answer being prepared. Their place is opened when the person asks for it; they
 * are the answering company's alone until the answer is sent.
 */
export function AnswerFiles({
  projectId,
  rfi,
}: {
  readonly projectId: string;
  readonly rfi: RfiDetail;
}) {
  const { t } = useTranslation('document-control');
  const opened = useAnswerFiles(projectId, rfi.id);
  // Known to the server after a reload; otherwise opened on request.
  const recordId = rfi.answerFilesRecordId ?? opened.data?.id;
  if (!rfi.actions.includes('answer')) return null;
  return (
    <Card className="flex flex-col items-start gap-3 print:hidden">
      <Heading level={2} className="text-lg">
        {t('rfi.answerFiles')}
      </Heading>
      <p className="text-sm text-text-muted">{t('rfi.answerFilesNote')}</p>
      {recordId !== undefined ? (
        <div className="flex w-full flex-col gap-3">
          <FileList
            projectId={projectId}
            record={{ recordType: ANSWER_RECORD_TYPE, recordId }}
            canAdd
            removeFrom={rfi.id}
          />
        </div>
      ) : (
        <Button
          variant="secondary"
          isLoading={opened.isPending}
          onClick={() => {
            opened.mutate();
          }}
        >
          {t('rfi.addAnswerFiles')}
        </Button>
      )}
      {opened.error && <CommandError error={opened.error} />}
    </Card>
  );
}

/** The files that went with a sent answer. */
export function EntryFiles({
  projectId,
  recordId,
}: {
  readonly projectId: string;
  readonly recordId: string;
}) {
  return (
    <FileList
      projectId={projectId}
      record={{ recordType: ANSWER_RECORD_TYPE, recordId }}
      canAdd={false}
    />
  );
}

interface FileRecord {
  readonly recordType: string;
  readonly recordId: string;
}

function FileList({
  projectId,
  record,
  canAdd,
  removeFrom,
}: {
  readonly projectId: string;
  readonly record: FileRecord;
  readonly canAdd: boolean;
  /** The request whose answer these files are being prepared for: they can still be taken off. */
  readonly removeFrom?: string;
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
                <Badge tone={isStillComing(file) ? 'info' : 'danger'}>
                  {t(isStillComing(file) ? 'rfi.checking' : 'rfi.refusedFile')}
                </Badge>
              )}
              {removeFrom !== undefined && (
                <Remove projectId={projectId} rfiId={removeFrom} file={file} />
              )}
            </li>
          ))}
        </ul>
      )}
      {shown && <FileView projectId={projectId} file={shown} />}
      {canAdd && <Upload projectId={projectId} record={record} />}
    </>
  );
}

function Remove({
  projectId,
  rfiId,
  file,
}: {
  readonly projectId: string;
  readonly rfiId: string;
  readonly file: AttachmentResponse;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const remove = useRemoveAnswerFile(user, projectId, rfiId);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        aria-label={t('rfi.removeFile', { name: file.filename })}
        isLoading={remove.isPending}
        onClick={() => {
          remove.mutate(file.id);
        }}
      >
        {t('rfi.remove')}
      </Button>
      {remove.error && <CommandError error={remove.error} />}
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
