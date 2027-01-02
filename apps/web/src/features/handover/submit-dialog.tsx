import { submitCloseoutItemRoute, type CloseoutItemDetail } from '@pm/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { attemptFor, uploadRecordFile, type UploadAttempt } from '../../api/upload-record-file';
import { ErrorState, TextArea } from '../../components/ui';
import { useCommand } from './commands';
import { FormDialog } from './form-dialog';
import {
  DrawingChoices,
  FileChoices,
  isAwaitingCheck,
  RECORD_TYPE,
  useSubmittable,
} from './submit-files';

const MISSING_KEYS = {
  upload: 'stillUploading',
  files: 'chooseFiles',
  declaration: 'declarePriceFree',
  check: 'stillChecking',
} as const;

export function SubmitDialog({
  projectId,
  item,
  onClose,
}: {
  readonly projectId: string;
  readonly item: CloseoutItemDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('handover');
  const client = useApiClient();
  const command = useCommand(projectId);
  const { files, drawings } = useSubmittable(projectId, item);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [sheets, setSheets] = useState<readonly string[]>([]);
  const [declared, setDeclared] = useState(false);
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState<keyof typeof MISSING_KEYS>();
  const [isUploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const attempt = useRef<UploadAttempt>(undefined);

  const upload = async (file: File) => {
    setUploading(true);
    setUploadError(null);
    attempt.current = attemptFor(attempt.current, item.id, file);
    try {
      const added = await uploadRecordFile(
        client,
        { projectId, recordType: RECORD_TYPE, recordId: item.id },
        file,
        attempt.current,
        () => undefined,
      );
      setChosen((before) => (before.includes(added.id) ? before : [...before, added.id]));
      await files.refetch();
    } catch (error) {
      setUploadError(error);
    } finally {
      setUploading(false);
    }
  };
  const toggle = (list: readonly string[], id: string) =>
    list.includes(id) ? list.filter((one) => one !== id) : [...list, id];

  return (
    <FormDialog
      title={t('action.submit')}
      confirm={t('action.submit')}
      isSending={command.isPending}
      error={command.error}
      onClose={onClose}
      onSubmit={() => {
        if (isUploading) {
          setMissing('upload');
          return;
        }
        const ticked = (files.data?.items ?? []).filter((file) => chosen.includes(file.id));
        // Only a file that passed the check is sent; one still being checked holds the round back,
        // and so does one just added that the list does not show yet.
        const clean = ticked.filter((file) => file.status === 'clean').map((file) => file.id);
        if (ticked.length < chosen.length || ticked.some(isAwaitingCheck)) {
          setMissing('check');
          return;
        }
        if (clean.length + sheets.length === 0) {
          setMissing('files');
          return;
        }
        if (!declared) {
          setMissing('declaration');
          return;
        }
        setMissing(undefined);
        const body = {
          attachmentIds: clean,
          drawingRevisionIds: [...sheets],
          priceFreeDeclared: true,
          ...(note.trim() === '' ? {} : { note: note.trim() }),
        };
        command.mutate(
          async (api, key) =>
            api.call(submitCloseoutItemRoute, {
              params: { projectId, itemId: item.id },
              body,
              idempotencyKey: key([item.id, item.rowVersion, body]),
            }),
          { onSuccess: onClose },
        );
      }}
    >
      <FileChoices
        files={files}
        chosen={chosen}
        onToggle={(id) => {
          setChosen(toggle(chosen, id));
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-sm">{t(isUploading ? 'uploading' : 'addFile')}</span>
          <input
            type="file"
            disabled={isUploading}
            className="min-h-11"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void upload(file);
            }}
          />
        </label>
        {uploadError !== null && (
          <ErrorState title={t('uploadFailed')} error={uploadError} headingLevel={3} />
        )}
      </FileChoices>
      {item.category === 'as_built_drawing' && (
        <DrawingChoices
          drawings={drawings}
          chosen={sheets}
          onToggle={(id) => {
            setSheets(toggle(sheets, id));
          }}
        />
      )}
      <TextArea
        label={t('note')}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={declared}
          onChange={(event) => {
            setDeclared(event.target.checked);
          }}
        />
        <span>{t('priceFree')}</span>
      </label>
      {missing !== undefined && (missing !== 'upload' || isUploading) && (
        <p role="alert" className="font-medium text-attention">
          {t(MISSING_KEYS[missing])}
        </p>
      )}
    </FormDialog>
  );
}
