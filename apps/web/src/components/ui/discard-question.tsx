import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './button';

/** Takes the place of the dialog's actions while it asks. */
export function DiscardQuestion({
  onKeep,
  onDiscard,
}: {
  readonly onKeep: () => void;
  readonly onDiscard: () => void;
}) {
  const { t } = useTranslation('ui');
  const keep = useRef<HTMLButtonElement>(null);
  // Focus starts on the answer that loses nothing.
  useEffect(() => {
    keep.current?.focus();
  }, []);

  return (
    <div className="flex flex-col gap-3 border-t border-card-line pt-4">
      <p role="alert">{t('discard.question')}</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button variant="danger" onClick={onDiscard}>
          {t('discard.confirm')}
        </Button>
        <Button ref={keep} variant="secondary" onClick={onKeep}>
          {t('discard.keep')}
        </Button>
      </div>
    </div>
  );
}
