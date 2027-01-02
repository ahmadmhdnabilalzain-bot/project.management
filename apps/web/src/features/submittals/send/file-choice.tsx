import { useTranslation } from 'react-i18next';
import type { SendableFile } from './send-files';

/** The documents of the answer, each taken or left: for an email and for paper alike. */
export function FileChoice({
  files,
  unticked,
  onChange,
}: {
  readonly files: readonly SendableFile[];
  readonly unticked: ReadonlySet<string>;
  readonly onChange: (unticked: ReadonlySet<string>) => void;
}) {
  const { t } = useTranslation('document-control');
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{t('submittals.send.files')}</legend>
      {files.length === 0 && (
        <p className="text-sm text-text-muted">{t('submittals.send.noFiles')}</p>
      )}
      {files.map((file) => (
        <label key={file.id} className="flex items-start gap-2 py-1">
          <input
            type="checkbox"
            className="mt-1 size-4"
            checked={!unticked.has(file.id)}
            onChange={() => {
              const next = new Set(unticked);
              if (!next.delete(file.id)) next.add(file.id);
              onChange(next);
            }}
          />
          <span className="min-w-0">
            {t(`submittals.answer.document.${file.kind}`)}
            {/* The line follows the page's direction; only the words inside keep their own. */}
            <span className="block text-sm">
              <bdi>{file.organisationName}</bdi>
            </span>
            <span className="block text-sm break-all text-text-muted">
              <bdi>{file.filename}</bdi>
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
