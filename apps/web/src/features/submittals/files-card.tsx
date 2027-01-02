import type { AttachmentResponse, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  CheckIcon,
  ErrorState,
  Heading,
  Skeleton,
  type BadgeTone,
} from '../../components/ui';
import { copyFailureTextKey } from '../../api/copy-failure-text';
import { useSignedInUser } from '../auth/session-context';
import { generatedIds } from './answer';
import { CommandError } from './command-error';
import { ConversionPanel } from '../document-control/conversion-panel';
import { isRefusal } from '../document-control/file-access';
import { useSaveAttachment } from './document-queries';
import { useConfirmDrawing, useFileRole, useRevisionFiles } from './file-queries';
import { fileRoleKey } from './file-roles';
import { AddAs } from './add-as';
import { UploadForm } from './upload-form';

const STATUS_TONE: Readonly<Record<AttachmentResponse['status'], BadgeTone>> = {
  pending_upload: 'neutral',
  quarantined: 'info',
  clean: 'success',
  infected: 'danger',
  scan_failed: 'warning',
  rejected: 'danger',
  deleted: 'neutral',
};

type NamedFile = SubmittalDetail['files'][number];
interface Copy {
  readonly state: NamedFile['copyState'];
  readonly failureCode: string | null;
  /** The PDF of a drawing file is there and waits to be compared with it. */
  readonly isUncompared?: boolean;
}

const COPY_TONE = { pending: 'info', ready: 'success', refused: 'danger' } as const;

const settledAs = ({ copyState }: NamedFile) => (copyState === 'refused' ? 'refused' : 'ready');

/** The files whose copy was being made when last seen, and no longer is. */
function useSettledCopies(files: readonly NamedFile[]): readonly NamedFile[] {
  const [seen, setSeen] = useState(files);
  const [settled, setSettled] = useState<readonly NamedFile[]>([]);
  if (seen !== files) {
    setSeen(files);
    const waiting = new Set(
      seen.filter((file) => file.copyState === 'pending').map((file) => file.attachmentId),
    );
    const done = files.filter(
      (file) => waiting.has(file.attachmentId) && file.copyState !== 'pending',
    );
    if (done.length > 0) setSettled(done);
  }
  return settled;
}

/**
 * The files of the revision shown: those in the submittal, each with what it is, and any uploaded
 * to the revision without being part of it, which the reviewers can still reach.
 */
export function FilesCard({
  projectId,
  submittal,
  shownId,
  onShow,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  /** The file the person asked to see. */
  readonly shownId: string | undefined;
  readonly onShow: (attachmentId: string) => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const files = useRevisionFiles(user, projectId, submittal.revisionId);
  const change = useFileRole(user, projectId, submittal);
  const confirm = useConfirmDrawing(user, projectId, submittal);
  const save = useSaveAttachment(projectId);
  const settled = useSettledCopies(submittal.files);
  // The server lists `edit` only for a draft of the caller's own company.
  const canChange = submittal.actions.includes('edit');
  const byId = new Map((files.data ?? []).map((file) => [file.id, file]));
  const named = new Set(submittal.files.map((entry) => entry.attachmentId));
  const made = generatedIds(submittal);
  // An upload that never finished holds up the submit, so whoever may change the draft sees it.
  const others = (files.data ?? []).filter(
    (file) =>
      !named.has(file.id) && !made.has(file.id) && (canChange || file.status !== 'pending_upload'),
  );

  return (
    <Card className="flex flex-col gap-3">
      <Heading level={2} className="text-lg">
        {t('submittals.field.files')}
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
      ) : (
        <>
          {submittal.files.length === 0 ? (
            <p className="text-text-muted">{t('submittals.files.none')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-divider">
              {submittal.files.map(
                ({ attachmentId, role, copyState, copyFailureCode, drawing }) => (
                  <FileRow
                    key={attachmentId}
                    roleName={t(fileRoleKey(submittal.kind, role))}
                    copy={{
                      state: copyState,
                      failureCode: copyFailureCode,
                      isUncompared: drawing?.status === 'ready' && drawing.confirmedAt === null,
                    }}
                    file={byId.get(attachmentId)}
                    isShown={shownId === attachmentId}
                    canChange={canChange}
                    onShow={() => {
                      onShow(attachmentId);
                    }}
                    below={
                      drawing && (
                        <ConversionPanel
                          conversion={{ ...drawing, fileId: attachmentId }}
                          confirm={confirm}
                          unconfirmed={t('submittals.files.compare')}
                          onCheckAgain={() => void files.refetch()}
                        />
                      )
                    }
                  >
                    {drawing?.mayDownloadSource && byId.get(attachmentId)?.status === 'clean' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        isLoading={save.isPending && save.variables === attachmentId}
                        onClick={() => {
                          save.mutate(attachmentId);
                        }}
                      >
                        {t('submittals.files.saveCad')}
                      </Button>
                    )}
                    {canChange && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={change.isPending}
                        onClick={() => {
                          change.mutate({ attachmentId });
                        }}
                      >
                        {t('submittals.files.remove')}
                      </Button>
                    )}
                  </FileRow>
                ),
              )}
            </ul>
          )}
          {save.error && (
            <p role="alert" className="text-sm text-critical">
              {t('submittals.answer.saveFailed')}
            </p>
          )}
          {others.length > 0 && (
            <div className="flex flex-col gap-1">
              <Heading level={3} className="text-base font-medium">
                {t('submittals.files.others')}
              </Heading>
              <p className="text-sm text-text-muted">{t('submittals.files.othersHint')}</p>
              <ul className="flex flex-col divide-y divide-divider">
                {others.map((file) => (
                  <FileRow
                    key={file.id}
                    file={file}
                    isShown={shownId === file.id}
                    canChange={canChange}
                    onShow={() => {
                      onShow(file.id);
                    }}
                  >
                    {canChange && (file.status === 'clean' || file.status === 'quarantined') && (
                      <AddAs
                        submittal={submittal}
                        isBusy={change.isPending}
                        onAdd={(role) => {
                          change.mutate({ attachmentId: file.id, role });
                        }}
                      />
                    )}
                    {/* Every upload of the revision counts at submit: each has its way out. */}
                    {canChange && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={change.isPending}
                        onClick={() => {
                          change.mutate({ attachmentId: file.id });
                        }}
                      >
                        {t('submittals.files.remove')}
                      </Button>
                    )}
                  </FileRow>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {/* Says politely that a copy is made or refused; it is there before there is news. */}
      <p role="status" className="sr-only">
        {settled
          .map(
            (file) =>
              `${t(fileRoleKey(submittal.kind, file.role))}: ${t(`submittals.files.copy.${settledAs(file)}`)}`,
          )
          .join('. ')}
      </p>
      {change.error && <CommandError error={change.error} />}
      {canChange && <UploadForm projectId={projectId} submittal={submittal} />}
    </Card>
  );
}

function FileRow({
  roleName,
  copy,
  file,
  isShown,
  canChange,
  onShow,
  below,
  children,
}: {
  /** What the file is to the submittal; none for a file that is not part of it. */
  readonly roleName?: string;
  /** What stands under the row, across its width. */
  readonly below?: React.ReactNode;
  /** Only for a file of the submittal. */
  readonly copy?: Copy;
  /** Absent when the file the submittal names is no longer listed. */
  readonly file: AttachmentResponse | undefined;
  readonly isShown: boolean;
  /** Whether the person may take files off, and so is told what to do about one that is stuck. */
  readonly canChange: boolean;
  readonly onShow: () => void;
  readonly children?: React.ReactNode;
}) {
  const { t } = useTranslation('document-control');
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-col items-start gap-1">
        {roleName && <span className="font-medium">{roleName}</span>}
        <span className="text-sm break-all">
          {file ? <bdi>{file.filename}</bdi> : t('submittals.files.unavailable')}
        </span>
        {file && <FileState file={file} copy={copy} canChange={canChange} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {file?.status === 'clean' && (
          <Button variant="secondary" size="sm" aria-pressed={isShown} onClick={onShow}>
            {t('submittals.files.open')}
          </Button>
        )}
        {children}
      </div>
      {below && <div className="w-full">{below}</div>}
    </li>
  );
}

/**
 * Where a file stands, in words also when it cannot go on by itself: with the safety check until it
 * has passed, then, for a file of the submittal, with the copy its reviewer reads.
 */
function FileState({
  file,
  copy,
  canChange,
}: {
  readonly file: AttachmentResponse;
  readonly copy: Copy | undefined;
  readonly canChange: boolean;
}) {
  const { t } = useTranslation(['document-control', 'errors']);
  if (file.status === 'clean' && copy !== undefined) {
    const state = copy.state === 'not_needed' ? 'ready' : copy.state;
    return (
      <>
        {copy.isUncompared ? (
          <Badge tone="info">{t('submittals.files.copy.compare')}</Badge>
        ) : (
          <Badge tone={COPY_TONE[state]}>{t(`submittals.files.copy.${state}`)}</Badge>
        )}
        {copy.failureCode !== null && (
          <span className="text-sm text-critical">
            {t(copyFailureTextKey(copy.failureCode), { ns: 'errors' })}
          </span>
        )}
      </>
    );
  }
  const reason = file.refusalReason;
  // A file that passed is the ordinary case and says so quietly; the rest stand out.
  if (!reason && file.status === 'clean') {
    return (
      <span className="flex items-center gap-1 text-xs text-text-muted">
        <CheckIcon className="size-3.5 shrink-0" />
        {t('submittals.files.status.clean')}
      </span>
    );
  }
  return (
    <>
      <Badge tone={reason ? 'danger' : STATUS_TONE[file.status]}>
        {t(`submittals.files.status.${reason ? 'rejected' : file.status}`)}
      </Badge>
      {reason && <span className="text-sm">{t(`submittals.files.refusal.${reason}`)}</span>}
      {!reason && file.status === 'scan_failed' && canChange && (
        <span className="text-sm text-text-muted">{t('submittals.files.scanFailedHint')}</span>
      )}
    </>
  );
}
