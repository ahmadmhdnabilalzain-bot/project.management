import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, buttonStyles } from '../../components/ui';
import type { Accepts, Grouped, Refusal } from './drawing-files';
import { useFileDrop } from './use-file-drop';

const REFUSAL_TEXT = {
  type: 'add.wrongType',
  'dxf-off': 'add.dxfOff',
  'ifc-off': 'add.ifcOff',
  dwg: 'add.dwg',
} as const satisfies Record<Refusal, string>;

/** Chooses files, one or many, and names the ones this place does not take. */
export function FilePicker({
  accepts,
  refused,
  isDisabled,
  onChoose,
  onRemove,
}: {
  readonly accepts: Accepts;
  readonly refused: Grouped['refused'];
  readonly isDisabled: boolean;
  readonly onChoose: (files: readonly File[]) => void;
  readonly onRemove: (file: File) => void;
}) {
  const { t } = useTranslation('document-control');
  const inputId = useId();
  const { acceptsDxf, acceptsIfc } = accepts;
  const endings = ['.pdf', ...(acceptsDxf ? ['.dxf'] : []), ...(acceptsIfc ? ['.ifc'] : [])];
  const { isOver, dropHandlers } = useFileDrop(onChoose, isDisabled);
  return (
    <div
      {...dropHandlers}
      className={`flex flex-col items-start gap-2 rounded-card border border-dashed p-4 ${
        isOver ? 'border-accent bg-info-tint' : 'border-card-line'
      }`}
    >
      {/* The browser words its own file control in its own language, so it is drawn here. */}
      <input
        id={inputId}
        type="file"
        multiple
        accept={endings.join(',')}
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
      {acceptsIfc && <p className="text-sm text-text-muted">{t('add.hintIfc')}</p>}
      {refused.length > 0 && (
        // The alert is around the list: on the list itself it would stop being one.
        <div role="alert" className="text-sm text-critical">
          <ul>
            {refused.map(({ file, why }) => (
              <li key={file.name}>
                <bdi dir="ltr">{file.name}</bdi> {t(REFUSAL_TEXT[why])}{' '}
                <Remove file={file} isDisabled={isDisabled} onRemove={onRemove} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The files of one drawing; one that is not yet uploaded can be taken off again. */
export function ChosenFiles({
  files,
  sent,
  isDisabled,
  onRemove,
}: {
  readonly files: readonly File[];
  readonly sent: ReadonlySet<File>;
  readonly isDisabled: boolean;
  readonly onRemove: (file: File) => void;
}) {
  return (
    <ul className="flex flex-col items-start gap-1 text-sm text-text-muted">
      {files.map((file) => (
        <li key={file.name} className="flex flex-wrap items-center gap-2">
          <bdi dir="ltr">{file.name}</bdi>
          {!sent.has(file) && <Remove file={file} isDisabled={isDisabled} onRemove={onRemove} />}
        </li>
      ))}
    </ul>
  );
}

function Remove({
  file,
  isDisabled,
  onRemove,
}: {
  readonly file: File;
  readonly isDisabled: boolean;
  readonly onRemove: (file: File) => void;
}) {
  const { t } = useTranslation('document-control');
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t('add.removeNamed', { name: file.name })}
      aria-disabled={isDisabled}
      onClick={() => {
        if (!isDisabled) onRemove(file);
      }}
    >
      {t('add.remove')}
    </Button>
  );
}
