import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { createFormatters, type Formatters } from './format';
import { DEFAULT_LANGUAGE, isLanguage } from './resources';

/** Number and date formatting for the active language (`en-AE` / `ar-AE`, Latin digits by default). */
export function useFormatters(): Formatters {
  const { i18n } = useTranslation();
  const language = isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LANGUAGE;
  return useMemo(() => createFormatters({ language }), [language]);
}
