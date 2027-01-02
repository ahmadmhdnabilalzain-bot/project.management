import { MAX_SUBMISSION_PLAN_FILE } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useImportPlan } from './queries';

type Refusal = 'noFile' | 'tooLarge' | 'notUtf8';

/** The text of a chosen file, or why it cannot be sent. */
async function read(file: File): Promise<{ text: string } | { refusal: Refusal }> {
  if (file.size > MAX_SUBMISSION_PLAN_FILE) return { refusal: 'tooLarge' };
  const text = await file.text();
  // Another encoding would arrive as question marks in place of the Arabic.
  return text.includes('\uFFFD') ? { refusal: 'notUtf8' } : { text };
}

/** The server names a bad cell as `csv.line.4.system_code`. */
const LINE = /^csv\.line\.(\d+)(?:\.(.+))?$/;

/** Adds the rows of a CSV file, all or none. */
export function ImportDialog({
  projectId,
  onClose,
}: {
  readonly projectId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const field = useId();
  const load = useImportPlan(user, projectId);
  const [file, setFile] = useState<File>();
  const [refusal, setRefusal] = useState<Refusal>();

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setRefusal(undefined);
    load.reset();
    if (file === undefined) {
      setRefusal('noFile');
      return;
    }
    const content = await read(file);
    if ('refusal' in content) setRefusal(content.refusal);
    else load.mutate(content.text);
  };

  const lines = (load.error instanceof ApiError ? (load.error.problem?.errors ?? []) : []).flatMap(
    ({ path }) => {
      const [, line, column] = LINE.exec(path) ?? [];
      return line === undefined ? [] : [{ path, line, column }];
    },
  );

  return (
    <Dialog
      isOpen
      title={t('submissionPlan.import.open')}
      description={t('submissionPlan.import.hint')}
      onClose={onClose}
      footer={
        load.data ? (
          <Button onClick={onClose}>{t('submissionPlan.import.done')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('submittals.cancel')}
            </Button>
            <Button type="submit" form={form} isLoading={load.isPending}>
              {t('submissionPlan.import.load')}
            </Button>
          </>
        )
      }
    >
      {load.data ? (
        <div role="status" className="flex flex-col gap-2">
          <p>{t('submissionPlan.import.added', { count: load.data.added })}</p>
          {load.data.ignoredColumns.length > 0 && (
            <p className="text-text-muted">
              {t('submissionPlan.import.ignored', { list: load.data.ignoredColumns.join(', ') })}
            </p>
          )}
        </div>
      ) : (
        <form
          id={form}
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-3"
        >
          {load.error && (
            <ErrorState
              title={t('submissionPlan.import.failed')}
              description={t('submissionPlan.import.nothingAdded')}
              error={load.error}
              headingLevel={3}
            >
              {lines.length > 0 && (
                <ul className="list-disc ps-5 text-sm">
                  {lines.map(({ path, line, column }) => (
                    <li key={path}>
                      {t('submissionPlan.import.line', { line })}
                      {column !== undefined && (
                        <>
                          {' — '}
                          <bdi>{column}</bdi>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </ErrorState>
          )}
          {refusal && (
            <p role="alert" className="text-critical">
              {t(`submissionPlan.import.${refusal}`)}
            </p>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={field} className="font-medium">
              {t('submissionPlan.import.file')}
            </label>
            <input
              id={field}
              type="file"
              accept=".csv,text/csv"
              className="min-h-11 text-sm"
              onChange={(event) => {
                setFile(event.target.files?.[0]);
              }}
            />
          </div>
        </form>
      )}
    </Dialog>
  );
}
