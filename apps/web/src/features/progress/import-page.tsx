import './locale-types';
import type { BaselineImport } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  buttonStyles,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
} from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { FileUnusableError, useCheckFile, useSaveImport } from './import-queries';
import { Report } from './import-report';

const KINDS = ['programme', 'weekly'] as const satisfies readonly BaselineImport['kind'][];

/** A planner loads the baseline programme: check the file first, then save it as a draft. */
export function ImportPage() {
  const { t } = useTranslation('progress');
  const user = useSignedInUser();
  const projectId = useProjectId() ?? '';
  const can = useCan();
  const check = useCheckFile(projectId);
  const save = useSaveImport(user, projectId);
  const [kind, setKind] = useState<BaselineImport['kind']>('programme');
  const [file, setFile] = useState<File>();
  const inputId = useId();
  useDocumentTitle(t('import.title'));

  const header = (
    <>
      <PageHeader title={t('import.title')} description={t('import.description')} />
      <p className="mb-4">
        <Link to="/projects/$projectId/progress" params={{ projectId }} className="underline">
          {t('import.back')}
        </Link>
      </p>
    </>
  );
  if (!can('schedule:import')) {
    return (
      <>
        {header}
        <EmptyState title={t('import.notAllowed')} />
      </>
    );
  }

  const checked = check.data;
  const saved = save.data;
  // A new file or kind makes the last answer stale.
  const forget = () => {
    check.reset();
    save.reset();
  };
  return (
    <>
      {header}
      <form
        className="flex flex-col items-start gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (file) {
            save.reset();
            check.mutate({ kind, file });
          }
        }}
      >
        <Select
          label={t('import.kind')}
          className="w-full max-w-sm"
          value={kind}
          options={KINDS.map((value) => ({ value, label: t(`import.${value}`) }))}
          onChange={(event) => {
            setKind(event.target.value as BaselineImport['kind']);
            forget();
          }}
        />
        <div className="flex flex-col items-start gap-2">
          {/* The browser words its own file control in its own language, so it is drawn here. */}
          <input
            id={inputId}
            type="file"
            accept=".csv"
            disabled={check.isPending}
            className="peer sr-only"
            onChange={(event) => {
              setFile(event.target.files?.[0]);
              event.target.value = '';
              forget();
            }}
          />
          <label
            htmlFor={inputId}
            className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2 peer-disabled:opacity-60`}
          >
            {t('import.file')}
          </label>
          {file && <bdi dir="ltr">{file.name}</bdi>}
          <p className="text-sm text-text-muted">{t('import.fileHint')}</p>
        </div>
        <Button type="submit" isLoading={check.isPending} disabled={!file}>
          {t('import.check')}
        </Button>
        {check.isPending && (
          <p role="status" className="text-text-muted">
            {t('import.checking')}
          </p>
        )}
      </form>
      {check.error && (
        <ErrorState
          title={t(check.error instanceof FileUnusableError ? 'import.unusable' : 'import.failed')}
          error={check.error}
        />
      )}
      {checked?.report && <Report report={checked.report} />}
      {checked?.status === 'valid' && !saved && (
        <Button
          className="mt-4"
          isLoading={save.isPending}
          onClick={() => {
            save.mutate(checked.id);
          }}
        >
          {t('import.save')}
        </Button>
      )}
      {save.error && <ErrorState title={t('import.saveFailed')} error={save.error} />}
      {saved && (
        <p role="status" className="mt-4">
          {t('import.saved')}
        </p>
      )}
    </>
  );
}
