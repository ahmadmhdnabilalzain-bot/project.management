import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';

/** Order and removal, as words: arrows alone mean nothing to a screen reader or in a mirrored page. */
export function MoveButtons({
  name,
  isFirst,
  isLast,
  onMove,
  onRemove,
}: {
  readonly name: string;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onMove: (step: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation('formBuilder');
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="secondary"
        size="sm"
        disabled={isFirst}
        aria-label={t('editor.upNamed', { name })}
        onClick={() => {
          onMove(-1);
        }}
      >
        {t('editor.up')}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={isLast}
        aria-label={t('editor.downNamed', { name })}
        onClick={() => {
          onMove(1);
        }}
      >
        {t('editor.down')}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        aria-label={t('editor.removeNamed', { name })}
        onClick={onRemove}
      >
        {t('editor.remove')}
      </Button>
    </div>
  );
}
