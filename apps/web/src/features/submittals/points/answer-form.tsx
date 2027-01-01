import {
  POINT_LIMITS,
  type PointResponse,
  type PutPointAnswerRequest,
  type SubmittalDetail,
} from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Select, TextArea, TextField } from '../../../components/ui';
import { useRevisionFiles } from '../file-queries';
import { useSignedInUser } from '../../auth/session-context';
import { useTyped } from './typed';

/** What was done about a point, or about many at once. */
export function AnswerForm({
  projectId,
  submittal,
  at,
  initial,
  isSaving,
  onSave,
  onCancel,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  /** Names the words kept for this form. */
  readonly at: string;
  readonly initial?: {
    readonly response: PointResponse;
    readonly body: string;
    readonly fileId: string | null;
    readonly page: number | null;
  };
  readonly isSaving: boolean;
  readonly onSave: (answer: PutPointAnswerRequest, done: () => void) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const files = useRevisionFiles(user, projectId, submittal.revisionId);
  const name = useId();
  const words = useTyped(at, initial?.body ?? '');
  // The choice is kept with the words, or a reason would come back as something done.
  const chosen = useTyped(`${at}:response`, initial?.response ?? 'done');
  const response: PointResponse = chosen.value === 'not_done' ? 'not_done' : 'done';
  const [fileId, setFileId] = useState(initial?.fileId ?? '');
  const [page, setPage] = useState(String(initial?.page ?? ''));
  const [isMissing, setMissing] = useState(false);
  const named = new Set(submittal.files.map((file) => file.attachmentId));

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const body = words.value.trim();
        if (body === '') {
          setMissing(true);
          return;
        }
        const pageNo = Number(page);
        onSave(
          {
            response,
            body,
            fileId: fileId === '' ? null : fileId,
            page: fileId !== '' && Number.isInteger(pageNo) && pageNo > 0 ? pageNo : null,
          },
          () => {
            words.forget();
            chosen.forget();
          },
        );
      }}
    >
      <fieldset className="flex gap-4">
        <legend className="sr-only">{t('points.response')}</legend>
        {(['done', 'not_done'] as const).map((value) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name={name}
              checked={response === value}
              onChange={() => {
                chosen.write(value);
              }}
            />
            {t(`points.responses.${value}`)}
          </label>
        ))}
      </fieldset>
      <TextArea
        label={t(response === 'done' ? 'points.what' : 'points.why')}
        value={words.value}
        maxLength={POINT_LIMITS.textLength}
        error={isMissing && words.value.trim() === '' ? t('points.wordsNeeded') : undefined}
        onChange={(event) => {
          words.write(event.target.value);
        }}
      />
      <Select
        label={t('points.file')}
        placeholder={t('points.noFile')}
        value={fileId}
        options={(files.data ?? [])
          .filter((file) => named.has(file.id))
          .map((file) => ({ value: file.id, label: file.filename }))}
        onChange={(event) => {
          setFileId(event.target.value);
        }}
      />
      {fileId !== '' && (
        <TextField
          label={t('points.page')}
          inputMode="numeric"
          value={page}
          onChange={(event) => {
            setPage(event.target.value);
          }}
        />
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={isSaving}>
          {t('points.save')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            words.forget();
            chosen.forget();
            onCancel();
          }}
        >
          {t('points.cancel')}
        </Button>
      </div>
    </form>
  );
}
