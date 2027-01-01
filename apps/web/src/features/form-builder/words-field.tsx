import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import type { Words } from './model';

/** One text in both languages, each typed in its own direction. */
export function WordsFields({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: Words;
  readonly onChange: (value: Words) => void;
}) {
  const { t } = useTranslation('formBuilder');
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <TextField
        label={t('editor.english', { label })}
        value={value.en}
        dir="ltr"
        onChange={(event) => {
          onChange({ ...value, en: event.target.value });
        }}
      />
      <TextField
        label={t('editor.arabic', { label })}
        value={value.ar}
        dir="rtl"
        lang="ar"
        onChange={(event) => {
          onChange({ ...value, ar: event.target.value });
        }}
      />
    </div>
  );
}
