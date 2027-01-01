import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui/button';
import { Dialog } from '../../../components/ui/dialog';
import { useFormatters } from '../../../i18n/use-formatters';

export interface Picture {
  /** An imported file (`import tile from './pictures/tile.webp'`), never a `public/` address. */
  readonly src: string;
  readonly caption: string;
  /** Where it came from and its licence, or that we drew it. */
  readonly source: string;
}

/** Thumbnails, and each picture large with its caption and source. */
export function Gallery({ pictures }: { readonly pictures: readonly Picture[] }) {
  const { t } = useTranslation('showcase');
  const format = useFormatters();
  const [open, setOpen] = useState<number | null>(null);
  const picture = open === null ? undefined : pictures[open];
  const move = (by: number) => {
    setOpen((at) => (at === null ? at : (at + by + pictures.length) % pictures.length));
  };
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t('pictures')}</h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {pictures.map((each, index) => (
          <li key={each.src}>
            <button
              type="button"
              className="flex w-full flex-col gap-1 text-start"
              aria-label={t('openPicture', { caption: each.caption })}
              onClick={() => {
                setOpen(index);
              }}
            >
              <img
                src={each.src}
                alt=""
                loading="lazy"
                className="aspect-4/3 w-full rounded-control border border-card-line object-cover"
              />
              <span className="text-sm">{each.caption}</span>
            </button>
          </li>
        ))}
      </ul>
      <Dialog
        size="wide"
        isOpen={picture !== undefined}
        onClose={() => {
          setOpen(null);
        }}
        title={picture?.caption ?? ''}
        footer={
          pictures.length > 1 && (
            <>
              <span className="self-center text-sm text-text-muted">
                {t('position', {
                  position: format.number((open ?? 0) + 1),
                  total: format.number(pictures.length),
                })}
              </span>
              <Button
                variant="secondary"
                onClick={() => {
                  move(-1);
                }}
              >
                {t('previous')}
              </Button>
              <Button
                variant="secondary"
                data-autofocus
                onClick={() => {
                  move(1);
                }}
              >
                {t('next')}
              </Button>
            </>
          )
        }
      >
        {picture && (
          <figure className="flex flex-col gap-2">
            <img
              src={picture.src}
              alt={picture.caption}
              className="max-h-[65vh] w-full object-contain"
            />
            <figcaption className="text-sm text-text-muted">
              {t('source', { source: picture.source })}
            </figcaption>
          </figure>
        )}
      </Dialog>
    </section>
  );
}
