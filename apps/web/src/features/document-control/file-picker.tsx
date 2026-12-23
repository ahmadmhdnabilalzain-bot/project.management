import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { buttonStyles } from '../../components/ui';
import type { Grouped } from './drawing-files';

/** Chooses files, one or many, and names the ones this place does not take. */
export function FilePicker({
  acceptsDxf,
  refused,
  isDisabled,
  onChoose,
}: {
  readonly acceptsDxf: boolean;
  readonly refused: Grouped['refused'];
  readonly isDisabled: boolean;
  readonly onChoose: (files: readonly File[]) => void;
}) {
  const { t } = useTranslation('document-control');
  const inputId = useId();
  return (
    <div className="flex flex-col items-start gap-2">
      {/* The browser words its own file control in its own language, so it is drawn here. */}
      <input
        id={inputId}
        type="file"
        multiple
        accept={acceptsDxf ? '.pdf,.dxf' : '.pdf'}
        disabled={isDisabled}
        className="peer sr-only"
        onChange={(event) => {
          onChoose([...(event.target.files ?? [])]);
          // The same file may be chosen again after it was taken off.
          event.target.value = '';
        }}
      />
      <label
        htmlFor={inputId}
        className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2 peer-disabled:opacity-60`}
      >
        {t('add.chooseFiles')}
      </label>
      <p className="text-sm text-text-muted">{t(acceptsDxf ? 'add.hintDxf' : 'add.hint')}</p>
      {refused.length > 0 && (
        // The alert is around the list: on the list itself it would stop being one.
        <div role="alert" className="text-sm text-critical">
          <ul>
            {refused.map(({ file, why }) => (
              <li key={file.name}>
                <bdi dir="ltr">{file.name}</bdi>{' '}
                {t(why === 'type' ? 'add.wrongType' : 'add.dxfOff')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
