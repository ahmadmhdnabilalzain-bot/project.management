import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buttonStyles } from '../../components/ui';

/** One CSV file. The browser words its own file control in its own language, so it is drawn here. */
export function FileField({
  label,
  onChoose,
}: {
  readonly label: string;
  readonly onChoose: (file: File | undefined) => void;
}) {
  const { t } = useTranslation('document-control');
  const id = useId();
  const [name, setName] = useState<string>();
  return (
    <div className="flex flex-col gap-1">
      <p id={`${id}-label`} className="font-medium">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id={id}
          type="file"
          accept=".csv,text/csv"
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-name`}
          className="peer sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            setName(file?.name);
            onChoose(file);
          }}
        />
        <label
          htmlFor={id}
          className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2`}
        >
          {t('requirements.import.choose')}
        </label>
        <span id={`${id}-name`} className="text-sm text-text-muted">
          {name === undefined ? t('requirements.import.noneChosen') : <bdi dir="ltr">{name}</bdi>}
        </span>
      </div>
    </div>
  );
}
