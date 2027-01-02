import { MAX_STAMP_IMAGE_BYTES } from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

const asBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      // "data:image/png;base64,....": the API takes what follows the comma.
      const url = typeof reader.result === 'string' ? reader.result : '';
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('The file could not be read.'));
    };
    reader.readAsDataURL(file);
  });

/** The stamp image: a PNG within the size the server takes, said before anything is sent. */
export function ImageField({
  isMissing,
  onChange,
}: {
  readonly isMissing: boolean;
  readonly onChange: (imageBase64: string | null) => void;
}) {
  const { t } = useTranslation('stamps');
  const id = useId();
  const [problem, setProblem] = useState<'notPng' | 'tooLarge' | 'unreadable' | null>(null);
  const shown = problem ?? (isMissing ? 'imageMissing' : null);

  const take = async (file: File | undefined) => {
    onChange(null);
    setProblem(null);
    if (file === undefined) return;
    if (file.type !== 'image/png') setProblem('notPng');
    else if (file.size > MAX_STAMP_IMAGE_BYTES) setProblem('tooLarge');
    else {
      try {
        onChange(await asBase64(file));
      } catch {
        // The person is told under the field; there is nothing else to clean up.
        setProblem('unreadable');
      }
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {t('form.image')}
      </label>
      <input
        id={id}
        type="file"
        accept="image/png"
        aria-describedby={`${id}-hint`}
        aria-invalid={shown !== null}
        className="min-h-11 text-sm"
        onChange={(event) => void take(event.target.files?.[0])}
      />
      <p id={`${id}-hint`} className="text-sm text-text-muted">
        {t('form.imageHint')}
      </p>
      {shown !== null && (
        <p role="alert" className="text-sm text-critical">
          {t(`form.${shown}`)}
        </p>
      )}
    </div>
  );
}
