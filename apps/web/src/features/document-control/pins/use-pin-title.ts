import type { Pin } from '@pm/contracts';
import { useTranslation } from 'react-i18next';

/** The record's title in the reader's language, or in the one it has. */
export function usePinTitle() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return ({ titleEn, titleAr }: Pick<Pin['record'], 'titleEn' | 'titleAr'>): string =>
    (isArabic ? (titleAr ?? titleEn) : (titleEn ?? titleAr)) ?? '';
}
