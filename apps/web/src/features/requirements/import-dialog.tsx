import { MAX_REQUIREMENT_FILE } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useImport } from './queries';

type Which = 'clauses' | 'makers';
type Refusal = 'noFile' | 'tooLarge' | 'notUtf8';

/** The text of a chosen file, or why it cannot be sent. */
async function read(file: File): Promise<{ text: string } | { refusal: Refusal }> {
  if (file.size > MAX_REQUIREMENT_FILE) return { refusal: 'tooLarge' };
  const text = await file.text();
  // Another encoding would arrive as question marks in place of the Arabic.
  return text.includes('\uFFFD') ? { refusal: 'notUtf8' } : { text };
}

/** The server names a bad cell as `clausesCsv.line.4.value`. */
const LINE = /^(clauses|makers)Csv\.line\.(\d+)(?:\.(.+))?$/;

function FileField({
  label,
  onChoose,
}: {
  readonly label: string;
  readonly onChoose: (file: File | undefined) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept=".csv,text/csv"
        className="min-h-11 text-sm"
        onChange={(event) => {
          onChoose(event.target.files?.[0]);
        }}
      />
    </div>
  );
}

/** Fills the clauses and the makers of drafts that exist, from two CSV files. */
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
  const load = useImport(user, projectId);
  const [files, setFiles] = useState<Partial<Record<Which, File | undefined>>>({});
  const [refusal, setRefusal] = useState<Refusal>();

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setRefusal(undefined);
    load.reset();
    if (files.clauses === undefined) {
      setRefusal('noFile');
      return;
    }
    const clauses = await read(files.clauses);
    const makers = files.makers && (await read(files.makers));
    if ('refusal' in clauses) {
      setRefusal(clauses.refusal);
    } else if (makers && 'refusal' in makers) {
      setRefusal(makers.refusal);
    } else {
      load.mutate({ clausesCsv: clauses.text, makersCsv: makers?.text });
    }
  };

  const lines = (load.error instanceof ApiError ? (load.error.problem?.errors ?? []) : []).flatMap(
    ({ path }) => {
      const [, file, line, column] = LINE.exec(path) ?? [];
      return file === undefined ? [] : [{ path, file: file as Which, line: line ?? '', column }];
    },
  );

  return (
    <Dialog
      isOpen
      title={t('requirements.import.open')}
      description={t('requirements.import.hint')}
      onClose={onClose}
      footer={
        load.data ? (
          <Button onClick={onClose}>{t('requirements.import.done')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('submittals.cancel')}
            </Button>
            <Button type="submit" form={form} isLoading={load.isPending}>
              {t('requirements.import.load')}
            </Button>
          </>
        )
      }
    >
      {load.data ? (
        <div role="status" className="flex flex-col gap-2">
          <ul className="list-disc ps-5">
            {load.data.systems.map((system) => (
              <li key={system.systemCode}>
                {t('requirements.import.result', {
                  code: system.systemCode,
                  clauses: String(system.clauses),
                  makers: String(system.makers),
                })}
              </li>
            ))}
          </ul>
          {load.data.ignoredColumns.length > 0 && (
            <p className="text-text-muted">
              {t('requirements.import.ignored', { list: load.data.ignoredColumns.join(', ') })}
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
              title={t('requirements.import.failed')}
              description={t('requirements.import.nothingWritten')}
              error={load.error}
              headingLevel={3}
            >
              {lines.length > 0 && (
                <ul className="list-disc ps-5 text-sm">
                  {lines.map(({ path, file, line, column }) => (
                    <li key={path}>
                      {t(`requirements.import.${file}Line`, { line })}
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
              {t(`requirements.import.${refusal}`)}
            </p>
          )}
          <FileField
            label={t('requirements.import.clauses')}
            onChoose={(file) => {
              setFiles((chosen) => ({ ...chosen, clauses: file }));
            }}
          />
          <FileField
            label={t('requirements.import.makers')}
            onChoose={(file) => {
              setFiles((chosen) => ({ ...chosen, makers: file }));
            }}
          />
        </form>
      )}
    </Dialog>
  );
}
