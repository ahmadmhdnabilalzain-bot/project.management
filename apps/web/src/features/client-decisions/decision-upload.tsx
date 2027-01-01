import {
  DECISION_FILE_ROLES,
  PROBLEM_CODES,
  type DecisionDetail,
  type DecisionFileRole,
} from '@pm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { projectQueryKeys } from '../../api/query-keys';
import { Button, buttonStyles, ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useRecordUpload } from '../submittals/file-queries';
import { CheckBox } from './check-box';
import { useBilingual } from './decision-text';
import { DECISION_RECORD_TYPE, useDecisionPart, useRefreshDecisions } from './queries';

const isOptionRole = (role: DecisionFileRole) =>
  role === 'option_image' || role === 'option_datasheet';

/** An upload that has no role yet joins only after its uploader declares it holds no price. */
export function Attach({
  filename,
  isPending,
  onAttach,
}: {
  readonly filename: string;
  readonly isPending: boolean;
  readonly onAttach: () => void;
}) {
  const { t } = useTranslation('decisions');
  const [isPriceless, setPriceless] = useState(false);
  return (
    <div className="flex flex-col items-start gap-1">
      <CheckBox label={t('noPrices')} checked={isPriceless} onChange={setPriceless} />
      <Button
        variant="secondary"
        size="sm"
        isLoading={isPending}
        disabled={!isPriceless}
        aria-label={t('attachNamed', { name: filename })}
        onClick={onAttach}
      >
        {t('attach')}
      </Button>
    </div>
  );
}

/** Upload, then say what the file is. The uploader declares that it holds no price. */
export function Upload({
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
          // The declaration was made about the file chosen before.
          setPriceless(false);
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
