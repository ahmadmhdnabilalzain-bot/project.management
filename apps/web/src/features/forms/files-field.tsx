import type { AttachmentResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useUpload } from './file-queries';

export interface FileContext {
  readonly projectId: string;
  readonly submissionId: string;
  readonly files: readonly AttachmentResponse[];
  readonly mayAttach: boolean;
}

const IMAGES = 'image/jpeg,image/png';

/** The files an answer holds: by thumb, the camera of the phone is offered for a picture. */
export function FilesField({
  label,
  ids,
  max,
  imagesOnly,
  context,
  onChange,
}: {
  readonly label: string;
  readonly ids: readonly string[];
  readonly max: number;
  readonly imagesOnly: boolean;
  readonly context: FileContext;
  /** Absent once the form no longer changes. */
  readonly onChange?: (ids: readonly string[]) => void;
}) {
  const { t } = useTranslation('forms');
  const format = useFormatters();
  const user = useSignedInUser();
  const upload = useUpload(user, context.projectId, context.submissionId);
  const nameOf = (id: string) =>
    context.files.find((file) => file.id === id)?.filename ?? t('files.unnamed');
  const stateOf = (id: string) => context.files.find((file) => file.id === id)?.status;

  const add = async (picked: readonly File[]) => {
    let held = ids;
    for (const file of picked.slice(0, max - ids.length)) {
      held = [...held, await upload.mutateAsync(file)];
      onChange?.(held);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {onChange && context.mayAttach && ids.length < max && (
        <label className="flex flex-col gap-1 text-sm font-medium text-text">
          {label}
          <input
            type="file"
            accept={imagesOnly ? IMAGES : undefined}
            multiple={max > 1}
            disabled={upload.isPending}
            className="min-h-11 text-base font-normal"
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])];
              event.target.value = '';
              // The failure is shown below from the mutation itself.
              add(picked).catch(() => undefined);
            }}
          />
        </label>
      )}
      {upload.isPending && <p role="status">{t('files.sending')}</p>}
      {upload.error && (
        <ErrorState title={t('files.failed')} error={upload.error} headingLevel={4} />
      )}
      {ids.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={label}>
          {ids.map((id, index) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-all">
                <bdi>{nameOf(id)}</bdi>
                {stateOf(id) !== undefined && stateOf(id) !== 'clean' && (
                  <span className="ms-2 text-sm text-text-muted">{t('files.checking')}</span>
                )}
              </span>
              {onChange && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onChange(ids.filter((held) => held !== id));
                  }}
                >
                  {t('files.remove', { number: format.number(index + 1) })}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
