/** The ways out when the marks on screen and on the server have parted. */
import type { MarkupAnnotation } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';
import type { DraftStore } from './draft-store';
import { centreOf } from './geometry';
import { usePlace } from './use-place';

/** Two versions of the marks: both are kept unless the person says otherwise. */
export function Conflict({ store }: { readonly store: DraftStore }) {
  const { t } = useTranslation('document-control');
  const [isTooMuch, setTooMuch] = useState(false);
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          void store.keepBoth().then((kept) => {
            setTooMuch(!kept);
          });
        }}
      >
        {t('markup.keepBoth')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() =>
          void store.keepOnlyMine((count) => window.confirm(t('markup.confirmKeepMine', { count })))
        }
      >
        {t('markup.keepMine')}
      </Button>
      <Button size="sm" variant="secondary" onClick={() => void store.takeTheirs()}>
        {t('markup.takeTheirs')}
      </Button>
      {isTooMuch && (
        <p role="alert" className="w-full font-medium text-attention">
          {t('markup.tooMuchForBoth')}
        </p>
      )}
    </>
  );
}

/** Marks of a step that was taken away: to be copied out, or let go of. */
export function LeftBehind({
  store,
  marks,
}: {
  readonly store: DraftStore;
  readonly marks: readonly MarkupAnnotation[];
}) {
  const { t } = useTranslation('document-control');
  const place = usePlace();
  const [isCopied, setCopied] = useState(false);
  const copy = () => {
    const lines = marks.map((mark) => {
      const tool = t(`markup.tool.${mark.kind === 'callout' ? 'text' : mark.kind}`);
      const words = 'text' in mark ? `: ${mark.text}` : '';
      return `${tool}, ${place(mark.page, centreOf(mark))}${words}`;
    });
    void navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopied(true);
    });
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={copy}>
        {t(isCopied ? 'markup.copied' : 'markup.copy')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          if (window.confirm(t('markup.confirmDiscard'))) store.discard();
        }}
      >
        {t('markup.discard')}
      </Button>
    </>
  );
}
