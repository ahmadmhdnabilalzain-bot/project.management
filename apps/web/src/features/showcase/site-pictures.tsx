/** The drawn pictures of one record, each with its floor, date and record number. */
import { useTranslation } from 'react-i18next';
import { picturesOf, SITE_RECORD_PICTURES } from './site-record-pictures';
import { Gallery } from './ui';

const FILES = import.meta.glob<string>('./pictures/site-*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

export function SitePictures({
  record,
  date,
}: {
  /** The record's number, as it is shown. */
  readonly record: string;
  /** The record's date, written as its page writes it. */
  readonly date: string;
}) {
  const { t } = useTranslation('showcase');
  const ids = picturesOf(record);
  if (ids.length === 0) return null;
  return (
    <Gallery
      pictures={ids.map((id) => {
        const { file, floor } = SITE_RECORD_PICTURES[id];
        const place =
          floor === 'Roof'
            ? t('sitePicture.roof')
            : t('sitePicture.level', { level: floor.slice(1) });
        return {
          src: FILES[`./pictures/${file}.webp`] ?? '',
          caption: t('sitePicture.caption', {
            what: t(`sitePicture.${id}`),
            floor: place,
            date,
            record,
          }),
          source: t('sitePicture.source'),
        };
      })}
    />
  );
}
