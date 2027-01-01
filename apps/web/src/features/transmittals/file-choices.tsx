import { MAX_TRANSMITTAL_ITEMS, type TransmittalChoices } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { CheckRow } from './check-row';

type File = TransmittalChoices['files'][number];

/** The files to send. What is ticked stays ticked while the search changes what is shown. */
export function FileChoices({
  files,
  chosen,
  search,
  error,
  onSearch,
  onChange,
}: {
  readonly files: readonly File[];
  readonly chosen: ReadonlyMap<string, File>;
  readonly search: string;
  readonly error: string | undefined;
  readonly onSearch: (words: string) => void;
  readonly onChange: (next: ReadonlyMap<string, File>) => void;
}) {
  const { t, i18n } = useTranslation('document-control');
  const isArabic = i18n.language.startsWith('ar');
  const shownIds = new Set(files.map((file) => file.attachmentId));
  const shown = [...chosen.values()].filter((file) => !shownIds.has(file.attachmentId));
  const toggle = (file: File, isChosen: boolean) => {
    const next = new Map(chosen);
    if (isChosen) next.set(file.attachmentId, file);
    else next.delete(file.attachmentId);
    onChange(next);
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{t('transmittals.files')}</legend>
      {error !== undefined && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
      <TextField
        label={t('transmittals.search')}
        type="search"
        dir="auto"
        value={search}
        onChange={(event) => {
          onSearch(event.target.value);
        }}
      />
      {files.length === 0 && <p className="text-sm text-text-muted">{t('transmittals.noFiles')}</p>}
      <div className="max-h-64 overflow-y-auto">
        {[...shown, ...files].map((file) => (
          <CheckRow
            key={file.attachmentId}
            checked={chosen.has(file.attachmentId)}
            onChange={(isChosen) => {
              if (isChosen && chosen.size >= MAX_TRANSMITTAL_ITEMS) return;
              toggle(file, isChosen);
            }}
          >
            <bdi>{file.number ?? file.fileName}</bdi>
            {' · '}
            <bdi>{(isArabic ? file.titleAr : file.titleEn) ?? file.titleEn ?? file.titleAr}</bdi>
            {' · '}
            {t('transmittals.revision', { revision: file.revision })}
            <span className="block text-sm text-text-muted">
              <bdi>{file.fileName}</bdi>
            </span>
          </CheckRow>
        ))}
      </div>
    </fieldset>
  );
}
