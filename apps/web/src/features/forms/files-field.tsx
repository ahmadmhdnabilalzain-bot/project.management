import type { AttachmentResponse } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../components/ui';
import { buttonStyles } from '../../components/ui/button';
import { cx } from '../../components/ui/class-names';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useUpload } from './file-queries';
import type { Update } from './use-draft';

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
  error,
  onChange,
}: {
  readonly label: string;
  readonly ids: readonly string[];
  readonly max: number;
  readonly imagesOnly: boolean;
  readonly context: FileContext;
  readonly error?: string | undefined;
  readonly onChange: (update: Update<readonly string[]>) => void;
}) {
  const { t } = useTranslation('forms');
  const format = useFormatters();
  const user = useSignedInUser();
  const upload = useUpload(user, context.projectId, context.submissionId);
  const inputId = useId();
  const nameOf = (id: string) =>
    context.files.find((file) => file.id === id)?.filename ?? t('files.unnamed');
  const stateOf = (id: string) => context.files.find((file) => file.id === id)?.status;

  const add = async (picked: readonly File[]) => {
    for (const file of picked.slice(0, max - ids.length)) {
      const id = await upload.mutateAsync(file);
      onChange((held) => (held.includes(id) || held.length >= max ? held : [...held, id]));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {context.mayAttach && ids.length < max && (
        // The browser's own file button speaks the device's language, not the reader's.
        <span className="self-start">
          <input
            id={inputId}
            type="file"
            accept={imagesOnly ? IMAGES : undefined}
            multiple={max > 1}
            disabled={upload.isPending}
            aria-invalid={error ? true : undefined}
            className="peer sr-only"
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])];
              event.target.value = '';
              // The failure is shown below from the mutation itself.
              add(picked).catch(() => undefined);
            }}
          />
          <label
            htmlFor={inputId}
            className={cx(
              buttonStyles('secondary'),
              'min-h-11 cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-60',
            )}
          >
            {label}
          </label>
        </span>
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
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onChange((held) => held.filter((one) => one !== id));
                }}
              >
                {t('files.remove', { number: format.number(index + 1) })}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
