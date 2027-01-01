import { useTranslation } from 'react-i18next';
import { placeOf } from './geometry';

/** Where on the sheet something is, in words. */
export function usePlace() {
  const { t } = useTranslation('document-control');
  return (page: number, at: readonly [number, number]) =>
    t('markup.place', { page, place: t(`markup.places.${placeOf(at)}`) });
}
