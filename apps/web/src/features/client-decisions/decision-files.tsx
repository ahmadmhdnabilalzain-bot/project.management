import {
  DECISION_FILE_ROLES,
  PROBLEM_CODES,
  type AttachmentResponse,
  type DecisionDetail,
  type DecisionFileRole,
} from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { projectQueryKeys } from '../../api/query-keys';
import {
  Badge,
  Button,
  buttonStyles,
  Card,
  ErrorState,
  Heading,
  Select,
  Skeleton,
} from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isRefusal } from '../document-control/file-access';
import { CommandError } from '../submittals/command-error';
import { useRecordUpload, useRevisionFiles, useWatchChecks } from '../submittals/file-queries';
import { FileView } from '../submittals/file-view';
import { CheckBox } from './check-box';
import { useBilingual } from './decision-text';
import { DECISION_RECORD_TYPE, useDecisionPart, useRefreshDecisions } from './queries';

const isOptionRole = (role: DecisionFileRole) =>
  role === 'option_image' || role === 'option_datasheet';

const isStillComing = (file: Pick<AttachmentResponse, 'status'>) =>
  file.status === 'pending_upload' || file.status === 'quarantined';

/** The pictures, data sheets and other files of a decision. */
export function DecisionFiles({
  projectId,
  decision,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const pick = useBilingual();
  const files = useRevisionFiles(user, projectId, decision.id, DECISION_RECORD_TYPE);
  useWatchChecks(user, projectId, decision.id, DECISION_RECORD_TYPE);
  const part = useDecisionPart(user, projectId, decision);
  const [shown, setShown] = useState<AttachmentResponse>();
  const canEdit = decision.actions.includes('edit');
  const placed = new Map(decision.files.map((file) => [file.attachmentId, file]));
  // A file nobody gave a role is not part of the decision; only its uploader is told of it.
  const list = (files.data ?? []).filter((file) => canEdit || placed.has(file.id));
  const optionName = (optionId: string | null) => {
    const option = decision.options.find((candidate) => candidate.id === optionId);
    return option === undefined ? null : pick(option.labelEn, option.labelAr);
  };

  return (
    <Card className="flex flex-col items-start gap-3">
      <Heading level={2} className="text-lg">
        {t('files')}
      </Heading>
      {part.error && <CommandError error={part.error} />}
      {files.error && !files.data ? (
        isRefusal(files.error) ? (
          <p className="text-text-muted">{t('noFiles')}</p>
        ) : (
          <ErrorState
            title={t('errorTitle')}
            error={files.error}
            onRetry={() => void files.refetch()}
            headingLevel={3}
          />
        )
      ) : !files.data ? (
        <Skeleton />
      ) : list.length === 0 ? (
        <p className="text-text-muted">{t('noFiles')}</p>
      ) : (
        <ul className="flex w-full flex-col divide-y divide-divider">
          {list.map((file) => {
            const role = placed.get(file.id);
            const option = role === undefined ? null : optionName(role.optionId);
            return (
              <li key={file.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                <p className="text-sm break-all">
                  <bdi>{file.filename}</bdi>
                </p>
                <p className="text-sm text-text-muted">
                  {role === undefined ? t('notOnDecision') : t(`role.${role.role}`)}
                  {option !== null && (
                    <>
                      {' · '}
                      <bdi>{option}</bdi>
                    </>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {file.status === 'clean' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-pressed={shown?.id === file.id}
                      aria-label={t('openNamed', { name: file.filename })}
                      onClick={() => {
                        setShown(shown?.id === file.id ? undefined : file);
                      }}
                    >
                      {t('open')}
                    </Button>
                  ) : (
                    <Badge tone={isStillComing(file) ? 'info' : 'danger'}>
                      {t(isStillComing(file) ? 'checking' : 'refusedFile')}
                    </Badge>
                  )}
                  {canEdit && (
                    <Button
                      variant="secondary"
                      size="sm"
                      isLoading={part.isPending}
                      aria-label={t(role === undefined ? 'attachNamed' : 'removeFileNamed', {
                        name: file.filename,
                      })}
                      onClick={() => {
                        part.mutate(
                          role === undefined
                            ? {
                                change: 'addFile',
                                body: {
                                  attachmentId: file.id,
                                  role: 'decision_support',
                                  containsPrices: false,
                                },
                              }
                            : { change: 'removeFile', fileId: role.id },
                        );
                      }}
                    >
                      {t(role === undefined ? 'attach' : 'remove')}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {shown && <FileView projectId={projectId} file={shown} />}
      {canEdit && <Upload projectId={projectId} decision={decision} />}
    </Card>
  );
}

/** Upload, then say what the file is. The uploader declares that it holds no price. */
function Upload({
  projectId,
  decision,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const queries = useQueryClient();
  const pick = useBilingual();
  const add = useDecisionPart(user, projectId, decision);
  const refresh = useRefreshDecisions(user, projectId);
  const [role, setRole] = useState<DecisionFileRole>('decision_support');
  const [optionId, setOptionId] = useState('');
  const [isPriceless, setPriceless] = useState(false);
  const [file, setFile] = useState<File>();
  const [isTried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const upload = useRecordUpload(
    projectId,
    { recordType: DECISION_RECORD_TYPE, recordId: decision.id },
    (attachmentId) =>
      add.mutateAsync({
        change: 'addFile',
        body: {
          attachmentId,
          role,
          ...(isOptionRole(role) ? { optionId } : {}),
          containsPrices: false,
        },
      }),
    async () => {
      await refresh();
      // The list of files is kept under the key the submittal screens use for theirs.
      await queries.invalidateQueries({
        queryKey: [...projectQueryKeys.detail(user, projectId), 'submittals', 'files'],
      });
    },
  );
  const needsOption = isOptionRole(role) && optionId === '';
  const isLocked =
    upload.error instanceof ApiError && upload.error.code === PROBLEM_CODES.attachmentEncrypted;
  const roles = DECISION_FILE_ROLES.filter(
    (candidate) => decision.options.length > 0 || !isOptionRole(candidate),
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (!file || !isPriceless || needsOption) return;
    upload.mutate(
      { file },
      {
        onSuccess: () => {
          setFile(undefined);
          setTried(false);
          setPriceless(false);
          if (input.current) input.current.value = '';
        },
      },
    );
  };

  return (
    <form noValidate className="flex w-full flex-col items-start gap-2" onSubmit={submit}>
      <Select
        label={t('field.role')}
        options={roles.map((candidate) => ({ value: candidate, label: t(`role.${candidate}`) }))}
        value={role}
        onChange={(event) => {
          setRole(event.target.value as DecisionFileRole);
        }}
      />
      {isOptionRole(role) && (
        <Select
          label={t('field.option')}
          required
          placeholder={t('choose')}
          options={decision.options.map((option) => ({
            value: option.id,
            label: pick(option.labelEn, option.labelAr),
          }))}
          value={optionId}
          error={isTried && needsOption ? t('formError.required') : undefined}
          onChange={(event) => {
            setOptionId(event.target.value);
          }}
        />
      )}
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
        {t('chooseFile')}
      </label>
      <p id={`${inputId}-name`} className="text-sm break-all text-text-muted">
        {file ? <bdi>{file.name}</bdi> : t('noFileChosen')}
      </p>
      <CheckBox label={t('noPrices')} checked={isPriceless} onChange={setPriceless} />
      {isTried && (!file || !isPriceless) && (
        <p role="alert" className="text-sm text-critical">
          {t(!file ? 'formError.file' : 'formError.noPrices')}
        </p>
      )}
      {upload.progress && <p role="status">{t('uploading')}</p>}
      {upload.error && (
        <ErrorState
          title={t('uploadFailed')}
          description={t(isLocked ? 'uploadRefused' : 'uploadKept')}
          error={upload.error}
          headingLevel={3}
        />
      )}
      <Button type="submit" variant="secondary" isLoading={upload.isPending}>
        {t('upload')}
      </Button>
    </form>
  );
}
