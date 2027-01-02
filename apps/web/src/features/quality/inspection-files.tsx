import type { AttachmentResponse, InspectionDetail } from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import {
  useFileLink,
  useRecordUpload,
  useRevisionFiles,
  useWatchChecks,
} from '../submittals/file-queries';
import { FileView } from '../submittals/file-view';
import { useInspectionKind } from './kind';
import { attemptRef } from './names';

/** The attachment record type of the kind shown: each attempt keeps its own files. */
const useRecordType = () => (useInspectionKind().isMaterial ? 'mir' : 'wir');

/** The photos and files of the attempt shown, and of the attempts before it. */
export function InspectionFiles({
  projectId,
  record,
}: {
  readonly projectId: string;
  readonly record: InspectionDetail;
}) {
  const { t } = useTranslation('quality');
  const earlier = record.decisions.filter((one) => one.attemptNo < record.attemptNo);
  return (
    <Card title={t('files.title')}>
      <FileList projectId={projectId} attemptId={record.attemptId} />
      {record.actions.includes('attach') && (
        <Add projectId={projectId} attemptId={record.attemptId} />
      )}
      {earlier.map((attempt) => (
        <div key={attempt.attemptId} className="mt-3">
          <Heading level={3} className="text-base font-medium">
            <bdi>{attemptRef(record.ref, attempt.attemptNo)}</bdi>
          </Heading>
          <FileList projectId={projectId} attemptId={attempt.attemptId} />
        </div>
      ))}
    </Card>
  );
}

const isImage = (file: AttachmentResponse) => file.contentType.startsWith('image/');

/** A clean photo, from a signed link. A link that ran out before the image loaded is renewed once. */
function Photo({
  projectId,
  file,
  className,
}: {
  readonly projectId: string;
  readonly file: AttachmentResponse;
  readonly className: string;
}) {
  const user = useSignedInUser();
  const link = useFileLink(user, projectId, file.id);
  const renewed = useRef(false);
  if (!link.data) return null;
  return (
    <img
      src={link.data.download.url}
      alt={file.filename}
      loading="lazy"
      className={`rounded-control ${className}`}
      onError={() => {
        if (renewed.current) return;
        renewed.current = true;
        void link.refetch();
      }}
    />
  );
}

const isComing = (file: AttachmentResponse) =>
  file.status === 'pending_upload' || file.status === 'quarantined';

function FileList({
  projectId,
  attemptId,
}: {
  readonly projectId: string;
  readonly attemptId: string;
}) {
  const { t } = useTranslation('quality');
  const user = useSignedInUser();
  const recordType = useRecordType();
  const files = useRevisionFiles(user, projectId, attemptId, recordType);
  useWatchChecks(user, projectId, attemptId, recordType);
  const [shown, setShown] = useState<AttachmentResponse>();

  if (files.error && !files.data) {
    return (
      <ErrorState
        title={t('files.loadFailed')}
        error={files.error}
        onRetry={() => void files.refetch()}
        headingLevel={3}
      />
    );
  }
  if (!files.data) return <Skeleton />;
  if (files.data.length === 0) return <p className="text-text-muted">{t('files.none')}</p>;
  return (
    <>
      <ul className="flex flex-col divide-y divide-divider">
        {files.data.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="flex min-w-0 items-center gap-2">
              {file.status === 'clean' && isImage(file) && (
                <Photo projectId={projectId} file={file} className="size-14 object-cover" />
              )}
              <bdi className="min-w-0 text-sm break-all">{file.filename}</bdi>
            </span>
            {file.status === 'clean' ? (
              <Button
                variant="secondary"
                size="sm"
                aria-pressed={shown?.id === file.id}
                aria-label={t('files.openName', { name: file.filename })}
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
      {shown &&
        (isImage(shown) ? (
          <Photo projectId={projectId} file={shown} className="mt-2 max-h-[70dvh] max-w-full" />
        ) : (
          <FileView projectId={projectId} file={shown} />
        ))}
    </>
  );
}

/** A file is sent as soon as it is picked: on a phone, taking the photo is the whole step. */
function Add({ projectId, attemptId }: { readonly projectId: string; readonly attemptId: string }) {
  const { t } = useTranslation('quality');
  const user = useSignedInUser();
  const queries = useQueryClient();
  const recordType = useRecordType();
  const upload = useRecordUpload(
    projectId,
    { recordType, recordId: attemptId },
    () => Promise.resolve(),
    // The lists of files are kept under the key the submittal screens use for theirs.
    () =>
      queries.invalidateQueries({
        queryKey: [...projectQueryKeys.detail(user, projectId), 'submittals', 'files'],
      }),
  );
  const add = (file: File) => {
    upload.mutate({ file });
  };
  return (
    <div className="mt-3 flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Pick
          label={t('files.takePhoto')}
          accept="image/*"
          isCamera
          isBusy={upload.isPending}
          onPick={add}
        />
        <Pick label={t('files.choose')} isBusy={upload.isPending} onPick={add} />
      </div>
      {upload.isPending && <p role="status">{t('files.uploading')}</p>}
      {upload.error && (
        <ErrorState
          title={t('files.failed')}
          error={upload.error}
          // The chosen file is kept, so a lost signal does not mean taking the photo again.
          onRetry={() => {
            upload.mutate(upload.variables);
          }}
          headingLevel={3}
        />
      )}
    </div>
  );
}

function Pick({
  label,
  accept,
  isCamera = false,
  isBusy,
  onPick,
}: {
  readonly label: string;
  readonly accept?: string;
  readonly isCamera?: boolean;
  readonly isBusy: boolean;
  readonly onPick: (file: File) => void;
}) {
  const id = useId();
  // The browser words its own file control in its own language, so it is drawn here.
  return (
    <div>
      <input
        id={id}
        type="file"
        accept={accept}
        capture={isCamera ? 'environment' : undefined}
        disabled={isBusy}
        className="peer sr-only"
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          // The same file can be picked again after a failure.
          event.target.value = '';
          if (file) onPick(file);
        }}
      />
      <label
        htmlFor={id}
        className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus) peer-disabled:cursor-not-allowed peer-disabled:opacity-60`}
      >
        {label}
      </label>
    </div>
  );
}
