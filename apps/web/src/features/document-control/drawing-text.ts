import { DRAWING_TYPES, type Drawing, type DrawingType } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

const isDrawingType = (value: string): value is DrawingType =>
  (DRAWING_TYPES as readonly string[]).includes(value);

/** Words for the values of a drawing. */
export function useDrawingText() {
  const { t, i18n } = useTranslation('document-control');
  const isArabic = i18n.resolvedLanguage === 'ar';
  return {
    /** The title in the reader's language, or the one there is. */
    title: ({ titleEn, titleAr, ref }: Pick<Drawing, 'titleEn' | 'titleAr' | 'ref'>): string =>
      (isArabic ? (titleAr ?? titleEn) : (titleEn ?? titleAr)) ?? ref,
    /** A type this build does not know is shown as a dash, never raw. */
    type: (value: string): string => (isDrawingType(value) ? t(`type.${value}`) : '–'),
  };
}
