import { PROBLEM_CODES, type SubmittalDetail, type SubmittalFileRole } from '@pm/contracts';
import { useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, buttonStyles, ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { isDwg } from '../document-control/drawing-files';
import { useTitleBlocks } from '../document-control/title-block/use-title-blocks';
import { useFileDrop } from '../document-control/use-file-drop';
import { DrawingFacts } from './drawing-facts';
import { FILE_ROLES_OF_KIND } from './file-roles';
import { useUploadFile } from './file-queries';

const isLocked = (error: Error): boolean =>
  error instanceof ApiError && error.code === PROBLEM_CODES.attachmentEncrypted;

/** Chooses what a file is, then the file. A failed upload keeps both, to be sent again. */
export function UploadForm({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const upload = useUploadFile(user, projectId, submittal);
  const [role, setRole] = useState<SubmittalFileRole>();
  const [file, setFile] = useState<File>();
  const [isTried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const roles = FILE_ROLES_OF_KIND[submittal.kind];
  const sentPercent =
    upload.progress?.step === 'sending' ? Math.round(upload.progress.sent * 100) : undefined;

  const choose = (chosen: File | undefined) => {
    setFile(chosen);
    upload.reset();
  };
  const { isOver, dropHandlers } = useFileDrop((dropped) => {
    choose(dropped[0]);
  }, upload.isPending);
  // The title block of a shop drawing is read, to offer what it says.
  const read = useMemo(
    () =>
      submittal.kind === 'shop_drawing' && file && /\.(pdf|dxf)$/i.test(file.name)
        ? [{ id: file.name.toLowerCase(), stem: file.name, files: [file] }]
        : [],
    [submittal.kind, file],
  );
  const blocks = useTitleBlocks(read);
  const refusedDwg = file !== undefined && isDwg(file);

  const send = () => {
    setTried(true);
    if (!role || !file || refusedDwg) return;
    upload.mutate(
      { file, role },
      {
        onSuccess: () => {
          setFile(undefined);
          setRole(undefined);
          setTried(false);
          if (input.current) input.current.value = '';
        },
      },
    );
  };

  return (
    <form
      noValidate
      {...dropHandlers}
      className={`flex flex-col gap-3 rounded-card ${isOver ? 'bg-info-tint' : ''}`}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Select
        label={t('submittals.files.role')}
        placeholder={t('submittals.files.chooseRole')}
        options={roles.map((value) => ({ value, label: t(`submittals.files.roles.${value}`) }))}
        value={role ?? ''}
        error={isTried && !role ? t('submittals.files.roleNeeded') : undefined}
        disabled={upload.isPending}
        onChange={(event) => {
          setRole(roles.find((value) => value === event.target.value));
        }}
      />
      <div className="flex flex-col items-start gap-1">
        {/* The browser words its own file control in its own language, so it is drawn here. */}
        <input
          ref={input}
          id={inputId}
          type="file"
          disabled={upload.isPending}
          aria-invalid={isTried && !file ? true : undefined}
          aria-describedby={`${inputId}-name`}
          className="peer sr-only"
          onChange={(event) => {
            choose(event.target.files?.[0]);
          }}
        />
        <label
          htmlFor={inputId}
          className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus) peer-disabled:cursor-not-allowed peer-disabled:opacity-60`}
        >
          {t('submittals.files.chooseFile')}
        </label>
        <p id={`${inputId}-name`} className="text-sm break-all text-text-muted">
          {file ? <bdi>{file.name}</bdi> : t('submittals.files.noFileChosen')}
        </p>
        {refusedDwg && (
          <p role="alert" className="text-sm text-critical">
            {t('submittals.files.dwg')}
          </p>
        )}
        {isTried && !file && (
          <p role="alert" className="text-sm text-critical">
            {t('submittals.files.fileNeeded')}
          </p>
        )}
      </div>
      {file && (
        <DrawingFacts
          projectId={projectId}
          submittal={submittal}
          block={blocks[file.name.toLowerCase()]}
        />
      )}
      {upload.progress && (
        <div className="flex flex-col gap-1" role="status">
          <span className="text-sm">
            {sentPercent === undefined
              ? t('submittals.files.confirming')
              : t('submittals.files.sending', { percent: sentPercent })}
          </span>
          <progress
            aria-label={t('submittals.files.progress')}
            className="h-2 w-full accent-accent"
            max={100}
            {...(sentPercent === undefined ? {} : { value: sentPercent })}
          />
        </div>
      )}
      {upload.error && (
        <ErrorState
          title={t('submittals.files.failed')}
          // The same locked file would be refused again, and the refused one holds up the submit.
          description={t(
            isLocked(upload.error) ? 'submittals.files.refusedBody' : 'submittals.files.failedBody',
          )}
          error={upload.error}
          headingLevel={3}
        />
      )}
      <Button type="submit" className="self-start" isLoading={upload.isPending}>
        {t('submittals.files.upload')}
      </Button>
    </form>
  );
}
