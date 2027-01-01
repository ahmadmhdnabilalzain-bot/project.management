import {
  listAttachmentsRoute,
  listDrawingsRoute,
  submitCloseoutItemRoute,
  type AttachmentResponse,
  type CloseoutItemDetail,
  type Drawing,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { attemptFor, uploadRecordFile, type UploadAttempt } from '../../api/upload-record-file';
import { ErrorState, Skeleton, TextArea } from '../../components/ui';
import { useCommand } from './commands';
import { FormDialog } from './form-dialog';
import { useLocalTitle } from './text';

const RECORD_TYPE = 'closeout_item';
/** A file is scanned before it can go into a round. */
const CHECK_POLL_MS = 3000;

/** The files of the item, and for an as-built item the published as-built drawings. */
function useSubmittable(projectId: string, item: CloseoutItemDetail) {
  const client = useApiClient();
  const files = useQuery({
    queryKey: ['handover-files', projectId, item.id],
    queryFn: async ({ signal }): Promise<AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: RECORD_TYPE, recordId: item.id, limit: '200' },
      });
      if (!('items' in data)) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    },
    refetchInterval: (query) =>
      query.state.data?.some((file) => file.status === 'quarantined') === true
        ? CHECK_POLL_MS
        : false,
  });
  const drawings = useQuery({
    queryKey: ['handover-drawings', projectId, item.disciplineCode],
    enabled: item.category === 'as_built_drawing',
    queryFn: async ({ signal }): Promise<Drawing[]> => {
      const { data, status } = await client.call(listDrawingsRoute, {
        signal,
        params: { projectId },
        query: {
          'filter[drawingType]': 'as_built',
          'filter[container]': 'published',
          ...(item.disciplineCode === null
            ? {}
            : { 'filter[disciplineCode]': item.disciplineCode }),
          limit: '200',
        },
      });
      if (!('data' in data)) throw unexpectedAnswer(listDrawingsRoute.operationId, status);
      return data.data;
    },
  });
  return { files, drawings };
}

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
  const titleOf = useLocalTitle();
  const command = useCommand(projectId);
  const { files, drawings } = useSubmittable(projectId, item);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [sheets, setSheets] = useState<readonly string[]>([]);
  const [declared, setDeclared] = useState(false);
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState<'files' | 'declaration'>();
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
        if (chosen.length + sheets.length === 0) {
          setMissing('files');
          return;
        }
        if (!declared) {
          setMissing('declaration');
          return;
        }
        setMissing(undefined);
        const body = {
          attachmentIds: [...chosen],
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
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">{t('files')}</legend>
        {files.isPending && <Skeleton />}
        {files.data?.map((file) => (
          <label key={file.id} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={chosen.includes(file.id)}
              disabled={file.status !== 'clean'}
              onChange={() => {
                setChosen(toggle(chosen, file.id));
              }}
            />
            <bdi>{file.filename}</bdi>
            {file.status !== 'clean' && (
              <span className="text-sm text-text-muted">{t('beingChecked')}</span>
            )}
          </label>
        ))}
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
      </fieldset>
      {item.category === 'as_built_drawing' && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">{t('asBuilt')}</legend>
          {drawings.data?.length === 0 && <p className="text-text-muted">{t('noAsBuilt')}</p>}
          {drawings.data?.map((drawing) => {
            const revision = drawing.currentRevision;
            if (revision === null) return null;
            return (
              <label key={revision.id} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={sheets.includes(revision.id)}
                  onChange={() => {
                    setSheets(toggle(sheets, revision.id));
                  }}
                />
                <bdi dir="ltr">{`${drawing.ref} ${revision.code}`}</bdi>
                <bdi>{titleOf(drawing)}</bdi>
              </label>
            );
          })}
        </fieldset>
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
      {missing !== undefined && (
        <p role="alert" className="font-medium text-attention">
          {t(missing === 'files' ? 'chooseFiles' : 'declarePriceFree')}
        </p>
      )}
    </FormDialog>
  );
}
