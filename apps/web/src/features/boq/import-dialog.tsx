import { BOQ_FILE_MAX_BYTES } from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buttonStyles } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useImportItems, useImportPrices } from './boq-queries';
import { FormDialog } from './form-dialog';
import { importFaults } from './import-faults';

const BYTES_AT_A_TIME = 0x8000;

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += BYTES_AT_A_TIME) {
    binary += String.fromCharCode(...bytes.subarray(at, at + BYTES_AT_A_TIME));
  }
  return btoa(binary);
}

interface ImportDialogProps {
  readonly projectId: string;
  readonly billId: string;
  /** The quantities of the bill, or the rates of the items it has. */
  readonly what: 'items' | 'prices';
  readonly onClose: () => void;
  /** Says what was loaded, once the dialog has closed. */
  readonly onDone: (message: string) => void;
}

/** One file, taken whole or not at all; a refusal names each row and column. */
export function ImportDialog({ projectId, billId, what, onClose, onDone }: ImportDialogProps) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const inputId = useId();
  const items = useImportItems(user, projectId, billId);
  const prices = useImportPrices(user, projectId, billId);
  const load = what === 'items' ? items : prices;
  const [file, setFile] = useState<File>();
  const [problem, setProblem] = useState<'missing' | 'tooLarge'>();
  const faults = importFaults(load.error);

  const send = async (chosen: File) => {
    const content = await base64Of(chosen);
    const done = () => {
      onClose();
    };
    if (what === 'items') {
      items.mutate(content, {
        onSuccess: (result) => {
          onDone(t('import.itemsDone', { count: result.itemCount }));
          done();
        },
      });
    } else {
      prices.mutate(content, {
        onSuccess: (result) => {
          onDone(t('import.pricesDone', { count: result.priced, unmatched: result.unmatched }));
          done();
        },
      });
    }
  };

  const submit = () => {
    const wrong = !file ? 'missing' : file.size > BOQ_FILE_MAX_BYTES ? 'tooLarge' : undefined;
    setProblem(wrong);
    if (!wrong && file) void send(file);
  };

  return (
    <FormDialog
      title={t(what === 'items' ? 'import.items' : 'import.prices')}
      submitLabel={t('import.load')}
      onClose={onClose}
      isSaving={load.isPending}
      error={load.error}
      onSubmit={submit}
    >
      <p className="text-sm text-text-muted">
        {t(what === 'items' ? 'import.itemsHelp' : 'import.pricesHelp')}
      </p>
      <input
        id={inputId}
        type="file"
        accept=".csv,.xlsx"
        className="peer sr-only"
        onChange={(event) => {
          setFile(event.target.files?.[0]);
          setProblem(undefined);
          load.reset();
        }}
      />
      <label
        htmlFor={inputId}
        className={`${buttonStyles('secondary')} cursor-pointer self-start peer-focus-visible:outline peer-focus-visible:outline-2`}
      >
        {t('import.choose')}
      </label>
      {file && <bdi dir="ltr">{file.name}</bdi>}
      {problem && (
        <p role="alert" className="text-sm text-critical">
          {t(`import.${problem}`)}
        </p>
      )}
      {faults.length > 0 && (
        <ul
          aria-label={t('import.faults')}
          tabIndex={0}
          className="max-h-48 overflow-y-auto text-sm text-critical"
        >
          {faults.map(({ row, column, code }, index) => (
            <li key={index}>
              {row > 0 ? `${t('import.row', { row })} ` : ''}
              {column ? `${t(`column.${column}`)}: ` : ''}
              {t(`fault.${code ?? 'TEXT_INVALID'}`)}
            </li>
          ))}
        </ul>
      )}
    </FormDialog>
  );
}
